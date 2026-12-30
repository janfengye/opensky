const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

// Only the window events and places matter here, so Electron itself isn't
// needed.
const display = { workArea: { x: 0, y: 0, width: 1536, height: 816 } };
const screen = Object.assign(new EventEmitter(), {
  getPrimaryDisplay: () => display,
  getDisplayMatching: () => display,
});
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === "electron"
    ? { screen, ipcMain: new EventEmitter() }
    : load.call(this, name, ...rest);
};
const { Setup, whenDrawn } = require("../app/setup-window");
Module._load = load;

// With a scale like 175%, the window lands on whole pixels and Electron reports
// the smallest size that holds them all. That can be one more than it was given.
test("the practice panel keeps its width while it follows its text", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { workArea } = display;
  let scale = 1.75;
  let bounds;
  const setup = new Setup({ guideBar() {} });
  setup.create = (file, place) => {
    const panel = Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), { send() {} }),
      isDestroyed: () => false,
      destroy: () => panel.emit("closed"),
      setAlwaysOnTop() {},
      invalidateShadow() {},
      getBounds: () => bounds,
      setBounds({ x, y, width, height }) {
        bounds = {
          x: Math.floor(Math.floor(x * scale) / scale),
          y: Math.floor(Math.floor(y * scale) / scale),
          width: Math.ceil(Math.ceil(width * scale + 0.5) / scale),
          height: Math.ceil(Math.ceil(height * scale + 0.5) / scale),
        };
      },
    });
    panel.setBounds(place);
    return panel;
  };
  const whole = () => {
    assert(Math.abs(bounds.width - 660) <= 1, `It is ${bounds.width} wide`);
    assert(
      Math.abs(bounds.x + bounds.width / 2 - workArea.width / 2) <= 1,
      `It starts at ${bounds.x}`,
    );
    assert(
      Math.abs(bounds.y + bounds.height - (workArea.height - 22)) <= 1,
      `It ends at ${bounds.y + bounds.height}`,
    );
  };
  Object.assign(workArea, { width: 1098, height: 570 });
  setup.startCoach();
  // The page reports its height again after every change of its size.
  for (let i = 0; i < 500; i++) setup.fitCoach(150);
  whole();

  // On a narrow portrait screen, leave room for the controls first.
  for (const [width, panel] of [
    [390, 320],
    [320, 304],
    [240, 224],
  ]) {
    Object.assign(workArea, { width, height: 500 });
    screen.emit("display-metrics-changed");
    t.mock.timers.tick(500);
    assert(Math.abs(bounds.width - panel) <= 1, `It is ${bounds.width} wide`);
    assert(bounds.x >= 0 && bounds.x + bounds.width <= width);
  }

  // With another scale, Windows moves the panel after it reported the change,
  // and its page may have nothing to report.
  scale = 1;
  Object.assign(workArea, { width: 1920, height: 1032 });
  screen.emit("display-metrics-changed");
  Object.assign(bounds, { x: 383, y: 711 });
  t.mock.timers.tick(500);
  whole();
  screen.emit("display-metrics-changed");
  setup.endCoach();
  t.mock.timers.tick(500);
  assert.equal(screen.listenerCount("display-metrics-changed"), 0);
});

// Very large text leaves little room, even on an ordinary laptop. The button
// that goes on is at the bottom of the window.
for (const [name, width, height, scale] of [
  ["a 1080p laptop at 150% with text at 160%", 800, 420, 0.669],
  ["a 1080p laptop at 150% with text at 225%", 569, 299, 0.476],
  ["an old 1024 by 600 screen", 1024, 560, 0.892],
  ["a narrow screen on its side", 480, 800, 0.638],
  ["a 1080p screen", 1920, 1032, 1],
  ["a 4K screen at 150%", 2560, 1392, 1],
  ["a 5K screen at 100%", 5120, 2832, 1],
])
  test(`setup fits ${name}`, () => {
    const workArea = { x: 40, y: 30, width, height };
    Object.assign(display.workArea, workArea);
    const setup = new Setup({});
    let place, zoom;
    setup.create = (file, options) => {
      place = options;
      return Object.assign(new EventEmitter(), {
        isDestroyed: () => true,
        webContents: Object.assign(new EventEmitter(), {
          setZoomFactor: (factor) => (zoom = factor),
        }),
      });
    };
    setup.open();
    setup.window.webContents.emit("did-finish-load");
    Object.assign(display.workArea, { x: 0, y: 0 });
    assert.equal(Math.round(zoom * 1000) / 1000, scale);
    assert.equal(place.width, Math.round(720 * zoom));
    assert.equal(place.height, Math.round(596 * zoom));
    assert(place.x >= 40 && place.x + place.width <= 40 + width);
    assert(place.y >= 30 && place.y + place.height <= 30 + height);
  });

function renderSetup(prefs, invoke) {
  const { readFileSync } = require("node:fs");
  const { runInNewContext } = require("node:vm");
  const page = {
    append() {},
    replaceChildren() {},
    querySelector() {
      return context.headingNode;
    },
    classList: { toggle() {} },
    style: {},
  };
  const context = {
    headingNode: { focus() {} },
    sent: [],
    document: { getElementById: () => page },
    window: {
      addEventListener(event, fn) {
        this[event] = fn;
      },
    },
    Sky: class {
      climb() {}
    },
    draw() {},
    tr: (s) => s,
    reason: (error) => error.message,
    words() {},
    round() {},
    h(tag, props, value) {
      if (tag.startsWith("h1.")) context.heading = value;
      if (tag === "button.link")
        return (context.link = { ...props, textContent: value });
      return {
        getBoundingClientRect() {},
        querySelector: () => ({}),
        firstChild: {},
        lastChild: {},
        style: {},
      };
    },
    btn(kind, textContent, onclick, props) {
      return (context.button = { textContent, onclick, focus() {}, ...props });
    },
    sky: {
      on(fn) {
        context.emit = fn;
      },
      send(...args) {
        context.sent.push(args);
      },
      invoke,
    },
  };
  const source = readFileSync(require.resolve("../app/setup.js"), "utf8");
  runInNewContext(source, context);
  context.emit("prefs", prefs);
  return context;
}

test("viewing a ready ChatGPT step leaves the current AI until Use ChatGPT", async () => {
  const calls = [];
  const prefs = { platform: "darwin", onboarded: true, provider: "here" };
  let provider = prefs.provider;
  const pending = Promise.withResolvers();
  const page = renderSetup(prefs, async (name, choice) => {
    if (name === "connector") return;
    if (name === "account") return [{ id: "gpt-6.1-terra" }];
    if (name === "connect") {
      calls.push(choice);
      const next = await pending.promise;
      provider = next.provider;
      return next;
    }
    return new Promise(() => {});
  });
  Object.assign(page, require("../app/ai"));
  page.emit("go", "chatgpt");
  await new Promise(setImmediate);
  assert.equal(calls.length, 0);
  assert.equal(provider, "here");
  assert.equal(page.button.disabled, false);
  assert.equal(page.button.textContent, "Use ChatGPT");
  const confirm = page.button.onclick();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].connection, "chatgpt");
  assert.equal(calls[0].model, "gpt-6.1-terra");
  assert.equal(page.button.disabled, true);
  assert.equal(provider, "here");
  await page.button.onclick();
  assert.equal(calls.length, 1);
  pending.resolve({ ...prefs, provider: "chatgpt" });
  await confirm;
  assert.equal(provider, "chatgpt");
  assert.deepEqual(page.sent, [["step", "chatgpt"], ["close"]]);
});

test("leaving ChatGPT before readiness cannot change the current AI", async () => {
  const pending = Promise.withResolvers();
  const calls = [];
  const page = renderSetup(
    { platform: "darwin", onboarded: true, provider: "here", configured: true },
    async (name) => {
      if (name === "connector") return;
      if (name === "account") return pending.promise;
      if (name === "connect") calls.push(name);
      return new Promise(() => {});
    },
  );
  Object.assign(page, require("../app/ai"), { way() {} });
  page.emit("go", "chatgpt");
  await new Promise(setImmediate);
  page.emit("go", "ai");
  pending.resolve([{ id: "gpt-6.1-terra" }]);
  await new Promise(setImmediate);
  assert.deepEqual(calls, []);
  assert.deepEqual(page.sent, [
    ["step", "chatgpt"],
    ["step", "ai"],
  ]);
});

test("setup waits for the microphone's switch in Windows, then goes on by itself", async () => {
  const prefs = {
    platform: "win32",
    voice: true,
    languages: [],
    permissions: { mic: "settings" },
  };
  const asked = [];
  const page = renderSetup(prefs, async (name, action) => {
    if (name === "permissions") asked.push(action);
    if (name === "permissions") return prefs.permissions;
    if (name === "settings") return prefs;
    if (name === "setup" && action === "listen") asked.push(action);
    return new Promise(() => {});
  });
  const looks = [];
  Object.assign(page, {
    examples: [],
    setTimeout: (look, ms) => ms === 800 && looks.push(look),
  });
  const look = async () => {
    looks.shift()();
    await new Promise(setImmediate);
  };
  page.emit("go", "mic");
  assert.equal(page.heading, "The microphone is off");
  assert.equal(page.button.textContent, "Open Microphone Settings");
  await page.button.onclick();
  // Trying again now would only be refused again.
  await look();
  assert.deepEqual(asked, ["mic"]);
  assert.deepEqual(page.sent, [["step", "mic"]]);
  prefs.permissions = { mic: "test" };
  await look();
  assert.deepEqual(asked, ["mic", "listen"]);
  assert.deepEqual(page.sent.at(-1), ["step", "voice"]);
  assert.equal(looks.length, 0);

  // Turned off after setup had opened. The button says so at once.
  prefs.permissions = { mic: "test" };
  page.emit("prefs", { ...prefs });
  page.emit("go", "mic");
  assert.equal(page.heading, "Let Opensky hear you");
  prefs.permissions = { mic: "settings" };
  await page.button.onclick();
  assert.equal(page.heading, "The microphone is off");
});

test("holding Enter to list models doesn't load the first one", async () => {
  const root = "http://localhost:11434/v1";
  const tests = [];
  const page = renderSetup(
    { platform: "win32", customBaseUrl: root },
    async (name, address, key, model) => {
      if (name !== "inspectServer") return new Promise(() => {});
      tests.push(model);
      return { root, deferred: true, models: [{ id: "one", sees: null }] };
    },
  );
  let field;
  const element = page.h;
  Object.assign(page, {
    safe() {},
    choices() {},
    h(tag, ...args) {
      const node = {
        ...element(tag, ...args),
        value: "",
        replaceChildren() {},
      };
      if (tag === "input.field") field = node;
      return node;
    },
  });
  page.emit("go", "server");
  const { button } = page;
  button.click = () => button.onclick();
  const enter = async (props) => {
    field.onkeydown({ key: "Enter", preventDefault() {}, ...props });
    await new Promise(setImmediate);
  };
  await enter();
  assert.equal(button.textContent, "Continue");
  await enter({ repeat: true });
  assert.deepEqual(tests, [""]);
  await enter({ isComposing: true });
  assert.deepEqual(tests, [""]);
  await enter();
  assert.deepEqual(tests, ["", "one"]);
});

test("a rejected ChatGPT choice stays in setup and does not advance", async () => {
  const page = renderSetup(
    { platform: "darwin", onboarded: true, provider: "here" },
    async (name) => {
      if (name === "connector") return;
      if (name === "account") return [{ id: "gpt-6.1-terra" }];
      if (name === "connect") throw Error("Not available");
      return new Promise(() => {});
    },
  );
  Object.assign(page, require("../app/ai"));
  page.emit("go", "chatgpt");
  await new Promise(setImmediate);
  await page.button.onclick();
  assert.equal(page.heading, "ChatGPT isn’t connected yet");
  assert.equal(page.button.textContent, "Try again");
  assert.deepEqual(page.sent, [
    ["step", "chatgpt"],
    ["step", "chatgpt"],
  ]);
});

test("signing in to ChatGPT again keeps the model somebody chose", async () => {
  const offered = ["gpt-6.9-nova", "gpt-6.1-terra", "gpt-6.3-astra"];
  for (const [had, connects] of [
    ["gpt-6.3-astra", "gpt-6.3-astra"],
    // Not on the short list, but still on their plan.
    ["gpt-6.9-nova", "gpt-6.9-nova"],
    // Their plan no longer has it, or they never chose one.
    ["gpt-5.5", "gpt-6.1-terra"],
    ["", "gpt-6.1-terra"],
  ]) {
    let choice;
    const page = renderSetup(
      {
        platform: "linux",
        onboarded: true,
        provider: "chatgpt",
        models: { chatgpt: had },
      },
      async (name, value) => {
        if (name === "connector") return;
        if (name === "account") return offered.map((id) => ({ id }));
        if (name === "connect") choice = value;
        return new Promise(() => {});
      },
    );
    const said = [];
    Object.assign(page, require("../app/ai"), {
      tr: (text, values) => {
        if (/in Settings\.$/.test(text)) said.push([text, values.model]);
        return text;
      },
    });
    page.emit("go", "chatgpt");
    await new Promise(setImmediate);
    page.button.onclick();
    assert.equal(choice.model, connects);
    const text = had === connects ? "Opensky keeps" : "Opensky picked";
    assert.deepEqual(said, [
      [
        text + " {model}. You can change it in Settings.",
        require("../app/ai").modelName(connects),
      ],
    ]);
  }
});

test("a new key for the same service keeps the model somebody chose", async () => {
  // One of them keeps the voice on this computer. The suggested one doesn't.
  for (const [provider, model, key, connects] of [
    ["google", "gemini-4-neon", "AIzaSynthetic", ["google", "gemini-4-neon"]],
    ["openrouter", "x/some-model", "sk-or-v1-synthetic", null],
    ["chatgpt", "gpt-6.3-astra", "AIzaSynthetic", ["gemini", "gemini-4-live"]],
  ]) {
    let choice, list, field;
    const page = renderSetup(
      { platform: "linux", onboarded: true, provider, model, models: {} },
      async (name, value) => {
        if (name === "connect") choice = value;
        return new Promise(() => {});
      },
    );
    const element = page.h;
    Object.assign(page, require("../app/ai"), {
      safe() {},
      choices: (_, options, current) => (list = { options, current }),
      h: (tag, ...rest) => {
        const node = Object.assign(element(tag, ...rest), {
          value: "",
          replaceChildren() {},
        });
        if (tag === "input.field") field = node;
        return node;
      },
    });
    page.emit("go", "key");
    field.value = key;
    field.oninput();
    page.button.onclick();
    const [connection, id] = connects ?? [provider, model];
    assert.deepEqual([choice.connection, choice.model], [connection, id]);
    assert.equal(list.current, connection + " " + id);
    const chosen = list.options.filter((o) => o.value === list.current);
    assert.equal(chosen.length, 1);
    if (!connects) assert.equal(chosen[0].detail, "The one you chose");
    // What Opensky suggests stays visible.
    assert.equal(list.options.filter((o) => o.badge).length, 1);
    assert.equal(list.options[0].badge, "Suggested");
  }
});

test("retrying a server check keeps the chosen model until the connection changes", async () => {
  const root = "http://localhost:11434/v1";
  for (const edit of ["", "address", "key", "removed"]) {
    const tests = [];
    let selected, choose, saved;
    const fields = [];
    const page = renderSetup(
      {
        platform: "win32",
        onboarded: true,
        customBaseUrl: root,
        models: { custom: "previous" },
      },
      async (name, address, key, model) => {
        if (name === "connect") return (saved = address);
        if (name !== "inspectServer") return new Promise(() => {});
        if (model) {
          tests.push(model);
          if (tests.length === 1) throw Error("No answer from this address.");
          return { models: [{ id: model, sees: true }] };
        }
        const ids = ["first", "previous"];
        // The refreshed list can put the choice past the first 40.
        if (tests.length) for (let i = 0; i < 40; i++) ids.push("model-" + i);
        if (!tests.length || edit !== "removed") ids.push("chosen");
        return {
          root: address,
          deferred: true,
          models: ids.map((id) => ({ id, sees: null })),
        };
      },
    );
    const element = page.h;
    Object.assign(page, {
      safe() {},
      choices(_, options, value, change) {
        assert.ok(options.some((o) => o.value === value && !o.disabled));
        selected = value;
        choose = change;
      },
      h(tag, ...args) {
        const node = {
          ...element(tag, ...args),
          value: "",
          replaceChildren() {},
        };
        if (tag.startsWith("input")) fields.push(node);
        return node;
      },
    });
    page.emit("go", "server");
    await page.button.onclick();
    choose("chosen");
    await page.button.onclick();
    assert.equal(page.button.textContent, "Try again");
    assert.equal(saved, undefined);
    if (edit === "address" || edit === "key") {
      const field = fields[edit === "address" ? 0 : 1];
      field.value = edit === "address" ? "http://localhost:1234/v1" : "test";
      field.oninput();
    }
    await page.button.onclick();
    const expected =
      edit === "address" ? "first" : edit ? "previous" : "chosen";
    assert.equal(selected, expected);
    assert.deepEqual(tests, ["chosen"]);
    await page.button.onclick();
    assert.deepEqual(tests, ["chosen", expected]);
    assert.equal(saved.model, expected);
  }
});

test("a new key for the same server keeps the model somebody chose", async () => {
  const root = "https://gateway.example.com/v1";
  const many = Array.from({ length: 60 }, (_, i) => ({
    id: "model-" + i,
    sees: i ? null : true,
  }));
  for (const [had, connects, address = root, sees = null] of [
    ["model-7", "model-7"],
    // Further down than the list goes.
    ["model-55", "model-55"],
    // It's gone, it can't see, or this is another server.
    ["model-99", "model-0"],
    ["model-7", "model-0", root, false],
    ["model-7", "model-0", "https://other.example.com/v1"],
  ]) {
    const models = many.map((m) => (m.id === had ? { ...m, sees } : { ...m }));
    let choice, list;
    const fields = {};
    const page = renderSetup(
      {
        platform: "linux",
        onboarded: true,
        provider: "custom",
        model: had,
        models: { custom: had },
        customBaseUrl: root,
      },
      async (name, value) => {
        if (name === "inspectServer") return { root: value, models };
        if (name === "connect") choice = value;
        return new Promise(() => {});
      },
    );
    const element = page.h;
    Object.assign(page, {
      safe() {},
      choices: (_, options, current) => (list = { options, current }),
      h: (tag, ...rest) => {
        const node = Object.assign(element(tag, ...rest), {
          value: "",
          replaceChildren() {},
        });
        if (tag.startsWith("input")) fields[rest[0]["aria-label"]] = node;
        return node;
      },
    });
    page.emit("go", "server");
    assert.equal(fields["Server address"].value, root);
    fields["Server address"].value = address;
    page.button.onclick();
    await new Promise(setImmediate);
    assert.equal(list.current, connects);
    assert.equal(list.options.filter((o) => o.value === connects).length, 1);
    assert.equal(list.options.find((o) => o.badge).value, "model-0");
    page.button.onclick();
    assert.equal(choice.model, connects);
    assert.equal(choice.address, address);
  }
});

for (const model of ["small", "large"])
  test(
    "choosing the listed " + model + " model replaces a typed name",
    async () => {
      const root = "http://localhost:11434/v1";
      const prefs = { platform: "win32", onboarded: true, customBaseUrl: root };
      const tested = [];
      let field, select, saved;
      const page = renderSetup(prefs, async (name, value, key, id) => {
        if (name === "inspectServer") {
          if (!id)
            return {
              root,
              deferred: true,
              models: [{ id: "small" }, { id: "large" }],
            };
          tested.push(id);
          return { root, models: [{ id, sees: true }] };
        }
        if (name === "connect") {
          saved = value.model;
          return prefs;
        }
        return new Promise(() => {});
      });
      const element = page.h;
      Object.assign(page, {
        safe() {},
        choices: (_, options, current, change) => (select = change),
        h(tag, props, ...children) {
          const node = element(tag, props, ...children);
          node.replaceChildren = () => {};
          if (tag.startsWith("input")) node.value = "";
          if (props?.["aria-label"] === "Model name, if it isn’t listed")
            field = node;
          return node;
        },
      });
      page.emit("go", "server");
      await page.button.onclick();
      field.value = "unlisted";
      field.oninput();
      assert.equal(page.button.textContent, "Connect");
      select(model);
      assert.equal(field.value, "");
      assert.equal(page.button.textContent, "Continue");
      assert.deepEqual(tested, []);
      await page.button.onclick();
      assert.deepEqual(tested, [model]);
      assert.equal(saved, model);
    },
  );

// Every step that Back leads to, starting from the given one. The step itself
// decides whether there is a Back at all.
function backFrom(platform, onboarded, first, { fail } = {}) {
  const page = renderSetup(
    { platform, onboarded, permissions: {}, languages: [], shortcutKeys: [] },
    async (name) => {
      if (fail && name === "connector") throw Error("Sign-in was cancelled.");
      return new Promise(() => {});
    },
  );
  let press;
  Object.assign(page, require("../app/ai"), {
    examples: [],
    // The welcome page plays its sample requests. Hold it at the first one.
    setTimeout() {},
    matchMedia: () => ({ matches: true }),
    Wave: class {
      start() {}
      stop() {}
      set() {}
    },
    safe() {},
    choices() {},
    round: (kind, label, icon, onclick) => ((press = onclick), {}),
  });
  const element = page.h;
  page.h = (...args) =>
    Object.assign(element(...args), { value: "", replaceChildren() {} });
  page.emit("go", first);
  return {
    page,
    settle: () => new Promise(setImmediate),
    // The next page draws its own Back, or none.
    back() {
      const last = press;
      press = null;
      if (!last) return null;
      last();
      return page.sent.at(-1)[1];
    },
    go(step) {
      press = null;
      page.go(step);
    },
  };
}

test("Back from an AI opened in Settings shows the others, never first-run setup", async () => {
  for (const platform of ["win32", "darwin", "linux"]) {
    for (const way of ["chatgpt", "local", "key", "server"]) {
      const setup = backFrom(platform, true, way);
      assert.equal(setup.back(), "ai", `${platform}, ${way}`);
      assert.equal(setup.back(), null, `${platform}, the list after ${way}`);
    }
    // Neither the list nor the permissions have an earlier page there.
    for (const step of ["ai", "access"])
      assert.equal(backFrom(platform, true, step).back(), null, step);

    // The way back that a failed sign-in offers.
    const setup = backFrom(platform, true, "chatgpt", { fail: true });
    await setup.settle();
    assert.equal(setup.page.heading, "ChatGPT isn’t connected yet");
    setup.go("ai");
    assert.equal(setup.back(), null, platform);
  }
});

test("Back after a failed sign-in shows the ways in instead of signing in again", async () => {
  for (const onboarded of [false, true]) {
    const setup = backFrom("win32", onboarded, "chatgpt", { fail: true });
    await setup.settle();
    assert.equal(setup.page.heading, "ChatGPT isn’t connected yet");
    assert.equal(setup.back(), "ai");
    assert.equal(setup.page.heading, "Choose your AI");
  }
});

test("Back walks through first-run setup to the welcome page", () => {
  for (const platform of ["win32", "darwin", "linux"]) {
    const setup = backFrom(platform, false, "practice");
    const steps = [];
    for (let step; (step = setup.back());) steps.push(step);
    assert.deepEqual(steps, [
      "shortcut",
      ...(platform === "win32" ? [] : ["access"]),
      "ai",
      "mic",
      "welcome",
    ]);
    assert.equal(backFrom(platform, false, "voice").back(), "mic");
  }
});

function keyPage() {
  const checks = [];
  const cancelled = [];
  const prefs = { platform: "win32", onboarded: true };
  const page = renderSetup(prefs, (name, choice) => {
    if (name === "setup" && choice === "cancelKey") cancelled.push(choice);
    if (name !== "connect") return new Promise(() => {});
    const pending = Promise.withResolvers();
    checks.push({ ...pending, choice });
    return pending.promise;
  });
  const element = page.h;
  Object.assign(page, require("../app/ai"), {
    safe() {},
    choices(_, options, current, select) {
      page.changeModel = () =>
        select(options.find((o) => o.value !== current).value);
    },
    h(tag, ...args) {
      const node = element(tag, ...args);
      node.replaceChildren = () => {};
      if (tag === "input.field")
        page.field = Object.assign(node, { value: "" });
      return node;
    },
  });
  page.emit("go", "key");
  const submit = (key) => {
    page.field.value = key;
    page.field.oninput();
    assert.equal(page.button.disabled, false);
    return page.button.onclick();
  };
  return { page, submit, prefs, checks, cancelled };
}

test("an older key check cannot clear the new key or advance setup", async () => {
  const { page, submit, checks, prefs } = keyPage();
  const first = submit("sk-proj-synthetic-first");
  const second = submit("sk-proj-synthetic-second");
  checks[0].resolve(null);
  await first;
  assert.deepEqual(page.sent, [["step", "key"]]);
  assert.equal(page.field.value, "sk-proj-synthetic-second");
  assert.equal(page.button.disabled, true);
  checks[1].resolve(prefs);
  await second;
  assert.deepEqual(page.sent, [["step", "key"], ["close"]]);
  assert.equal(page.field.value, "");
});

for (const edit of ["replace the key", "clear the key", "change models"])
  test("a pending check stops counting as soon as you " + edit, async () => {
    const { page, submit, checks, prefs, cancelled } = keyPage();
    const first = submit("sk-proj-synthetic-first");
    const clear = edit === "clear the key";
    if (edit === "change models") page.changeModel();
    else {
      page.field.value = clear ? "" : "sk-proj-synthetic-second";
      page.field.oninput();
    }
    const value = page.field.value;
    if (clear) checks[0].reject(Error("Refused"));
    else checks[0].resolve(prefs);
    await first;
    assert.deepEqual(page.sent, [["step", "key"]]);
    assert.equal(page.field.value, value);
    assert.equal(page.button.disabled, clear);
    assert.equal(page.button.textContent, "Continue");
    assert.equal(cancelled.length, 1);
    assert.equal(checks.length, 1);
    if (clear) return;
    const second = page.button.onclick();
    assert.equal(checks[1].choice.key, value);
    if (edit === "change models")
      assert.notEqual(checks[1].choice.model, checks[0].choice.model);
    checks[1].resolve(prefs);
    await second;
    assert.deepEqual(page.sent, [["step", "key"], ["close"]]);
  });

test("the Linux voice setup link opens the Whisper instructions", async () => {
  const { readFileSync } = require("node:fs");
  const requests = [];
  const context = renderSetup(
    { platform: "linux", packagedVoice: false, permissions: {} },
    (name, id) => {
      if (name !== "getKey") return new Promise(() => {});
      requests.push([name, id]);
    },
  );
  context.emit("go", "mic");
  assert.equal(context.link.textContent, "Open the guide");
  await context.link.onclick();
  assert.deepEqual(requests, [["getKey", "voiceGuide"]]);

  const main = readFileSync(require.resolve("../app/main"), "utf8");
  const target = main.match(/voiceGuide:\s*"([^"]+)"/)?.[1];
  assert.equal(
    target,
    "https://github.com/saadkamal/opensky/blob/main/docs/local.md#add-voice-with-whisper",
  );
  const guide = readFileSync(require.resolve("../docs/local.md"), "utf8");
  assert.match(guide, /^## Add voice with Whisper$/m);
});

test("Linux setup offers the mic only after a local health check, without starting it", async () => {
  for (const result of ["ready", "absent", "gone", "error"]) {
    const pending = Promise.withResolvers();
    const calls = [];
    const page = renderSetup(
      { platform: "linux", packagedVoice: false, permissions: {} },
      (name, action) => {
        if (name !== "setup" || action === "begin")
          return new Promise(() => {});
        calls.push(action);
        return pending.promise;
      },
    );
    page.emit("go", "mic");
    assert.equal(page.button.disabled, true);
    if (result === "gone") page.emit("go", "access");
    const before = page.button;
    if (result === "error") pending.reject(Error("unavailable"));
    else pending.resolve(result !== "absent");
    await new Promise(setImmediate);
    assert.deepEqual(calls, ["checkWhisper"]);
    if (result === "ready")
      assert.equal(page.button.textContent, "Turn on microphone");
    else {
      assert.equal(page.button, before);
      if (result !== "gone") {
        assert.equal(page.button.textContent, "Type for now");
        assert.equal(page.button.disabled, false);
      }
    }
  }
});

test("after the Linux guide, a ready server offers local voice and still waits for a press", async () => {
  const prefs = { platform: "linux", permissions: {}, voice: false };
  const calls = [];
  const permission = Promise.withResolvers();
  let ready = false;
  const page = renderSetup(prefs, async (name, action, value) => {
    if (name === "settings") return prefs;
    if (name === "setup" && action === "begin") return new Promise(() => {});
    if (name === "setup" && action === "checkWhisper") return ready;
    if (name === "getKey") return;
    calls.push([name, action, value]);
    if (name === "set") return { ...prefs, [action]: value };
    return permission.promise;
  });
  page.emit("go", "mic");
  await new Promise(setImmediate);
  assert.equal(page.button.textContent, "Type for now");
  await page.link.onclick();
  ready = true;
  await page.window.focus();
  await new Promise(setImmediate);
  assert.equal(page.button.textContent, "Turn on microphone");
  assert.deepEqual(calls, []);
  const pressed = page.button.onclick();
  await new Promise(setImmediate);
  assert.deepEqual(calls, [
    ["set", "localVoice", true],
    ["set", "voice", true],
    ["permissions", "askMic", undefined],
  ]);
  page.emit("go", "access");
  permission.resolve({ mic: "ready" });
  await pressed;
  assert.equal(calls.length, 3);
  assert.equal(page.sent.at(-1)[1], "access");
});

test("both GNOME access rows remember a successful test only on this visit", async () => {
  let fail = false;
  const requests = [];
  const permissions = { input: "test", screen: "test" };
  const context = renderSetup(
    { platform: "linux", gnome: true, permissions },
    async (name, action) => {
      if (name !== "permissions") return new Promise(() => {});
      requests.push(action);
      if (fail) throw Error("Cancelled");
      return permissions;
    },
  );
  for (const row of ["ctl", "scr"]) {
    context.go("access");
    assert.equal(context.button.textContent, "Choose a screen");
    fail = true;
    await context.openAccess(row);
    assert.equal(context.button.textContent, "Continue for now");
    fail = false;
    await context.openAccess(row);
    assert.equal(context.heading, "You’re in control");
    assert.equal(context.button.textContent, "Continue");
    context.go("access", "later");
    assert.equal(context.button.textContent, "Continue for now");
  }
  assert.deepEqual(requests, ["input", "input", "screen", "screen"]);
});

test("Hyprland and X11 setup require a successful screen check on this visit", async () => {
  for (const hypr of [true, false]) {
    let fail = true;
    const requests = [];
    const permissions = { input: "ready", screen: "test" };
    const page = renderSetup(
      { platform: "linux", hypr, gnome: false, permissions },
      async (name, action) => {
        if (name !== "permissions") return new Promise(() => {});
        requests.push(action);
        if (fail) throw Error("No screen");
        return permissions;
      },
    );
    page.go("access");
    await page.button.onclick();
    assert.equal(page.button.textContent, "Continue for now");
    fail = false;
    await page.openAccess("scr");
    assert.equal(page.heading, "You’re in control");
    assert.equal(page.button.textContent, "Continue");
    page.go("access", "later");
    assert.equal(page.button.textContent, "Continue for now");
    permissions.screen = "help";
    await page.openAccess("scr");
    assert.deepEqual(requests, ["screen", "screen", "help"]);
    assert.equal(page.button.textContent, "Continue for now");
  }
});

const model = {
  memory: 16,
  storage: 10,
  needs: { memory: 8, storage: 3 },
  supported: true,
  done: 123,
  total: 256,
};

test("setup credits only completed model files and checks the remaining space", async () => {
  const { OnDevice, model } = require("../app/on-device");
  const [first] = model.files;
  const sizes = new Map();
  const device = new OnDevice({
    folder: "synthetic",
    server: { available: () => true },
    memory: 8 * 2 ** 30,
  });
  device.size = (name) => sizes.get(name) || 0;
  device.free = () => 1.9;
  const actions = [];
  const page = renderSetup({ platform: "win32" }, async (name, action) => {
    if (name !== "onDevice") return new Promise(() => {});
    actions.push(action);
    return device.state();
  });
  page.emit("go", "local");
  await new Promise(setImmediate);
  assert.equal(device.state().needs.storage, 3);
  assert.equal(page.button.textContent, "Check again");
  sizes.set(first.name + ".part", first.size);
  sizes.set(first.name, first.size - 1);
  await page.button.onclick();
  assert.equal(device.state().needs.storage, 3);
  assert.equal(page.button.textContent, "Check again");
  sizes.clear();
  sizes.set(first.name, first.size);
  device.free = () => 1.8;
  await page.button.onclick();
  assert.equal(device.state().needs.storage, 1.9);
  assert.equal(page.button.textContent, "Check again");
  device.free = () => 1.9;
  await page.button.onclick();
  assert.equal(page.button.textContent, "Resume");
  await page.button.onclick();
  assert.deepEqual(actions, ["check", "check", "check", "check", "download"]);
});

test("a download refused for its certificate isn’t blamed on the internet", async () => {
  const page = renderSetup({ platform: "win32" }, async (name) =>
    name === "onDevice"
      ? { ...model, state: "getting" }
      : new Promise(() => {}),
  );
  page.emit("go", "local");
  await new Promise(setImmediate);
  const sub = page.document.getElementById("sub");
  page.emit("onDevice", { ...model, state: "stopped" });
  assert.match(sub.textContent, /internet connection/);
  page.emit("onDevice", { ...model, state: "certificate" });
  assert.match(sub.textContent, /server’s certificate/);
  assert.doesNotMatch(sub.textContent, /internet/);
  assert.equal(page.button.textContent, "Resume");
});

for (const states of [["checking"], ["getting"], ["getting", "checking"]])
  test("local setup continues during " + states.join(" then "), async () => {
    const requests = [];
    const prefs = { platform: "win32", onboarded: true };
    const page = renderSetup(prefs, async (name, action) => {
      if (name === "settings" || name === "setup") return new Promise(() => {});
      if (name === "onDevice") {
        requests.push(action);
        return { ...model, state: states[0] };
      }
      if (name === "connect") {
        requests.push([action.connection, action.model]);
        return prefs;
      }
    });
    page.emit("go", "local");
    await new Promise(setImmediate);
    for (const state of states.slice(1))
      page.emit("onDevice", { ...model, state });
    assert.equal(page.button.textContent, "Continue while it downloads");
    assert.equal(page.button.disabled, false);
    const clicked = page.button.onclick();
    // Verification can finish while setup saves the choice.
    page.emit("onDevice", { ...model, state: "ready" });
    assert.equal(page.button.disabled, true);
    await clicked;
    assert.deepEqual(requests, ["check", ["here", "qwen3-vl-2b"]]);
    assert.deepEqual(page.sent, [["step", "local"], ["close"]]);
  });

for (const phase of ["getting", "checking"])
  test(
    "Cancel during " + phase + " keeps the model for Resume without connecting",
    async () => {
      const actions = [];
      const cancel = Promise.withResolvers();
      const page = renderSetup({ platform: "win32" }, async (name, action) => {
        if (name === "settings" || name === "setup")
          return new Promise(() => {});
        assert.equal(name, "onDevice");
        actions.push(action);
        if (action === "cancel") return cancel.promise;
        return { ...model, state: phase };
      });
      page.emit("go", "local");
      await new Promise(setImmediate);
      assert.equal(page.link?.textContent, "Cancel");
      assert.equal(page.link.hidden, false);
      const cancelling = page.link.onclick();
      page.emit("onDevice", { ...model, state: "checking" });
      assert.ok(page.button.disabled);
      assert.ok(page.link.disabled);
      cancel.resolve({ ...model, state: "idle" });
      await cancelling;
      assert.ok(page.link.hidden);
      assert.equal(page.button.textContent, "Resume");
      assert.equal(page.button.disabled, false);
      await page.button.onclick();
      assert.deepEqual(actions, ["check", "cancel", "download"]);
      assert.equal(page.link.hidden, false);
      page.emit("onDevice", { ...model, state: "ready" });
      assert.ok(page.link.hidden);
      assert.equal(page.button.textContent, "Continue");
    },
  );

test("a failed local setup choice leaves Continue available for a retry", async () => {
  const prefs = { platform: "darwin", onboarded: true };
  let retry = false;
  const page = renderSetup(prefs, async (name) => {
    if (name === "onDevice") return { ...model, state: "checking" };
    if (name !== "connect") return new Promise(() => {});
    if (!retry) throw Error("Unavailable");
    return prefs;
  });
  page.emit("go", "local");
  await new Promise(setImmediate);
  await page.button.onclick();
  assert.equal(page.document.getElementById("sub").textContent, "Unavailable");
  assert.equal(page.button.disabled, false);
  assert.deepEqual(page.sent, [["step", "local"]]);
  retry = true;
  page.emit("onDevice", { ...model, state: "ready" });
  assert.equal(page.document.getElementById("sub").textContent, "Unavailable");
  await page.button.onclick();
  assert.deepEqual(page.sent.at(-1), ["close"]);
});

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const win = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
  });
  const state = { win, shown: 0 };
  whenDrawn(win, () => state.shown++);
  state.drawn = () => win.emit("ready-to-show");
  state.loaded = () => win.webContents.emit("did-finish-load");
  state.later = () => t.mock.timers.tick(5000);
  return state;
}

for (const [name, order] of [
  ["drawn before it loads", ["drawn", "loaded", "later"]],
  ["loaded before it is drawn", ["loaded", "drawn", "later"]],
  ["never drawn", ["loaded", "later"]],
  ["drawn after the fallback", ["loaded", "later", "drawn"]],
])
  test("a setup window " + name + " shows exactly once", (t) => {
    const state = fixture(t);
    for (const step of order) state[step]();
    assert.equal(state.shown, 1);
    assert.equal(state.win.webContents.listenerCount("did-finish-load"), 0);
  });

test("a setup window closed before the fallback stays closed", (t) => {
  const state = fixture(t);
  state.loaded();
  state.win.emit("closed");
  state.later();
  assert.equal(state.shown, 0);
});

test("with no free shortcut, setup names the menu bar on a Mac", () => {
  for (const [platform, place] of [
    ["darwin", "menu bar"],
    ["win32", "tray"],
    ["linux", "tray"],
  ]) {
    const prefs = { platform, shortcutKeys: [], permissions: {} };
    const context = renderSetup(prefs, () => new Promise(() => {}));
    Object.assign(context, require("../app/ai"));
    const live = context.document.getElementById("live");
    context.go("shortcut");
    assert.equal(context.heading, "Open it from the " + place, platform);
    context.go("ready");
    assert.equal(context.heading, "Opensky is ready", platform);
    assert(
      live.textContent.startsWith(
        "Opensky is ready. Open it from the " +
          place +
          " whenever you need it.",
      ),
      platform + ": " + live.textContent,
    );
  }
});
