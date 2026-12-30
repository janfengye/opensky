const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");
const { longPause } = require("../app/commands");
const { Subscription } = require("../app/codex");

function loadCommand(t, Client, driver = {}, cursor, options = {}) {
  const ipcMain = new EventEmitter();
  const handles = new Map();
  ipcMain.handle = (name, fn) => handles.set(name, fn);
  if (driver.gnome) t.after(() => ipcMain.emit("stop", {}));
  // Load the real command handler with no desktop, credentials, or provider.
  function stub(name, exports) {
    const id = require.resolve(name);
    const original = require.cache[id];
    require.cache[id] = { loaded: true, exports };
    t.after(() => {
      if (original) require.cache[id] = original;
      else delete require.cache[id];
    });
  }
  const display = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1000, height: 800 },
    scaleFactor: 1,
  };
  stub("electron", {
    ipcMain,
    nativeImage: options.nativeImage,
    desktopCapturer: options.desktopCapturer,
    app: {
      commandLine: { appendSwitch() {} },
      relaunch() {},
      exit() {},
      requestSingleInstanceLock: () => false,
      quit() {},
      on() {},
      getVersion: () => "",
      getLoginItemSettings: () => ({}),
    },
    globalShortcut: { isRegistered: () => true, unregister() {} },
    screen: {
      getCursorScreenPoint: cursor,
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display, ...(options.displays ?? [])],
      getDisplayNearestPoint: ({ x }) =>
        [display, ...(options.displays ?? [])].find(
          ({ bounds }) => x >= bounds.x && x < bounds.x + bounds.width,
        ),
      getDisplayMatching: () => ({
        ...display,
        workArea: display.bounds,
        scaleFactor: options.scale?.() ?? 1,
      }),
      screenToDipRect: (_, rect) =>
        Object.fromEntries(
          Object.entries(rect).map(([key, value]) => [key, value / 2]),
        ),
      dipToScreenRect: (_, rect) => rect,
      screenToDipPoint: (point) => point,
      dipToScreenPoint: (point) => point,
    },
    systemPreferences: {
      isTrustedAccessibilityClient: () => true,
      getMediaAccessStatus: () => "granted",
    },
  });
  stub("../app/updates", {
    Updates: class {
      installs() {}
    },
  });
  // The fixture uses one unscaled monitor unless it provides native geometry.
  driver.cursorPixels ??= cursor;
  driver.monitorPixels ??= (rect) => rect;
  stub("../app/native", driver);
  stub("../app/linux", { linux: () => driver });
  stub("../app/controls/platform", {
    platformAccess: () => options.access ?? { close() {} },
  });
  // Never raise a real window.
  stub("../app/controls/forward-mac", {
    bringForward: options.bringForward ?? (async () => false),
  });
  if (options.approve) {
    stub("../app/controls/review", {
      approve: options.approve,
      reviewing: () => false,
      reviewCount: () => 0,
      patchMatches: (before, after) => before === after,
    });
    stub("../app/controls/front", {
      ...require("../app/controls/front"),
      frontApp: () => ({ name: "Editor", pid: 42 }),
      frontWindow: () => "editor:42",
      keepFront: () => ({ stop() {} }),
    });
  }
  if (options.frontWindow) {
    stub("../app/controls/front", {
      ...require("../app/controls/front"),
      frontWindow: options.frontWindow,
      frontApp: () => null,
    });
    stub("../app/controls/window-mac", options.macSource);
  }
  const { sharesNames } = require("../app/providers");
  stub("../app/providers", {
    sharesNames,
    credentials: () => ({}),
    listensOnOpen: () => false,
    takeProviderEnvironment: () => ({}),
    availableKey: () => "chatgpt",
    readKey: () => "",
    modelSettings: () => ({}),
    reviewLevel: () => "all",
    slots: {},
  });
  if (options.capturesOff)
    stub("../app/windows-capture", { capturesOff: options.capturesOff });
  stub("../app/codex", { Subscription: Client });
  stub("../app/gemini", { Gemini: Client });
  stub("../app/minicpm", Client);
  const main = require.resolve("../app/main");
  // A real command must come from the bar's main frame.
  const ends = new EventEmitter();
  const webContents = {
    mainFrame: {},
    send(_channel, name, data) {
      if (name === "open") webContents.opened = data;
      if (name === "listen") options.listen?.();
      if (name === "release") options.release?.();
      if (name === "media" && options.media) {
        const frame = options.media(data);
        if (frame === "no answer") return;
        queueMicrotask(() =>
          ipcMain.emit(
            "result",
            { sender: webContents, senderFrame: webContents.mainFrame },
            data.id,
            frame?.error ? null : frame,
            frame?.error,
          ),
        );
      }
      if (name === "lesson") webContents.lesson = data;
      if (name === "end") {
        webContents.last = data;
        ends.emit("end", data);
      }
    },
  };
  const fakeBar = {
    options,
    webContents,
    isDestroyed: () => false,
    isFocused: () => false,
    isVisible: () => true,
    getBounds: () => ({ x: 380, y: 0, width: 240, height: 42 }),
    show() {},
    focus() {},
  };
  compileFunction(
    fs.readFileSync(main, "utf8") +
      `
      bar=fakeBar;
      visibility={park(){},restore(){}};
      if (!fakeBar.options.media) guard.read=async()=>"same";
      if (fakeBar.options.foreground || fakeBar.options.frontWindow) {
        config = { oneWindow:true, reviewMode:"all", shareControls:true };
        if (fakeBar.options.foreground) windowOnly.foreground = fakeBar.options.foreground;
        fakeBar.showFromShortcut = show;
        fakeBar.selection = () => windowOnly.pin;
        fakeBar.inputPixels = () => monitorPixels(shared());
        fakeBar.prepareSelection = (target)=>{candidate=target};
        fakeBar.source = ()=>new Promise(resolve=>sharing.answer(resolve));
        fakeBar.act = act;
        fakeBar.observe = (frame)=>guard.observe(frame,true);
      }
      fakeBar.take = media;
      fakeBar.release = releaseScreen;
      if (fakeBar.options.config) {
        config = fakeBar.options.config;
        guard.observe = async (_, share) => (share ? "names" : "");
        fakeBar.settings = settings;
        fakeBar.stepped = () => (acted = true);
      }
      fakeBar.listening = () => (voice = true);
      fakeBar.busy = () => busy;
      fakeBar.doubt = (reason, lost = false) => {
        guard.unverified = true;
        Object.assign(guard, { reason, lost });
      };
      fakeBar.uncertain = () => {
        fakeBar.doubt("scroll");
        finish("done");
      };
    `,
    ["require", "__dirname", "fakeBar", "process"],
    { filename: main },
  )(
    createRequire(main),
    path.dirname(main),
    fakeBar,
    options.platform
      ? Object.create(process, {
          platform: { value: options.platform },
          env: { value: {} },
        })
      : process,
  );
  const [command] = ipcMain.listeners("command");
  const submit = (event, input, editor) =>
    command(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      input,
      editor,
    );
  const [next] = ipcMain.listeners("next");
  submit.last = () => webContents.last;
  submit.opened = () => webContents.opened;
  submit.diagnostics = (event) => handles.get("testAccess")(event);
  submit.choose = (value) =>
    handles.get("set")(
      { sender: webContents, senderFrame: webContents.mainFrame },
      "workScreen",
      value,
    );
  submit.permission = (action, event = {}) =>
    handles.get("permissions")(
      { sender: webContents, senderFrame: webContents.mainFrame, ...event },
      action,
    );
  submit.bar = fakeBar;
  submit.lesson = () => webContents.lesson;
  submit.retry = () => next({ sender: webContents }, "retry");
  submit.listen = (how = false) =>
    handles.get("voice")({ sender: webContents }, how);
  submit.next = (act) =>
    new Promise((resolve) => {
      ends.once("end", resolve);
      next({ sender: webContents }, act);
    });
  submit.stop = () => ipcMain.emit("stop", {});
  return submit;
}

test("a late typed command failure cannot stop its replacement", async (t) => {
  const attempts = [];
  const errors = [];
  let restartOnAsk = false;
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    ask() {
      if (restartOnAsk) this.interrupt();
      const attempt = Promise.withResolvers();
      attempts.push(attempt);
      return attempt.promise;
    }
    fail(message) {
      errors.push(message);
    }
  }
  const command = loadCommand(t, Client);
  const first = command({}, "Describe this picture");
  await tick();
  const second = command({}, "Describe the other picture");
  await tick();
  assert.equal(attempts.length, 2);
  attempts[0].reject(Error("stale"));
  await first;
  assert.deepEqual(errors, []);
  attempts[1].reject(Error("current"));
  await second;
  assert.deepEqual(errors, ["current"]);

  // OpenAI Realtime interrupts synchronously at the start of ask().
  restartOnAsk = true;
  const third = command({}, "Describe the last picture");
  await tick();
  attempts[2].reject(Error("current after restart"));
  await third;
  assert.deepEqual(errors, ["current", "current after restart"]);
});

// On Plasma the choice of a screen takes the keyboard. That looked like the
// person taking over, and Carry on only opened the same choice again.
for (const unsupported of [true, false])
  test(
    unsupported
      ? "a desktop that isn’t supported says so instead of pausing in a loop"
      : "a supported desktop can still carry on after a pause",
    async (t) => {
      const errors = [
        "Paused · You took control",
        "Paused · The target changed. Ask again.",
      ];
      class Client {
        async ask() {
          throw Error(errors[0]);
        }
        fail(message) {
          this.failed(message);
        }
        constructor(_, { error }) {
          this.failed = error;
        }
        close() {}
      }
      const driver = { unsupported };
      const command = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }));
      t.after(() => command.stop());
      for (; errors.length; errors.shift()) {
        await command({}, "Describe this picture");
        const { kind, notice } = command.last();
        if (unsupported) {
          assert.equal(kind, "notice");
          assert.match(notice.text, /^Use GNOME, Hyprland or an X11 session/);
          assert.equal(notice.left, undefined);
          assert.equal(notice.right.act, "dismiss");
        } else if (kind !== "paused") assert.equal(notice.right.act, "carry");
      }
    },
  );

test("a screen that doesn’t answer isn’t blamed on the AI or the internet", async (t) => {
  const { trouble } = require("../app/trouble");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let asked = 0;
  const errors = [];
  class Client {
    constructor(_, { frame }) {
      this.frame = frame;
    }
    ask() {
      return this.frame();
    }
    fail(message) {
      errors.push(message);
    }
    close() {}
  }
  const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }), {
    media: () => (asked++, "no answer"),
  });
  const request = command({}, "Describe this picture");
  while (!asked) {
    await tick();
    t.mock.timers.tick(100);
  }
  t.mock.timers.tick(25000);
  await request;
  const tr = (words) => words;
  for (const connection of ["chatgpt", "google", "ollama", "custom"]) {
    const page = trouble(errors[0], { connection, platform: "darwin", tr });
    assert.equal(page.id, "other", connection);
    assert.equal(page.text, "Opensky couldn’t see the screen.");
    assert.equal(page.right.act, "retry");
  }
  command.stop();
});
test("AIs that button names don’t help never get them, whatever was saved", async (t) => {
  for (const [provider, shared] of [
    ["chatgpt", true],
    ["routerlive", true],
    ["gemini", false],
    ["minicpm", false],
  ])
    for (const shareControls of [true, false]) {
      let client;
      class Client {
        constructor(_, callbacks) {
          client = callbacks;
        }
        async ask() {}
        close() {}
      }
      const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }), {
        config: { provider, shareControls },
      });
      await command({}, "Describe this picture");
      const on = shared && shareControls;
      assert.equal(client.controlRefs, on, provider);
      // Opensky still reads them on this computer for its own checks.
      assert.equal(await client.observe({}), on ? "names" : "", provider);
      assert.equal(await client.observe({}, false), "", provider);
      // Settings only offers a switch that does something.
      const { controlNames, shareControls: shown } = command.bar.settings();
      assert.deepEqual([controlNames, shown], [shared, on], provider);
      command.stop();
    }
});

test("a request that takes long pauses and carries on where it was", async (t) => {
  const asked = [];
  class Client {
    constructor(_, callbacks) {
      Object.assign(this, callbacks);
    }
    async ask(text) {
      asked.push(text);
      this.error(longPause);
    }
    close() {}
    interrupt() {}
  }
  const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }));
  await command({}, "Fill in the list");
  const { kind, notice } = command.last();
  assert.equal(kind, "notice");
  assert.equal(notice.title, "Paused");
  assert.equal(
    notice.text,
    "This is taking a while. Check the screen, then carry on if it’s going well.",
  );
  assert.deepEqual(
    [notice.left, notice.right],
    [
      { label: "Stop", act: "dismiss" },
      { label: "Carry on", act: "carry" },
    ],
  );
  // It mustn't start over. Half of the list is already there.
  await command.next("carry");
  assert.match(asked[1], /^Carry on with this request.*Fill in the list$/);
  command.stop();
});

test("a pause never looks like a finished request", async (t) => {
  for (const message of [
    "Paused. Ask to continue.",
    "Paused a repeated action. Ask to continue.",
  ]) {
    class Client {
      constructor(_, callbacks) {
        this.done = callbacks.done;
      }
      async ask() {
        command.bar.stepped();
        this.done(message);
      }
      close() {}
    }
    const command = loadCommand(t, Client, {}, () => ({ x: 0, y: 0 }), {
      config: { provider: "gemini" },
    });
    await command({}, "Fill in the list");
    const { kind, text } = command.last();
    command.stop();
    assert.deepEqual([kind, text], ["reply", message]);
  }
});

test("only a held Enter waits and takeover prevents dispatch", async (t) => {
  const attempts = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempts.push(text);
    }
  }
  let active = "first-window";
  let x = 0;
  let held = true;
  let change;
  const checks = [];
  const driver = {
    active: () => active,
    enterHeld: () => held,
    async waitForEnterRelease({ interrupted }) {
      checks.push(interrupted());
      change();
      const paused = interrupted();
      checks.push(paused);
      if (paused) throw Error("Paused · You took control");
    },
  };
  const command = loadCommand(t, Client, driver, () => ({ x, y: 0 }));
  change = () => (active = "replacement-window");
  await command({}, "Describe the first picture");
  assert.deepEqual(attempts, []);
  // Only Linux shares one pointer with the person, so only there a moving
  // mouse takes over.
  const shared = process.platform === "linux";
  change = () => (x += 80);
  await command({}, "Describe the second picture");
  assert.deepEqual(checks, [false, true, false, shared]);
  assert.equal(attempts.length, shared ? 0 : 1);
  attempts.length = 0;

  change = () => (held = false);
  await command({}, "Describe the third picture");
  // A button submit may have no foreground window as the bar blurs.
  active = null;
  await command({}, "Describe the fourth picture");
  assert.deepEqual(checks, [false, true, false, shared, false, false]);
  assert.deepEqual(attempts, [
    "Describe the third picture",
    "Describe the fourth picture",
  ]);
});

test("Stop during a Linux scroll result prevents further reads and input, a moving mouse doesn’t", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const stopping of [true, false]) {
    const scrolls = [];
    let frames = 0;
    const command = loadCommand(
      t,
      null,
      { typing: () => false, scroll: (dy) => scrolls.push(dy) },
      () => ({ x: frames >= 2 ? 180 : 100, y: 100 }),
      {
        platform: "linux",
        access: { close() {}, run: async () => null },
        media: () => {
          if (++frames === 2 && stopping) command.stop();
          return "unchanged";
        },
      },
    );
    t.after(command.stop);
    require("electron").app.getPath = () => directory;
    await command({}, 'save workflow twice ["scroll down","scroll down"]');
    await command({}, "run workflow twice");
    // The page stays the same, so the second scroll waits for an answer.
    assert.deepEqual(scrolls, [600]);
    if (stopping) assert.equal(frames, 2);
    else {
      assert.ok(frames > 2);
      assert.equal(command.last().kind, "notice");
    }
  }
});

test("Hyprland setup checks one local image only on an explicit screen request", async (t) => {
  const captures = [];
  let empty = true;
  let stop;
  const command = loadCommand(
    t,
    null,
    {
      hypr: true,
      monitor: async () => {
        stop?.();
        return { name: "DP-1" };
      },
      screenshot: async (name) => {
        captures.push(name);
        return Buffer.from("synthetic");
      },
    },
    null,
    {
      platform: "linux",
      nativeImage: {
        createFromBuffer: (bytes) => {
          assert.equal(bytes.toString(), "synthetic");
          return { isEmpty: () => empty };
        },
      },
      media: assert.fail,
    },
  );
  await command.permission("input");
  assert.throws(
    () => command.permission("screen", { senderFrame: {} }),
    /Unknown window/,
  );
  assert.deepEqual(captures, []);
  await assert.rejects(command.permission("screen"), /screen/i);
  empty = false;
  const result = await command.permission("screen");
  assert.doesNotMatch(JSON.stringify(result), /synthetic|DP-1/);
  stop = command.stop;
  await assert.rejects(command.permission("screen"), /aborted|Cancelled/);
  assert.deepEqual(captures, ["DP-1", "DP-1"]);
});

test("X11 setup releases the test stream on successful and failed decoding", async (t) => {
  let requests = 0,
    released = 0;
  const command = loadCommand(t, null, { x11: true }, null, {
    platform: "linux",
    media: ({ kind }) => {
      assert.equal(kind, "frame");
      requests++;
      return "synthetic";
    },
    nativeImage: {
      createFromDataURL: (data) => {
        assert.equal(data, "synthetic");
        return { isEmpty: () => requests > 1 };
      },
    },
    release: () => released++,
  });
  await command.permission("screen");
  assert.equal(released, 1);
  await assert.rejects(command.permission("screen"), /screen/i);
  assert.equal(released, 2);
  assert.equal(requests, 2);
});

test("GNOME asks to share for workflow replay only", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  let requests = 0;
  const driver = {
    gnome: true,
    ready: () => true,
    async open() {
      requests++;
      throw Error("Sharing declined");
    },
  };
  const command = loadCommand(t, null, driver);
  const getPath = t.mock.fn(() => directory);
  require("electron").app.getPath = getPath;
  await command({}, 'save workflow demo ["scroll down"]');
  await command({}, "Please list workflows");
  await command({}, "delete workflow");
  assert.equal(requests, 0);
  assert.equal(getPath.mock.callCount(), 3);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    demo: ["scroll down"],
  });

  await command({}, "Run workflow demo");
  assert.equal(requests, 1);
  assert.equal(getPath.mock.callCount(), 3);

  await command({}, "delete workflow demo");
  assert.equal(requests, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {});
});

test("typed learning needs an explicit review and an edit bound to that review", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lesson-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  const asked = [],
    scrolls = [];
  let voice;
  class Client {
    constructor(_, callbacks) {
      voice = this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      asked.push(text);
      this.callbacks.done("Private model answer");
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    typing: () => false,
    scroll: (dy) => scrolls.push(dy),
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }));
  t.after(submit.stop);
  require("electron").app.getPath = () => directory;
  await submit({ senderFrame: {} }, "learn workflow denied");
  assert.equal(submit.lesson(), undefined);
  await submit({}, "learn workflow");
  await submit({}, "review workflow");
  assert.equal(submit.lesson(), undefined);
  await submit({}, "learn workflow Read Page");
  assert.deepEqual(submit.lesson(), { count: 0 });
  assert.match(submit.last().text, /ChatGPT/);
  await submit({}, "review workflow");
  assert.deepEqual(submit.lesson(), { count: 0 });
  await submit({}, "scroll down");
  await submit({}, "a little more");
  assert.deepEqual(scrolls, [600, 200]);
  await submit({}, "Describe the example");
  assert.deepEqual(submit.lesson(), { count: 2 });
  await submit({}, "learn workflow another");
  await submit({}, 'save workflow skip ["new tab"]');
  await submit({}, "review workflow");
  const { draft, editor } = submit.lesson();
  assert.equal(
    draft,
    'save workflow read-page ["scroll down 600","scroll down 200"]',
  );
  assert.match(submit.last().text, /scroll down 200/);
  assert(!fs.existsSync(file));
  for (const input of [
    "arbitrary private text",
    "browser type Search = secret",
    "scroll down",
    "delete workflow existing",
    "run workflow existing",
    'save workflow bad ["type private"]',
  ]) {
    await submit({}, input, editor);
    await submit.retry();
    assert.equal(submit.lesson().editor, editor);
    assert.equal(submit.last().kind, "reply");
    assert(!fs.existsSync(file));
  }
  await submit({ senderFrame: null }, draft, editor);
  await submit({}, draft);
  assert(!fs.existsSync(file));
  await submit({}, "cancel workflow", editor);
  assert.equal(submit.lesson(), null);
  await submit({}, draft, editor);
  await submit({}, "private text", editor);
  assert(!fs.existsSync(file));
  await submit({}, "learn workflow read");
  await submit({}, "scroll down");
  await submit({}, "review workflow");
  const current = submit.lesson();
  await submit({}, current.draft, editor);
  assert(!fs.existsSync(file));
  await Promise.all([
    submit({}, current.draft.replace("read", "edited"), current.editor),
    submit({}, current.draft.replace("read", "duplicate"), current.editor),
  ]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    edited: ["scroll down 600"],
  });
  assert.equal(submit.lesson(), null);
  assert.equal(
    voice.workflow("Please review workflow"),
    "Type workflow learning commands in the bar.",
  );
  await submit.retry();
  assert.deepEqual(asked, ["Describe the example"]);
  assert.deepEqual(scrolls, [600, 200, 600]);
});

test("learning the find command keeps the original search out of review and storage", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lesson-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "workflows.json");
  const keys = [];
  const typed = [];
  const driver = {
    active: () => "editor",
    typing: () => false,
    press: (key) => keys.push(key),
    type: (fragment) => typed.push(fragment),
  };
  const submit = loadCommand(t, null, driver, () => ({ x: 0, y: 0 }), {
    access: { close() {}, run: async () => null },
    approve: async () => false,
  });
  t.after(submit.stop);
  require("electron").app.getPath = () => directory;
  await submit({}, "learn workflow find-text");
  await submit({}, "find on page");
  await submit({}, "type ferry tickets");
  assert.deepEqual(keys, ["primary+f"]);
  assert.equal(typed.flat().join(""), "ferry tickets");
  await submit({}, "review workflow");
  const { draft, editor } = submit.lesson();
  assert.equal(
    draft,
    'save workflow find-text ["find on page","type {{text}}"]',
  );
  assert.doesNotMatch(submit.last().text, /ferry tickets/);
  assert(!fs.existsSync(file));
  await submit({}, draft.replace("{{text}}", "{{query}}"), editor);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), {
    "find-text": ["find on page", "type {{query}}"],
  });
  await submit.retry();
  assert.equal(typed.flat().join(""), "ferry tickets");
});

// Somebody without a free hand can't move the mouse to the page first.
for (const [where, at, bare, places] of [
  ["over nothing that scrolls", [5, 5], true, ["400,400", "5,5"]],
  ["on the bar", [390, 10], false, ["400,400", "390,10"]],
  ["over a window", [150, 150], false, []],
])
  for (const platform of ["darwin", "win32", "linux"])
    test(`“scroll down” with the mouse ${where} (${platform})`, async (t) => {
      const mouse = { x: at[0], y: at[1] };
      const did = [];
      const move = ({ x, y }) => {
        Object.assign(mouse, { x, y });
        did.push(x + "," + y);
      };
      const driver = {
        active: () => "editor",
        typing: () => false,
        bare: () => bare,
        move,
        scroll: (dy) => did.push([dy, mouse.x, mouse.y].join(" ")),
      };
      const submit = loadCommand(t, null, driver, () => ({ ...mouse }), {
        platform,
        access: {
          close() {},
          focus: async () => ({
            window: "editor",
            frame: { x: 100, y: 100, width: 600, height: 600 },
          }),
        },
      });
      t.after(submit.stop);
      await submit({}, "scroll down");
      assert.equal(submit.last().kind, "done", submit.last().text);
      const scrolled = ["600", ...(places.length ? [400, 400] : at)].join(" ");
      assert(did.includes(scrolled), did.join(" | "));
      // The mouse goes back where it was, unless it's the only one there is.
      assert.deepEqual(
        did.filter((entry) => entry !== scrolled),
        platform === "linux" ? places.slice(0, 1) : places,
      );
    });

test("“scroll down” goes to the window on top after another was minimized", async (t) => {
  const frames = {
    minimized: { x: -32000, y: -32000, width: 160, height: 28 },
    page: { x: 100, y: 100, width: 600, height: 600 },
  };
  for (const [front, standing] of [
    ["minimized", false],
    ["taskbar", true],
    ["page", true],
  ]) {
    const mouse = { x: 5, y: 5 };
    const did = [];
    const driver = {
      active: () => front,
      latest: () => "page",
      standing: () => standing,
      passing: (window) => window === "taskbar",
      desktop: () => false,
      frameOf: (window) => frames[window] ?? null,
      typing: () => false,
      bare: () => true,
      move: (to) => Object.assign(mouse, to),
      scroll: (dy) => did.push([dy, mouse.x, mouse.y]),
    };
    const submit = loadCommand(t, null, driver, () => ({ ...mouse }), {
      platform: "win32",
    });
    t.after(submit.stop);
    await submit({}, "scroll down");
    assert.deepEqual(did, [[600, 400, 400]], front);
    assert.deepEqual(mouse, { x: 5, y: 5 });
  }
});

test("“scroll down” over nothing stays there if no window is known", async (t) => {
  const did = [];
  const driver = {
    active: () => "editor",
    typing: () => false,
    bare: () => true,
    move: () => did.push("moved"),
    scroll: (dy) => did.push(dy),
  };
  const submit = loadCommand(t, null, driver, () => ({ x: 5, y: 5 }), {
    platform: "win32",
  });
  t.after(submit.stop);
  await submit({}, "scroll down");
  assert.deepEqual(did, [600]);
});

test("stop, inactivity, a failed action and late input erase the entire lesson", async (t) => {
  const gate = Promise.withResolvers();
  const entered = Promise.withResolvers();
  let fail = false;
  const driver = {
    active: () => "editor",
    typing: () => false,
    async scroll(dy) {
      if (fail) throw Error("Paused · You took control");
      if (dy === 100) {
        entered.resolve();
        await gate.promise;
      }
    },
  };
  const submit = loadCommand(t, null, driver, () => ({ x: 0, y: 0 }));
  t.after(submit.stop);
  await submit({}, "learn workflow original");
  await submit({}, "scroll down");
  const pending = submit({}, "scroll down 100");
  await Promise.race([
    entered.promise,
    pending.then(() =>
      assert.fail("Scroll finished without reaching the driver"),
    ),
  ]);
  submit.stop();
  await submit({}, "learn workflow replacement");
  gate.resolve();
  await pending;
  assert.deepEqual(submit.lesson(), { count: 0 });
  await submit({}, "scroll up");
  assert.deepEqual(submit.lesson(), { count: 1 });
  fail = true;
  await submit({}, "scroll down");
  assert.equal(submit.lesson(), null);
  await submit({}, "review workflow");
  assert(!submit.lesson());
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await submit({}, "learn workflow idle");
  t.mock.timers.tick(300001);
  assert.equal(submit.lesson(), null);
});

test("only verified provider actions enter a draft, with no prompt, frame or answer", async (t) => {
  const scrolls = [];
  let frame = "Private screenshot";
  class Client {
    constructor(_, callbacks) {
      this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask() {
      await this.callbacks.observe(frame, false);
      await this.callbacks.bind(frame)([{ action: "scroll", dy: 413 }]);
      this.callbacks.done("Private model answer");
    }
    fail(message) {
      assert.fail(message);
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    typing: () => false,
    scroll: (dy) => scrolls.push(dy),
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }), {
    access: { close() {}, run: async () => null },
    nativeImage: {
      createFromDataURL: (name) => ({
        isEmpty: () => false,
        getSize: () => ({ width: 128, height: 128 }),
        toBitmap: () => {
          const pixels = Buffer.alloc(128 * 128 * 4);
          for (let y = 0; y < 128; y++) {
            // A scroll moves the same rows upwards. An unchanged picture
            // cannot be verified, even if the provider claims success.
            const row = y + (name === "same" ? 17 : 0);
            pixels.fill(
              Math.abs(Math.floor(Math.sin(row * 45) * 100000)) % 230,
              y * 512,
              (y + 1) * 512,
            );
          }
          return pixels;
        },
      }),
    },
  });
  t.after(submit.stop);
  await submit({}, "learn workflow reports");
  await submit({}, "Private task");
  await submit({}, "review workflow");
  assert.equal(
    submit.lesson()?.draft,
    'save workflow reports ["scroll down 413"]',
  );
  assert.doesNotMatch(submit.last().text, /Private/);
  submit.stop();
  // The provider now claims success despite the desktop showing no change.
  frame = "same";
  await submit({}, "learn workflow reports");
  await submit({}, "scroll down");
  await submit({}, "Private task");
  assert.equal(submit.lesson(), null);
  assert.equal(submit.last().kind, "notice");
  assert.deepEqual(scrolls, [413, 600, 413]);
});

test("a different window or nested frame cannot submit a typed or browser command", async (t) => {
  const attempted = [];
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      attempted.push(text);
    }
  }
  const command = loadCommand(t, Client);
  for (const event of [
    { sender: {} },
    { senderFrame: {} },
    { sender: null },
    { senderFrame: null },
  ]) {
    await command(event, "Describe the screen");
    await command(event, "browser type Search = test");
  }
  assert.deepEqual(attempted, []);
  await command({}, "Describe the second screen");
  assert.deepEqual(attempted, ["Describe the second screen"]);
});

test("retrying a paused scroll follow-up keeps its direction and stays local", async (t) => {
  const asked = [];
  const scrolls = [];
  let pause = false;
  class Client {
    constructor(_, callbacks) {
      this.done = callbacks.done;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      asked.push(text);
      this.done("ok");
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    typing: () => false,
    enterHeld: () => pause,
    async waitForEnterRelease() {
      throw Error("Paused · The target changed. Ask again.");
    },
    scroll: (dy) => scrolls.push(dy),
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }));
  t.after(submit.stop);
  for (const [direction, sign, button] of [
    ["up", -1, "carry"],
    ["down", 1, "retry"],
  ]) {
    await submit({}, "scroll " + direction);
    pause = true;
    await submit({}, "a little more");
    assert.equal(submit.last().notice?.right.act, "carry");
    // Carrying on must still wait for the key to be released.
    await submit.next(button);
    assert.equal(submit.last().notice?.right.act, "carry");
    assert.deepEqual(scrolls, [sign * 600]);
    pause = false;
    await submit.next(button);
    assert.deepEqual(asked, []);
    assert.deepEqual(scrolls, [sign * 600, sign * 200]);
    scrolls.length = 0;
  }
  // The same words submitted afresh cannot reuse the interrupted scroll.
  pause = true;
  await submit({}, "a little more");
  pause = false;
  await submit({}, "a little more");
  await submit.next("retry");
  assert.deepEqual(asked, ["a little more", "a little more"]);
  assert.deepEqual(scrolls, []);
});

test("retrying a numbered command stays local after its badges disappear", async (t) => {
  const asked = [],
    prompts = [],
    presses = [];
  let voice,
    onEndReason = "cancel",
    pause = false;
  class Client {
    constructor(_, callbacks) {
      voice = callbacks;
      this.interrupt = callbacks.cancel;
      this.done = callbacks.done;
    }
    async ask(text) {
      asked.push(text);
      this.done("ok");
    }
    close() {}
  }
  const driver = {
    active: () => "editor",
    monitorPixels: (bounds) => bounds,
    cursorPixels: () => ({ x: 0, y: 0 }),
    typing: () => false,
    enterHeld: () => pause,
    async waitForEnterRelease() {
      throw Error("Paused · The target changed. Ask again.");
    },
    click: () => presses.push("click"),
  };
  const access = {
    close() {},
    async run(method) {
      if (method === "snapshot")
        return {
          window: "editor",
          controls: [100, 400].map((x) => ({
            id: String(x),
            role: "button",
            name: "Save",
            x,
            y: 50,
            width: 60,
            height: 30,
          })),
        };
      if (method === "matches") return true;
      presses.push(method);
      return true;
    },
  };
  const submit = loadCommand(t, Client, driver, () => ({ x: 0, y: 0 }), {
    access,
    approve: async (proposal, _, { onEnd }) => {
      prompts.push(proposal.item.number);
      onEnd(onEndReason, "Click Save?");
      return false;
    },
  });
  t.after(submit.stop);
  const missing = {
    kind: "note",
    text: "No matching number. Try “show numbers”.",
  };
  for (const why of ["cancel", "timeout"]) {
    onEndReason = why;
    await submit({}, "show numbers");
    await submit({}, "click 2");
    const { notice } = submit.last();
    assert.equal(notice?.id, why === "cancel" ? "cancelled" : "timeout");
    assert.equal(notice.right.act, "carry");
    await submit.next(notice.right.act);
    assert.deepEqual(asked, []);
    assert.deepEqual(submit.last(), missing);
  }
  assert.deepEqual(prompts, [2, 2]);
  // These mean something else once the badges are gone. An interrupted
  // selection must never turn into a plain click or a model request.
  for (const text of ["click", "click # 2", "click Save"]) {
    await submit({}, "show numbers");
    pause = true;
    await submit({}, text);
    pause = false;
    assert.equal(submit.last().notice?.right.act, "carry");
    for (const retry of ["carry", "retry"]) {
      await submit.next(retry);
      assert.deepEqual(submit.last(), missing);
    }
  }
  assert.deepEqual(asked, []);
  assert.deepEqual(presses, []);
  await submit({}, "Describe this picture");
  await submit.next("carry");
  // Local speech recognition checks workflows before numbered controls.
  // A new spoken selection must replace the earlier model request.
  for (const text of ["show numbers", "click Save"]) {
    assert.equal(voice.workflow(text), undefined);
    await voice.numbers(text);
  }
  await submit.next("carry");
  assert.deepEqual(submit.last(), missing);
  assert.deepEqual(presses, []);
  assert.deepEqual(asked, [
    "Describe this picture",
    "Carry on with this request. Part of it may already be done, so look at the screen first: Describe this picture",
  ]);
});

test("on Linux, “show numbers” says why it can't", async (t) => {
  const { createAdapter } = require("../app/controls/linux");
  const id = require.resolve("../app/controls/linux");
  const original = require.cache[id];
  t.after(() => (require.cache[id] = original));
  for (const [env, expected] of [
    [
      { DISPLAY: ":1", DBUS_SESSION_BUS_ADDRESS: "x" },
      /^Numbers need .*python3-xlib/,
    ],
    [{ WAYLAND_DISPLAY: "wayland-0" }, /^This desktop can’t show numbers yet/],
  ]) {
    const exec = (file, args, options, done) => ({
      stdin: { on() {}, end: () => done(Error("No module named 'Xlib'")) },
    });
    const adapter = createAdapter({ platform: "linux", env, exec });
    require.cache[id] = {
      loaded: true,
      exports: { ...original.exports, ...adapter },
    };
    const access = {
      close() {},
      run: async (method) => (method === "snapshot" ? null : true),
    };
    const submit = loadCommand(
      t,
      class {
        constructor() {
          assert.fail("no client");
        }
      },
      {
        x11: true,
        active: () => "editor",
        clicks: () => 0,
        strokes: () => 0,
        typing: () => false,
        pressing: () => false,
      },
      () => ({ x: 0, y: 0 }),
      { access, platform: "linux" },
    );
    await submit({}, "show numbers");
    // It's longer than the bar, so it goes below.
    assert.equal(submit.last().kind, "reply");
    assert.match(submit.last().text, expected);
    submit.stop();
  }
});

test("computer commands stay local, and diagnostic IPC rejects an unrelated frame", async (t) => {
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no client");
      }
    },
  );
  t.after(submit.stop);
  await submit({}, "check my computer");
  assert.equal(submit.opened(), "access");
  await submit({}, "use this window");
  assert.match(submit.last().text, /Turn on One window only/);
  await submit({}, "use this window private sample");
  assert.doesNotMatch(submit.last().text, /private/);
  await assert.rejects(
    submit.diagnostics({ sender: submit.bar.webContents, senderFrame: {} }),
    /current task/,
  );
});

// "Move the pointer onto the selected display" made no sense if none was chosen.
test("without a chosen screen, the computer check is about the one with the pointer", async (t) => {
  const bounds = { x: 1000, y: 0, width: 1600, height: 900 };
  const submit = loadCommand(t, class {}, {}, () => ({ x: 1200, y: 300 }), {
    platform: "win32",
    displays: [{ id: 2, bounds, scaleFactor: 1.5 }],
    media: () => ({ value: "data:image/jpeg;base64,QUJD" }),
    nativeImage: { createFromDataURL: () => ({ isEmpty: () => false }) },
  });
  const { webContents } = submit.bar;
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  const check = async () => {
    const rows = await submit.diagnostics(event);
    const row = (name) => rows.find((r) => r.name === name);
    return [row("Display").detail, row("Pointer").ok];
  };
  assert.deepEqual(await check(), ["1600 × 900 · 150%", true]);
  // A chosen screen stays, wherever the pointer is.
  await submit.choose(1);
  assert.deepEqual(await check(), ["1000 × 800 · 100%", false]);
});

test("window selection, reviewed native press, capture and Stop stay bound to the same source", async (t) => {
  const frame = { x: 100, y: 80, width: 800, height: 600 };
  const workArea = { x: 0, y: 20, width: 1080, height: 940 };
  const pin = {
    id: "123",
    token: "w",
    frame,
    display: { id: 1, bounds: frame, workArea, scaleFactor: 1, rotation: 0 },
  };
  let focus = pin;
  let changeAtApproval = false;
  const events = [];
  const control = {
    id: "one",
    role: "button",
    name: "Next",
    x: 480,
    y: 365,
    width: 40,
    height: 30,
  };
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no model");
      }
    },
    {
      active: () => 123n,
      typing: () => false,
      click: assert.fail,
      press: assert.fail,
      move: assert.fail,
    },
    () => ({ x: 200, y: 200 }),
    {
      foreground: async () => focus,
      desktopCapturer: {
        getSources: async (options) => {
          assert.deepEqual(options, {
            types: ["window"],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false,
          });
          return [{ id: "screen:123:0" }, { id: "window:123:0" }];
        },
      },
      media: (data) => {
        assert.equal(data.windowOnly, true);
        return events.includes("press") ? "after" : "before";
      },
      access: {
        close() {},
        run: async (method) => {
          if (method === "snapshot")
            return { window: "w", controls: [control] };
          if (method === "press") events.push("press");
          return true;
        },
      },
      approve: async (proposal, _, { display }) => {
        assert.deepEqual(display.workArea, workArea);
        assert.equal(proposal.item.name, "Next");
        events.push("review");
        if (changeAtApproval) focus = { ...pin, token: "other" };
        return true;
      },
    },
  );
  t.after(submit.stop);
  const bar = submit.bar;
  assert.equal(await bar.source(), null);
  await submit({}, "private request");
  assert.match(submit.last().text, /shortcut/);
  bar.prepareSelection("different");
  await submit({}, "use this window");
  assert.equal(await bar.source(), null);
  bar.prepareSelection("w");
  await submit({}, "use this window");
  assert.equal(submit.last().text, "Using this window only.");
  assert.deepEqual(await bar.source(), { video: { id: "window:123:0" } });
  assert.equal(await bar.take("frame"), "before");
  await assert.rejects(bar.take("record", 1), /One window only/);
  const click = { action: "click", x: 500, y: 500 };
  await bar.observe("before");
  await assert.rejects(
    bar.act([click, { action: "open", text: "browser" }]),
    /One window only/,
  );
  await assert.rejects(bar.act([{ ...click, x: 10 }]), /One window only/);
  assert.deepEqual(events, []);
  await bar.act([click]);
  assert.deepEqual(events, ["review", "press"]);
  changeAtApproval = true;
  await bar.observe("after");
  await assert.rejects(bar.act([click]), /shortcut/);
  assert.deepEqual(events, ["review", "press", "review"]);
  assert.equal(await bar.source(), null);
  await assert.rejects(bar.take("frame"), /shortcut/);
  focus = pin;
  submit.stop();
  assert.equal(await bar.source(), null);
  await assert.rejects(bar.take("frame"), /shortcut/);
});
test("Look again can inspect a model result but cannot execute more desktop actions", async (t) => {
  const inputs = [];
  let blocked = false;
  class Client {
    constructor(_, callbacks) {
      this.callbacks = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      inputs.push(text);
      if (inputs.length === 1) return;
      await assert.rejects(
        this.callbacks.act([{ action: "scroll", dy: 40 }]),
        /only checks/,
      );
      blocked = true;
      this.callbacks.done("I looked again");
    }
    close() {}
  }
  const submit = loadCommand(t, Client, { scroll: assert.fail });
  t.after(submit.stop);
  await submit({}, "Read a document");
  submit.bar.uncertain();
  assert.equal(submit.last().notice.right.act, "carry");
  await submit.next("carry");
  assert.equal(blocked, true);
  assert.equal(inputs.length, 2);
  assert.match(inputs[1], /without taking any action/);
});

test("an answer stays when the scroll before it couldn’t be confirmed", async (t) => {
  const answer =
    "Two messages matter:\n1. The meeting moved to 3 pm.\n2. Ana needs the file today.";
  const ask = async (said, ...doubt) => {
    class Client {
      constructor(_, callbacks) {
        this.callbacks = callbacks;
        this.interrupt = callbacks.cancel;
      }
      async ask() {
        if (doubt.length) submit.bar.doubt(...doubt);
        this.callbacks.done(said);
      }
      close() {}
    }
    const submit = loadCommand(t, Client);
    t.after(submit.stop);
    await submit({}, "Summarize the important messages");
    return submit.last();
  };
  const { kind, text } = await ask(answer, "scroll");
  assert.equal(kind, "reply");
  assert.ok(text.startsWith(answer + "\n\nI couldn’t confirm the scroll."));
  assert.equal((await ask(answer)).text, answer);
  // Also a short one. But “Done” says nothing about what's on the screen.
  const short = await ask("It costs $45.", "scroll");
  assert.match(short.text, /^It costs \$45\.\n\nI couldn’t confirm/);
  assert.equal((await ask("Done.", "scroll")).kind, "notice");
  // Anything else can have done something, or nothing.
  for (const doubt of [["click"], ["type"], ["press"], ["scroll", true]]) {
    const last = await ask(answer, ...doubt);
    assert.equal(last.kind, "notice");
    assert.doesNotMatch(JSON.stringify(last), /meeting/);
  }
});

test("words spoken after Look again are a new request, with its actions and local commands", async (t) => {
  for (const [localVoice, interrupted] of [
    [true, false],
    [true, true],
    // Here the AI hears people directly.
    [false, false],
    [false, true],
  ]) {
    let spoken;
    const scrolls = [];
    const asked = [];
    class Client {
      constructor(_, callbacks) {
        spoken = callbacks;
        this.interrupt = callbacks.cancel;
      }
      async ask(text) {
        asked.push(text);
        // New speech can also cut the look at the result short.
        if (asked.length === 2 && !interrupted) spoken.done("It scrolled");
      }
      close() {}
    }
    const submit = loadCommand(
      t,
      Client,
      {
        active: () => 7n,
        typing: () => false,
        scroll: (...args) => scrolls.push(args),
      },
      () => ({ x: 10, y: 10 }),
      { config: { localVoice, reviewMode: "never" } },
    );
    t.after(submit.stop);
    await submit({}, "Read a document");
    submit.bar.uncertain();
    submit.bar.listening();
    const looked = submit.next("carry");
    if (!interrupted) await looked;
    await tick();
    assert.equal(asked.length, 2);
    spoken.cancel();
    spoken.status("Listening…");
    if (localVoice) {
      // This one must stay on the computer. Nothing returned means that it
      // goes to the AI.
      assert.equal(
        spoken.workflow("browser open https://example.com"),
        "Type browser commands in the bar.",
      );
      assert.equal(spoken.workflow("scroll down"), undefined);
    }
    await spoken.act([{ action: "scroll", dy: 40 }], true);
    assert.equal(scrolls.length, 1);
  }
});

test("voice that was still connecting leaves a newer request running", async (t) => {
  const connected = Promise.withResolvers();
  const answered = Promise.withResolvers();
  class Client {
    constructor(_, callbacks) {
      this.interrupt = callbacks.cancel;
      this.voiceReady = () => connected.promise;
    }
    ask() {
      return answered.promise;
    }
    close() {}
  }
  const submit = loadCommand(t, Client);
  t.after(submit.stop);
  const listening = submit.listen();
  await tick();
  assert.equal(submit.bar.busy(), true);
  const request = submit({}, "Describe this picture");
  await tick();
  connected.resolve();
  assert.equal(await listening, undefined);
  // Without this, the menu has no Stop while the request goes on.
  assert.equal(submit.bar.busy(), true);
  answered.resolve();
  await request;
});

test("Carry on in a live conversation never repeats an older typed request", async (t) => {
  let live;
  const asked = [];
  class Client {
    constructor(_, callbacks) {
      live = callbacks;
      this.interrupt = callbacks.cancel;
    }
    async ask(text) {
      asked.push(text);
      live.done("Bought");
    }
    close() {}
  }
  const submit = loadCommand(t, Client);
  t.after(submit.stop);
  await submit({}, "Buy the tickets");
  submit.bar.listening();
  live.status("Thinking…");
  live.done("Paused · The target changed. Ask again.");
  assert.equal(submit.last().notice.right.act, "carry");
  submit.next("carry");
  await tick();
  assert.deepEqual(asked, ["Buy the tickets"]);
});

async function localSpeech(t, recognize) {
  let live;
  const events = [];
  class Transport {
    async request(method, { input }) {
      if (method === "turn/interrupt") return events.push("interrupt");
      assert.equal(method, "turn/start");
      events.push(input.at(-1).text);
      return { turn: { id: "turn" } };
    }
    close() {}
  }
  class Client extends Subscription {
    async start() {
      this.threadId = "test";
    }
    constructor(key, callbacks) {
      super(
        key,
        {
          ...callbacks,
          frame: async () => "sample",
          bind: undefined,
          zoom: undefined,
          point: undefined,
          request: async (url) =>
            Response.json(
              url.endsWith("/health")
                ? { status: "ok" }
                : { text: recognize() },
            ),
        },
        Transport,
      );
      live = this;
    }
  }
  const submit = loadCommand(
    t,
    Client,
    { typing: () => false },
    () => ({ x: 0, y: 0 }),
    {
      platform: "linux",
      config: { localVoice: true },
      listen: () => events.push("listen"),
    },
  );
  t.after(submit.stop);
  await submit.listen();
  const clip = async () => {
    for (let i = 0; i < 10; i++) live.audio(Buffer.alloc(640, 20));
    for (let i = 0; i < 60; i++) live.audio(Buffer.alloc(640));
    await tick();
  };
  await clip();
  assert.deepEqual(events, ["Open a draft"]);
  return { submit, live: () => live, events, clip };
}

for (const state of ["completed", "interrupted"]) {
  test(`Try again after a failed transcript never repeats the ${state} request`, async (t) => {
    let failed = false;
    const { submit, live, events, clip } = await localSpeech(t, () => {
      if (failed) throw TypeError("fetch failed");
      return "Open a draft";
    });
    if (state === "completed")
      await live().receive({
        method: "turn/completed",
        params: { threadId: "test", turn: { id: "turn", status: "completed" } },
      });
    failed = true;
    await clip();
    assert.equal(submit.last().notice.right.act, "retry");
    await submit.retry();
    assert.deepEqual(
      events,
      state === "completed"
        ? ["Open a draft", "listen"]
        : ["Open a draft", "interrupt", "listen"],
    );
  });
}

test("a paused request is still there when “Carry on” is what they say next", async (t) => {
  const replies = ["Open a draft", "Carry on"];
  const { submit, live, events, clip } = await localSpeech(t, () =>
    replies.shift(),
  );
  live().fail("Paused · The target changed. Ask again.");
  await submit.listen("again");
  await clip();
  assert.deepEqual(replies, []);
  submit.next("carry");
  await tick();
  assert.equal(events.length, 2);
  assert.match(events[1], /^Carry on with this request.*Open a draft$/);
});

test("a paused request stays if listening fails before anybody spoke", async (t) => {
  const { submit, live, events } = await localSpeech(t, () => "Open a draft");
  live().fail("Paused · The target changed. Ask again.");
  await submit.listen("again");
  live().fail("Voice stopped. Check your microphone and try again.");
  submit.next("retry");
  await tick();
  assert.deepEqual(events, ["Open a draft", "Open a draft"]);
});

test("Try again keeps the recognized request after background noise", async (t) => {
  const replies = ["Open a draft", ""];
  const { submit, live, events, clip } = await localSpeech(t, () =>
    replies.shift(),
  );
  await clip();
  assert.deepEqual(replies, []);
  assert.equal(live().current.id, "turn");
  live().fail("ChatGPT request interrupted.");
  assert.equal(submit.last().notice.right.act, "retry");
  await submit.retry();
  assert.deepEqual(events, ["Open a draft", "Open a draft"]);
});

for (const platform of ["darwin", "win32", "linux"]) {
  test(
    platform +
      " window selection binds the pre-shortcut foreground identity and native geometry",
    async (t) => {
      let generation = 1;
      const pid = process.pid + 100;
      let scale = platform === "win32" ? 2 : 1;
      const bounds = { x: -600, y: 20, width: 600, height: 480 };
      const frame = Object.fromEntries(
        Object.entries(bounds).map(([k, v]) => [k, v * scale]),
      );
      const handle = { darwin: "941", win32: "942", linux: "943" }[platform];
      const desktopCapturer = {
        getSources: async ({ types }) => {
          assert.deepEqual(types, ["window"]);
          return [{ id: "window:" + handle + ":0" }, { id: "window:99:0" }];
        },
      };
      const access = {
        close() {},
        focus: async () => ({
          window: "stable-" + generation,
          source: "943",
          frame,
        }),
      };
      const submit = loadCommand(
        t,
        class {
          constructor() {
            assert.fail("no model");
          }
        },
        { active: () => 942n, monitorPixels: assert.fail },
        () => ({ x: 0, y: 0 }),
        {
          platform,
          desktopCapturer,
          access,
          scale: () => scale,
          frontWindow: () => pid + ":" + generation,
          macSource: (owner, rect) =>
            owner === pid && rect === frame ? "941" : null,
        },
      );
      t.after(submit.stop);
      await submit.bar.showFromShortcut();
      generation++;
      await submit({}, "use this window");
      assert.equal(
        submit.bar.selection(),
        null,
        "never authorize a replacement that reused an ID",
      );
      await submit.bar.showFromShortcut();
      await submit({}, "use this window");
      const pin = submit.bar.selection();
      assert.equal(pin?.id, handle);
      assert.deepEqual(pin.frame, frame);
      assert.deepEqual(pin.display.bounds, bounds);
      if (platform === "win32")
        assert.deepEqual(submit.bar.inputPixels(), frame);
      assert.deepEqual(await submit.bar.source(), {
        video: { id: "window:" + handle + ":0" },
      });
      scale = 1.5;
      assert.equal(
        await submit.bar.source(),
        null,
        "fail closed if the scale changes",
      );
      scale = platform === "win32" ? 2 : 1;
      generation++;
      assert.equal(
        await submit.bar.source(),
        null,
        "changed owner is never shared",
      );
    },
  );
}

// The helper that knows the window isn't running at first, and leaves on Stop.
test("Windows starts its helper again to choose and check one window", async (t) => {
  const { createKeys } = require("../app/controls/windows");
  const { PassThrough } = require("node:stream");
  const token = "a".repeat(64);
  const frame = { x: 0, y: 0, width: 600, height: 480 };
  const helpers = [];
  let answers = true;
  let front = 942n;
  const keys = createKeys(() => {
    const child = Object.assign(new EventEmitter(), { exitCode: null });
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => (child.exitCode = 0);
    child.stdin.on("data", (line) => {
      const { id, self } = JSON.parse(line);
      if (!answers) return;
      const focus = self && { window: token, frame };
      setImmediate(() =>
        child.stdout.write(JSON.stringify({ id, focus }) + "\n"),
      );
    });
    helpers.push(child);
    return child;
  });
  t.after(keys.dispose);
  const running = () => helpers.filter((h) => h.exitCode === null).length;
  const submit = loadCommand(
    t,
    class {
      constructor() {
        assert.fail("no model");
      }
    },
    { active: () => front, monitorPixels: assert.fail },
    () => ({ x: 0, y: 0 }),
    {
      platform: "win32",
      frontWindow: () => null,
      access: {
        close: (options) => keys.close(options),
        warm: (signal) => keys.warm(signal),
        focus: () => keys.focus(),
      },
      desktopCapturer: { getSources: async () => [{ id: "window:942:0" }] },
    },
  );
  t.after(submit.stop);
  const select = async () => {
    await submit.bar.showFromShortcut();
    await submit({}, "use this window");
    return submit.last().text;
  };
  for (const attempt of ["first", "again"]) {
    assert.equal(await select(), "Using this window only.", attempt);
    assert.equal(submit.bar.selection().token, token);
    assert.equal(running(), 1);
  }
  // Another window came to the front while the helper was starting.
  submit.stop();
  let opening = submit.bar.showFromShortcut();
  await Promise.resolve();
  front = 943n;
  await opening;
  front = 942n;
  await submit({}, "use this window");
  assert.match(submit.last().text, /^Focus the window/);
  assert.equal(submit.bar.selection(), null);

  // Pressing the shortcut twice while it starts still chooses that window.
  submit.stop();
  let shown = 0;
  submit.bar.focus = () => shown++;
  submit.bar.isFocused = () => shown > 0;
  opening = [submit.bar.showFromShortcut(), submit.bar.showFromShortcut()];
  await Promise.all(opening);
  assert.equal(shown, 1);
  submit.bar.isFocused = () => false;
  await submit({}, "use this window");
  assert.equal(submit.last().text, "Using this window only.");

  // It left by itself, and the next picture still comes from that window.
  keys.dispose();
  assert.equal(running(), 0);
  assert.deepEqual(await submit.bar.source(), {
    video: { id: "window:942:0" },
  });

  // Stop doesn't wait for a helper that never answers, and chooses nothing.
  submit.stop();
  assert.equal(running(), 0);
  answers = false;
  opening = submit.bar.showFromShortcut();
  await tick();
  assert.equal(running(), 1);
  submit.stop();
  await opening;
  assert.equal(running(), 0);
  assert.equal(submit.bar.selection(), null);
});

// Windows 11 26H2 refuses live video of the screen to an app like this one.
function refusal(t, { off = false, empty = false } = {}) {
  const refused =
    "Opensky couldn’t see the screen. Check screen capture in Windows Settings.";
  const seen = { live: 0, sizes: [], screens: 1 };
  const image = (name, width, height) => ({
    isEmpty: () => empty,
    getSize: () => ({ width, height }),
    crop: ({ x, y, width, height }) =>
      image(name + [x, y, width, height], width, height),
    resize: ({ width: wide }) => image(name + "<" + wide, wide, wide / 2),
    toJPEG: () => Buffer.from(name),
    toDataURL: () => name,
  });
  const command = loadCommand(
    t,
    class {},
    {
      monitorPixels: () => ({ x: 0, y: 0, width: 2000, height: 1000 }),
      primaryScreen: () => 0,
    },
    () => ({ x: 0, y: 0 }),
    {
      platform: "win32",
      capturesOff: () => off,
      media: () => (seen.live++, seen.answer ?? { error: refused }),
      desktopCapturer: {
        async getSources({ types, thumbnailSize }) {
          assert.deepEqual(types, ["screen"]);
          seen.sizes.push(thumbnailSize);
          const { width, height } = thumbnailSize;
          return [
            {
              id: "screen:0:0",
              display_id: "1",
              thumbnail: image("still", width, height),
            },
          ];
        },
      },
    },
  );
  const read = async (kind, arg) => {
    const got = await command.bar.take(kind, arg);
    const words = (url) => Buffer.from(url.split(",")[1], "base64").toString();
    return typeof got === "string"
      ? got
      : { ...got, frame: words(got.frame), image: words(got.image) };
  };
  return { seen, read, refused, command };
}
test("if Windows refuses live video of the screen, Opensky takes single pictures", async (t) => {
  const { seen, read, command, refused } = refusal(t);
  // The bar says this only for that.
  const bar = fs.readFileSync(require.resolve("../app/bar.js"), "utf8");
  assert(bar.includes(`const refused =\n  "${refused}";`));
  const jpeg = "data:image/jpeg;base64,";
  const frame = jpeg + Buffer.from("still<1440").toString("base64");
  assert.equal(await read("frame"), frame);
  assert.deepEqual(seen.sizes, [{ width: 2000, height: 1000 }]);
  // It doesn't ask for live video again before every picture.
  assert.equal(await read("frame"), frame);
  assert.equal(
    await read("crop", { x: 100, y: 200, w: 500, h: 250 }),
    "still200,200,1000,250",
  );
  const { image, region } = await read("zoom", {
    x: 100,
    y: 200,
    w: 500,
    h: 250,
  });
  assert.equal(image, "still200,200,1000,250");
  assert.deepEqual(region, { x: 100, y: 200, w: 500, h: 250 });
  assert.equal(seen.live, 1);
  assert.equal(seen.sizes.length, 4);
  // A recording needs live video.
  await assert.rejects(read("record", 5), /couldn’t see the screen/);
  // The next request tries live video first.
  command.bar.release();
  seen.answer = "live";
  assert.equal(await read("frame"), "live");
});
test("single pictures never go around a choice in Windows", async (t) => {
  const { read, refused, seen } = refusal(t, { off: true });
  await assert.rejects(read("frame"), { message: refused });
  assert.equal(seen.sizes.length, 0);
});
test("an empty single picture is no picture", async (t) => {
  const { read, refused } = refusal(t, { empty: true });
  await assert.rejects(read("frame"), { message: refused });
});
test("only a refusal by Windows leads to single pictures", async (t) => {
  const { read, seen } = refusal(t);
  seen.answer = { error: "Cancelled" };
  await assert.rejects(read("frame"), { message: "Cancelled" });
  assert.equal(seen.sizes.length, 0);
});
test("each of Windows’ settings for pictures of the screen counts", () => {
  const { capturesOff, consent, ...roots } = require("../app/windows-capture");
  const { localMachine, currentUser } = roots;
  assert.equal(
    capturesOff(() => undefined),
    false,
  );
  assert.equal(
    capturesOff((root, key, name) => (name === "Value" ? "Allow" : 0)),
    false,
  );
  for (const root of [localMachine, currentUser])
    for (const key of [consent, consent + "\\NonPackaged"])
      assert.equal(
        capturesOff((at, of) => (at === root && of === key ? "Deny" : "Allow")),
        true,
      );
  assert.equal(
    capturesOff((root) => (root === localMachine ? 2 : "Allow")),
    true,
  );
  // If Windows doesn't say, nobody gets around it.
  assert.equal(
    capturesOff(() => {
      throw Error("denied");
    }),
    true,
  );
});
test(
  "Windows’ settings for pictures of the screen can be read",
  { skip: process.platform !== "win32" },
  () => {
    const { stored, localMachine } = require("../app/windows-capture");
    const version = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    assert.match(stored(localMachine, version, "CurrentBuild"), /^\d{5,}$/);
    assert.equal(
      stored(localMachine, version, "CurrentMajorVersionNumber"),
      10,
    );
    assert.equal(stored(localMachine, version, "Not there"), undefined);
    assert.equal(stored(localMachine, version + "\\None", "Value"), undefined);
  },
);
