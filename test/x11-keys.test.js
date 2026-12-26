const test = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const { setTimeout: pause } = require("node:timers/promises");
const { spareKeys } = require("../app/x11-keys");
const { linux } = require("../app/linux");

// A pretend X server with a small keyboard: keys 8 to 19, four values each.
async function keyboard(t, options = {}) {
  const it = {
    keys: new Map(),
    changes: [],
    sockets: new Set(),
    silent: false,
  };
  for (let key = 8; key <= 19; key++) it.keys.set(key, [0, 0, 0, 0]);
  it.keys.set(9, [0x61, 0x41, 0, 0]); // a
  it.keys.set(10, [0x62, 0x42, 0xe9, 0]); // b, and é with AltGr
  it.keys.set(11, [0x20, 0x20, 0, 0]);
  it.keys.set(12, [0x6c1, 0x6e1, 0, 0]); // Cyrillic a, by its older name
  const listening = net.createServer((socket) => {
    it.sockets.add(socket);
    socket.on("error", () => {});
    let data = Buffer.alloc(0),
      ready = false;
    socket.on("data", (more) => {
      data = Buffer.concat([data, more]);
      if (!ready) {
        data = data.subarray(12);
        ready = true;
        const b = Buffer.alloc(40 + 40);
        b[0] = 1;
        b.writeUInt16LE((b.length - 8) / 4, 6);
        [b[34], b[35]] = [8, 19];
        socket.write(b);
      }
      while (data.length >= 4 && !it.silent) {
        const request = data.subarray(0, data.readUInt16LE(2) * 4);
        data = data.subarray(request.length);
        if (request[0] === 100) {
          const [key, value] = [request[4], request.readUInt32LE(8)];
          assert.equal(request.readUInt32LE(12), value);
          it.keys.set(key, [value, value, 0, 0]);
          it.changes.push(value ? String.fromCodePoint(value & 0xffffff) : key);
          // Everyone hears about that.
          const event = Buffer.alloc(32);
          event[0] = 34;
          socket.write(event);
          continue;
        }
        const values = request[0] === 101 ? [...it.keys.values()].flat() : [];
        const b = Buffer.alloc(32 + values.length * 4);
        b[0] = 1;
        b[1] = 4;
        b.writeUInt32LE(values.length, 4);
        values.forEach((value, i) => b.writeUInt32LE(value, 32 + i * 4));
        socket.write(b);
      }
    });
  });
  listening.listen(0, "127.0.0.1");
  await once(listening, "listening");
  t.after(() => {
    for (const socket of it.sockets) socket.destroy();
    listening.close();
  });
  it.type = spareKeys({
    env: { DISPLAY: ":7", XAUTHORITY: "none" },
    connect: () => net.connect(listening.address().port, "127.0.0.1"),
    settle: 1,
    rest: 60,
    limit: 100,
    ...options,
  });
  it.has = (character) => {
    const point = character.codePointAt(0);
    const value = point < 0x100 ? point : 0x1000000 + point;
    return [...it.keys.values()].filter((v) => v.includes(value)).length;
  };
  return it;
}

test("a character that isn't on the keyboard keeps its own key until the text is in", async (t) => {
  // A busy computer can take a while between two characters.
  const x = await keyboard(t, { rest: 500, limit: 2000 });
  const text = "aé “b” 😀 а“";
  await x.type(text);
  assert.deepEqual(x.changes, ["“", "”", "😀"]);
  for (const character of text) {
    await x.type(character, (waited) => {
      // The keys are there before xdotool runs, and nothing changes meanwhile.
      if (character !== "а") assert.equal(x.has(character), 1, character);
      assert.equal(waited, false);
    });
    await pause(5);
  }
  assert.equal(x.changes.length, 3);
  // Then they are spare again, and the rest of the keyboard is as it was.
  await pause(900);
  assert.equal(x.changes.length, 6);
  for (const character of "“”😀") assert.equal(x.has(character), 0);
  for (const character of "abé") assert.equal(x.has(character), 1);
});

test("a text with more characters than spare keys reuses the oldest one", async (t) => {
  const x = await keyboard(t);
  // Eight are free, and one of them stays free for xdotool.
  const text = "あいうえおかきくけこ";
  const seen = [];
  await x.type(text);
  assert.deepEqual(x.changes, [..."あいうえおかき"]);
  for (const character of text)
    await x.type(character, (waited) => {
      assert.equal(x.has(character), 1);
      // The window has to be checked again after a wait.
      seen.push(waited);
    });
  assert.deepEqual(seen, [...Array(7).fill(false), true, true, true]);
  assert.equal(x.has("き"), 1);
  assert.equal(x.has("あ"), 0);
  await pause(120);
  for (const character of text) assert.equal(x.has(character), 0);
});

test("a keyboard that changed in the meantime keeps its new keys", async (t) => {
  const x = await keyboard(t);
  await x.type("“”");
  const [key] = [...x.keys].find(([, [value]]) => value === 0x100201c);
  x.keys.set(key, [0x71, 0x51, 0, 0]);
  await pause(120);
  assert.deepEqual(x.keys.get(key), [0x71, 0x51, 0, 0]);
  assert.equal(x.has("”"), 0);
});

test("typing goes on without an answer from the X server, and Stop comes first", async (t) => {
  const x = await keyboard(t);
  const typed = [];
  const exec = async (file, args, text) => void typed.push(text);
  const driver = linux({ DISPLAY: ":7" }, exec, x.type);
  x.silent = true;
  await driver.type("“");
  assert.deepEqual(typed, ["“"]);
  x.silent = false;
  let checks = 0;
  const check = async () => void checks++;
  await driver.type("”", undefined, undefined, check);
  assert.equal(x.has("”"), 1);
  await driver.type("”", undefined, undefined, check);
  assert.equal(checks, 1);
  // The window changed, or somebody pressed Stop, while the key was new.
  const moved = async () => {
    throw Error("The target changed");
  };
  await assert.rejects(driver.type("–", undefined, undefined, moved), /target/);
  const controller = new AbortController();
  const stopping = driver.type("…", controller.signal, undefined, async () =>
    controller.abort(),
  );
  await assert.rejects(stopping, { name: "AbortError" });
  assert.deepEqual(typed, ["“", "”", "”"]);
  await pause(120);
  for (const character of "“”–…") assert.equal(x.has(character), 0);
});
