const test = require("node:test");
const assert = require("node:assert/strict");
const { bringForward } = require("../app/controls/forward-mac");

// Synthetic windows only. Never raise a real one.
const point = { x: 40, y: 50 };
const top = { pid: 7, layer: 0, id: 70, frame: {} };
function fixture({ inUse = [false, true], under = () => top, ordinary } = {}) {
  const seen = [];
  const stop = new AbortController();
  const window = {
    inUse: () => (inUse.length > 1 ? inUse.shift() : inUse[0]),
    raise: () => seen.push("raise"),
    close: () => seen.push("close"),
  };
  return {
    seen,
    stop,
    run: () =>
      bringForward(point, {
        signal: stop.signal,
        own: 1,
        delay: async (ms) => seen.push(ms),
        under: (at, own) => {
          assert.deepEqual([at, own], [point, 1]);
          return under(seen);
        },
        at: (pid, at) => {
          assert.deepEqual([pid, at], [7, point]);
          return ordinary === false ? null : window;
        },
      }),
  };
}

test("a window in use stays as it is", async () => {
  const { seen, run } = fixture({ inUse: [true] });
  assert.equal(await run(), false);
  assert.deepEqual(seen, ["close"]);
});

test("a window behind comes forward before the click", async () => {
  const { seen, run } = fixture({ inUse: [false, false, false, true] });
  assert.equal(await run(), true);
  assert.deepEqual(seen, ["raise", 25, 25, 60, "close"]);
});

test("a menu, the desktop or a palette is clicked as it is", async () => {
  const none = fixture({ under: () => null });
  assert.equal(await none.run(), false);
  assert.deepEqual(none.seen, []);
  const palette = fixture({ ordinary: false });
  assert.equal(await palette.run(), false);
  assert.deepEqual(palette.seen, []);
});

test("something that comes up over the window stops the click", async () => {
  for (const over of [{ ...top, id: 71 }, null]) {
    const { seen, run } = fixture({
      under: (seen) => (seen.includes("raise") ? over : top),
    });
    await assert.rejects(run(), /The target changed/);
    assert.equal(seen.at(-1), "close");
  }
});

test("an app that never says its window is in use doesn't wait forever", async () => {
  const { seen, run } = fixture({ inUse: [false] });
  assert.equal(await run(), true);
  assert.deepEqual(seen.slice(0, 2), ["raise", 25]);
  assert.equal(seen.filter((entry) => entry === 25).length, 20);
});

test("Stop while the window comes forward stops the click", async () => {
  const { seen, stop, run } = fixture({ inUse: [false] });
  const running = run();
  stop.abort();
  await assert.rejects(running, { name: "AbortError" });
  assert.deepEqual(seen, ["raise", 25, "close"]);
});
