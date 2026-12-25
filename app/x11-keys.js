const { setTimeout: pause } = require("node:timers/promises");
const { x11 } = require("./x11");

// xdotool lends one spare key to a character that isn't on the keyboard,
// presses it and takes it back at once. A busy app then looks up a key that no
// longer means anything, and the character is missing. So Opensky gives each of
// these characters a spare key before xdotool runs, and takes the keys back
// once the text is in. xdotool uses a key that already has the character.
const symbol = (character) => {
  const point = character.codePointAt(0);
  return point < 0x100 ? point : 0x1000000 + point;
};
// Some layouts name their letters in an older way, by script.
const scripts = [
  [0x4, 0x30a0, 0x30ff],
  [0x5, 0x600, 0x6ff],
  [0x6, 0x400, 0x4ff],
  [0x7, 0x370, 0x3ff],
  [0xc, 0x590, 0x5ff],
  [0xd, 0xe00, 0xe7f],
];
const scriptOf = (character) => {
  const point = character.codePointAt(0);
  return scripts.find(([, from, to]) => point >= from && point <= to)?.[0];
};

async function layout(server) {
  const [first, last] = server.keys;
  const reply = await server.answer(
    Buffer.from([101, 0, 2, 0, first, last - first + 1, 0, 0]),
  );
  const each = reply[1];
  return new Map(
    Array.from({ length: last - first + 1 }, (_, key) => [
      first + key,
      Array.from({ length: each }, (_, i) =>
        reply.readUInt32LE(32 + (key * each + i) * 4),
      ),
    ]),
  );
}
// The same with Shift, so that Caps Lock can't change it.
function give(server, key, value) {
  const request = Buffer.from([100, 1, 4, 0, key, 2, 0, 0, ...Buffer.alloc(8)]);
  request.writeUInt32LE(value, 8);
  request.writeUInt32LE(value, 12);
  server.send(request);
}
// Answers once the server has done everything before it.
const done = (server) => server.answer(Buffer.from([43, 0, 1, 0]));

function spareKeys({ settle = 20, rest = 1000, ...options } = {}) {
  const ask = x11(options);
  // Characters and their keys. The one used longest ago comes first.
  const given = new Map();
  let known, spare, timer;
  const present = (character) => {
    if (known.has(symbol(character))) return true;
    const script = scriptOf(character);
    return !!script && [...known].some((value) => value >> 8 === script);
  };
  async function look(server) {
    const keys = await layout(server);
    // One that got lost, such as when the keyboard changed, needs a new key.
    for (const [character, key] of given)
      if (keys.get(key)?.[0] !== symbol(character)) given.delete(character);
    const values = new Set([...keys.values()].flat());
    for (const character of given.keys()) values.delete(symbol(character));
    // Leave one for xdotool, for a text with more characters than this.
    spare = [...keys]
      .filter(([, held]) => held.every((value) => !value))
      .map(([key]) => key)
      .slice(1);
    known = values;
  }
  async function assign(text) {
    const wanted = new Set(text.match(/[^\x00-\x1f\x7f-\x9f]/gu));
    if (known && [...wanted].every(present)) return false;
    const added = await ask(async (server) => {
      if (!known) await look(server);
      let count = 0;
      for (const character of wanted) {
        if (present(character)) continue;
        let key = given.get(character);
        if (key === undefined) {
          key = spare.pop();
          if (key === undefined) {
            const old = [...given.keys()].find((c) => !wanted.has(c));
            if (old === undefined) break;
            key = given.get(old);
            given.delete(old);
          }
          give(server, key, symbol(character));
          count++;
        }
        given.delete(character);
        given.set(character, key);
      }
      if (count) await done(server);
      return count;
    });
    // Without an answer, xdotool does it alone.
    if (added === null) known = undefined;
    // Let the app read the new keys before the first one arrives.
    else if (added) await pause(settle);
    return added !== 0;
  }
  // Leave the app time to read the last one.
  function later() {
    clearTimeout(timer);
    timer = setTimeout(() => void takeBack(), rest);
    if (!given.size) timer.unref();
  }
  async function takeBack() {
    known = undefined;
    if (!given.size) return;
    await ask(async (server) => {
      // Somebody may have changed the keyboard since. Only take our own.
      const now = await layout(server);
      for (const [character, key] of given)
        if (now.get(key)?.[0] === symbol(character)) give(server, key, 0);
      given.clear();
      await done(server);
    });
  }
  // The keys stay until a moment after `type`. It hears whether there was a
  // wait before it, because the window can have changed since.
  return async (text, type) => {
    clearTimeout(timer);
    try {
      const waited = await assign(text);
      await type?.(waited);
    } finally {
      later();
    }
  };
}
module.exports = { spareKeys };
