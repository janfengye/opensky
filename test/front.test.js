const test = require("node:test");
const assert = require("node:assert/strict");
const { keepFront } = require("../app/controls/front");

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
