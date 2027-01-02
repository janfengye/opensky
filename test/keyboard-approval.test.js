const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { linux } = require("../app/linux");

// Run the real batch dispatcher and Guard on a desktop with two windows.
// The screen image is identical when only the keyboard focus changes.
function desktop(platform, client, extra = {}, wait = async () => {}, app) {
  const state = {
    client,
    app,
    focus: "editor",
    frame: 1,
    keys: [],
    approvals: [],
    moves: [],
    clicks: [],
    x: 500,
  };
  const driver = {
    ...extra,
    typing: () => false,
    move: (p) => state.moves.push([p.x, p.y]),
    pressing: () => false,
    click(p) {
      state.clicks.push([p.x, p.y]);
      state.focus = "editor";
      state.frame++;
    },
    press: (key) => state.keys.push([state.focus, key]),
    // A Mac gets a list of key events.
    type: (text) => state.keys.push([state.focus, [text].flat().join("")]),
    ...(platform === "win32" && {
      active: () => state.focus,
      cursorPixels: () => ({ x: state.x, y: 500 }),
      monitorPixels: (bounds) => bounds,
      letForward() {},
    }),
    ...(platform === "linux" && { keyboardTarget: async () => state.focus }),
  };
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  const mocks = {
    electron: {
      app: {
        commandLine: { appendSwitch() {} },
        requestSingleInstanceLock: () => false,
        quit() {},
        on() {},
      },
      ipcMain,
      globalShortcut: { unregister() {}, isRegistered: () => false },
      systemPreferences: { isTrustedAccessibilityClient: () => true },
      screen: {
        getPrimaryDisplay: () =>
          state.displays?.[0] ?? { bounds, scaleFactor: 1 },
        getAllDisplays: () => state.displays ?? [],
        getDisplayMatching: ({ x, width }) =>
          state.displays.findLast((d) => d.bounds.x <= x + width / 2),
        getDisplayNearestPoint: ({ x }) =>
          state.displays.findLast((d) => d.bounds.x <= x),
        getCursorScreenPoint: () => ({ x: state.x, y: 500 }),
        dipToScreenPoint: (point) => point,
        screenToDipPoint: (point) => point,
        dipToScreenRect: (_, rect) => rect,
      },
    },
    "./native": driver,
    // Never raise a real window.
    "./controls/forward-mac": {
      bringForward: async (point) => state.onForward?.(point) ?? false,
    },
    "./controls/window-mac": {
      windows: () =>
        "windows" in state ? state.windows : [{ frame: state.foreground }],
    },
    "./setup-window": {},
    "./presence": {},
    "./linux": { linux: () => driver },
    "./updates": { Updates: class {} },
    "node:child_process": {
      spawn(file) {
        state.onLaunch(file);
        const child = new EventEmitter();
        child.unref = () => {};
        queueMicrotask(() => child.emit("spawn"));
        return child;
      },
      execFile(file, args, done) {
        assert.equal(file, "/usr/bin/open");
        state.onOpen(args);
        done(null);
      },
    },
    "./controls/platform": {
      platformAccess: () => ({ close() {}, run: async () => null }),
    },
    "./controls/front": {
      ...require("../app/controls/front"),
      LastApp: class extends require("../app/controls/front").LastApp {
        constructor(options) {
          super({
            ...options,
            top: () => null,
            activate: (pid) => !!(state.app = { pid }),
          });
        }
      },
      frontApp: () => state.app ?? null,
      frontWindow: () => state.answers?.shift() ?? state.focus,
    },
    "./controls/review": {
      reviewing: () => false,
      reviewCount: () => 0,
      patchMatches: (a, b) => a === b,
      async approve({ step }) {
        state.approvals.push(step.action);
        if (step.action !== "click") await state.onReview?.();
        return true;
      },
    },
    "node:timers/promises": {
      setTimeout: async (ms) => (await wait(ms), state.wait?.(ms)),
    },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  // Skip native startup and replace only the display, timing and input.
  const boot = compileFunction(
    readFileSync(filename, "utf8") +
      "\nlive = state.client;" +
      `\nconfig = { reviewMode: "all" };
      bar = { isDestroyed: () => false, isFocused: () => false, webContents: { send() {} } };
      visibility = { park: () => false, restore() {}, review() {} };
      guard.read = async () => String(state.frame);
      guard.delay = async () => {};
      return { act, cancel, guard, config, arm, disarm, rememberRequest,
        place: () => followScreen(),
        point: () => cursor(),
        shared: () => shared().id,
        // The person clicks the bar while voice is on.
        clickBar(working) {
          voice = true;
          busy = working;
          barFocused();
          if (working) finish("Paused. You took over.", "paused");
        },
        listen() { voice = true; },
        release,
        show,
        here() {
          config.provider = "here";
          return connect();
        },
        see() {
          return this.here().frame();
        },
        barFocused,
        typeInBar: () => barTyped({ type: "keyDown" }),
        remap(win) {
          bar = win;
          return visibility = new Visibility(bar, driver);
        },
        stop: () => ipcMain.emit("stop", { sender: bar.webContents }) };`,
    ["require", "process", "state"],
    { filename },
  );
  const api = boot(
    (name) => mocks[name] ?? load(name),
    { platform, env: {}, argv: [], pid: process.pid },
    state,
  );
  return Object.assign(state, api, { driver, ipcMain });
}

const click = { action: "click", x: 500, y: 500 };
const type = { action: "type", text: "hello" };
const press = { action: "press", text: "enter" };

// Only run in the new virtual display created by the Linux workflow.
// Count what the two windows received, independently of the driver.
if (process.env.OPENSKY_TEST_XVFB === "1")
  test(
    "X11 delivers text and Tab only to the approved window",
    { timeout: 20000 },
    async (t) => {
      assert.equal(process.platform, "linux");
      assert.match(process.env.DISPLAY, /^:\d+$/);
      assert.match(process.env.XAUTHORITY, /\/xvfb-run\.[^/]+\/Xauthority$/);
      const child = require("node:child_process").spawn(
        "/usr/bin/python3",
        ["-I", "-u", require("node:path").join(__dirname, "x11-fields.py")],
        { stdio: ["pipe", "pipe", "inherit"] },
      );
      const lines = require("node:readline").createInterface({
        input: child.stdout,
      });
      t.after(() => {
        lines.close();
        child.kill();
      });
      const output = lines[Symbol.asyncIterator]();
      async function read(request) {
        child.stdin.write(request + "\n");
        const { done, value } = await output.next();
        assert.equal(done, false, "The X11 test windows exited early");
        return JSON.parse(value);
      }
      const native = linux();
      // Accents and the euro sign need temporary key mappings on US X11.
      const text = "a42 café é€";
      for (const mode of ["same", "switch", "stop"]) {
        assert.deepEqual(await read("reset"), ["", "", 0, 0]);
        const desk = desktop("linux");
        desk.driver.keyboardTarget = native.keyboardTarget;
        desk.driver.press = native.press;
        desk.driver.type = async (text, signal) => {
          await native.type(text, signal);
          if (mode === "switch") await read("switch");
          if (mode === "stop") desk.stop();
        };
        desk.guard.read = async () => JSON.stringify(await read("state"));
        const task = desk.act([
          { action: "type", text },
          { action: "press", text: "tab" },
        ]);
        if (mode === "same") await task;
        else
          await assert.rejects(
            task,
            mode === "switch" ? /target changed/ : /aborted|Cancelled/,
          );
        assert.deepEqual(desk.approvals, ["type"]);
        assert.deepEqual(
          await read("state"),
          mode === "same" ? [text, "", 1, 0] : ["a", "", 0, 0],
        );
      }
    },
  );

// XWayland can move focus to the voice bar just after showInactive returns.
const turn = () => new Promise(setImmediate);
function hyprland() {
  const releases = [];
  const desk = desktop("linux", null, {
    hypr: true,
    cursor: async () => ({ x: desk.x, y: 500 }),
    monitor: async () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    async activeWindow() {
      if (focused) return { pid: process.pid, address: "0x22" };
      return {
        pid: process.pid + 1,
        address: desk.focus === "editor" ? "0x11" : "0x33",
      };
    },
    release(signal, window) {
      const next = Promise.withResolvers();
      releases.push({ ...next, signal, window });
      return next.promise;
    },
  });
  delete desk.driver.keyboardTarget;
  let visible = true,
    focused = false;
  const focus = () => {
    focused = true;
    win.emit("focus");
  };
  const blur = () => {
    focused = false;
    win.emit("blur");
  };
  const win = Object.assign(new EventEmitter(), {
    webContents: Object.assign(new EventEmitter(), { send() {} }),
    isFocused: () => focused,
    isVisible: () => visible,
    isDestroyed: () => false,
    getBounds: () => ({ x: 400, y: 480, width: 200, height: 40 }),
    hide() {
      visible = false;
    },
    showInactive() {
      visible = true;
      queueMicrotask(focus);
    },
  });
  win.on("focus", desk.barFocused);
  const visibility = desk.remap(win);
  const remap = async () => {
    assert.equal(visibility.park(), true);
    visibility.restore();
    await turn();
  };
  const down = () => desk.act([{ action: "press", text: "down" }], true);
  return { desk, win, releases, focus, blur, remap, down };
}

test("Hyprland waits for both a successful release and blur in either order", async () => {
  for (const blurFirst of [false, true]) {
    const { desk, releases, blur, remap, down } = hyprland();
    await down();
    await remap();
    assert.equal(releases.length, 1);
    const pending = down();
    if (blurFirst) blur();
    else releases[0].resolve();
    await turn();
    assert.deepEqual(desk.keys, [["editor", "down"]]);
    if (blurFirst) releases[0].resolve();
    else blur();
    await pending;
    assert.deepEqual(desk.keys, [
      ["editor", "down"],
      ["editor", "down"],
    ]);
  }
});

test("after a click on the bar, the next spoken request goes on in their app", async (t) => {
  let tick;
  t.mock.method(global, "setInterval", (fn) => ((tick = fn), {}));
  t.mock.method(global, "clearInterval", () => {});
  for (const platform of ["darwin", "linux"])
    for (const working of [false, true])
      for (const then of ["speak", "type", "stuck"]) {
        const desk = desktop(platform);
        const ends = [];
        let focused = true;
        const lift = () => (focused = then === "stuck");
        desk.remap({
          isDestroyed: () => false,
          isFocused: () => focused,
          isVisible: () => true,
          // X11 leaves the keyboard in a window that only asks to lose it.
          blur: () => platform === "darwin" && lift(),
          hide: lift,
          showInactive() {},
          webContents: {
            send: (_, name, data) => name === "end" && ends.push(data.kind),
          },
        });
        desk.clickBar(working);
        assert.equal(ends.splice(0).length, working ? 1 : 0);
        // The next letters belong in the bar, so it keeps the keyboard.
        if (then === "type") desk.typeInBar();
        desk.arm();
        await tick();
        const where = [platform, working, then].join();
        assert.deepEqual(ends, then === "speak" ? [] : ["paused"], where);
        desk.arm();
        const press = desk.act([{ action: "press", text: "down" }], true);
        if (then === "speak") await press;
        else await assert.rejects(press, /took control/);
        assert.equal(desk.keys.length, then === "speak" ? 1 : 0, where);
        desk.disarm();
      }
});

test("a Mac's first picture waits until their app has been back for a moment", async (t) => {
  let tick;
  t.mock.method(global, "setInterval", (fn) => ((tick = fn), {}));
  t.mock.method(global, "clearInterval", () => {});
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  for (const typed of [false, true]) {
    const pause = async (ms) => void (now += ms);
    const desk = desktop("darwin", null, {}, pause, { pid: 42 });
    let focused = true;
    let taken;
    const webContents = {
      send(_, name, data) {
        if (name !== "media") return;
        taken = now;
        desk.ipcMain.emit("result", { sender: webContents }, data.id, "shot");
      },
    };
    desk.remap({
      isDestroyed: () => false,
      isFocused: () => focused,
      isVisible: () => true,
      blur: () => (focused = false),
      hide() {},
      showInactive() {},
      webContents,
    });
    // A busy Mac says yes at once and takes 200 ms to do it.
    let back = Infinity;
    Object.defineProperty(desk, "app", {
      get: () => ({ pid: now >= back ? 42 : process.pid }),
      set: () => (back = Math.min(back, now + 200)),
    });
    if (typed) await desk.release();
    else {
      desk.clickBar(false);
      desk.arm();
      void tick();
    }
    assert.equal(await desk.see(), "shot");
    // The ring around the text box fades in from here.
    assert.ok(taken - back >= 250, `${typed}: ${taken - back} ms`);
    desk.disarm();
    desk.cancel();
  }
});

test("a Mac brings their app forward again after a click on the bar", async (t) => {
  let tick;
  t.mock.method(global, "setInterval", (fn) => ((tick = fn), {}));
  t.mock.method(global, "clearInterval", () => {});
  // After a quick second click, macOS can bring Opensky forward without telling
  // it, and then the bar doesn't look focused.
  for (const told of [true, false]) {
    const desk = desktop("darwin", null, {}, undefined, { pid: 42 });
    const ends = [];
    let focused = told;
    desk.remap({
      isDestroyed: () => false,
      isFocused: () => focused,
      isVisible: () => true,
      // The bar lets go, but macOS leaves Opensky in front.
      blur: () => (focused = false),
      webContents: {
        send: (_, name, data) => name === "end" && ends.push(data.kind),
      },
    });
    // macOS made Opensky the app in front, so keys would go nowhere.
    desk.app = { pid: process.pid };
    const { type: send } = desk.driver;
    const where = [];
    desk.driver.type = (text) => (where.push(desk.app.pid), send(text));
    desk.clickBar(false);
    desk.arm();
    await tick();
    assert.equal(desk.app.pid, 42);
    await desk.act([type], true);
    assert.deepEqual(where, [42]);
    assert.deepEqual(ends, []);
    desk.disarm();
  }
});

test("Hyprland monitors the next request without mistaking a pending release for takeover", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let tick;
  t.mock.method(global, "setInterval", (fn) => {
    tick = fn;
    return {};
  });
  for (const success of [true, false]) {
    const { desk, win, releases, blur, remap } = hyprland();
    const ends = [];
    win.webContents.send = (_, name, data) => {
      if (name === "end") ends.push(data.kind);
    };
    await remap();
    desk.arm();
    const pending = tick();
    await turn();
    assert.deepEqual(ends, []);
    blur();
    if (success) releases[0].resolve();
    else releases[0].reject(Error("refused"));
    await pending;
    desk.disarm();
    assert.deepEqual(ends, success ? [] : ["paused"]);
    assert.deepEqual(desk.keys, []);
  }
});

test("Hyprland never sends a key after a failed or interrupted handoff", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const reason of [
    "refused",
    "blur then refusal",
    "timeout",
    "Stop",
    "bar",
    "window",
    "mouse button",
    "key",
  ]) {
    const { desk, win, releases, blur, focus, remap, down } = hyprland();
    await remap();
    assert.equal(releases.length, 1);
    const pending = assert.rejects(
      down(),
      /took control|target changed|aborted|cancelled/i,
    );
    await turn();
    if (reason !== "refused") blur();
    if (reason === "Stop") desk.stop();
    if (reason === "bar") focus();
    if (reason === "window") desk.focus = "chat";
    if (reason === "mouse button")
      win.webContents.emit("before-mouse-event", {}, { type: "mouseDown" });
    if (reason === "key")
      win.webContents.emit("before-input-event", {}, { type: "keyDown" });
    if (reason === "timeout") t.mock.timers.tick(1000);
    await turn();
    assert.deepEqual(desk.keys, [], reason);
    if (reason === "refused" || reason === "blur then refusal")
      releases[0].reject(Error("refused"));
    else releases[0].resolve();
    await pending;
    assert.deepEqual(desk.keys, [], reason);
    assert.equal(win.listenerCount("blur"), 0);
    assert.equal(win.listenerCount("focus"), 1);
  }
});

test("a bar that Hyprland gave the keyboard isn’t taken for a click", async () => {
  for (const then of ["answer", "early answer", "click", "refusal", "Stop"]) {
    const { desk, releases, focus, blur } = hyprland();
    const client = desk.here();
    await client.act([{ action: "press", text: "down" }], true);
    client.prepare();
    // The bar comes back so people can press Stop, and Hyprland focuses it.
    const answered = client.showStop();
    await turn();
    assert.deepEqual(
      releases.map(({ window }) => window.address),
      ["0x11"],
    );
    const early = then === "early answer" && answered();
    await turn();
    if (then === "Stop") desk.stop();
    if (then === "refusal") releases[0].reject(Error("refused"));
    blur();
    releases[0].resolve();
    await turn();
    if (then === "click") focus();
    if (then === "Stop") await assert.rejects(answered(), /Cancelled/);
    else if (then === "click" || then === "refusal")
      await assert.rejects(answered(), /took control/);
    else await (early || answered());
    desk.disarm();
    desk.cancel();
  }
});

test("Hyprland may bring their window back by itself, but no other one", async () => {
  for (const back of ["editor", "chat"]) {
    const { desk, releases, blur, remap, down } = hyprland();
    const { activeWindow } = desk.driver;
    await down();
    // The answer about the bar is from before the mouse moved.
    const late = Promise.withResolvers();
    let calls = 0;
    desk.driver.activeWindow = () =>
      ++calls === 2 ? late.promise : activeWindow();
    await remap();
    desk.focus = back;
    blur();
    late.resolve({ pid: process.pid, address: "0x22" });
    if (back === "editor") await down();
    else await assert.rejects(down(), /took control/);
    // Another request to change the focus would give it to the bar again.
    assert.deepEqual(releases, []);
    assert.equal(desk.keys.length, back === "editor" ? 2 : 1);
  }
});

test("a picture waits until the bar has let go of the keyboard on Hyprland", async () => {
  const { desk, win, releases, focus, blur } = hyprland();
  let waits = 0;
  desk.wait = () => ++waits === 3 && blur();
  focus();
  const released = desk.release();
  await turn();
  releases[0].resolve();
  await released;
  assert.equal(waits, 3);
  // Otherwise, the bar would stay in front of what it should show.
  assert.equal(win.isFocused(), false);
  // It can't wait forever.
  desk.wait = () => ++waits;
  focus();
  const stuck = desk.release();
  await turn();
  releases[1].resolve();
  await stuck;
  assert.ok(waits < 40);
});

test("a picture waits until the name of a button has faded on Hyprland", async () => {
  for (const [x, wait] of [
    [500, 200],
    [700, 55],
  ]) {
    const { desk } = hyprland();
    const waits = [];
    desk.x = x;
    desk.wait = (ms) => waits.push(ms);
    desk.here().prepare();
    await turn();
    assert.deepEqual(waits, [wait]);
    desk.cancel();
  }
});

test("opening a visible bar on Hyprland gives it the keyboard", async () => {
  const { desk, win, focus } = hyprland();
  const order = [];
  Object.assign(win, {
    hide: () => order.push("hide"),
    show: () => (order.push("show"), focus()),
    focus: () => order.push("focus"),
  });
  await desk.show();
  assert.deepEqual(order.splice(0), ["hide", "show", "focus"]);
  // It already has it.
  await desk.show();
  assert.deepEqual(order, ["show", "focus"]);
});

test("Hyprland hears that the bar comes back quietly before it does", async () => {
  for (const works of [true, false]) {
    const { desk, win, remap } = hyprland();
    const order = [];
    const quiet = Promise.withResolvers();
    desk.driver.quiet = () => (order.push("quiet"), quiet.promise);
    win.showInactive = () => order.push("bar");
    await remap();
    assert.deepEqual(order, ["quiet"]);
    if (works) quiet.resolve();
    else quiet.reject(Error("An older Hyprland"));
    await turn();
    assert.deepEqual(order, ["quiet", "bar"]);
    desk.stop();
  }
});

test("moving the mouse during a Hyprland handoff doesn’t stop a key", async () => {
  const { desk, releases, blur, remap, down } = hyprland();
  await remap();
  const pending = down();
  await turn();
  desk.x += 80;
  blur();
  releases[0].resolve();
  await pending;
  assert.deepEqual(desk.keys, [["editor", "down"]]);
});

test("an old Hyprland release cannot authorize a new remap", async () => {
  const { desk, releases, blur, remap, down } = hyprland();
  await remap();
  blur();
  await remap();
  assert.equal(releases.length, 2);
  assert.ok(releases[0].signal.aborted);
  const pending = assert.rejects(down(), /took control/);
  blur();
  releases[0].resolve();
  await turn();
  assert.deepEqual(desk.keys, []);
  releases[1].reject(Error("refused"));
  await pending;
  assert.deepEqual(desk.keys, []);
});

test("Hyprland checks the window again after the release has finished", async () => {
  for (const where of ["other app", "bar"]) {
    const { desk, releases, blur, focus, remap, down } = hyprland();
    await remap();
    blur();
    releases[0].resolve();
    await turn();
    if (where === "bar") focus();
    else desk.focus = "chat";
    await assert.rejects(down(), /took control|target changed/);
    assert.deepEqual(desk.keys, []);
  }
});

for (const [when, read, steps] of [
  ["while checking the first step", 2, []],
  ["during the last cursor read", 3, []],
  ["between a wait and a key", 3, [{ action: "wait" }]],
]) {
  test("Hyprland rejects a different window " + when, async () => {
    const { desk, releases, blur, remap } = hyprland();
    await remap();
    blur();
    releases[0].resolve();
    await turn();
    let reads = 0;
    desk.driver.cursor = async () => {
      if (++reads === read) desk.focus = "chat";
      return { x: 500, y: 500 };
    };
    await assert.rejects(
      desk.act([...steps, { action: "press", text: "down" }], true),
      /took control|target changed/,
    );
    assert.deepEqual(desk.keys, []);
  });
}

test("a failed Hyprland handoff pauses only the interrupted request", async () => {
  const { desk, releases, blur, remap, down } = hyprland();
  await remap();
  blur();
  releases[0].reject(Error("release failed"));
  await assert.rejects(down(), /took control/);
  assert.deepEqual(desk.keys, []);
  await down();
  assert.deepEqual(desk.keys, [["editor", "down"]]);
});

test("a deliberate click on the remapped bar never starts a release", async () => {
  const { desk, win, releases, remap, down, blur } = hyprland();
  win.once("focus", () =>
    win.webContents.emit("before-mouse-event", {}, { type: "mouseDown" }),
  );
  await remap();
  blur();
  await assert.rejects(down(), /took control/);
  assert.deepEqual(releases, []);
  assert.deepEqual(desk.keys, []);
});

test("Hyprland does not repeat a reveal after Stop during a slow lookup", async () => {
  const { desk, win, releases, remap } = hyprland();
  const pending = Promise.withResolvers();
  desk.driver.activeWindow = () => pending.promise;
  const show = win.showInactive;
  let calls = 0;
  win.showInactive = () => {
    calls++;
    show();
  };
  await remap();
  desk.stop();
  pending.resolve({ pid: 10, address: "0x11" });
  await turn();
  assert.equal(calls, 1);
  assert.deepEqual(releases, []);
  assert.equal(win.listenerCount("blur"), 0);
});

test("a Hyprland bar that stays inactive never requests a focus change", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { desk, win, releases, remap, down } = hyprland();
  win.showInactive = () => {};
  await remap();
  t.mock.timers.tick(500);
  await down();
  assert.deepEqual(desk.keys, [["editor", "down"]]);
  assert.deepEqual(releases, []);
});

test("Mac app launches wait for the requested app file even with a localized name", async () => {
  for (const file of ["Notes.app", "Other.app"]) {
    const desk = desktop("darwin");
    desk.onOpen = (args) => {
      assert.deepEqual(args, ["-a", "Notes"]);
      desk.app = { file, id: "sample", name: "메모", pid: 1 };
      desk.focus = "new window";
      desk.frame++;
    };
    await desk.guard.observe(String(desk.frame));
    await desk.act([{ action: "open", text: "notes" }, press]);
    assert.deepEqual(
      desk.keys,
      file === "Notes.app" ? [["new window", "enter"]] : [],
    );
  }
});

// The app owns the checkbox and draws a focus ring even when it ignores a
// click. Judge the batch by what the app received, independently of its pixels.
function preferences(platform, role = "checkbox", state = false) {
  const desk = desktop(platform);
  const control = {
    role,
    state,
    id: "preview",
    name: "Preview",
    x: 440,
    y: 480,
    width: 120,
    height: 40,
  };
  desk.control = control;
  desk.guard.access.run = async (method, target) => {
    if (method === "snapshot")
      return { window: desk.focus, controls: [{ ...control }] };
    assert.equal(method, "matches");
    if (desk.clicks.length) await desk.onReadback?.();
    return (
      desk.focus === target.window &&
      Object.keys(control).every((key) => control[key] === target.control[key])
    );
  };
  const send = desk.driver.click;
  desk.driver.click = (p) => {
    send(p);
    desk.onClick?.();
  };
  return desk;
}

test("the shared pointer goes back for the look after Allow, and only on Linux", async () => {
  for (const platform of ["linux", "darwin"]) {
    const desk = preferences(platform, "link");
    const { move } = desk.driver;
    desk.driver.move = (p) => (move(p), (desk.x = p.x));
    // The pointer that ticked a box beside the link is in the picture.
    desk.x = 450;
    const picture = () => (desk.x === 450 ? "beside" : "away") + desk.frame;
    desk.guard.read = async () => picture();
    const see = async () => {
      await desk.point();
      const frame = picture();
      desk.guard.saw(frame, desk.guard.hands());
      await desk.guard.observe(frame);
    };
    await see();
    desk.guard.approve = async () => ((desk.x = 700), { clicks: 1 });
    const pay = { ...click, effect: "pay" };
    if (platform === "darwin") {
      await assert.rejects(desk.act([pay]), /target changed/);
      assert.deepEqual([desk.moves, desk.clicks], [[], []]);
      continue;
    }
    await desk.act([pay]);
    const back = [450, 500];
    assert.deepEqual(desk.moves, [back, [500, 500]]);
    assert.deepEqual(desk.clicks, [[500, 500]]);
    // Something else changed too, so nothing is clicked.
    desk.x = 450;
    await see();
    desk.guard.approve = async () => ((desk.x = 700), desk.frame++, true);
    await assert.rejects(desk.act([pay]), /target changed/);
    assert.deepEqual(desk.moves.slice(2), [back]);
    assert.equal(desk.clicks.length, 1);
  }
});

test("a focus ring on an unchanged checkbox cannot authorize the next keystroke", async () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    const desk = preferences(platform);
    await desk.guard.observe(String(desk.frame));
    const feedback = await desk.act([click, press]);
    assert.deepEqual(desk.clicks, [[500, 500]]);
    assert.deepEqual(desk.keys, []);
    assert.deepEqual(desk.approvals, ["click"]);
    assert.match(feedback, /skipped/);
    await desk.guard.observe(String(desk.frame));
    await assert.rejects(desk.act([click]), /target changed/);
    assert.equal(desk.clicks.length, 1);
  }
});

test("a verified toggle, selection or expansion lets the batch continue once", async () => {
  for (const role of ["checkbox", "switch", "tab", "radio", "menuitem"]) {
    const desk = preferences("darwin", role, role === "switch");
    let reads = 0;
    desk.onReadback = () => reads++;
    desk.onClick = () => {
      desk.control.state = !desk.control.state;
    };
    await desk.guard.observe(String(desk.frame));
    await desk.act([click, press]);
    assert.equal(reads, 1);
    assert.deepEqual(desk.clicks, [[500, 500]]);
    assert.deepEqual(desk.keys, [["editor", "enter"]]);
  }
});

test("an unreadable or replaced control cannot confirm a click, even after a redraw", async () => {
  for (const outcome of [
    { id: "replacement", state: true },
    { state: undefined },
    { x: 441, state: true },
  ]) {
    const desk = preferences("darwin");
    desk.onClick = () => Object.assign(desk.control, outcome);
    await desk.guard.observe(String(desk.frame));
    await desk.act([click, type]);
    assert.deepEqual(desk.keys, []);
    assert.equal(desk.guard.unverifiedClick, true);
    await desk.guard.observe(String(desk.frame));
    await assert.rejects(desk.act([click]), /target changed/);
    assert.equal(desk.clicks.length, 1);
  }
});

test("a toggle changed during approval is never clicked back", async () => {
  const desk = preferences("win32");
  await desk.guard.observe(String(desk.frame));
  desk.guard.approve = async () => {
    desk.control.state = true;
    return true;
  };
  await assert.rejects(desk.act([click, type]), /target changed/);
  assert.deepEqual(desk.clicks, []);
  assert.deepEqual(desk.keys, []);
});

test("Stop during readback discards the reply and cancels dependent input", async () => {
  const desk = preferences("darwin");
  desk.onClick = () => {
    desk.control.state = true;
  };
  desk.onReadback = () => desk.cancel();
  await desk.guard.observe(String(desk.frame));
  await assert.rejects(desk.act([click, press]), /aborted|Cancelled/);
  assert.deepEqual(desk.keys, []);
  assert.equal(desk.guard.takeFrame(), null);
});

test("taking over while a checkbox reports success still holds back typing", async () => {
  const desk = preferences("win32");
  let clicks = 0;
  desk.driver.clicks = () => clicks;
  desk.onClick = () => {
    desk.control.state = true;
    clicks++;
  };
  desk.onReadback = () => clicks++;
  await desk.guard.observe(String(desk.frame));
  await desk.act([click, type]);
  assert.deepEqual(desk.clicks, [[500, 500]]);
  assert.deepEqual(desk.keys, []);
  assert.equal(desk.guard.lost, true);
});

for (const platform of ["win32", "darwin", "linux"]) {
  for (const step of [type, press]) {
    test(
      platform + " blocks " + step.action + " if focus moves during approval",
      async () => {
        const desk = desktop(platform);
        desk.onReview = () => (desk.focus = "chat");
        const error = await desk.act([click, step]).catch((e) => e);
        assert.deepEqual(desk.approvals, ["click", step.action]);
        assert.deepEqual(desk.keys, []);
        assert.match(error.message, /target changed/);
      },
    );
    test(
      platform +
        " allows " +
        step.action +
        " in the window selected by a prior click",
      async () => {
        const desk = desktop(platform);
        desk.focus = "chat";
        await desk.act([click, step]);
        assert.deepEqual(desk.approvals, ["click", step.action]);
        assert(desk.keys.every(([window]) => window === "editor"));
        assert.equal(desk.keys.map(([, text]) => text).join(""), step.text);
      },
    );
  }
  test(platform + " rejects missing or lost keyboard focus", async () => {
    for (const before of [true, false]) {
      const desk = desktop(platform);
      if (before) desk.focus = null;
      else desk.onReview = () => (desk.focus = null);
      await assert.rejects(desk.act([press]), /target changed/);
      assert.deepEqual(desk.approvals, before ? [] : ["press"]);
      assert.deepEqual(desk.keys, []);
    }
  });
  test(
    platform + " still requires an unchanged screen and a live approval",
    async () => {
      for (const stop of [false, true]) {
        const desk = desktop(platform);
        desk.onReview = () => (stop ? desk.cancel() : desk.frame++);
        await assert.rejects(
          desk.act([type]),
          stop ? /aborted|Cancelled/ : /target changed/,
        );
        assert.deepEqual(desk.keys, []);
      }
    },
  );
}

test("Stop during a Hyprland double-click prevents the second click", async () => {
  const { desk } = hyprland();
  const started = Promise.withResolvers();
  const done = Promise.withResolvers();
  desk.driver.click = linux(
    { HYPRLAND_INSTANCE_SIGNATURE: "test" },
    async (file, args) => {
      desk.clicks.push([file, ...args]);
      started.resolve();
      await done.promise;
    },
  ).click;
  const pending = desk.act([{ ...click, action: "double_click" }]);
  await Promise.race([started.promise, pending]);
  desk.stop();
  done.resolve();
  await assert.rejects(pending, /aborted|Cancelled/);
  assert.deepEqual(desk.clicks, [["wlrctl", "pointer", "click", "left"]]);
});

test("Hyprland keeps native typing bound to the reviewed client between characters", async () => {
  for (const changed of ["xwayland", "owner", "focus", "none"]) {
    const desk = desktop("linux");
    const focus = { pid: process.pid + 1, address: "0x12", xwayland: false };
    const native = linux(
      { HYPRLAND_INSTANCE_SIGNATURE: "test" },
      async (file, args, text) => {
        if (file === "hyprctl") {
          assert.deepEqual(args, ["-j", "activewindow"]);
          return JSON.stringify(focus);
        }
        assert.equal(file, "wtype");
        desk.keys.push(text);
        desk.frame++;
        if (changed === "owner") focus.pid++;
        if (changed === "focus") focus.address = "0x13";
      },
    );
    desk.driver.type = native.type;
    desk.driver.keyboardTarget = native.keyboardTarget;
    desk.onReview = () => (focus.xwayland = changed === "xwayland");
    const task = desk.act([type, press]);
    if (changed === "none") {
      await task;
      assert.deepEqual(desk.keys, [...type.text, ["editor", "enter"]]);
    } else {
      await assert.rejects(
        task,
        changed === "xwayland" ? /Wayland/ : /target changed/,
      );
      assert.deepEqual(desk.keys, changed === "xwayland" ? [] : ["h"]);
    }
  }
});

test("Stop interrupts an X11 shortcut and releases its keys before the batch ends", async () => {
  const desk = desktop("linux");
  const started = Promise.withResolvers();
  const pendingKey = Promise.withResolvers();
  const held = new Set();
  const calls = [];
  desk.driver.press = linux({}, async (file, args, input, signal) => {
    assert.equal(file, "xdotool");
    calls.push(args);
    if (args[0] === "keyup") {
      assert.equal(signal, undefined);
      for (const key of args.slice(1)) held.delete(key);
      return;
    }
    for (const key of args.at(-1).split("+")) held.add(key);
    started.resolve();
    await pendingKey.promise;
    signal?.throwIfAborted();
    desk.keys.push(args.at(-1));
    held.clear();
  }).press;
  const pending = desk.act([
    { action: "press", text: "primary+shift+v" },
    type,
  ]);
  await Promise.race([started.promise, pending]);
  desk.stop();
  pendingKey.resolve();
  await assert.rejects(pending, /aborted|Cancelled/);
  assert.deepEqual(desk.keys, []);
  assert.deepEqual([...held], []);
  assert.deepEqual(desk.approvals, ["press"]);
  assert.deepEqual(calls, [
    ["key", "--clearmodifiers", "ctrl+shift+v"],
    ["keyup", "v", "shift", "ctrl"],
  ]);
});

test("X11 keeps repeated and non-layout characters intact, one code point at a time", async () => {
  const desk = desktop("linux");
  const text = "éé e\u0301 € 中文 😀\n";
  const sent = [];
  desk.driver.type = linux({}, async (file, args, value, signal) => {
    assert.equal(file, "xdotool");
    assert.deepEqual(args, [
      "type",
      "--clearmodifiers",
      "--delay",
      "12",
      "--file",
      "-",
    ]);
    assert.equal(signal, undefined);
    sent.push(value);
  }).type;
  await desk.act([{ action: "type", text }]);
  assert.deepEqual(sent, [...text]);
  assert.deepEqual(desk.approvals, ["type"]);
});

test("X11 stops on a focus change even during the last character, before Tab", async () => {
  for (const text of ["a😀b", "a"]) {
    for (const next of [[], [{ action: "press", text: "tab" }]]) {
      const desk = desktop("linux");
      // A helper already started keeps typing into the new window.
      desk.driver.type = (value) => {
        for (const char of value) {
          desk.keys.push([desk.focus, char]);
          desk.focus = "chat";
          desk.frame++;
        }
      };
      const result = await desk
        .act([{ action: "type", text }, ...next])
        .catch((e) => e);
      assert.deepEqual(desk.keys, [["editor", "a"]]);
      assert.deepEqual(desk.approvals, ["type"]);
      assert.match(result.message, /target changed/);
    }
  }
});

test("X11 cannot retarget the next key while waiting for typed text to appear", async () => {
  const desk = desktop("linux");
  desk.guard.read = async () => {
    if (desk.keys.length) {
      desk.focus = "chat";
      return "new window";
    }
    return "editor";
  };
  await assert.rejects(
    desk.act([
      { action: "type", text: "a" },
      { action: "wait" },
      { action: "press", text: "tab" },
    ]),
    /target changed/,
  );
  assert.deepEqual(desk.keys, [["editor", "a"]]);
});

test("X11 still allows Tab in the same window, with or without review", async () => {
  for (const local of [false, true]) {
    const desk = desktop("linux");
    desk.driver.type = (value) => {
      desk.keys.push([desk.focus, value]);
      desk.frame++;
    };
    await desk.act(
      [
        { action: "type", text: "aa" },
        { action: "press", text: "tab" },
      ],
      local,
    );
    assert.deepEqual(desk.keys, [
      ["editor", "a"],
      ["editor", "a"],
      ["editor", "tab"],
    ]);
    // Tab is navigation. Only the model's typing needs a question.
    assert.deepEqual(desk.approvals, local ? [] : ["type"]);
  }
});

test("X11 checks the original window after waiting for a spare key", async () => {
  for (const change of ["switch", "stop", "same"]) {
    const desk = desktop("linux", null, { x11: true });
    const native = linux(
      { DISPLAY: ":7" },
      async (file, args, text) => {
        assert.equal(file, "xdotool");
        if (args[0] === "getwindowfocus") return desk.focus;
        assert.equal(args[0], "type");
        desk.keys.push([desk.focus, text]);
      },
      async (_, send) => {
        if (change === "switch") desk.focus = "99";
        if (change === "stop") desk.stop();
        await send(true);
      },
    );
    desk.focus = "42";
    desk.driver.keyboardTarget = native.keyboardTarget;
    desk.driver.type = native.type;
    const pending = desk.act([{ action: "type", text: "…" }], true);
    if (change === "same") await pending;
    else
      await assert.rejects(
        pending,
        change === "stop" ? /aborted|Cancelled/ : /target changed/,
      );
    assert.deepEqual(desk.keys, change === "same" ? [["42", "…"]] : []);
  }
});

test("X11 checks for Stop, another window and a stale screen between characters", async () => {
  for (const [why, error] of [
    ["switched", /target changed/],
    ["stopped", /aborted|Cancelled/],
    ["stale", /stale screen/],
    ["missing", /target changed/],
  ]) {
    const desk = desktop("linux");
    let stale = false;
    desk.driver.keyboardTarget = async () => {
      if (desk.keys.length) {
        if (why === "switched") return "chat";
        if (why === "stopped") desk.cancel();
        if (why === "stale") stale = true;
        if (why === "missing") return null;
      }
      return desk.focus;
    };
    const batch = desk.act([type, press], false, () => {
      if (stale) throw Error("stale screen");
    });
    await assert.rejects(batch, error);
    assert.deepEqual(desk.keys, [["editor", "h"]]);
  }
});

test("X11 credits Live only for completed characters, including the focus check", async (t) => {
  const credits = [];
  let time = 0;
  t.mock.method(performance, "now", () => time);
  const desk = desktop("linux", { typingPause: (ms) => credits.push(ms) });
  desk.onReview = () => (time += 900);
  desk.driver.keyboardTarget = async () => {
    time += 5;
    return desk.focus;
  };
  const sent = [];
  desk.driver.type = async (value) => {
    time += 17;
    sent.push(value);
    if (sent.length === 2) throw Error("helper failed");
  };
  await assert.rejects(desk.act([type]), /helper failed/);
  assert.deepEqual(sent, ["h", "e"]);
  assert.deepEqual(credits, [5 + 17 + 12]);
});

test("Stop cancels typing before any later step", async () => {
  const desk = desktop("linux");
  const started = Promise.withResolvers();
  const helper = Promise.withResolvers();
  desk.driver.type = (_text, signal) => {
    started.resolve(signal);
    return helper.promise;
  };
  const pending = desk.act([type, press]);
  const signal = await Promise.race([started.promise, pending]);
  desk.stop();
  helper.resolve();
  await assert.rejects(pending, /aborted|Cancelled/);
  assert.equal(signal?.aborted, true);
  assert.deepEqual(desk.keys, []);
});

test("Stop during a pending focus lookup prevents dispatch, a moving mouse doesn’t", async () => {
  for (const stop of [true, false]) {
    const desk = desktop("linux");
    const lookup = Promise.withResolvers();
    const waiting = Promise.withResolvers();
    desk.onReview = () => {
      desk.driver.keyboardTarget = async () => {
        waiting.resolve();
        return lookup.promise;
      };
    };
    const pending = desk.act([press]);
    await Promise.race([waiting.promise, pending]);
    if (stop) desk.cancel();
    else desk.x += 100;
    lookup.resolve("editor");
    if (stop) await assert.rejects(pending, /aborted|Cancelled/);
    else await pending;
    assert.deepEqual(desk.keys, stop ? [] : [["editor", "enter"]]);
  }
});

// Opensky has its own pointer on a Mac and on Windows.
for (const platform of ["win32", "darwin"])
  test(platform + " keeps working while people move their mouse", async () => {
    const desk = desktop(platform);
    desk.onReview = () => (desk.x += 200);
    const far = { action: "click", x: 700, y: 300 };
    await desk.act([far, type]);
    assert.deepEqual(desk.clicks, [[700, 300]]);
    assert.equal(desk.keys.map(([, text]) => text).join(""), "hello");
    // The last move hands the mouse back. It isn't left on the target.
    assert.notDeepEqual(desk.moves.at(-1), [700, 300]);
  });
for (const platform of ["win32", "darwin"])
  test(
    platform + " never sends a local click back to the start of a drag",
    async () => {
      for (const action of ["click", "double_click", "right_click"]) {
        const desk = desktop(platform);
        let held = true;
        desk.driver.pressing = () => {
          if (!held) return false;
          held = false;
          desk.x = 700;
          return true;
        };
        await assert.rejects(desk.act([{ action }], true), /You took control/);
        assert.deepEqual(desk.clicks, []);
        assert.deepEqual(desk.moves, []);
        // A fresh command can click exactly where the pointer is now.
        await desk.act([{ action }], true);
        assert.deepEqual(desk.clicks, [[700, 500]]);
      }
    },
  );
test("darwin brings a window forward first, then clicks once", async () => {
  const desk = desktop("darwin");
  const seen = [];
  let held = 3;
  desk.driver.pressing = () => held > 0 && held--;
  desk.onForward = ({ x, y }) => {
    seen.push([x, y, held, desk.clicks.length]);
    return true;
  };
  await desk.act([click]);
  // Not while a mouse button is down, and not after the click.
  assert.deepEqual(seen, [[500, 500, 0, 0]]);
  assert.deepEqual(desk.clicks, [[500, 500]]);
  // Something else came up with it, or its picture changed.
  const over = desktop("darwin");
  over.onForward = () => {
    throw Error("Paused · The target changed. Ask again.");
  };
  await assert.rejects(over.act([click]), /target changed/);
  const redrawn = desktop("darwin");
  redrawn.onForward = () => !!(redrawn.frame += 1);
  await assert.rejects(redrawn.act([click]), /target changed/);
  assert.deepEqual([over.clicks, redrawn.clicks], [[], []]);
  // Windows gives the first click to the app as well.
  const windows = desktop("win32");
  windows.onForward = assert.fail;
  await windows.act([click]);
  assert.deepEqual(windows.clicks, [[500, 500]]);
});
test("typing by hand, or a click into another window, still stops it", async () => {
  for (const platform of ["win32", "darwin"]) {
    const typing = desktop(platform);
    typing.driver.typing = () => typing.approvals.length > 0;
    await assert.rejects(typing.act([click]), /You took control/);
    assert.deepEqual(typing.clicks, []);
    const other = desktop(platform);
    other.onReview = () => {
      other.x += 200;
      other.focus = "chat";
    };
    await assert.rejects(other.act([type]), /target changed/);
    assert.deepEqual(other.keys, []);
  }
});
// A busy app can fail to name its window for a moment, often after a click.
test("darwin asks again when an app is too busy to name its window", async () => {
  for (const late of [0, 1]) {
    const desk = desktop("darwin");
    desk.focus = "7:3";
    desk.onReview = () => late && (desk.answers = ["7:0", "7:0"]);
    if (!late) desk.answers = ["7:0", "7:0"];
    await desk.act([type]);
    assert.deepEqual(desk.keys, [["7:3", "hello"]]);
  }
});
test("darwin still stops when the window is another one or stays unknown", async () => {
  for (const focus of ["7:4", "8:3", "7:0"]) {
    const desk = desktop("darwin");
    desk.focus = "7:3";
    desk.onReview = () => {
      desk.answers = ["7:0"];
      desk.focus = focus;
    };
    await assert.rejects(desk.act([type]), /target changed/);
    assert.deepEqual(desk.keys, []);
  }
});
test("darwin can type in an app that never names its window", async () => {
  const desk = desktop("darwin");
  desk.focus = "7:0";
  await desk.act([type]);
  assert.deepEqual(desk.keys, [["7:0", "hello"]]);
});
test("X11 works on the screen with the window, or the pointer on an empty desktop", async () => {
  const size = { y: 0, width: 1000, height: 1000 };
  const window = (x, width = 600) => ({ x, y: 100, width, height: 700 });
  for (const [frame, x, expected] of [
    [window(1200), 100, 2],
    [window(100), 1500, 1],
    // Nothing has the keyboard, or only a dot out of view, where some window
    // managers put it when the last window closes.
    [undefined, 1500, 2],
    [{ x: -100, y: -100, width: 1, height: 1 }, 1500, 2],
    // Something has it, but the place is unknown. Stay where it was.
    [null, 1500, 1],
    // The file manager's desktop is one window over both.
    [{ ...size, x: 0, width: 2000 }, 1500, 2],
  ]) {
    const desk = desktop("linux", null, {
      x11: true,
      frame: async () => frame,
    });
    desk.displays = [
      { id: 1, scaleFactor: 1, bounds: { ...size, x: 0 } },
      { id: 2, scaleFactor: 1, bounds: { ...size, x: 1000 } },
    ];
    desk.x = x;
    await desk.place();
    assert.equal(desk.shared(), expected);
    const away = frame === null ? null : false;
    assert.equal(await desk.guard.otherScreen(), away);
  }
});
// Linux has one pointer for both of them.
test("linux keeps typing while the mouse moves", async () => {
  const desk = desktop("linux");
  const { press } = desk.driver;
  desk.driver.press = (key) => (press(key), (desk.x += 200));
  const tab = { action: "press", text: "tab" };
  await desk.act([tab, tab]);
  assert.equal(desk.keys.length, 2);
});
test("linux takes the pointer once it rests, never from a moving hand", async (t) => {
  let time = 0;
  t.mock.method(performance, "now", () => time);
  for (const [moving, clicks] of [
    [0, 1],
    [1200, 1],
    [Infinity, 0],
  ]) {
    time = 0;
    // Dragging a file, for one, keeps moving it.
    const pass = async (ms) => {
      time += ms;
      if (time < moving && !desk.moves.length) desk.x += 15;
    };
    const desk = desktop("linux", null, {}, pass);
    const { read } = desk.guard;
    desk.guard.read = async () => (await pass(20), read());
    desk.driver.move = (p) => {
      desk.moves.push([time, p.x]);
      desk.x = p.x;
    };
    const task = desk.act([{ action: "click", x: 700, y: 500 }]);
    if (clicks) await task;
    else await assert.rejects(task, /You took control/);
    assert.equal(desk.clicks.length, clicks);
    if (!clicks) {
      assert.deepEqual(desk.moves, []);
      assert.ok(time >= 5000 && time < 6000, String(time));
    } else if (moving) {
      const [[at]] = desk.moves;
      assert.ok(at >= moving + 200 && at < moving + 600, String(at));
    }
  }
});
test("the first Linux command also waits for a moving hand", async (t) => {
  let time = 0;
  t.mock.method(performance, "now", () => time);
  for (const step of [
    { action: "click" },
    { action: "scroll", dy: 300 },
    { action: "click", x: 700, y: 500 },
  ])
    for (const earlier of [false, true]) {
      time = 0;
      const moving = 600;
      const desk = desktop("linux", null, {}, async (ms) => {
        time += ms;
        if (time < moving) desk.x += 15;
      });
      const sent = [];
      desk.driver.move = (p) => (desk.x = p.x);
      desk.driver.click = desk.driver.scroll = () => sent.push(time);
      let from = moving;
      if (earlier) {
        await desk.act([{ action: "click" }], true);
        from = sent.pop();
        desk.x += 15;
      }
      await desk.act([step], true);
      assert.equal(sent.length, 1);
      assert.ok(sent[0] >= from + 200, `${step.action} ${sent[0]} ${from}`);
      // Nothing moved since then, except by Opensky itself.
      const [last] = sent.splice(0);
      await desk.act([step], true);
      assert.ok(sent[0] - last < 100, `${step.action} ${sent[0]} ${last}`);
    }
});
test("a hand on the mouse during a Linux click still takes over", async () => {
  const desk = desktop("linux");
  desk.driver.move = (p) => (desk.x = p.x + 70);
  const task = desk.act([{ action: "click", x: 700, y: 500 }]);
  await assert.rejects(task, /You took control/);
  assert.deepEqual(desk.clicks, []);
});
// On Linux a highlight on the last few frames of a slow approach can change
// the very picture we are checking. Only the last move should enter the button.
test("a slow Linux click checks for replacement before its own hover", async () => {
  const target = { action: "click", x: 900, y: 500 };
  for (const action of ["hover", "replace", "stop", "takeover"]) {
    const desk = desktop("linux");
    desk.config.slow = true;
    const checked = [];
    const recheck = desk.guard.recheck.bind(desk.guard);
    desk.guard.recheck = (...args) => {
      checked.push(desk.x);
      return recheck(...args);
    };
    desk.driver.move = (p) => {
      desk.moves.push(p.x);
      desk.x = p.x;
      if (p.x >= 868) desk.frame++;
      if (action === "replace" && desk.moves.length === 2) desk.frame++;
      if (action === "stop" && p.x === 900) desk.cancel();
      if (action === "takeover" && p.x === 900) desk.x += 70;
    };
    await desk.guard.observe("1");
    const task = desk.act([target]);
    if (action === "hover") {
      await task;
      assert.deepEqual(desk.clicks, [[900, 500]]);
    } else {
      const why = {
        replace: /target changed/,
        stop: /aborted|Cancelled/,
        takeover: /took control/,
      };
      await assert.rejects(task, why[action]);
      assert.deepEqual(desk.clicks, []);
    }
    assert.ok(desk.moves.length > 1, "retain the slow approach");
    assert.equal(checked.length, 1);
    assert.ok(checked[0] > 500 && checked[0] < 868);
    if (action === "replace") assert.ok(desk.x < 868);
    else
      assert.deepEqual(
        desk.moves.filter((x) => x >= 868),
        [900],
      );
  }
});

// On Linux the real pointer has to go there first, and links light up under it.
test("linux compares a click before its own pointer lights the target up", async () => {
  const desk = desktop("linux");
  const { move } = desk.driver;
  desk.driver.move = (p) => {
    move(p);
    desk.x = p.x;
    desk.frame++;
  };
  const far = { action: "click", x: 700, y: 500 };
  await desk.act([far]);
  assert.deepEqual(desk.clicks, [[700, 500]]);
  // A target that changed before the pointer set off still stops the click.
  const other = desktop("linux");
  other.driver.move = (p) => other.moves.push([p.x, p.y]);
  const { guard } = other;
  const { recheck } = guard;
  guard.recheck = (...args) => (other.frame++, recheck.apply(guard, args));
  await assert.rejects(other.act([far]), /target changed/);
  assert.deepEqual([other.moves, other.clicks], [[], []]);
});
for (const platform of ["win32", "darwin"])
  test(
    platform + " can click what it just pointed at, but not what changed",
    async () => {
      const move = { action: "move", x: 700, y: 500 };
      const far = { action: "click", x: 700, y: 500 };
      for (const elsewhere of [false, true]) {
        const desk = desktop(platform);
        const sent = desk.driver.move;
        desk.driver.move = (p) => {
          sent(p);
          if (!desk.clicks.length) desk.lit ??= desk.frame++;
        };
        await desk.guard.observe(String(desk.frame));
        const act = desk.act([move, elsewhere ? click : far]);
        if (elsewhere) await assert.rejects(act, /target changed/);
        else await act;
        assert.equal(desk.clicks.length, elsewhere ? 0 : 1);
      }
    },
  );

test("a Hyprland bar click can give focus back for speech, typing and Stop stay in control", async (t) => {
  let tick;
  t.mock.method(global, "setInterval", (fn) => {
    tick = fn;
    return {};
  });
  for (const action of [
    "speak",
    "type",
    "refuse",
    "stop",
    "refocus",
    "stuck",
  ]) {
    const { desk, win, releases, blur, focus, down } = hyprland();
    desk.listen();
    focus();
    desk.barFocused();
    if (action === "type") desk.typeInBar();
    desk.arm();
    await turn();
    if (action === "type") {
      assert.equal(releases.length, 0);
      await assert.rejects(down(), /took control/);
    } else {
      assert.equal(releases.length, 1, action);
      const work = down();
      if (action === "stop") desk.stop();
      if (action !== "stuck") blur();
      if (action === "refocus") {
        focus();
        desk.barFocused();
        blur();
      }
      if (action === "refuse") releases[0].reject(Error("refused"));
      else releases[0].resolve();
      if (action === "speak") await work;
      else await assert.rejects(work, /took control|abort|cancel/i);
    }
    assert.deepEqual(
      desk.keys,
      action === "speak" ? [["editor", "down"]] : [],
      action,
    );
    desk.disarm();
  }
});

test("on Hyprland, the bar hides for a moment if no other window can take the keyboard", async (t) => {
  let tick;
  t.mock.method(global, "setInterval", (fn) => ((tick = fn), {}));
  t.mock.method(global, "clearInterval", () => {});
  for (const spoken of [false, true])
    for (const then of ["alone", "stuck", "hidden", "stop"]) {
      const { desk, win, releases, focus, blur } = hyprland();
      const { activeWindow } = desk.driver;
      desk.driver.activeWindow = async () =>
        win.isFocused() ? activeWindow() : null;
      const steps = [];
      const ends = [];
      const { hide } = win;
      win.hide = () => {
        steps.push("hide");
        hide();
        if (then !== "stuck") blur();
      };
      win.showInactive = () => steps.push("show");
      win.webContents.send = (_, name, data) =>
        name === "end" && ends.push(data.kind);
      focus();
      desk.listen();
      const typed = !spoken && desk.release();
      if (spoken) {
        desk.barFocused();
        desk.arm();
      }
      await turn();
      const where = [spoken, then].join();
      assert.equal(releases.length, 1, where);
      // The person can hide the bar or press Stop meanwhile. It mustn't return.
      if (then === "hidden") win.hide();
      if (then === "stop") desk.stop();
      if (then === "stop") blur();
      releases[0].resolve(false);
      if (spoken) await tick();
      else {
        await typed;
        await desk.act([{ action: "move", x: 100, y: 100 }], true).then(
          () => ends.push("moved"),
          (error) => ends.push(error.message.slice(0, 6)),
        );
      }
      desk.disarm();
      assert.deepEqual(
        steps,
        { hidden: ["hide"], stop: [] }[then] ?? ["hide", "show"],
        where,
      );
      if (then === "alone") assert.deepEqual(ends, spoken ? [] : ["moved"]);
      if (then === "stuck") assert.match(ends[0], /^(?:paused|Paused)$/, where);
    }
});

test("moving during a Hyprland voice response leaves the request running, returning to the bar pauses it", async (t) => {
  let tick;
  t.mock.method(global, "setInterval", (fn) => {
    tick = fn;
    return {};
  });
  const { desk, win, focus } = hyprland();
  const ends = [];
  win.webContents.send = (_, name, data) => {
    if (name === "end") ends.push(data.kind);
  };
  desk.listen();
  desk.arm();
  await tick();
  desk.x += 120;
  await tick();
  assert.deepEqual(ends, []);
  focus();
  await tick();
  desk.disarm();
  assert.deepEqual(ends, ["paused"]);
});

test("Stop while a Linux voice click waits for the mouse to rest leaves it alone", async () => {
  const desk = desktop("linux");
  desk.listen();
  let waits = 0;
  desk.wait = () => {
    desk.x += 60;
    if (++waits === 3) desk.stop();
  };
  await assert.rejects(desk.act([click], true), /cancel|abort/i);
  assert.equal(waits, 3);
  assert.deepEqual(desk.clicks, []);
  assert.deepEqual(desk.moves, []);
});

test("Mac and X11 follow the foreground window on a display to the left", async () => {
  for (const platform of ["darwin", "linux"]) {
    const desk = desktop(platform, null, {
      x11: platform === "linux",
      frame: async () => desk.foreground,
    });
    const size = { y: 0, width: 1000, height: 1000 };
    desk.displays = [
      { id: 1, scaleFactor: 1, bounds: { ...size, x: 0 } },
      { id: 2, scaleFactor: 1, bounds: { ...size, x: -1000 } },
    ];
    desk.app = { pid: 6804 };
    desk.foreground = { x: -950, y: 70, width: 800, height: 800 };
    await desk.place();
    assert.equal(desk.shared(), 2);
    desk.foreground.x = 90;
    desk.cancel();
    await desk.place();
    assert.equal(desk.shared(), 1);
  }
});

test("a Mac that can't say which window is in use keeps the screen it had", async () => {
  const size = { y: 0, width: 1000, height: 1000 };
  const other = { pid: 6804 };
  for (const [app, windows, expected] of [
    // An app without a window says nothing, so the pointer decides.
    [other, [], 2],
    // macOS couldn't list the windows, or Opensky itself is still in front.
    [other, null, 1],
    [{ pid: process.pid }, [], 1],
    [null, [], 1],
  ]) {
    const desk = desktop("darwin");
    desk.displays = [
      { id: 1, scaleFactor: 1, bounds: { ...size, x: 0 } },
      { id: 2, scaleFactor: 1, bounds: { ...size, x: 1000 } },
    ];
    Object.assign(desk, { app, windows, x: 1500 });
    await desk.place();
    assert.equal(desk.shared(), expected, JSON.stringify([app, windows]));
  }
});

test("Stop during a slow X11 lookup discards its screen selection", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const desk = desktop("linux", null, { x11: true, frame: () => promise });
  const size = { y: 0, width: 1000, height: 1000 };
  desk.displays = [
    { id: 1, scaleFactor: 1, bounds: { ...size, x: 0 } },
    { id: 2, scaleFactor: 1, bounds: { ...size, x: 1000 } },
  ];
  const placing = desk.place();
  desk.cancel();
  resolve({ x: 1100, y: 90, width: 400, height: 300 });
  await placing;
  assert.equal(desk.shared(), 1);
  await desk.place();
  assert.equal(desk.shared(), 2);
});

test("Enter in a Mac program without an ID is asked about, since it could be a terminal", async () => {
  for (const [id, asked] of [
    ["", ["press"]],
    ["com.apple.TextEdit", []],
  ]) {
    const desk = desktop("darwin");
    desk.config.reviewMode = "sensitive";
    desk.app = { id, name: "Editor", pid: 7 };
    await desk.act([{ ...press, effect: "none" }]);
    assert.deepEqual(desk.approvals, asked);
  }
});

test("on Windows, an app may come forward before it is opened", async () => {
  // Windows keeps a program behind the window somebody has just used, unless
  // the one that starts it asks first.
  const desk = desktop("win32");
  const order = [];
  desk.driver.letForward = () => order.push("ask");
  desk.driver.reuseCalculator = () => null;
  desk.onLaunch = (program) => {
    order.push(program);
    desk.focus = program;
  };
  for (const text of ["notepad", "calculator"]) {
    await desk.act([{ action: "open", text }]);
    await desk.act([{ action: "open", text }], true);
  }
  assert.deepEqual(
    order,
    ["notepad.exe", "notepad.exe", "calc.exe", "calc.exe"].flatMap(
      (program) => ["ask", program],
    ),
  );
  assert.deepEqual(desk.keys, []);
  assert.deepEqual(desk.clicks, []);
});
test("a calculation reuses Calculator and discards keys planned for an empty display", async () => {
  const desk = desktop("win32");
  let calls = 0;
  desk.driver.reuseCalculator = (signal) => {
    signal.throwIfAborted();
    calls++;
    return (desk.focus = "calculator");
  };
  desk.rememberRequest("Calculate 345 multiplied by 678.");
  const result = await desk.act([
    { action: "open", text: "calculator" },
    press,
  ]);
  assert.equal(calls, 1);
  assert.match(result, /already open/i);
  assert.deepEqual(desk.keys, []);
  assert.equal(desk.focus, "calculator");
});
test("a live conversation also brings Calculator back", async () => {
  // Nobody typed a request there. Google sends the words, with a space first.
  for (const [words, launches] of [
    [" Open Calculator and add 2 and 3.", 0],
    [" Open another Calculator.", 1],
    [undefined, 1],
  ]) {
    const desk = desktop("win32", { words });
    let reused = 0,
      launched = 0;
    desk.driver.reuseCalculator = () => {
      reused++;
      return (desk.focus = "calculator");
    };
    desk.onLaunch = () => {
      launched++;
      desk.focus = "new window";
    };
    await desk.act([{ action: "open", text: "calculator" }, press]);
    assert.deepEqual([reused, launched], [1 - launches, launches], words);
    if (!launches) assert.deepEqual(desk.keys, [], words);
  }
});
test("an explicit request for another Calculator window still launches one", async () => {
  const desk = desktop("win32");
  const launched = [];
  desk.driver.reuseCalculator = () => assert.fail("existing window");
  desk.onLaunch = (program) => {
    launched.push(program);
    desk.focus = "new window";
  };
  desk.rememberRequest("Open Calculator in a new window.");
  await desk.act([{ action: "open", text: "calculator" }]);
  assert.deepEqual(launched, ["calc.exe"]);
  assert.deepEqual(desk.keys, []);
});
