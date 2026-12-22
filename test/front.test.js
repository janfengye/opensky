const test = require("node:test");
const assert = require("node:assert/strict");
const { keepFront, LastApp } = require("../app/controls/front");

// A Mac with one app in front at a time. `later` runs while Opensky waits.
function desk(front, later = () => {}) {
  const state = { front, raised: [], waits: 0 };
  state.keeper = keepFront({
    own: 1,
    read: () => state.front && { id: "app", pid: state.front },
    activate: (pid) => {
      state.raised.push(pid);
      state.front = pid;
    },
    delay: async () => later(state, ++state.waits),
  });
  return state;
}
const { signal } = new AbortController();

test("after a click on Allow, the keyboard goes back to the app in front", async () => {
  // macOS may bring Opensky forward before the answer arrives, or after it.
  const before = desk(50);
  before.front = 1;
  await before.keeper.restore(signal);
  const after = desk(50, (state, n) => n === 4 && (state.front = 1));
  await after.keeper.restore(signal);
  for (const state of [before, after]) {
    assert.deepEqual(state.raised, [50]);
    assert.equal(state.front, 50);
  }
});

test("it goes back to the app the person was in last, not the one in the question", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const state = desk(50);
  state.front = 60;
  t.mock.timers.tick(100);
  state.front = 1;
  await state.keeper.restore(signal);
  // The check after “Allow” then sees another app and stops.
  assert.deepEqual(state.raised, [60]);
});

test("it never takes the keyboard from another app, or after Stop", async () => {
  const other = desk(50);
  other.front = 60;
  await other.keeper.restore(signal);
  assert.deepEqual(other.raised, []);
  const stopped = desk(50);
  stopped.front = 1;
  await stopped.keeper.restore(AbortSignal.abort());
  assert.deepEqual(stopped.raised, []);
  // Nobody knows which app it was.
  const unknown = desk(null);
  unknown.front = 1;
  await unknown.keeper.restore(signal);
  assert.deepEqual(unknown.raised, []);
});

// Opensky is app 1. `top` is the app whose window people see on top.
function opened(front, { top = null, gone = [], quiet = 3 } = {}) {
  const state = { front, raised: [], waits: 0 };
  const app = new LastApp({
    own: 1,
    read: () => state.front && { id: "app", pid: state.front },
    top: () => top,
    activate(pid) {
      state.raised.push(pid);
      if (gone.includes(pid)) return false;
      state.front = pid;
      return true;
    },
    delay: async () => void state.waits++,
  });
  return Object.assign(state, {
    use: (pid) => ((state.front = pid), app.look()),
    restore: (from = signal) => app.restore(from, quiet),
  });
}

test("after a click on the bar, the keyboard goes back to the app they were in", async () => {
  const state = opened(50);
  state.use(60);
  // macOS says so too when Opensky itself comes forward.
  state.use(1);
  assert.equal(await state.restore(), true);
  assert.deepEqual(state.raised, [60]);
});

test("right after Opensky starts, that's the app with the window on top", async () => {
  const state = opened(1, { top: 70 });
  await state.restore();
  assert.deepEqual(state.raised, [70]);
  // The same if the last app has quit.
  const quit = opened(50, { top: 70, gone: [50] });
  quit.use(1);
  await quit.restore();
  assert.equal(quit.front, 70);
});

test("without another app, or after Stop, nothing is brought forward", async () => {
  const alone = opened(1);
  assert.equal(await alone.restore(), false);
  assert.deepEqual(alone.raised, []);
  assert.equal(alone.waits, 0, "nothing to wait for");
  const stopped = opened(50);
  stopped.use(1);
  assert.equal(await stopped.restore(AbortSignal.abort()), false);
  assert.deepEqual(stopped.raised, []);
});

test("macOS is asked in another way if it doesn't bring the app forward", async () => {
  let front = 1;
  const asked = [];
  const app = new LastApp({
    own: 1,
    read: () => ({ pid: front }),
    top: () => 70,
    activate(pid, insist) {
      asked.push(insist);
      if (insist) front = pid;
      return true;
    },
    delay: async () => {},
  });
  assert.equal(await app.restore(signal, 3), true);
  assert.deepEqual(asked, [false, false, false, true]);
});
