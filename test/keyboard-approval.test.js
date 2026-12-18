const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { linux } = require("../app/linux");

// Run the real batch dispatcher and Guard on a desktop with two windows.
// The screen image is identical when only the keyboard focus changes.
function desktop(platform) {
  const state = {
    focus: "editor",
    frame: 1,
    keys: [],
    approvals: [],
    moves: [],
    clicks: [],
    x: 500,
  };
  const driver = {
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
    ...(platform === "win32" && { active: () => state.focus }),
    ...(platform === "linux" && { keyboardTarget: async () => state.focus }),
  };
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  const mocks = {
    electron: {
      app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
      ipcMain,
      globalShortcut: { unregister() {}, isRegistered: () => false },
      systemPreferences: { isTrustedAccessibilityClient: () => true },
      screen: {
        getPrimaryDisplay: () => ({ bounds }),
        getCursorScreenPoint: () => ({ x: state.x, y: 500 }),
        dipToScreenPoint: (point) => point,
        dipToScreenRect: (_, rect) => rect,
      },
    },
    "./native": driver,
    "./linux": { linux: () => driver },
    "./updates": { Updates: class {} },
    "./controls/platform": {
      platformAccess: () => ({ close() {}, run: async () => null }),
    },
    "./controls/front": {
      ...require("../app/controls/front"),
      frontApp: () => null,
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
      `\nconfig = { reviewMode: "all" };
      bar = { isDestroyed: () => false, isFocused: () => false, webContents: { send() {} } };
      visibility = { park: () => false, restore() {}, review() {} };
      guard.read = async () => String(state.frame);
      guard.delay = async () => {};
      return { act, cancel, guard, stop: () => ipcMain.emit("stop", { sender: bar.webContents }) };`,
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
  desk.cancel();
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
