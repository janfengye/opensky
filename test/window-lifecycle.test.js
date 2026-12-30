const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const {
  Redraw,
  Visibility,
  coverage,
  everywhere,
  letGo,
  mail,
  watchActiveWindow,
  onTop,
  trueFocus,
} = require("../app/visibility");

test("showing a window over full-screen apps keeps the Dock icon", () => {
  const calls = [];
  everywhere({ setVisibleOnAllWorkspaces: (...args) => calls.push(args) });
  assert.deepEqual(calls, [
    [true, { visibleOnFullScreen: true, skipTransformProcessType: true }],
  ]);
  // Without that option, macOS turns Opensky into an app without a Dock icon
  // each time a window is made. So nothing may call it directly.
  const folder = path.join(__dirname, "../app");
  const direct = fs
    .readdirSync(folder, { recursive: true })
    .filter((file) => file.endsWith(".js") && file !== "visibility.js")
    .filter((file) =>
      fs
        .readFileSync(path.join(folder, file), "utf8")
        .includes("setVisibleOnAllWorkspaces"),
    );
  assert.deepEqual(direct, []);
});

function fakeWindow() {
  let destroyed = false;
  let visible = true;
  let focused = false;
  const assertAlive = () => {
    if (destroyed) throw new TypeError("Object has been destroyed");
  };
  return {
    isDestroyed: () => destroyed,
    isVisible: () => {
      assertAlive();
      return visible;
    },
    isFocused: () => {
      assertAlive();
      return focused;
    },
    getBounds: () => {
      assertAlive();
      return { x: 0, y: 0, width: 480, height: 94 };
    },
    hide: () => {
      assertAlive();
      visible = false;
    },
    showInactive: () => {
      assertAlive();
      visible = true;
    },
    setFocused: (value) => {
      focused = value;
    },
    destroy: () => {
      destroyed = true;
    },
  };
}

test("Windows first paint after voice startup keeps the target focused", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  win.hide();
  visibility.showOnReady(assert.fail, true, "win32");
  assert.ok(win.isVisible());
  assert.ok(!win.isFocused());
  assert.ok(visibility.park());
  visibility.restore();
  win.setFocused(true);
  assert.equal(visibility.park(), false);
});

test("an empty window makes macOS take a new picture after the bar hid", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const win = fakeWindow();
  win.hide();
  const log = [];
  const redraw = new Redraw(win, () => log.push(win.isVisible()));
  redraw.soon(30);
  t.mock.timers.tick(29);
  assert.equal(win.isVisible(), false);
  t.mock.timers.tick(1);
  // It covers the right screen before anybody could see it.
  assert.deepEqual(log, [false]);
  assert.equal(win.isVisible(), true);
  t.mock.timers.tick(20);
  assert.equal(win.isVisible(), false);
  // A mark or the pointer that comes meanwhile stays.
  redraw.soon(30);
  t.mock.timers.tick(30);
  redraw.leave();
  t.mock.timers.tick(1000);
  assert.equal(win.isVisible(), true);
  // One that is there already does too.
  redraw.soon(30);
  t.mock.timers.tick(1000);
  assert.equal(win.isVisible(), true);
  assert.equal(log.length, 2);
  // Quitting in between breaks nothing.
  win.hide();
  redraw.soon(30);
  t.mock.timers.tick(30);
  win.destroy();
  t.mock.timers.tick(20);
  redraw.soon(30);
  t.mock.timers.tick(1000);
  assert.equal(log.length, 3);
});

test("whoever takes pictures hears about the bar right before it hides", (t) => {
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  const win = fakeWindow();
  const heard = [];
  const visibility = new Visibility(win, {}, (seen) =>
    heard.push([seen, win.isVisible()]),
  );
  visibility.park();
  assert.deepEqual(heard, [[true, true]]);
  assert.equal(visibility.left, 1000);
  // It was back too briefly to be in the latest picture for sure.
  visibility.restore();
  now += 100;
  visibility.park();
  assert.deepEqual(heard.at(-1), [false, true]);
  // Shown for a question, and hidden again after it.
  visibility.review(true);
  now += 2000;
  visibility.review(false);
  assert.deepEqual(heard.at(-1), [true, true]);
  // Nothing to say about a bar that is already hidden, or that has the keyboard.
  now += 50;
  visibility.review(false);
  assert.equal(visibility.left, 3100);
  visibility.restore(false);
  win.setFocused(true);
  assert.equal(visibility.park(), false);
  assert.equal(heard.length, 3);
});

test("the bar's place counts only on the display it covers", () => {
  const display = { bounds: { x: 1024, y: -256, width: 1024, height: 512 } };
  const area = (x, y, width, height) =>
    coverage({ x, y, width, height }, display);
  assert.deepEqual(area(1408, -256, 256, 64), [0.375, 0, 0.25, 0.125]);
  // Partly outside, at each side.
  assert.deepEqual(area(896, -320, 256, 128), [0, 0, 0.125, 0.125]);
  assert.deepEqual(area(1920, 192, 256, 128), [0.875, 0.875, 0.125, 0.125]);
  assert.equal(area(768, -256, 256, 64), null);
  assert.equal(area(1408, 256, 256, 64), null);
});

test("first paint never reveals a Windows bar already parked for capture", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  assert.ok(visibility.park());
  visibility.showOnReady(assert.fail, true, "win32");
  assert.ok(!win.isVisible());
  visibility.restore();
  assert.ok(win.isVisible());
});

test("ordinary Windows launches and other platforms still activate the bar", () => {
  for (const [platform, listening] of [
    ["win32", false],
    ["darwin", true],
    ["linux", true],
  ]) {
    const win = fakeWindow();
    const visibility = new Visibility(win);
    visibility.showOnReady(() => win.setFocused(true), listening, platform);
    assert.ok(win.isFocused());
  }
});

test("the bar really gives the keyboard back on Windows", () => {
  const calls = [];
  const focus = (window) => calls.push(window);
  // Windows can say the bar still has the keyboard after another window got it.
  // Every typed request would then pause as if the person had taken over.
  const win = fakeWindow();
  win.blur = () => {};
  win.setFocused(true);
  const { hide } = win;
  win.hide = () => (hide(), win.setFocused(false));
  assert.equal(letGo(win, "notes", focus, "win32"), true);
  assert.equal(win.isFocused(), false);
  assert.equal(win.isVisible(), true);
  assert.deepEqual(calls, ["notes", "notes"]);
  // No flicker when blur was enough, and none on a Mac.
  for (const platform of ["win32", "darwin"]) {
    const other = fakeWindow();
    other.setFocused(true);
    other.blur = () => platform === "win32" && other.setFocused(false);
    other.hide = () => assert.fail("The bar disappeared");
    assert.equal(letGo(other, null, focus, platform), false);
  }
  // A bar already hidden for a screenshot stays hidden.
  const parked = fakeWindow();
  parked.blur = () => {};
  parked.hide();
  parked.setFocused(true);
  assert.equal(letGo(parked, null, focus, "win32"), false);
  assert.equal(parked.isVisible(), false);
});
test("the taskbar doesn't get the keyboard on its way back from the bar", () => {
  for (const [agrees, expected] of [
    [true, ["notes"]],
    // Only then it goes to whatever is next, and the window gets a second try.
    [false, ["notes", "blur", "notes"]],
  ]) {
    const calls = [];
    const win = fakeWindow();
    win.setFocused(true);
    win.blur = () => (calls.push("blur"), win.setFocused(false));
    const focus = (window) => {
      calls.push(window);
      if (agrees) win.setFocused(false);
      return agrees ? 1 : 0;
    };
    assert.equal(letGo(win, "notes", focus, "win32"), false);
    assert.deepEqual(calls, expected);
  }
});
test("a bar that Windows refused the keyboard doesn't count as clicked", () => {
  const win = fakeWindow();
  const handle = Buffer.alloc(8);
  handle.writeBigUInt64LE(42n);
  win.getNativeWindowHandle = () => handle;
  let front = 42n;
  trueFocus(win, () => front);
  assert.equal(win.isFocused(), false);
  win.setFocused(true);
  assert.equal(win.isFocused(), true);
  // Over the Start menu, Electron says so for as long as nobody clicks the bar.
  front = 7n;
  assert.equal(win.isFocused(), false);
  // Between two windows, nobody knows yet.
  front = null;
  assert.equal(win.isFocused(), true);
});

test("review reveals only a parked bar and preserves focus takeover", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  win.hide();
  visibility.review(true);
  assert.equal(win.isVisible(), false);
  win.showInactive();
  visibility.review(false);
  assert.equal(win.isVisible(), true);
  assert(visibility.park());
  visibility.review(true);
  assert(win.isVisible());
  assert(!win.isFocused());
  visibility.review(false);
  assert(!win.isVisible());
  visibility.review(true);
  win.setFocused(true);
  visibility.review(false);
  assert(win.isVisible());
  assert(win.isFocused());
  win.destroy();
  assert.doesNotThrow(() => visibility.review(false));
});

test("on Hyprland the bar stays away until a question is answered", async () => {
  // It comes back a moment later there, and would cover the question.
  const win = fakeWindow();
  const visibility = new Visibility(win, {
    hypr: true,
    activeWindow: async () => ({ pid: process.pid + 1, address: "0x11" }),
  });
  assert(visibility.park());
  visibility.review(true);
  await new Promise((done) => setTimeout(done, 150));
  assert.equal(win.isVisible(), false);
  assert.equal(visibility.handoff, undefined);
  visibility.review(false);
  assert.equal(win.isVisible(), false);
});

test("Visibility.park ignores a destroyed window instead of throwing", () => {
  const win = fakeWindow();
  const visibility = new Visibility(win);
  assert.equal(visibility.park(), true);
  visibility.restore();
  win.destroy();
  assert.equal(visibility.park(), false);
  assert.doesNotThrow(() => visibility.restore());
});

test("watchActiveWindow polls unfocused live windows and stops safely on destroy or stop()", async () => {
  const win = fakeWindow();
  let reads = 0;
  const stop = watchActiveWindow(
    win,
    () => {
      reads++;
    },
    10,
  );
  await delay(35);
  assert.ok(reads >= 1);

  win.setFocused(true);
  const whileFocused = reads;
  await delay(30);
  assert.equal(reads, whileFocused);

  win.setFocused(false);
  win.destroy();
  await delay(30);
  assert.equal(reads, whileFocused);
  stop();
});

test("watchActiveWindow cleanup stops polling immediately", async () => {
  const win = fakeWindow();
  let reads = 0;
  const stop = watchActiveWindow(
    win,
    () => {
      reads++;
    },
    10,
  );
  stop();
  await delay(30);
  assert.equal(reads, 0);
});

test("what the app says before the bar can listen arrives once it can", () => {
  const got = [];
  const page = new EventEmitter();
  page.send = (...args) => got.push(args);
  const send = mail(page);
  // The bar can be painted, and shown, before its scripts run.
  send("ui", "offer", { title: "Opensky asks less now" });
  send("ui", "opened");
  assert.deepEqual(got, []);
  page.emit("did-finish-load");
  send("ui", "busy", true);
  assert.deepEqual(got, [
    ["ui", "offer", { title: "Opensky asks less now" }],
    ["ui", "opened"],
    ["ui", "busy", true],
  ]);
});

test("Windows keeps Opensky above a full-screen app, not behind the taskbar", () => {
  // Electron puts every level below this one behind the taskbar.
  for (const [platform, level] of [
    ["win32", "pop-up-menu"],
    ["darwin", "floating"],
    ["linux", "floating"],
  ]) {
    const calls = [];
    onTop({ setAlwaysOnTop: (...args) => calls.push(args) }, platform);
    assert.deepEqual(calls, [[true, level]]);
  }
});
