const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { translate } = require("../app/i18n");

// The real bar script with just enough of a page around it.
function loadBar(options = {}) {
  const elements = new Map();
  const sent = [];
  const processors = [];
  let emit;
  function element(id, children = []) {
    const classes = new Set();
    const attributes = {};
    return {
      id,
      value: "",
      placeholder: "",
      textContent: "",
      children,
      dataset: {},
      style: {
        setProperty(name, value) {
          this[name] = value;
        },
      },
      offsetHeight: 42,
      offsetWidth: 80,
      scrollTop: 0,
      hidden: ["sheet", "settings"].includes(id),
      classList: {
        toggle: (name, on) => classes[on ? "add" : "delete"](name),
        contains: (name) => classes.has(name),
      },
      get firstChild() {
        return this.children[0];
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = nodes;
      },
      setAttribute: (name, value) => (attributes[name] = value),
      getAttribute: (name) => attributes[name],
      removeAttribute: (name) => delete attributes[name],
      matches: () => false,
      querySelector() {
        return this.children.find((c) => c?.id?.startsWith?.(".prog"))
          ?.children[0];
      },
      getContext: () => ({ measureText: (t) => ({ width: t.length * 7 }) }),
      focus() {
        if (!this.hidden) sandbox.document.activeElement = this;
      },
      closest(selector) {
        return selector === "[hidden]" && this.hidden ? this : null;
      },
      async play() {
        await options.play?.(this.srcObject);
      },
    };
  }
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const h = (tag, all, ...children) => {
    const { style: _, ...props } = all || {};
    const localName = tag.split(/[.#]/)[0];
    const node = element(tag, children.flat().filter(Boolean));
    return Object.assign(node, { localName }, props);
  };
  const stream = {
    getAudioTracks: () => [{ onended: null }],
    getTracks: () => [],
  };
  const sandbox = {
    document: {
      getElementById: get,
      querySelector: () => null,
      createElement: (tag) =>
        tag === "video" && options.video ? options.video : element(tag),
    },
    screen: options.screen || { availHeight: 900 },
    getComputedStyle: () => ({ font: "14px sans-serif" }),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance: { now: () => Date.now() },
    ResizeObserver: class {
      observe() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: options.getUserMedia || (async () => stream),
        getDisplayMedia: options.getDisplayMedia || (async () => stream),
      },
    },
    AudioContext: class {
      audioWorklet = { addModule: async () => {} };
      destination = {};
      createMediaStreamSource() {
        return { connect: () => ({ connect: () => ({}) }) };
      }
      async resume() {}
      async close() {}
    },
    AudioWorkletNode: class {
      port = {};
      constructor() {
        processors.push(this);
      }
    },
    Wave: class {
      start() {}
      stop() {}
      set() {}
    },
    loudness: () => 0,
    draw: (name) => element(name),
    drawScreen: (_, video) => video.srcObject.name,
    h,
    btn: (kind, label, onclick) => h("button." + kind, { onclick }, label),
    two: (...buttons) => h(".two", null, ...buttons),
    reason: (error) => error.message,
    sky: {
      send: (name, ...args) => name !== "resize" && sent.push([name, ...args]),
      invoke:
        options.invoke ||
        (async (name) =>
          name === "voice" ? { rate: 24000, capture: false } : {}),
      on: (name, fn) => {
        if (name === "ui") emit = fn;
      },
    },
    tr: (text, values) => translate("en", text, values),
    closeSettings() {},
    openSettings() {
      sandbox.closeSheet();
    },
  };
  const source = fs.readFileSync(path.join(__dirname, "../app/bar.js"), "utf8");
  vm.runInNewContext(source, sandbox, { filename: "bar.js" });
  if (options.settings) {
    sandbox.window = new EventTarget();
    sandbox.document.addEventListener = () => {};
    get("bar").addEventListener = () => {};
    const file = path.join(__dirname, "../app/settings.js");
    vm.runInContext(fs.readFileSync(file, "utf8"), sandbox);
    if (options.choices) {
      const models = path.join(__dirname, "../app/ai.js");
      vm.runInContext(fs.readFileSync(models, "utf8"), sandbox);
      sandbox.choices = options.choices;
      sandbox.tip = sandbox.opens = () => h("span");
      sandbox.round = (_, label, icon, onclick) =>
        h("button", { onclick }, label);
      get("bar").classList.remove = (name) =>
        get("bar").classList.toggle(name, false);
      get("settings").querySelector = (selector) =>
        selector.startsWith("input.find") ? element("heading") : null;
    } else {
      // Opening Settings without drawing its rows is enough for the bar.
      vm.runInContext("go = (next) => (page = next)", sandbox);
    }
  }
  if (options.platform) {
    sandbox.platform = options.platform;
    vm.runInContext("prefs = { platform }", sandbox);
  }
  if (options.prefs) {
    sandbox.saved = options.prefs;
    vm.runInContext("prefs = saved; settled = true", sandbox);
  }
  const text = (node) =>
    typeof node === "string"
      ? node
      : node.textContent + node.children.map(text).join("");
  return {
    get,
    sent,
    processors,
    active: () => sandbox.document.activeElement,
    text: (id) => text(get(id)),
    // The two buttons under a message.
    buttons: () => get("sheet").children.at(-1).children,
    ui: (name, data) => emit(name, data),
    key: (event) => sandbox.document.onkeydown(event),
    submit: () => get("command").onsubmit({ preventDefault() {} }),
    // What a key or an input method puts into the field.
    type(value) {
      get("prompt").value = value;
      get("prompt").oninput();
    },
  };
}

test("one click dismisses a completed reply and leaves the next question usable", async () => {
  const { ui, get, text, sent, submit } = loadBar();
  await ui("end", { kind: "reply", text: "Over budget." });
  const close = get("close-reply");
  assert.equal(close.hidden, false);
  assert.equal(close.getAttribute("aria-label"), "Close");
  assert.equal(get("stop").hidden, true);
  close.onclick();
  assert.equal(get("sheet").hidden, true);
  assert.equal(text("sheet"), "");
  assert.equal(close.hidden, true);
  assert.deepEqual(sent, [["hide"]]);
  await ui("opened");
  get("prompt").value = "What was the total?";
  await submit();
  assert.deepEqual(sent, [["hide"], ["command", "What was the total?"]]);
});

test("reply dismissal never replaces Stop or acts on a newer sheet", async () => {
  const { ui, get, sent } = loadBar();
  const close = get("close-reply");
  await ui("busy", true);
  await ui("answering", "Over");
  assert.equal(close.hidden, true);
  await ui("end", { kind: "reply", text: "Over budget." });
  assert.equal(close.hidden, true);
  assert.equal(get("stop").hidden, false);
  await ui("busy", false);
  assert.equal(close.hidden, false);
  await ui("review", true);
  assert.equal(close.hidden, true);
  assert.equal(get("stop").hidden, false);
  close.onclick();
  assert.deepEqual(sent, []);
});

test("long pages follow the available height even while already open", async () => {
  const screen = Object.assign(new EventTarget(), { availHeight: 1416 });
  const { get, ui } = loadBar({ screen });
  // The renderer smoke test checks how CSS divides this space between the
  // command and each page, including Back before a resize callback.
  const room = () => get("bar").style["--room"];
  assert.equal(room(), "1392px");
  // A window can move before its next page opens, without a change event.
  screen.availHeight = 876;
  await ui("reset");
  assert.equal(room(), "852px");
  get("settings").hidden = false;
  screen.availHeight = 320;
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "296px");
  get("bar").classList.toggle("paged", true);
  screen.availHeight = 260;
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "236px");
  get("bar").classList.toggle("paged", false);
  screen.availHeight = 120;
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "160px");
  screen.availHeight = 1416;
  get("bar").classList.toggle("paged", true);
  screen.dispatchEvent(new Event("change"));
  assert.equal(room(), "1392px");
});

test("workflow review stays editable until the user submits or discards", async () => {
  const { active, get, key, processors, sent, submit, ui } = loadBar();
  const prompt = get("prompt");
  await ui("lesson", { count: 0 });
  assert.match(prompt.placeholder, /Learning · 0\/8/);
  assert.equal(get("stop").hidden, false);
  assert.equal(get("go").hidden, true);
  await submit();
  await ui("listen");
  assert.equal(processors.length, 0);
  prompt.value = "scroll down";
  await submit();
  assert.equal(prompt.value, "");
  await ui("lesson", { count: 1 });
  assert.match(prompt.placeholder, /Learning · 1\/8/);
  const draft = 'save workflow travel ["scroll down 600"]';
  await ui("end", { kind: "reply", text: "Review the steps" });
  await ui("lesson", { editor: 2, draft });
  assert.equal(active(), prompt);
  assert.equal(prompt.value, draft);
  assert.equal(get("go").title, "Send");
  assert.equal(get("stop").hidden, false);
  let prevented = false;
  key({
    key: "Enter",
    target: prompt,
    repeat: true,
    preventDefault: () => (prevented = true),
  });
  assert(prevented);
  assert.deepEqual(sent, [["command", "scroll down"]]);
  prompt.value = "x";
  prompt.oninput();
  await submit();
  assert.deepEqual(sent, [
    ["command", "scroll down"],
    ["command", "x", 2],
  ]);
  await ui("end", { kind: "reply", text: "Check your steps" });
  assert.equal(prompt.value, "x");
  key({ key: "Escape" });
  assert.deepEqual(sent.at(-1), ["stop"]);
  await ui("lesson", null);
  assert.equal(prompt.value, "");
  assert.equal(get("sheet").hidden, true);
  assert.equal(get("stop").hidden, true);
  assert.equal(get("go").title, "Start listening");
  assert.equal(processors.length, 0);
});

for (const [id, name] of [
  ["prompt", "the prompt"],
  ["go", "the Send button"],
])
  test(`holding Enter on ${name} submits once and leaves voice alone`, async (t) => {
    const { get, key, submit, sent, processors, ui } = loadBar();
    t.after(() => ui("reset"));
    const target = get(id);
    const enter = async (repeat) => {
      let prevented = false;
      key({
        target,
        key: "Enter",
        repeat,
        preventDefault: () => (prevented = true),
      });
      if (!prevented) await submit();
    };
    get("prompt").value = "scroll down";
    get("prompt").oninput();
    assert.equal(get("go").title, "Send");
    await enter(false);
    assert.equal(get("go").title, "Start listening");
    await enter(true);
    assert.deepEqual(sent, [["command", "scroll down"]]);
    assert.equal(processors.length, 0);

    // A fresh Enter on the empty prompt starts listening. Holding it
    // should not immediately stop listening again.
    await enter(false);
    await enter(true);
    assert.equal(processors.length, 1);
    assert.deepEqual(sent, [["command", "scroll down"]]);
  });

test("Enter repeat handling leaves composition, editing and Stop alone", () => {
  const { key, get } = loadBar();
  for (const event of [
    { target: get("prompt"), key: "Enter", isComposing: true },
    { target: get("prompt"), key: "ArrowDown" },
    { target: get("stop"), key: "Enter" },
    { target: get("carry"), key: "Enter" },
    { target: get("gear"), key: "Enter" },
  ])
    key({ ...event, repeat: true, preventDefault: assert.fail });
});

test("practice is announced and reachable by Tab without submitting a command", async () => {
  const { ui, get, sent, key, text, active } = loadBar();
  const input = get("prompt");
  const tab = (target, options) => {
    let prevented = false;
    key({
      key: "Tab",
      target,
      preventDefault: () => (prevented = true),
      ...options,
    });
    return prevented;
  };
  get("go").hidden = true; // Continue without voice.
  const gear = get("gear");
  assert.equal(tab(gear), false);
  await ui("practice", {
    title: "Type “Turn on dark mode”",
    text: "This is practice.",
    button: "Skip",
  });
  assert.match(
    text("live"),
    /Turn on dark mode.*This is practice.*Shift\+Tab.*Skip/,
  );
  assert.equal(input.getAttribute("aria-description"), text("live"));
  assert.equal(tab(input), false);
  assert.equal(tab(gear, { altKey: true }), false);
  get("settings").hidden = false;
  assert.equal(tab(gear), false);
  get("settings").hidden = true;
  assert.equal(tab(gear), true);
  assert.equal(tab(input, { shiftKey: true }), true);
  await ui("focus", "last");
  assert.equal(active(), gear);
  get("go").hidden = false;
  assert.equal(tab(gear), false);
  assert.equal(tab(get("go")), true);
  assert.deepEqual(sent, [
    ["next", "practice"],
    ["next", "practice:last"],
    ["next", "practice"],
  ]);
  await ui("practice", null);
  assert.equal(tab(get("go")), false);
  assert.equal(input.getAttribute("aria-description"), undefined);
  assert.equal(text("live"), "");
});

test("Tab leaves Stop and the keyboard alone during a voice request", async () => {
  const { ui, get, key, active, sent, submit } = loadBar();
  await ui("practice", {
    title: "Try a request",
    text: "Sample",
    button: "Skip",
  });
  await submit();
  const stop = get("stop");
  stop.focus();
  for (const target of [stop, get("go"), get("prompt")])
    key({
      key: "Tab",
      target,
      shiftKey: target === get("prompt"),
      preventDefault: assert.fail,
    });
  assert.equal(active(), stop);
  assert.equal(stop.hidden, false);
  assert.deepEqual(sent, []);
  await ui("reset");
});

test("leaving an update notice settles just that check, once", async () => {
  const { ui, sent, key, buttons, submit, get } = loadBar();
  const notice = (id) =>
    ui("end", {
      kind: "notice",
      notice: {
        title: "New version",
        text: "Download?",
        updateRequest: id,
        left: { label: "Later", act: "dismiss" },
        right: { label: "Download", act: "update" },
      },
    });
  await notice(1);
  await ui("open", "main");
  await ui("open", "main");
  assert.deepEqual(sent.splice(0), [["next", "dismiss", 1]]);
  await notice(2);
  await notice(3);
  buttons()[1].onclick();
  assert.deepEqual(sent.splice(0), [
    ["next", "dismiss", 2],
    ["next", "update", 3],
  ]);
  await notice(4);
  key({ key: "Escape", preventDefault() {} });
  await notice(5);
  get("prompt").value = "sample";
  await submit();
  assert.deepEqual(sent, [
    ["next", "dismiss", 4],
    ["next", "dismiss", 5],
    ["command", "sample"],
  ]);
});

test("spoken words show in the bar and never land in the typed draft", async () => {
  const { get, sent, ui, submit } = loadBar();
  await submit();
  assert.equal(get("wave").hidden, false);
  assert.equal(get("stop").hidden, false);
  await ui("partial", "open calculator");
  assert.equal(get("words").textContent, "open calculator");
  assert.equal(get("prompt").value, "");
  await submit();
  assert.deepEqual(sent, [["stop"]]);
  await ui("reset");
  assert.equal(get("words").hidden, true);
  assert.equal(get("prompt").hidden, false);
});

test("a typed draft survives a voice session and submits as typed", async () => {
  const { get, sent, ui, submit } = loadBar();
  await submit();
  get("prompt").value = "my draft";
  await ui("partial", "click save");
  assert.equal(get("words").textContent, "click save");
  // A preview can turn out to be nothing.
  await ui("partial", "");
  assert.equal(get("words").hidden, true);
  await ui("reset");
  assert.equal(get("prompt").value, "my draft");
  await submit();
  assert.deepEqual(sent, [["command", "my draft"]]);
  assert.equal(get("prompt").value, "");
});

test("the bar waits while a question is open, whatever else arrives", async () => {
  const { get, ui, sent } = loadBar();
  await ui("busy", true);
  await ui("status", "Clicking");
  await ui("review", true);
  await ui("status", "Typing");
  assert.equal(get("words").textContent, "Waiting for you");
  assert.equal(get("stop").hidden, false);
  await ui("review", false);
  await ui("status", "Typing");
  assert.equal(get("words").textContent, "Typing");
  await ui("busy", false);
  assert.equal(get("prompt").hidden, false);
  // Nothing the bar can send answers the question.
  assert.deepEqual(sent, []);
});

test("a message names its way out and the bar only reports which button it was", async () => {
  const { get, ui, sent, buttons, text } = loadBar();
  await ui("end", {
    kind: "notice",
    notice: {
      title: "Not sent",
      text: "Everything is still as it was.",
      left: { label: "Discard", act: "dismiss" },
      right: { label: "Try again", act: "carry" },
    },
  });
  assert.equal(get("sheet").hidden, false);
  assert.match(text("sheet"), /Not sent.*DiscardTry again/);
  buttons()[1].onclick();
  assert.equal(get("sheet").hidden, true);
  assert.deepEqual(sent, [["next", "carry"]]);
});

test("a reply is shown as text, with only bold, lists and web addresses formatted", async () => {
  const { get, ui } = loadBar();
  await ui("end", {
    kind: "reply",
    text: "**Over** by 142\n- <img src=x onerror=alert(1)>\n- https://example.com/a.\nhttp://example.com",
  });
  const [reply] = get("sheet").children;
  const [first, list, last] = reply.children;
  assert.equal(first.children[0].localName, "b");
  assert.equal(list.localName, "ul");
  assert.deepEqual(
    [...list.children[0].children],
    ["<img src=x onerror=alert(1)>"],
  );
  assert.equal(list.children[1].children[0].localName, "a");
  assert.equal(list.children[1].children[1], ".");
  assert.deepEqual([...last.children], ["http://example.com"]);
});

test("reply links keep parentheses in the address and leave surrounding punctuation alone", async () => {
  const article = "https://example.com/wiki/Python_(programming_language)";
  const file = "https://example.com/report_(part_(2)).pdf";
  const plain = "https://example.com/notes";
  const opened = [];
  const { get, ui, text } = loadBar({
    invoke: async (...args) => opened.push(args),
  });
  const line = `See ${article}, [report](${file}) and (${plain}).`;
  await ui("end", { kind: "reply", text: line });
  const links = get("sheet").firstChild.firstChild.children.filter(
    (node) => node.localName === "a",
  );
  assert.equal(text("sheet"), line);
  const addresses = [article, file, plain];
  assert.deepEqual(
    links.map((link) => link.firstChild),
    addresses,
  );
  for (const link of links) link.onclick();
  assert.deepEqual(
    opened,
    addresses.map((url) => ["openLink", url]),
  );
});

test("steps in a reply keep their numbers across blank lines and bullets", async () => {
  const { get, ui } = loadBar();
  for (const [text, expected] of [
    ["1. Open\n\n2. Choose\n\n3. Save", ["ol 1", "ol 2", "ol 3"]],
    ["1. Open\n   - Dock\n2. Choose\n3. Save", ["ol 1", "ul", "ol 2"]],
    ["24. Dezember ist ein Donnerstag.", ["ol 24"]],
    ["2026. That was the year.", ["p"]],
  ]) {
    await ui("end", { kind: "reply", text });
    const [reply] = get("sheet").children;
    assert.deepEqual(
      [...reply.children].map(({ localName, start }) =>
        [localName, start].filter(Boolean).join(" "),
      ),
      expected,
    );
  }
});

test("a screen reader hears a reply without its marks, and its name", async () => {
  const { get, ui, text } = loadBar();
  await ui("end", {
    kind: "reply",
    text: "## Today\n\n**Three** things are open, 2 ** 3 and #4.\n\n1. First\n2. **Second**",
  });
  assert.equal(
    text("live"),
    "Today\n\nThree things are open, 2 ** 3 and #4.\n\n1. First\n2. Second",
  );
  const [reply] = get("sheet").children;
  assert.equal(reply.role, "region");
  assert.equal(reply["aria-label"], "Answer");
});

test("download progress doesn't cover a reply or come back after it is closed", async () => {
  const { get, ui, text } = loadBar();
  const update = (percent) =>
    ui("update", { title: "Getting Opensky 0.10", text: "", percent });
  await update(0);
  await update(40);
  assert.equal(get("sheet").querySelector(".prog i").style.width, "40%");
  await ui("end", { kind: "reply", text: "Here it is" });
  await update(80);
  assert.equal(text("sheet"), "Here it is");
});

test("voice stops if a microphone opens but never delivers audio", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const permission = Promise.withResolvers();
  const requested = Promise.withResolvers();
  let stopped = 0;
  const track = { stop: () => stopped++ };
  const { submit, sent, ui, get } = loadBar({
    getUserMedia: () => {
      requested.resolve();
      return permission.promise;
    },
  });
  const opening = submit();
  await requested.promise;
  t.mock.timers.tick(10000);
  assert.equal(get("stop").hidden, false);
  assert.deepEqual(sent, []);
  permission.resolve({
    getTracks: () => [track],
    getAudioTracks: () => [track],
  });
  await opening;
  t.mock.timers.tick(5000);
  assert.deepEqual(sent, [["stop", "microphone"]]);
  await ui("reset");
  assert.equal(stopped, 1);
});

test("silent PCM keeps voice active until the audio stream stalls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui } = loadBar({
    invoke: async () => ({ rate: 16000, capture: false }),
  });
  await submit();
  const data = new ArrayBuffer(640);
  t.mock.timers.tick(4000);
  processors[0].port.onmessage({ data });
  t.mock.timers.tick(4999);
  assert.deepEqual(sent, [["audio", data]]);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
  await ui("reset");
  t.mock.timers.tick(10000);
  assert.equal(sent.length, 2);
});

test("only the current worklet can report audio or stop a restarted session", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui } = loadBar();
  await submit();
  t.mock.timers.tick(3000);
  await ui("reset");
  await submit();
  const data = new ArrayBuffer(960);
  processors[0].onprocessorerror?.();
  processors[0].port.onmessage({ data });
  t.mock.timers.tick(2000);
  processors[1].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data]]);
  processors[1].onprocessorerror?.();
  processors[1].port.onmessage({ data });
  await ui("reset");
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
});

test("voice reports a lost track or mismatched PCM without forwarding it", async () => {
  for (const reason of ["ended", "wrongRate"]) {
    const track = { stop() {} };
    const { submit, processors, sent, ui } = loadBar({
      getUserMedia: async () => ({
        getTracks: () => [track],
        getAudioTracks: () => [track],
      }),
    });
    await submit();
    if (reason === "ended") track.onended();
    else processors[0].port.onmessage({ data: new ArrayBuffer(640) });
    await ui("reset");
    assert.deepEqual(sent, [["stop", "microphone"]]);
  }
});

test("only the current voice startup error reaches the bar after reset", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [next, shown] of [
    ["none", true],
    ["retry", false],
    ["typed", false],
    ["working", false],
  ]) {
    let starts = 0;
    const { get, sent, submit, ui } = loadBar({
      invoke: async (name) => {
        if (name !== "voice") return {};
        if (++starts === 1) throw Error("Failed to start");
        return { rate: 24000, capture: false };
      },
    });
    await submit();
    assert.deepEqual(sent, [["stop"]]);
    await ui("reset");
    if (next === "retry") await submit();
    if (next === "typed") {
      get("prompt").value = "List workflows";
      await submit();
    }
    if (next === "working") await ui("status", "Thinking");
    t.mock.timers.tick(60);
    assert.equal(get("sheet").dataset.kind === "notice", shown, next);
    await ui("reset");
  }
});

test("a microphone that can't be used gets words that help, once on opening", async () => {
  let refused = true;
  const track = { stop() {}, readyState: "live" };
  const { get, sent, submit, ui } = loadBar({
    prefs: {
      onboarded: true,
      configured: true,
      autoListen: true,
      permissions: { mic: "test" },
    },
    getUserMedia: async () => {
      if (refused)
        throw new DOMException("Requested device not found", "NotFoundError");
      return { getTracks: () => [track], getAudioTracks: () => [track] };
    },
  });
  const opened = async () => {
    sent.length = 0;
    await ui("opened");
    await new Promise(setImmediate);
    const stopped = sent.filter(([name]) => name === "stop");
    await ui("reset");
    // The browser's own words never show.
    assert.equal(get("sheet").hidden, true);
    return stopped;
  };
  // The main process knows what to say about "microphone".
  assert.deepEqual(await opened(), [["stop", "microphone"]]);
  assert.deepEqual(await opened(), [["stop"]]);
  // Somebody who asks to speak hears about it every time.
  sent.length = 0;
  await submit();
  assert.deepEqual(sent, [["stop", "microphone"]]);
  await ui("reset");
  // After it worked, a new problem is news again.
  refused = false;
  assert.deepEqual(await opened(), []);
  refused = true;
  assert.deepEqual(await opened(), [["stop", "microphone"]]);
});

test("the bar keeps setup's trial number with the microphone request", async () => {
  const requests = [];
  const { ui } = loadBar({
    invoke: async (name, ...args) => {
      if (name === "voice") requests.push(args);
    },
  });
  await ui("listen", 42);
  assert.deepEqual(requests, [[false, 42]]);
});

for (const phase of ["connecting", "listening"])
  test("releasing the display keeps voice " + phase, async (t) => {
    const connecting = Promise.withResolvers();
    const track = { stop: t.mock.fn() };
    const screen = { stop: t.mock.fn() };
    const { sent, ui, submit, processors } = loadBar({
      invoke: (name) =>
        name === "voice" ? connecting.promise : Promise.resolve({}),
      getUserMedia: async () => ({
        getAudioTracks: () => [track],
        getTracks: () => [track],
      }),
      getDisplayMedia: async () => ({
        getVideoTracks: () => [screen],
        getTracks: () => [screen],
      }),
    });
    t.after(() => ui("reset"));
    const start = submit();
    if (phase === "connecting") await ui("release");
    connecting.resolve({ rate: 24000, capture: true });
    await start;
    if (phase === "listening") await ui("release");
    assert.equal(processors.length, 1);
    assert.equal(track.stop.mock.callCount(), 0);
    assert.equal(screen.stop.mock.callCount(), phase === "listening" ? 1 : 0);
    const data = new ArrayBuffer(960);
    processors[0].port.onmessage({ data });
    track.onended();
    assert.deepEqual(sent, [
      ["audio", data],
      ["stop", "microphone"],
    ]);
    assert.equal(track.stop.mock.callCount(), 1);
    assert.equal(screen.stop.mock.callCount(), 1);
  });

function screenStream(name) {
  const track = {
    stops: 0,
    stop() {
      this.stops++;
    },
  };
  return {
    name,
    track,
    getTracks: () => [track],
    getVideoTracks: () => [track],
  };
}

// A new JPEG can still contain an earlier video presentation.
async function movingMonitor(t, { surface = "monitor", advance = 20 } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const stream = screenStream("scroll");
  Object.assign(stream.track, {
    readyState: "live",
    getSettings: () => ({ displaySurface: surface }),
  });
  let count = 1,
    callback;
  const video = {
    async play() {},
    getVideoPlaybackQuality: () => ({ totalVideoFrames: count }),
    requestVideoFrameCallback(fn) {
      callback = fn;
      return 1;
    },
    cancelVideoFrameCallback() {
      callback = null;
    },
  };
  const { ui, sent } = loadBar({
    video,
    platform: "win32",
    getDisplayMedia: async () => stream,
  });
  const frame = (id, arg = "request") =>
    ui("media", { id, kind: "frame", arg });
  await frame(1, "listening");
  t.mock.timers.tick(1000);
  count += advance;
  await frame(2, "listening");
  assert.deepEqual(sent.splice(0), [
    ["result", 1, "scroll"],
    ["result", 2, "scroll"],
  ]);
  return {
    frame,
    ui,
    sent,
    stream,
    video,
    get callback() {
      return callback;
    },
  };
}

test("the first Live request after a scroll can see a badge behind a queued frame", async (t) => {
  const monitor = await movingMonitor(t);
  const { frame, ui, sent, stream } = monitor;
  await ui("cancel"); // Speech onset keeps the live share.
  const read = frame(3);
  await new Promise(setImmediate);
  assert.deepEqual(sent, []);
  monitor.callback(); // The first presentation still shows the scroll.
  assert.deepEqual(sent, []);
  stream.name = "badge";
  monitor.callback();
  await read;
  assert.deepEqual(sent.pop(), ["result", 3, "badge"]);
  assert.equal(monitor.callback, null);
  await frame(4);
  assert.deepEqual(sent.pop(), ["result", 4, "badge"]);
});

test("a retired video callback cannot block a post-scroll reply", async (t) => {
  const monitor = await movingMonitor(t);
  monitor.video.cancelVideoFrameCallback = () => {
    throw Error("Callback already gone");
  };
  const read = monitor.frame(3);
  await new Promise(setImmediate);
  t.mock.timers.tick(120);
  await read;
  assert.deepEqual(monitor.sent, [["result", 3, "scroll"]]);
  monitor.callback();
  assert.equal(monitor.sent.length, 1);
});

test("a window-only request rejects a monitor before joining a post-scroll wait", async (t) => {
  const monitor = await movingMonitor(t);
  const pending = monitor.frame(3);
  await new Promise(setImmediate);
  const late = monitor.callback;
  assert.equal(typeof late, "function");
  const restricted = monitor.ui("media", {
    id: 4,
    kind: "frame",
    arg: "request",
    windowOnly: true,
  });
  await new Promise(setImmediate);
  assert.equal(monitor.callback, null);
  late();
  await Promise.all([pending, restricted]);
  assert.equal(monitor.stream.track.stops, 1);
  assert.equal(monitor.sent.length, 2);
  const [old, current] = monitor.sent.sort((a, b) => a[1] - b[1]);
  assert.deepEqual(old, ["result", 3, null, "Cancelled"]);
  assert.deepEqual(current.slice(0, 3), ["result", 4, null]);
  assert.match(current[3], /use this window/);
});

test("a still monitor with no more presentations draws at 120 ms", async (t) => {
  const monitor = await movingMonitor(t);
  const { frame, sent, stream } = monitor;
  const read = frame(3);
  await new Promise(setImmediate);
  t.mock.timers.tick(119);
  assert.deepEqual(sent, []);
  stream.name = "settled";
  t.mock.timers.tick(1);
  await read;
  assert.deepEqual(sent, [["result", 3, "settled"]]);
  assert.equal(monitor.callback, null);
});

for (const action of ["cancel", "release", "reset", "replace", "mute"]) {
  test(action + " prevents delivery during a post-scroll wait", async (t) => {
    const monitor = await movingMonitor(t);
    const { frame, ui, sent, stream } = monitor;
    const reads = [frame(3), frame(4)];
    await new Promise(setImmediate);
    const late = monitor.callback;
    if (action === "replace")
      stream.getVideoTracks = () => [{ ...stream.track }];
    else if (action === "mute") stream.track.muted = true;
    else await ui(action);
    t.mock.timers.tick(120);
    await Promise.all(reads);
    late();
    assert.deepEqual(
      sent,
      [3, 4].map((id) => ["result", id, null, "Cancelled"]),
    );
    assert.equal(monitor.callback, null);
  });
}

for (const [label, options, prepare] of [
  ["quiet capture", { advance: 1 }],
  ["window capture", { surface: "window" }],
  ["expired hint", {}, (h, t) => t.mock.timers.tick(1501)],
  [
    "missing callbacks",
    {},
    (h) => {
      h.video.requestVideoFrameCallback = undefined;
    },
  ],
  ["ordinary capture", {}, (h) => h.frame(3, "ordinary")],
]) {
  test(label + " does not wait for a presentation", async (t) => {
    const h = await movingMonitor(t, options);
    await prepare?.(h, t);
    await h.frame(4);
    assert.deepEqual(h.sent.pop(), ["result", 4, "scroll"]);
    assert.equal(h.callback, undefined);
  });
}

test("a new frame never waits for a cancelled screen open", async () => {
  for (const reject of [true, false]) {
    const pending = Promise.withResolvers();
    const late = screenStream("late");
    const next = screenStream("next");
    let calls = 0;
    const { ui, sent } = loadBar({
      getDisplayMedia: async () => (++calls === 1 ? pending.promise : next),
    });
    const first = ui("media", { id: 1, kind: "frame" });
    await ui("cancel");
    const second = ui("media", { id: 2, kind: "frame" });
    assert.equal(calls, 2);
    await second;
    if (reject) pending.reject(Error("Failed to open"));
    else pending.resolve(late);
    await first;
    assert.equal(late.track.stops, reject ? 0 : 1);
    await ui("cancel");
    await ui("media", { id: 3, kind: "frame" });
    assert.equal(calls, 2);
    assert.deepEqual(sent, [
      ["result", 2, "next"],
      ["result", 1, null, "Cancelled"],
      ["result", 3, "next"],
    ]);
    assert.equal(next.track.stops, 0);
    await ui("reset");
    assert.equal(next.track.stops, 1);
  }
});

// Chromium keeps to a limit by dropping frames, even the last one before the
// screen goes still. The picture then showed the bar and the old window until
// something else moved, such as a blinking cursor.
test("the screen is shared without a frame limit, so its last change always arrives", async () => {
  let asked;
  const { ui } = loadBar({
    async getDisplayMedia(options) {
      asked = options;
      return screenStream("screen");
    },
  });
  await ui("media", { id: 1, kind: "frame" });
  assert.equal(asked.video, true);
  assert.equal(asked.audio, false);
});

test("Stop releases a late screen stream shared by two pending frames", async () => {
  const pending = Promise.withResolvers();
  const late = screenStream("late");
  let calls = 0;
  const { ui, sent } = loadBar({
    getDisplayMedia() {
      calls++;
      return pending.promise;
    },
  });
  const first = ui("media", { id: 1, kind: "frame" });
  const second = ui("media", { id: 2, kind: "frame" });
  await ui("reset");
  pending.resolve(late);
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  assert.equal(late.track.stops, 1);
  assert.deepEqual(sent, [
    ["result", 1, null, "Cancelled"],
    ["result", 2, null, "Cancelled"],
  ]);
});

test("late playback cannot use or close a replacement screen", async () => {
  for (const event of ["cancel", "release", "reset"]) {
    const playing = Promise.withResolvers();
    const started = Promise.withResolvers();
    const old = screenStream("old");
    const next = screenStream("next");
    let calls = 0;
    const { ui, sent } = loadBar({
      getDisplayMedia: async () => (++calls === 1 ? old : next),
      play(screen) {
        if (screen === old) {
          started.resolve();
          return playing.promise;
        }
      },
    });
    const first = ui("media", { id: 1, kind: "frame" });
    await started.promise;
    await ui(event);
    assert.equal(old.track.stops, 1);
    await ui("media", { id: 2, kind: "frame" });
    if (event === "release") playing.reject(Error("Playback failed"));
    else playing.resolve();
    await first;
    old.track.onended();
    await ui("media", { id: 3, kind: "frame" });
    assert.equal(calls, 2);
    assert.deepEqual(sent[0], ["result", 2, "next"]);
    assert.equal(sent[1][2], null);
    assert.deepEqual(sent[2], ["result", 3, "next"]);
    assert.equal(next.track.stops, 0);
    await ui("reset");
    assert.equal(next.track.stops, 1);
  }
});

test("a Windows capture failure suggests a setting without retrying or showing driver details", async () => {
  const guidance =
    "Opensky couldn’t see the screen. Check screen capture in Windows Settings.";
  const generic = "Opensky couldn’t see the screen.";
  for (const [platform, name, message] of [
    ["win32", "NotReadableError", guidance],
    ["win32", "NotAllowedError", generic],
    ["darwin", "NotReadableError", generic],
    ["linux", "NotReadableError", generic],
  ]) {
    let opens = 0;
    const { ui, sent } = loadBar({
      platform,
      async getDisplayMedia() {
        opens++;
        throw new DOMException("Private driver details", name);
      },
    });
    await ui("media", { id: 1, kind: "frame" });
    assert.equal(opens, 1);
    assert.deepEqual(sent, [["result", 1, null, message]]);
  }
  for (const locale of ["ko", "zh-Hans", "zh-Hant"])
    assert.notEqual(translate(locale, guidance), guidance);
});

test("failed opens and playback release their own tracks before a retry", async () => {
  const failed = screenStream("failed");
  const next = screenStream("next");
  let calls = 0;
  const { ui, sent } = loadBar({
    async getDisplayMedia() {
      if (++calls === 1) throw Error("Could not start video source");
      return calls === 2 ? failed : next;
    },
    play(screen) {
      if (screen === failed) throw Error("Playback failed");
    },
  });
  await ui("media", { id: 1, kind: "frame" });
  await ui("media", { id: 2, kind: "frame" });
  assert.equal(failed.track.stops, 1);
  await ui("media", { id: 3, kind: "frame" });
  assert.deepEqual(sent, [
    ["result", 1, null, "Opensky couldn’t see the screen."],
    ["result", 2, null, "Playback failed"],
    ["result", 3, "next"],
  ]);
  await ui("reset");
  assert.equal(next.track.stops, 1);
  assert.equal(failed.track.stops, 1);
});

test("a cancelled screen open during voice startup leaves the microphone on", async (t) => {
  const opening = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const next = screenStream("next");
  let calls = 0;
  const { ui, submit, processors, sent } = loadBar({
    invoke: async () => ({ rate: 24000, capture: true }),
    async getDisplayMedia() {
      opening.resolve();
      return ++calls === 1 ? pending.promise : next;
    },
  });
  t.after(() => ui("reset"));
  const start = submit();
  await opening.promise;
  await ui("cancel");
  const second = ui("media", { id: 2, kind: "frame" });
  pending.reject(Error("Cancelled"));
  await Promise.all([start, second]);
  const data = new ArrayBuffer(960);
  processors[0].port.onmessage({ data });
  assert.deepEqual(sent, [
    ["result", 2, "next"],
    ["audio", data],
  ]);
});

test("voice keeps listening when Windows refuses live video of the screen", async (t) => {
  const { submit, sent, ui, processors } = loadBar({
    platform: "win32",
    invoke: async () => ({ rate: 24000, capture: true }),
    async getDisplayMedia() {
      throw Object.assign(Error("no source"), { name: "NotReadableError" });
    },
  });
  t.after(() => ui("reset"));
  await submit();
  const data = new ArrayBuffer(960);
  processors[0].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data]]);
  // The first request that needs the screen hears about it.
  await ui("media", { id: 1, kind: "frame" });
  assert.match(sent[1][3], /Check screen capture in Windows Settings/);
});

test("voice startup still stops when its current screen fails to play", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const failed = screenStream("failed");
  const { submit, sent, ui } = loadBar({
    invoke: async () => ({ rate: 24000, capture: true }),
    getDisplayMedia: async () => failed,
    play() {
      throw Error("Playback failed");
    },
  });
  await submit();
  assert.deepEqual(sent, [["stop"]]);
  assert.equal(failed.track.stops, 1);
  await ui("reset");
  assert.equal(failed.track.stops, 1);
});

test("a second press while voice connects opens no extra microphone", async () => {
  const connecting = Promise.withResolvers();
  let opened = 0;
  let stopped = 0;
  const { sent, ui, submit } = loadBar({
    invoke: (name) =>
      name === "voice" ? connecting.promise : Promise.resolve({}),
    getUserMedia: async () => {
      opened++;
      const track = { stop: () => stopped++ };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  });
  const first = submit();
  const second = submit();
  connecting.resolve({ rate: 24000, capture: false });
  await Promise.all([first, second]);
  assert.equal(opened, 1);
  assert.deepEqual(sent, []);
  await ui("reset");
  assert.equal(stopped, 1);
});

for (const next of ["close", "instructions", "stay"])
  test(
    "a model check respects where you went in Settings: " + next,
    async () => {
      const check = Promise.withResolvers();
      const prefs = { provider: "custom", model: "one", preferences: "" };
      const { get, ui } = loadBar({
        prefs,
        settings: true,
        choices: (label, rows, current, change) => ({ current, change }),
        invoke: (name) => {
          if (name === "models") return Promise.resolve([{ id: "two" }]);
          if (name === "connect") return check.promise;
          return new Promise(() => {});
        },
      });
      await ui("open", "models");
      const settings = get("settings");
      const [header, , list] = settings.children;
      const saving = list.firstChild.change("two");
      if (next === "close") header.children.at(-1).onclick();
      if (next === "instructions") {
        await ui("open", "instructions");
        settings.children[1].value = "Use metric units";
      }
      check.resolve({ ...prefs, model: "two" });
      await saving;
      if (next === "close") {
        assert.equal(settings.hidden, true);
        assert.equal(get("bar").classList.contains("paged"), false);
      } else if (next === "instructions") {
        assert.equal(settings.children[1].value, "Use metric units");
      } else {
        assert.equal(
          settings.children.find((row) => row.change)?.current,
          "custom two",
        );
      }
    },
  );

test("opening Settings ends the microphone and screen sharing", async (t) => {
  const track = { stop: t.mock.fn() };
  const screen = { stop: t.mock.fn() };
  const { sent, ui, get, submit } = loadBar({
    settings: true,
    invoke: async (name) =>
      name === "voice" ? { rate: 24000, capture: true } : new Promise(() => {}),
    getUserMedia: async () => ({
      getAudioTracks: () => [track],
      getTracks: () => [track],
    }),
    getDisplayMedia: async () => ({
      getVideoTracks: () => [screen],
      getTracks: () => [screen],
    }),
  });
  t.after(() => ui("reset"));
  // Without a microphone in use, there's nothing to stop.
  get("gear").onclick();
  assert.equal(get("settings").hidden, false);
  assert.deepEqual(sent, []);
  get("settings").hidden = true;
  await submit();
  await ui("end", { kind: "missed", text: "Didn’t catch that" });
  assert.equal(get("gear").hidden, false);
  get("gear").onclick();
  assert.equal(get("settings").hidden, false);
  assert.deepEqual(sent, [["stop"]]);
  assert.equal(track.stop.mock.callCount(), 1);
  assert.equal(screen.stop.mock.callCount(), 1);
});

test("opening Settings while voice connects never opens the microphone", async () => {
  const connecting = Promise.withResolvers();
  let microphones = 0;
  const { sent, get, submit } = loadBar({
    settings: true,
    invoke: (name) =>
      name === "voice" ? connecting.promise : new Promise(() => {}),
    getUserMedia: async () => {
      microphones++;
      throw Error("Opened behind Settings");
    },
  });
  const start = submit();
  get("gear").onclick();
  connecting.resolve({ rate: 24000, capture: true });
  await start;
  assert.equal(microphones, 0);
  assert.equal(get("settings").hidden, false);
  assert.equal(get("wave").hidden, true);
  assert.deepEqual(sent, [["stop"]]);
});

test("Carry on with no transcript resumes the same live microphone", async (t) => {
  const track = { stop: t.mock.fn() };
  const start = t.mock.fn(async () => ({ rate: 24000, capture: false }));
  const { submit, ui, get, sent, processors } = loadBar({
    invoke: start,
    getUserMedia: async () => ({
      getAudioTracks: () => [track],
      getTracks: () => [track],
    }),
  });
  t.after(() => ui("reset"));
  await submit();
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.equal(get("carry").hidden, false);
  get("carry").onclick();
  assert.deepEqual(sent.splice(0), [["next", "carry"]]);
  // With no words to replay the main process asks the bar to listen.
  await ui("listen");
  assert.equal(get("carry").hidden, true);
  assert.equal(get("wave").hidden, false);
  assert.equal(get("stop").hidden, false);
  assert.equal(get("live").textContent, "Listening");
  await ui("partial", "scroll");
  await ui("listen");
  assert.equal(get("words").textContent, "scroll");
  assert.equal(start.mock.callCount(), 1);
  assert.equal(processors.length, 1);
  assert.equal(track.stop.mock.callCount(), 0);
  const data = new ArrayBuffer(960);
  processors[0].port.onmessage({ data });
  get("stop").onclick();
  await ui("reset");
  processors[0].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data], ["stop"]]);
  assert.equal(track.stop.mock.callCount(), 1);
});

test("a message stays open while listening goes on, and a named button is pressed", async (t) => {
  const asked = [];
  const { ui, get, sent, text, type, key } = loadBar({
    invoke: async (name, ...args) => {
      if (name === "voice") asked.push(args[0]);
      return { rate: 24000, capture: false };
    },
  });
  t.after(() => ui("reset"));
  const paused = {
    title: "Paused",
    text: "The target changed. Ask again.",
    left: { label: "Stop", act: "dismiss" },
    right: { label: "Carry on", act: "carry" },
  };
  await ui("end", { kind: "notice", notice: paused });
  await ui("again");
  await new Promise(setImmediate);
  assert.deepEqual(asked, ["again"]);
  assert.equal(get("sheet").hidden, false);
  assert.match(text("sheet"), /The target changed/);
  assert.equal(get("wave").hidden, false);
  assert.equal(get("stop").hidden, false);
  // A screen reader hears the message, not that listening goes on.
  assert.equal(
    get("live").textContent,
    "Paused. The target changed. Ask again.",
  );
  await ui("partial", "carry on");
  assert.equal(get("sheet").hidden, false);
  await ui("press", 1);
  assert.deepEqual(sent.splice(0), [["next", "carry"]]);
  assert.equal(get("sheet").hidden, true);
  // A message that comes while the microphone is on doesn't hide that.
  await ui("end", { kind: "notice", notice: paused });
  assert.equal(get("wave").hidden, false);
  key({ key: "Enter", target: get("prompt"), preventDefault() {} });
  assert.deepEqual(sent.splice(0), [["next", "carry"]]);
  // Without a message, there is nothing to press.
  await ui("press", 0);
  assert.deepEqual(sent, []);
  // Somebody who types needs no microphone.
  await ui("reset");
  await ui("end", { kind: "notice", notice: paused });
  type("Try the other one");
  await ui("again");
  assert.deepEqual(asked, ["again"]);
});

test("the bar takes a new request after someone took over", async () => {
  const pause = async () => {
    const bar = loadBar();
    await bar.ui("end", { kind: "paused", text: "Paused. You took over." });
    assert.equal(bar.get("carry").hidden, false);
    assert.equal(bar.get("bar").classList.contains("unseen"), true);
    return bar;
  };
  // Opening it again.
  const opened = await pause();
  await opened.ui("opened");
  assert.equal(opened.get("carry").hidden, true);
  assert.equal(opened.get("bar").classList.contains("unseen"), false);
  // Typing. The first letter counts, and nothing has to be stopped.
  const typed = await pause();
  typed.key({ key: "h", target: {}, preventDefault() {} });
  assert.equal(typed.get("bar").classList.contains("unseen"), false);
  assert.equal(typed.get("prompt").value, "h");
  assert.deepEqual(typed.sent, []);
  // With the microphone still on, typing turns it off, as it does while
  // Opensky listens.
  const heard = loadBar();
  await heard.submit();
  await heard.ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.equal(heard.get("carry").hidden, false);
  heard.sent.length = 0;
  heard.key({ key: "h", target: {}, preventDefault() {} });
  assert.equal(heard.get("prompt").value, "h");
  assert.deepEqual(heard.sent, [["stop"]]);
});

// An input method such as Korean only works in a field that has the keyboard.
// Without one, the first key arrives as a Latin letter.
test("the field has the keyboard before the first key, also while it can't be seen", async (t) => {
  const { get, ui, sent, submit, type, active } = loadBar();
  t.after(() => ui("reset"));
  const field = get("prompt");
  const ready = () => ({
    keyboard: !field.hidden && active() === field,
    seen: !get("bar").classList.contains("unseen"),
  });
  // Pressing the microphone hides it, and with it the keyboard's place.
  get("go").focus();
  await submit();
  assert.equal(get("go").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: false });
  sent.length = 0;
  type("ㅇ");
  assert.equal(get("wave").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  assert.equal(field.value, "ㅇ");
  assert.deepEqual(sent, [["stop"], ["warm"]]);
  type("안");
  assert.deepEqual(sent, [["stop"], ["warm"], ["warm"]]);

  // Words that were heard are a request. A key can't change them.
  field.value = "";
  await submit();
  await ui("partial", "open");
  assert.equal(field.hidden, true);
  await ui("reset");

  // After a pause it's the same, and there's nothing to stop.
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.deepEqual(ready(), { keyboard: true, seen: false });
  sent.length = 0;
  type("に");
  assert.equal(get("carry").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  assert.deepEqual(sent, [["warm"]]);

  // When the work is over, the next request can be typed right away, also
  // while the bar still says so.
  field.value = "";
  await ui("status", "Working…");
  await ui("end", { kind: "done", text: "Done" });
  assert.deepEqual(ready(), { keyboard: true, seen: false });
  sent.length = 0;
  type("n");
  assert.equal(get("mark").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  assert.deepEqual(sent, [["warm"]]);
  field.value = "";
  await ui("status", "Working…");
  assert.equal(field.hidden, true);
  get("stop").focus();
  await ui("end", {
    kind: "notice",
    notice: { title: "Paused", text: "", right: { label: "OK", act: "" } },
  });
  assert.equal(get("stop").hidden, true);
  assert.deepEqual(ready(), { keyboard: true, seen: true });
  // Later it only gets the keyboard from a click or a key.
  get("gear").focus();
  await ui("busy", false);
  assert.equal(active(), get("gear"));
});

test("the field doesn't take the keyboard from a button or submit while it can't be seen", async (t) => {
  const { get, ui, sent, submit, key, active } = loadBar();
  t.after(() => ui("reset"));
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  get("carry").focus();
  await ui("busy", false);
  assert.equal(active(), get("carry"));
  // Someone who just spoke and presses Enter doesn't lose their words.
  await ui("reset");
  await submit();
  sent.length = 0;
  const preventDefault = t.mock.fn();
  key({ target: get("prompt"), key: "Enter", preventDefault });
  assert.equal(preventDefault.mock.callCount(), 1);
  // Settings can open from the menu meanwhile. What someone writes there, such
  // as a key, stays there.
  get("settings").hidden = false;
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  assert.equal(get("prompt").hidden, true);
  key({ target: {}, key: "s", preventDefault: assert.fail });
  assert.equal(get("prompt").value, "");
  get("settings").hidden = true;
  await ui("end", { kind: "paused", text: "Paused. You took over." });
  // A letter goes into the field by itself.
  key({ target: get("prompt"), key: "h", preventDefault: assert.fail });
  assert.equal(get("prompt").value, "");
  assert.deepEqual(sent, []);
});

// With Ctrl+Space, that's two keys to go on after any pause.
test("Enter in the empty bar carries on after a pause", async (t) => {
  const bar = loadBar();
  const { get, ui, sent, submit } = bar;
  t.after(() => ui("reset"));
  const enter = async (repeat = false) => {
    let prevented = false;
    bar.key({
      target: get("prompt"),
      key: "Enter",
      repeat,
      preventDefault: () => (prevented = true),
    });
    if (!prevented) await submit();
  };
  const card = (act) => ({
    kind: "notice",
    notice: {
      title: "Paused",
      text: "A key is still held down.",
      left: { label: "Stop", act: "dismiss" },
      right: { label: "Carry on", act },
    },
  });
  for (const pause of [
    { kind: "paused", text: "Paused. You took over." },
    card("carry"),
  ]) {
    await ui("end", pause);
    // The Enter that sent the request can still be down.
    await enter(true);
    assert.deepEqual(sent, []);
    await enter();
    assert.deepEqual(sent.splice(0), [["next", "carry"]]);
    // One press goes on once.
    assert.equal(get("sheet").hidden, true);
    await ui("status", "Working…");
    await enter();
    assert.deepEqual(sent, []);

    // What someone wrote is a new request.
    await ui("end", pause);
    bar.type("open notes");
    sent.length = 0;
    await enter();
    assert.deepEqual(sent.splice(0), [["command", "open notes"]]);
  }
  // It chooses nothing else, and nothing after the card was closed.
  await ui("end", card("retry"));
  await enter();
  await ui("reset");
  await ui("end", card("carry"));
  get("prompt").focus();
  bar.key({ target: get("prompt"), key: "Escape", preventDefault() {} });
  sent.length = 0;
  await enter();
  assert.ok(!sent.some(([name]) => name === "next"));
});

test("one-window requests discard a screen track or an unidentifiable stream before drawing", async () => {
  for (const kind of ["window", "monitor", "browser", undefined]) {
    const stream = screenStream("private pixels");
    if (kind) stream.track.getSettings = () => ({ displaySurface: kind });
    const { ui, sent } = loadBar({ getDisplayMedia: async () => stream });
    await ui("media", { id: 12, kind: "frame", windowOnly: true });
    if (kind === "window") {
      assert.deepEqual(sent, [["result", 12, "private pixels"]]);
      assert.equal(stream.track.stops, 0);
    } else {
      assert.equal(sent[0][2], null);
      assert.match(sent[0][3], /use this window/);
      assert.equal(stream.track.stops, 1);
    }
    await ui("reset");
    assert.equal(stream.track.stops, 1);
  }
});

test("pointing at the bar shows Settings without moving the microphone", async () => {
  const { get, ui } = loadBar();
  const bar = get("bar");
  await ui("reset");
  assert.equal(bar.style.width, "240px");
  assert.equal(bar.classList.contains("wide"), false);
  // The bar grows from its center, so any change in width would move the
  // microphone at its right edge away from the pointer.
  bar.onmouseenter();
  assert.equal(bar.classList.contains("wide"), true);
  assert.equal(bar.style.width, "240px");
  bar.onmouseleave();
  assert.equal(bar.classList.contains("wide"), false);
  assert.equal(bar.style.width, "240px");
  // The keyboard reveals it the same way.
  get("gear").onfocus();
  assert.equal(bar.classList.contains("wide"), true);
  assert.equal(bar.style.width, "240px");
  get("gear").onblur();
  // Typing still makes room for the words.
  get("prompt").value = "scroll down";
  get("prompt").oninput();
  assert.equal(bar.style.width, "320px");
});

// A microphone that tells whether it's still open.
function microphones() {
  const opened = [];
  const getUserMedia = async () => {
    const track = { stopped: 0, stop: () => track.stopped++ };
    opened.push(track);
    return { getAudioTracks: () => [track], getTracks: () => [track] };
  };
  return { opened, getUserMedia };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 5));

test("the microphone waits for “Hey Opensky” only while the bar does nothing", async () => {
  const { opened, getUserMedia } = microphones();
  const prefs = { waits: true };
  const { ui, sent, processors } = loadBar({ prefs, getUserMedia });
  await soon();
  assert.equal(opened.length, 0);
  ui("busy", false);
  ui("busy", false);
  await soon();
  assert.equal(opened.length, 1, "one microphone, however often it's drawn");
  const sound = new ArrayBuffer(640);
  processors[0].port.onmessage({ data: sound });
  assert.deepEqual(sent, [["wake", sound]]);
  ui("busy", true);
  assert.equal(opened[0].stopped, 1);
  processors[0].port.onmessage({ data: sound });
  assert.equal(sent.length, 1);
  ui("busy", false);
  await soon();
  assert.equal(opened.length, 2);
  // Turned off, or the computer was locked.
  prefs.waits = false;
  ui("busy", false);
  assert.equal(opened[1].stopped, 1);
  await soon();
  assert.equal(opened.length, 2);
});

test("listening takes over the waiting microphone without a gap", async () => {
  const { opened, getUserMedia } = microphones();
  const { ui, sent, processors } = loadBar({
    prefs: { waits: true },
    getUserMedia,
  });
  ui("busy", false);
  await soon();
  ui("listen");
  await soon();
  assert.equal(opened.length, 1, "it never opens another one");
  assert.equal(processors.length, 2);
  const old = new ArrayBuffer(640);
  const sound = new ArrayBuffer(960);
  // Until the first sound comes the new way, the old way goes on.
  processors[0].port.onmessage({ data: old });
  processors[1].port.onmessage({ data: sound });
  processors[0].port.onmessage({ data: old });
  processors[1].port.onmessage({ data: sound });
  assert.deepEqual(
    sent.map(([name]) => name),
    ["wake", "audio", "audio"],
  );
  assert.equal(opened[0].stopped, 0);
  // Afterwards it waits again, with a new one.
  ui("reset");
  assert.equal(opened[0].stopped, 1);
  await soon();
  assert.equal(opened.length, 2);
});

test("without a microphone it doesn't keep asking for one", async () => {
  let asked = 0;
  const { ui, text } = loadBar({
    prefs: { waits: true },
    getUserMedia: async () => {
      asked++;
      throw Error("NotFoundError");
    },
  });
  for (let i = 0; i < 5; i++) {
    ui("busy", false);
    await soon();
  }
  assert.equal(asked, 1);
  assert.equal(text("sheet"), "", "nobody asked, so it says nothing");
});
