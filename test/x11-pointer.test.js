const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { x11Bare } = require("../app/x11-pointer");

const root = 0x1234;
const names = [
  "_NET_WM_WINDOW_TYPE",
  "_NET_WM_WINDOW_TYPE_DESKTOP",
  "_NET_WM_WINDOW_TYPE_DOCK",
  "_NET_WM_WINDOW_TYPE_NORMAL",
];
// A pretend X server. `under` says which window is inside which at the mouse, and
// `kinds` what each says about itself.
async function server(t, { under, kinds = {} }) {
  const asked = [];
  const listening = net.createServer((socket) => {
    t.after(() => socket.destroy());
    let data = Buffer.alloc(0),
      ready = false;
    socket.on("error", () => {});
    socket.on("data", (more) => {
      data = Buffer.concat([data, more]);
      if (!ready) {
        if (data.length < 12) return;
        data = data.subarray(12);
        ready = true;
        const hello = Buffer.alloc(80);
        hello[0] = 1;
        hello.writeUInt16LE((hello.length - 8) / 4, 6);
        hello.writeUInt32LE(root, 40);
        socket.write(hello);
      }
      while (data.length >= 4 && data.length >= data.readUInt16LE(2) * 4) {
        const size = data.readUInt16LE(2) * 4;
        const request = data.subarray(0, size);
        data = data.subarray(size);
        let reply = Buffer.alloc(32);
        reply[0] = 1;
        if (request[0] === 16) {
          const name = String(request.subarray(8, 8 + request.readUInt16LE(4)));
          assert(names.includes(name), name);
          reply.writeUInt32LE(names.indexOf(name) + 1, 8);
        } else if (request[0] === 20) {
          const kind = kinds[request.readUInt32LE(4)];
          asked.push(names[request.readUInt32LE(8) - 1]);
          if (kind) {
            reply[1] = 32;
            reply.writeUInt32LE(1, 4);
            reply.writeUInt32LE(1, 16);
            const value = Buffer.alloc(4);
            value.writeUInt32LE(names.indexOf(names[0] + "_" + kind) + 1);
            reply = Buffer.concat([reply, value]);
          }
        } else {
          assert.equal(request[0], 38);
          reply.writeUInt32LE(under[request.readUInt32LE(4)] ?? 0, 12);
        }
        socket.write(reply);
      }
    });
  });
  listening.listen(0, "127.0.0.1");
  await once(listening, "listening");
  t.after(() => listening.close());
  const bare = x11Bare({
    env: { DISPLAY: ":7", XAUTHORITY: join(tmpdir(), "no", "such", "file") },
    connect: () => net.connect(listening.address().port, "127.0.0.1"),
    limit: 400,
  });
  return { bare, asked };
}

test("X11 tells whether the mouse is over a window or only the desktop", async (t) => {
  for (const [what, expected, desk] of [
    ["no window at all", true, { under: {} }],
    ["the desktop", true, { under: { [root]: 5 }, kinds: { 5: "DESKTOP" } }],
    [
      "a panel in a frame",
      true,
      { under: { [root]: 5, 5: 6 }, kinds: { 6: "DOCK" } },
    ],
    [
      "a window in a frame",
      false,
      { under: { [root]: 5, 5: 6, 6: 7 }, kinds: { 6: "NORMAL", 7: "DOCK" } },
    ],
    ["a window that says nothing", false, { under: { [root]: 5 } }],
  ]) {
    const { bare, asked } = await server(t, desk);
    assert.equal(await bare(), expected, what);
    // Once more on the same connection, for the next request.
    assert.equal(await bare(), expected, what);
    // Only the kind of window, never its title or contents.
    assert(asked.every((name) => name === names[0]));
  }
});

test("without an X server nobody knows", async () => {
  const bare = x11Bare({
    env: { DISPLAY: ":7", XAUTHORITY: join(tmpdir(), "no", "such", "file") },
    connect: () => net.connect(join(tmpdir(), "no-such-opensky-socket")),
  });
  assert.equal(await bare(), null);
});
