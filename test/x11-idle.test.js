const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { mkdtempSync, writeFileSync, rmSync } = require("node:fs");
const { tmpdir, hostname } = require("node:os");
const { join } = require("node:path");
const { once } = require("node:events");
const { x11Idle } = require("../app/x11-idle");
const { cookieFor } = require("../app/x11");

const entry = (family, ...fields) => {
  const u16 = (n) => {
    const b = Buffer.alloc(2);
    b.writeUInt16BE(n);
    return b;
  };
  return Buffer.concat([
    u16(family),
    ...fields.flatMap((f) => [u16(f.length), Buffer.from(f)]),
  ]);
};
const magic = "MIT-MAGIC-COOKIE-1";

// A pretend X server. It answers in small pieces, as a socket may.
async function server(t, options = {}) {
  const it = { idle: 0, asked: 0, hellos: [], sockets: new Set() };
  const listening = net.createServer((socket) => {
    it.sockets.add(socket);
    socket.on("error", () => {});
    let data = Buffer.alloc(0),
      ready = false;
    const send = (buffer) => {
      if (options.silent?.()) return;
      for (let i = 0; i < buffer.length; i += 20)
        socket.write(buffer.subarray(i, i + 20));
    };
    const reply = (fill) => {
      const b = Buffer.alloc(32);
      b[0] = 1;
      fill(b);
      return b;
    };
    socket.on("data", (more) => {
      data = Buffer.concat([data, more]);
      if (!ready) {
        const size = (n) => Math.ceil(n / 4) * 4;
        const [name, secret] = [data.readUInt16LE(6), data.readUInt16LE(8)];
        const all = 12 + size(name) + size(secret);
        if (data.length < all) return;
        it.hellos.push(
          data.subarray(12, 12 + name) +
            " " +
            data.subarray(12 + size(name), 12 + size(name) + secret),
        );
        data = data.subarray(all);
        ready = true;
        if (options.refuse) return send(Buffer.from([0, 0, 11, 0, 0, 0, 0, 0]));
        // The vendor's name isn't a multiple of four, and there are two formats.
        const b = Buffer.alloc(40 + 8 + 16 + 40);
        b[0] = 1;
        b.writeUInt16LE((b.length - 8) / 4, 6);
        b.writeUInt16LE(6, 24);
        b[28] = 1;
        b[29] = 2;
        b.writeUInt32LE(0x1234, 40 + 8 + 16);
        send(b);
      }
      while (data.length >= 4) {
        const size = data.readUInt16LE(2) * 4;
        if (!size || data.length < size) return;
        const request = data.subarray(0, size);
        data = data.subarray(size);
        // Somebody changed the keyboard layout. Everyone hears about that.
        const event = Buffer.alloc(32);
        event[0] = 34;
        send(event);
        if (request[0] === 98) {
          assert.equal(String(request.subarray(8, 24)), "MIT-SCREEN-SAVER");
          send(reply((b) => ((b[8] = options.unknown ? 0 : 1), (b[9] = 145))));
        } else {
          assert.deepEqual([request[0], request[1]], [145, 1]);
          assert.equal(request.readUInt32LE(4), 0x1234);
          it.asked++;
          send(reply((b) => b.writeUInt32LE(it.idle, 16)));
        }
      }
    });
  });
  listening.listen(0, "127.0.0.1");
  await once(listening, "listening");
  const folder = mkdtempSync(join(tmpdir(), "opensky-x11-"));
  const file = join(folder, "authority");
  writeFileSync(file, options.authority ?? "");
  t.after(() => {
    for (const socket of it.sockets) socket.destroy();
    listening.close();
    rmSync(folder, { recursive: true });
  });
  it.ask = x11Idle({
    env: { DISPLAY: options.display ?? ":7", XAUTHORITY: file },
    connect: () => net.connect(listening.address().port, "127.0.0.1"),
    limit: 400,
  });
  return it;
}

test("the X server tells how many milliseconds ago somebody did something", async (t) => {
  const x = await server(t, {
    authority: Buffer.concat([
      entry(256, hostname(), "3", magic, "wrong display"),
      entry(256, hostname(), "7", "OTHER", "wrong kind"),
      entry(256, hostname(), "7", magic, "the right cookie"),
    ]),
  });
  for (const idle of [0, 7, 1234, 4e9]) {
    x.idle = idle;
    assert.equal(await x.ask(), idle);
  }
  // Several questions at once still get their own answers, on one connection.
  assert.deepEqual(
    await Promise.all([x.ask(), x.ask(), x.ask()]),
    [4e9, 4e9, 4e9],
  );
  assert.deepEqual(x.hellos, [magic + " the right cookie"]);
});
test("nobody knows without a server that answers", async (t) => {
  for (const options of [{ refuse: true }, { unknown: true }]) {
    const x = await server(t, options);
    assert.equal(await x.ask(), null);
    assert.equal(x.asked, 0);
  }
  // Never over the network.
  for (const display of ["", "example.org:0", "localhost:10.0", ":a"]) {
    const x = await server(t, { display });
    assert.equal(await x.ask(), null);
    assert.equal(x.hellos.length, 0);
  }
  const ask = x11Idle({
    env: { DISPLAY: ":7", XAUTHORITY: join(tmpdir(), "no", "such", "file") },
    connect: () => net.connect(join(tmpdir(), "no-such-opensky-socket")),
  });
  assert.equal(await ask(), null);
});
test("a server that hangs or goes away is asked again on a new connection", async (t) => {
  let silent = false;
  const x = await server(t, { silent: () => silent });
  x.idle = 5;
  assert.equal(await x.ask(), 5);
  silent = true;
  assert.equal(await x.ask(), null);
  silent = false;
  assert.equal(await x.ask(), 5);
  assert.equal(x.hellos.length, 2);
  for (const socket of x.sockets) socket.destroy();
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(await x.ask(), 5);
  assert.equal(x.hellos.length, 3);
});
test("the proof for a display is found among others", () => {
  const find = (...entries) =>
    String(cookieFor(Buffer.concat(entries), "7", "desk"));
  const mine = entry(256, "desk", "7", magic, "mine");
  assert.equal(find(entry(256, "old", "7", magic, "renamed"), mine), "mine");
  assert.equal(find(entry(256, "old", "7", magic, "renamed")), "renamed");
  assert.equal(find(entry(0xffff, "", "", magic, "any")), "any");
  assert.equal(find(entry(0, "abcd", "7", magic, "network")), "null");
  assert.equal(find(), "null");
  assert.throws(() => find(mine.subarray(0, mine.length - 2)));
});
