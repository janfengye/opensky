const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { linux } = require("../app/linux");

// Run the real batch dispatcher and Guard on a desktop with two windows.
// The screen image is identical when only the keyboard focus changes.
function desktop(platform, client, extra = {}) {
  const state = {
    client,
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
        getPrimaryDisplay: () => ({ bounds, scaleFactor: 1 }),
        getCursorScreenPoint: () => ({ x: state.x, y: 500 }),
        dipToScreenPoint: (point) => point,
        screenToDipPoint: (point) => point,
        dipToScreenRect: (_, rect) => rect,
      },
    },
    "./native": driver,
    "./setup-window": {},
    "./presence": {},
    "./linux": { linux: () => driver },
    "./updates": { Updates: class {} },
    "node:child_process": {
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
      frontApp: () => state.app ?? null,
      frontWindow: () => state.answers?.shift() ?? state.focus,
    },
    "./controls/review": {
      reviewing: () => false,
      patchMatches: (a, b) => a === b,
      async approve({ step }) {
        state.approvals.push(step.action);
        if (step.action !== "click") await state.onReview?.();
        return true;
      },
    },
    "node:timers/promises": { setTimeout: async () => {} },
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
      return { act, cancel, guard, config, arm, disarm,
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
    { platform, env: {}, argv: [] },
    state,
  );
  return Object.assign(state, api, { driver });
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
    release(signal) {
      const next = Promise.withResolvers();
      releases.push({ ...next, signal });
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
    hide() {
      visible = false;
    },
    showInactive() {
      visible = true;
      queueMicrotask(focus);
    },
  });
  const visibility = desk.remap(win);
  const remap = async (review = false) => {
    assert.equal(visibility.park(), true);
    if (review) visibility.review(true);
    else visibility.restore();
    await turn();
  };
  const down = () => desk.act([{ action: "press", text: "down" }], true);
  return { desk, win, releases, focus, blur, remap, down };
}

test("Hyprland waits for both a successful release and blur in either order", async () => {
  for (const blurFirst of [false, true]) {
    const { desk, releases, blur, remap, down } = hyprland();
    await down();
    await remap(blurFirst);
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
    "pointer",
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
    if (reason === "pointer") desk.x += 80;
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
    assert.equal(win.listenerCount("focus"), 0);
  }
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
    assert.equal(signal, desk.guard.signal);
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

test("X11 checks for takeover, Stop and a stale screen between characters", async () => {
  for (const [why, error] of [
    ["moved", /took control/],
    ["stopped", /aborted|Cancelled/],
    ["stale", /stale screen/],
    ["missing", /target changed/],
  ]) {
    const desk = desktop("linux");
    let stale = false;
    desk.driver.keyboardTarget = async () => {
      if (desk.keys.length) {
        if (why === "moved") desk.x += 100;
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

test("Stop aborts a running X11 typing helper before any later step", async () => {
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

test("Stop and pointer takeover during a pending focus lookup prevent dispatch", async () => {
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
    await assert.rejects(pending, stop ? /aborted|Cancelled/ : /took control/);
    assert.deepEqual(desk.keys, []);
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
test("linux still stops when the mouse moves, because there is only one", async () => {
  const desk = desktop("linux");
  const { press } = desk.driver;
  desk.driver.press = (key) => (press(key), (desk.x += 200), desk.frame++);
  const tab = { action: "press", text: "tab" };
  await assert.rejects(desk.act([tab, tab]), /You took control/);
  assert.equal(desk.keys.length, 1);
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
