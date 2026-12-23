const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { readFile } = require("node:fs/promises");

// Asks the X server how many milliseconds ago anyone last used the mouse or
// keyboard. Electron only tells whole seconds. The server says nothing about
// which key or where, and Opensky asks for nothing else on this connection.
const padded = (buffer) =>
  Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4)]);
const cookieName = "MIT-MAGIC-COOKIE-1";

// Only a server on this computer.
const displayOf = (name) => /^(?:unix)?:(\d+)(?:\.\d+)?$/.exec(name ?? "")?.[1];

// The proof that this user may talk to that display, as xdotool uses it.
function cookieFor(file, display, host) {
  let at = 0,
    found = null;
  const field = () => {
    const from = at + 2;
    at = from + file.readUInt16BE(at);
    if (at > file.length) throw RangeError("Incomplete file");
    return file.subarray(from, at);
  };
  while (at + 2 <= file.length) {
    const family = file.readUInt16BE(at);
    at += 2;
    const [address, number, name, data] = [field(), field(), field(), field()];
    if (name.toString() !== cookieName) continue;
    if (number.length && number.toString() !== display) continue;
    // Any host, or this one by its name. It can have had another name before.
    if (family === 0xffff || address.toString() === host) return data;
    if (family === 256) found ??= data;
  }
  return found;
}

function x11Idle({
  env = process.env,
  connect = (display) => net.connect("/tmp/.X11-unix/X" + display),
  limit = 250,
} = {}) {
  const display = displayOf(env.DISPLAY);
  let open;
  async function start() {
    const file = env.XAUTHORITY || path.join(os.homedir(), ".Xauthority");
    let cookie = null;
    try {
      cookie = cookieFor(await readFile(file), display, os.hostname());
    } catch {
      // Some servers need none.
    }
    const socket = connect(display);
    socket.unref?.();
    let data = Buffer.alloc(0),
      waiting = null;
    const failed = (error) => {
      open = null;
      socket.destroy();
      waiting?.reject(error ?? Error("The X server closed the connection."));
      waiting = null;
    };
    const look = () => {
      if (!waiting) return;
      const size = waiting.size(data);
      if (!size || data.length < size) return;
      const answer = data.subarray(0, size);
      data = data.subarray(size);
      // Events go to everyone. They aren't the answer.
      if (waiting.events && answer[0] > 1) return look();
      const { resolve } = waiting;
      waiting = null;
      resolve(answer);
    };
    socket.on("data", (more) => {
      data = Buffer.concat([data, more]);
      look();
    });
    socket.on("error", failed);
    socket.on("close", () => failed());
    const ask = (request, size, events) =>
      new Promise((resolve, reject) => {
        waiting = { resolve, reject, size, events };
        socket.write(request);
        look();
      });
    const answer = async (request) => {
      const reply = await ask(request, () => 32, true);
      if (reply[0] !== 1) throw Error("The X server refused.");
      return reply;
    };
    const name = Buffer.from(cookie ? cookieName : ""),
      hello = Buffer.alloc(12);
    hello.write("l");
    hello.writeUInt16LE(11, 2);
    hello.writeUInt16LE(name.length, 6);
    hello.writeUInt16LE(cookie?.length ?? 0, 8);
    try {
      const welcome = await ask(
        Buffer.concat([hello, padded(name), padded(cookie ?? Buffer.alloc(0))]),
        (all) => all.length >= 8 && 8 + all.readUInt16LE(6) * 4,
      );
      if (welcome[0] !== 1) throw Error("The X server refused.");
      const vendor = welcome.readUInt16LE(24);
      const screens = 40 + Math.ceil(vendor / 4) * 4 + welcome[29] * 8;
      const root = welcome.readUInt32LE(screens);
      const extension = Buffer.from("MIT-SCREEN-SAVER"),
        find = Buffer.alloc(8);
      find[0] = 98;
      find.writeUInt16LE(2 + extension.length / 4, 2);
      find.writeUInt16LE(extension.length, 4);
      const known = await answer(Buffer.concat([find, extension]));
      if (!known[8]) throw Error("The X server can't tell.");
      const query = Buffer.from([known[9], 1, 2, 0, 0, 0, 0, 0]);
      query.writeUInt32LE(root, 4);
      return {
        idle: async () => (await answer(query)).readUInt32LE(16),
        failed,
      };
    } catch (error) {
      failed(error);
      throw error;
    }
  }
  // One question at a time. Null means that nobody knows.
  let last = Promise.resolve();
  const ask = async () => {
    if (!display) return null;
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error("Too slow")), limit);
    });
    try {
      open ??= start();
      const connection = await Promise.race([open, late]);
      return await Promise.race([connection.idle(), late]);
    } catch (error) {
      // Also close one that answers too late.
      open?.then((it) => it.failed(error)).catch(() => {});
      open = null;
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  return () => (last = last.then(ask));
}
module.exports = { x11Idle, cookieFor };
