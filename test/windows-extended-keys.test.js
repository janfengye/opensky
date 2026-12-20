const { test } = require("node:test");
const assert = require("node:assert/strict");

// Load the Windows driver against a recording user32.dll. Each test file runs
// in its own process, so the platform override stays here.
Object.defineProperty(process, "platform", { value: "win32" });
const sent = [];
const geometry = {};
const user32 = {
  func: (signature) =>
    /GetCursorPos|MonitorFromRect|GetMonitorInfoW/.test(signature)
      ? (...args) => geometry[signature.match(/\w+(?=\()/)[0]](...args)
      : signature.includes("SendInput")
        ? (count, input) => {
            sent.push(Buffer.from(input));
            return count;
          }
        : () => 1,
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: { load: () => user32 },
};
const driver = require("../app/native");
const events = () =>
  sent
    .splice(0)
    .map((b) => ({ vk: b.readUInt16LE(8), flags: b.readUInt32LE(12) }));

test("the monitor and cursor use signed pixel coordinates and reject stale display bounds", () => {
  const estimate = { x: -2561, y: 0, width: 2561, height: 1440 };
  geometry.MonitorFromRect = (rect, fallback) => {
    assert.equal(fallback, 0);
    assert.deepEqual(
      [0, 4, 8, 12].map((i) => rect.readInt32LE(i)),
      [-2561, 0, 0, 1440],
    );
    return 42;
  };
  geometry.GetMonitorInfoW = (id, info) => {
    assert.equal(id, 42);
    assert.equal(info.readUInt32LE(), 40);
    [-2560, 0, 0, 1440].forEach((v, i) => info.writeInt32LE(v, 4 + i * 4));
    return 1;
  };
  geometry.GetCursorPos = (point) => {
    point.writeInt32LE(-17, 0);
    point.writeInt32LE(52, 4);
    return 1;
  };
  assert.deepEqual(driver.cursorPixels(), { x: -17, y: 52 });
  assert.deepEqual(driver.monitorPixels(estimate, 1.5), {
    x: -2560,
    y: 0,
    width: 2560,
    height: 1440,
  });
  geometry.GetMonitorInfoW = (_, info) => {
    info.writeInt32LE(1920, 12);
    info.writeInt32LE(1080, 16);
    return 1;
  };
  assert.throws(() => driver.monitorPixels(estimate, 1.5), /Display changed/);
  geometry.GetMonitorInfoW = () => 0;
  assert.throws(() => driver.monitorPixels(estimate, 1.5), /Display changed/);
  geometry.MonitorFromRect = () => null;
  assert.throws(() => driver.monitorPixels(estimate, 1.5), /Display changed/);
  geometry.GetCursorPos = () => 0;
  assert.throws(() => driver.cursorPixels(), /pointer|target/i);
});

test("arrow key events carry their scan codes and Unicode keeps its characters", () => {
  const take = () =>
    sent.splice(0).map((event) => ({
      key: event.readUInt16LE(8),
      scan: event.readUInt16LE(10),
      flags: event.readUInt32LE(12),
    }));
  for (const [arrow, key, scan] of [
    ["up", 38, 0x48],
    ["left", 37, 0x4b],
    ["right", 39, 0x4d],
    ["down", 40, 0x50],
  ]) {
    driver.press("shift+" + arrow);
    assert.deepEqual(take(), [
      { key: 16, scan: 0, flags: 0 },
      { key, scan, flags: 1 },
      { key, scan, flags: 3 },
      { key: 16, scan: 0, flags: 2 },
    ]);
    // These four code points have the same values as the arrow virtual keys.
    driver.type(String.fromCharCode(key));
    assert.deepEqual(take(), [
      { key: 0, scan: key, flags: 4 },
      { key: 0, scan: key, flags: 6 },
    ]);
  }
});

test("a failed key release still lets every modifier up once", (t) => {
  const keys = [];
  t.mock.method(driver, "key", (code, down) => {
    keys.push([code, down]);
    if (!down && code !== 17) throw Error("Cannot release " + code);
  });
  assert.throws(() => driver.press("ctrl+shift+a"), /Cannot release 65/);
  assert.deepEqual(keys, [
    [17, true],
    [16, true],
    [65, true],
    [65, false],
    [16, false],
    [17, false],
  ]);
});

test("Windows marks navigation keys as extended so Shift survives Num Lock", () => {
  driver.press("shift+home");
  assert.deepEqual(events(), [
    { vk: 16, flags: 0 },
    { vk: 36, flags: 1 },
    { vk: 36, flags: 3 },
    { vk: 16, flags: 2 },
  ]);
  driver.press("ctrl+shift+left");
  assert.deepEqual(events(), [
    { vk: 17, flags: 0 },
    { vk: 16, flags: 0 },
    { vk: 37, flags: 1 },
    { vk: 37, flags: 3 },
    { vk: 16, flags: 2 },
    { vk: 17, flags: 2 },
  ]);
  const navigation = {
    pageup: 33,
    pagedown: 34,
    end: 35,
    home: 36,
    left: 37,
    up: 38,
    right: 39,
    down: 40,
    delete: 46,
  };
  for (const [name, vk] of Object.entries(navigation)) {
    driver.press(name);
    assert.deepEqual(events(), [
      { vk, flags: 1 },
      { vk, flags: 3 },
    ]);
  }
  // Main keyboard keys and typed text keep their existing flags.
  for (const [name, vk] of [
    ["enter", 13],
    ["a", 65],
  ]) {
    driver.press(name);
    assert.deepEqual(events(), [
      { vk, flags: 0 },
      { vk, flags: 2 },
    ]);
  }
  driver.type("!%&'(");
  for (const { vk, flags } of events())
    assert.ok(vk === 0 && (flags === 4 || flags === 6));
});
