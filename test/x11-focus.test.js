const test = require("node:test");
const assert = require("node:assert/strict");
const { keyTaker } = require("../app/x11-focus");
const { linux } = require("../app/linux");

const bar = 0x400005;
// A pretend X server. `holder` is the window that has the keyboard.
function desk({ holder = 1, visible = true, focused = true, late = 0 } = {}) {
  const it = { holder, taken: [], looks: 0, waits: 0 };
  const server = {
    async answer(request) {
      const reply = Buffer.alloc(32);
      reply[0] = 1;
      assert.equal(request.length, request.readUInt16LE(2) * 4);
      if (request[0] === 43) {
        it.looks++;
        reply.writeUInt32LE(it.holder, 8);
      } else {
        assert.equal(request[0], 3);
        assert.equal(request.readUInt32LE(4), bar);
        reply[26] = visible && it.looks > late ? 2 : 0;
      }
      return reply;
    },
    send(request) {
      assert.deepEqual([request.length, request[0], request[1]], [12, 42, 1]);
      assert.equal(request.readUInt16LE(2), 3);
      it.holder = request.readUInt32LE(4);
      it.taken.push(it.holder);
    },
  };
  const handle = Buffer.alloc(4);
  handle.writeUInt32LE(bar);
  const win = {
    isDestroyed: () => false,
    isFocused: () => focused,
    getNativeWindowHandle: () => handle,
  };
  const take = keyTaker(null, {
    ask: (question) => question(server),
    delay: async () => void it.waits++,
  });
  return Object.assign(it, { win, run: () => take(win) });
}

test("a window that Hyprland brought back without the keyboard takes it", async () => {
  for (const holder of [0, 1]) {
    const it = desk({ holder });
    await it.run();
    assert.deepEqual(it.taken, [bar]);
  }
  // X refuses a window that isn't on the screen yet.
  const it = desk({ late: 3 });
  await it.run();
  assert.deepEqual(it.taken, [bar]);
  assert.equal(it.waits, 4);
});

test("it never takes the keyboard from another window", async () => {
  for (const options of [{ holder: 0x600001 }, { holder: bar }]) {
    const it = desk(options);
    await it.run();
    assert.deepEqual([it.taken, it.looks], [[], 1]);
  }
  // The person went on to something else.
  const left = desk({ focused: false });
  await left.run();
  assert.deepEqual([left.taken, left.looks], [[], 1]);
  const hidden = desk({ visible: false });
  await hidden.run();
  assert.deepEqual([hidden.taken, hidden.looks], [[], 12]);
});

test("without an answer from the X server, nothing happens", async () => {
  let asked = 0;
  const take = keyTaker(null, { ask: async () => (asked++, null) });
  await take({});
  assert.equal(asked, 1);
  // Only Hyprland needs it.
  const none = { DISPLAY: "", WAYLAND_DISPLAY: "wayland-1" };
  const hypr = { ...none, HYPRLAND_INSTANCE_SIGNATURE: "test" };
  assert.equal(typeof linux(hypr).takeKeys, "function");
  for (const env of [none, { DISPLAY: ":0", XDG_SESSION_TYPE: "x11" }])
    assert.equal(linux(env).takeKeys, undefined);
});
