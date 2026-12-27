const { test } = require("node:test");
const assert = require("node:assert/strict");

// Load the Mac driver against a recording ApplicationServices. Each test file
// runs in its own process, so the platform override stays here.
Object.defineProperty(process, "platform", { value: "darwin" });
const posted = [];
// macOS counts a key as typed on the keyboard when it's posted there (0).
let hardwareKey = -Infinity,
  clock = 0;
const quartz = {
  CGEventCreateKeyboardEvent: (_, code, down) => ({ code, down }),
  CGEventKeyboardSetUnicodeString: (e, length, bytes) => {
    assert.equal(bytes.length, length * 2);
    e.text = bytes.toString("utf16le");
  },
  CGEventSetFlags: () => {},
  CGEventPost: (place, e) => {
    if (place === 0 && e.down) hardwareKey = clock;
    posted.push(e);
  },
  CFRelease: () => {},
  CGEventSourceSecondsSinceLastEventType: () => (clock - hardwareKey) / 1000,
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: {
    struct: () => "SkyPoint",
    load: () => ({
      func: (signature) => quartz[/(CG\w+|CF\w+)/.exec(signature)[1]],
    }),
  },
};
const driver = require("../app/native");
const { macText, macRest } = require("../app/input-guard");
const type = (text) => {
  const parts = [...macText(text)];
  for (const part of parts) driver.type(part);
  const down = posted.splice(0).filter((e) => e.down);
  return { parts, events: down.map((e) => e.text) };
};

test("a failed modifier press releases held keys with their remaining flags", (t) => {
  const keys = [];
  // mac-keys.test.js covers other keyboards.
  t.mock.method(driver, "find", () => {});
  t.mock.method(driver, "key", (code, down, flags) => {
    keys.push([code, down, flags]);
    if (down && code === 58) throw Error("Cannot press Option");
    if (!down && code === 56) throw Error("Cannot release Shift");
  });
  const command = 1 << 20,
    shift = 1 << 17,
    option = 1 << 19;
  assert.throws(
    () => driver.press("primary+shift+alt+a"),
    /Cannot press Option/,
  );
  assert.deepEqual(keys, [
    [55, true, command],
    [56, true, command | shift],
    [58, true, command | shift | option],
    [56, false, command],
    [55, false, 0],
  ]);
});

test("an app that reads one character of each key event gets a whole sum", () => {
  // Calculator does this.
  const calculator = (events) => events.map((text) => [...text][0]).join("");
  for (const sum of ["38*12-17", "1+".repeat(70) + "1"])
    assert.equal(calculator(type(sum).events), sum);
  assert.equal(calculator(type("sin(30)").events), "sin(30)");
});

test("emoji, accents and joined letters arrive in one piece", () => {
  const whole = ["👨‍👩‍👧‍👦", "🇦🇺", "👍🏽", "e\u0301", "क्षि", "ภู", "각"];
  assert.deepEqual(type(whole.join("")).events, whole);
  // Also at the edges of events and parts of a long text.
  for (let shift = 0; shift < 14; shift++) {
    const text = "a".repeat(shift) + whole.join("bc").repeat(9);
    const { events, parts } = type(text);
    assert.equal(events.join(""), text);
    assert(events.every((event) => event.length <= 20));
    for (const part of parts) assert([...part.join("")].length <= 60);
    const cut = /^(?:[\p{M}\u200d]|[\u{1F3FB}-\u{1F3FF}])/u;
    assert(!events.some((event) => cut.test(event)));
  }
});

test("long text stays fast, and the window is checked as often as before", () => {
  const text = "The quick brown fox. ".repeat(50);
  const { events, parts } = type(text);
  assert.equal(events.join(""), text);
  assert(events.length <= Math.ceil(text.length / 12));
  assert(parts.length >= Math.ceil(text.length / 60) && parts.length <= 21);
  // One endless character can't get around that either.
  const marks = "e" + "\u0301".repeat(500);
  const long = type(marks);
  assert.equal(long.events.join(""), marks);
  assert(long.events.every((event) => event.length <= 20));
  assert(long.parts.every((part) => part.join("").length <= 60));
});

test("a line break or tab is never sent as a key of its own", () => {
  for (const [text, ...events] of [
    ["Hi Anna,\nsee you", "Hi Anna,\nsee ", "you"],
    ["one\ttwo", "one\ttwo"],
    // Not at the start of one either, also when the gap after it is long.
    ["Hello;\n" + " ".repeat(14) + "x", "Hello", ";\n" + " ".repeat(14), "x"],
  ])
    assert.deepEqual(type(text).events, events);
});

test("Opensky doesn't take its own typing for the person's", () => {
  for (const part of macText("word ".repeat(40))) {
    clock += 12;
    assert.equal(driver.typing(), false);
    driver.type(part);
  }
  // A key on the keyboard still counts, also right after ours.
  hardwareKey = clock;
  clock += 12;
  assert.equal(driver.typing(), true);
});

test("a line break isn't sent on its own after a full piece", () => {
  for (const text of ["Hello there!\n", "a".repeat(60) + "\n", "x\n"]) {
    const pieces = [...macText(text)].flat();
    assert.equal(pieces.join(""), text);
    assert(pieces.every((piece) => piece.length <= 20 && /\S/.test(piece)));
  }
});

test("a space never arrives on its own, or macOS can turn it into a full stop", () => {
  const pieces = (text) => [...macText(text)].flat();
  const text = "Hello from Opensky, a b c";
  assert.equal(pieces(text).join(""), text);
  assert(pieces(text).every((piece) => piece.trim()));
  assert.deepEqual(pieces("a  b"), ["a  ", "b"]);
  // Calculator reads the first character, and doesn’t need the spaces.
  const read = pieces("12 + 3").map((piece) => piece[0]);
  assert.equal(read.join(""), "12+3");
});

// macOS takes two key events in a row that start with a space for a double
// space. It then asks the app about its text, and in Mail and Safari the keys
// after the second one got there first (#852).
test("no key event starts with a space, so long text arrives in order", () => {
  const pieces = (text) => [...macText(text)].flat();
  const mail =
    "World War II (1939-1945) was a global conflict between the Allied Powers and the Axis Powers.";
  for (const text of [
    mail,
    mail.repeat(5),
    "a b c d e f g ".repeat(20),
    "One sentence.  Two spaces after it.  And two more, all the way to the end.",
    "Apples          2              30\nPears           3              4",
    "if (a) {\n        if (b) {\n            go();\n        }\n    }\n}",
    "Grüße 👍🏽 und bis bald 👨‍👩‍👧‍👦 am Montag, wenn wir uns alle im Café wiedersehen.",
  ]) {
    assert.equal(pieces(text).join(""), text);
    assert(!pieces(text).some((piece) => /^ /.test(piece)), text);
    assert(pieces(text).every((piece) => piece.length <= 20));
    // Mail drops one of two spaces that have more text after them.
    assert(!pieces(text).some((piece) => /  [^\s]/.test(piece)), text);
  }
});

test("a gap too long for one key event waits until macOS is done with it", () => {
  const long = "a" + " ".repeat(50) + "b, and the rest";
  const parts = [...macText(long)];
  assert.equal(parts.flat().join(""), long);
  // The first piece of a gap can still go out with what comes before it.
  assert.deepEqual(
    parts.map((part) => part.map((piece) => piece.length)),
    [[18, 18], [15], [12, 3]],
  );
  assert.deepEqual(parts.map(macRest), [100, 100, 12]);
});
