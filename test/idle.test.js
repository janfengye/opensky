const test = require("node:test");
const assert = require("node:assert/strict");
const { idleSince } = require("../app/idle");

const signal = { throwIfAborted() {} };
// A pretend clock, and when somebody last used the mouse or keyboard.
function desk() {
  const it = { time: 5000, used: 0, waited: 0 };
  it.since = idleSince({
    seconds: () => Math.floor((it.time - it.used) / 1000),
    now: () => it.time,
    delay: async (ms) => {
      it.time += ms + 1;
      it.waited += ms + 1;
      it.onWait?.();
    },
  });
  return it;
}

test("after Opensky's own input it waits for the next whole second, once", async () => {
  // The answer comes a moment after the input, whenever Opensky asks.
  for (let later = 20; later < 1000; later += 37) {
    const it = desk();
    it.used = it.time;
    const done = it.time + 15;
    it.time += later;
    assert.equal(await it.since(done, signal), true, later);
    assert(it.waited < 1010, `${it.waited}`);
    // Asking again right away needs no wait, also between two whole seconds.
    const { waited } = it;
    it.time += 130;
    assert.equal(await it.since(done, signal), true);
    assert.equal(it.waited, waited);
  }
});
test("any use after that counts, whenever it happens", async () => {
  for (let later = 20; later < 3000; later += 37)
    for (let ago = 1; ago < later - 16; ago += 53) {
      const it = desk();
      it.used = it.time;
      const done = it.time + 15;
      it.time += later;
      it.used = it.time - ago;
      assert.equal(await it.since(done, signal), false, `${later} ${ago}`);
    }
  // While it waits, or right after it was sure.
  const it = desk();
  it.used = it.time;
  const done = it.time + 15;
  it.time += 400;
  it.onWait = () => it.waited > 300 && it.waited < 312 && (it.used = it.time);
  assert.equal(await it.since(done, signal), false);
  const sure = desk();
  sure.used = sure.time;
  const then = sure.time + 15;
  assert.equal(await sure.since(then, signal), true);
  sure.time += 50;
  sure.used = sure.time;
  sure.time += 50;
  assert.equal(await sure.since(then, signal), false);
});
test("when somebody clearly did something, it doesn't wait", async () => {
  const it = desk();
  const done = it.time;
  it.time += 2500;
  it.used = it.time - 100;
  assert.equal(await it.since(done, signal), false);
  assert.equal(it.waited, 0);
});
test("the X server's own answer needs no wait, and no answer means whole seconds", async () => {
  const it = desk();
  let ago = 30;
  const since = idleSince({
    exact: async () => ago,
    seconds: () => Math.floor((it.time - it.used) / 1000),
    now: () => it.time,
    delay: async (ms) => (it.time += ms),
  });
  assert.equal(await since(it.time - 30, signal), true);
  assert.equal(await since(it.time - 31, signal), false);
  ago = null;
  it.used = it.time;
  const done = it.time + 15;
  it.time += 300;
  assert.equal(await since(done, signal, { patient: false }), null);
  assert.equal(it.time, done + 285);
  assert.equal(await since(done, signal), true);
});
test("a system that never says how long, and Stop", async () => {
  const it = desk();
  const since = idleSince({
    seconds: () => 0,
    now: () => it.time,
    delay: async (ms) => (it.time += ms),
  });
  assert.equal(await since(it.time - 5, signal), false);
  const stop = new AbortController();
  const waiting = idleSince({
    seconds: () => 0,
    now: () => it.time,
    delay: async () => stop.abort(),
  });
  await assert.rejects(waiting(it.time - 5, stop.signal), /abort/i);
});
