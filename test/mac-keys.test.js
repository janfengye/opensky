const test = require("node:test");
const assert = require("node:assert/strict");

// What macOS says the first 48 places on a keyboard type, without anything and
// with Shift. \r is Return.
const layouts = {
  US: [
    "asdfhgzxcv§bqweryt123465=97-80]ou[ip\rlj'k;\\,/nm.",
    'ASDFHGZXCV±BQWERYT!@#$^%+(&_*)}OU{IP\rLJ"K:|<?NM>',
  ],
  French: [
    "qsdfhgwxcv@bazeryt&é\"'§(-çè)!à$ou^ip\rljùkm`;=n,:",
    "QSDFHGWXCV#BAZERYT123465_97°80*OU¨IP\rLJ%KM£.+N?/",
  ],
  German: [
    "asdfhgyxcv^bqwerzt123465´97ß80+ouüip\rljäkö#,-nm.",
    "ASDFHGYXCV°BQWERZT!\"§$&%`)/?(=*OUÜIP\rLJÄKÖ';_NM:",
  ],
  "Turkish-Standard": [
    "uieatüjövc+çfgğıdo123465-97/80whrqnp\rlkşmyxb,zs.",
    "UİEATÜJÖVC*ÇFGĞIDO!\"^$&%_)'?(=WHRQNP\rLKŞMYXB;ZS:",
  ],
  // Its letters are Latin only while Cmd is down.
  Russian: [
    "фыварпячсм>ийцукне123465=97-80ъщгхшз\rдоэлжёб/тью",
    'ФЫВАРПЯЧСМ<ИЙЦУКНЕ!"№%,:+(._;)ЪЩГХШЗ\rДОЭЛЖЁБ?ТЬЮ',
    "asdfhgzxcv§bqweryt123465=97-80]ou[ip\rlj'k;\\,/nm.",
  ],
};
const command = 1,
  shift = 2;
const typed =
  ([plain, shifted, cmd = plain]) =>
  (place, modifiers) =>
    [...{ 0: plain, [command]: cmd, [shift]: shifted }[modifiers]][place] ?? "";

// Load the Mac driver against a recording system library. Each test file runs
// in its own process, so the platform override stays here.
Object.defineProperty(process, "platform", { value: "darwin" });
const sent = [];
let layout,
  released = 0;
const system = {
  CGEventCreateKeyboardEvent: (_, place, down) => ({ place, down }),
  CGEventSetFlags: (event, flags) => void (event.flags = flags),
  CGEventPost: (_, event) => void sent.push(event),
  TISCopyCurrentKeyboardLayoutInputSource: () => layout && "source",
  TISGetInputSourceProperty: () => layout.length && "data",
  CFDataGetBytePtr: () => "keys",
  LMGetKbdType: () => 40,
  CFRelease: (thing) => void (released += thing === "source"),
  UCKeyTranslate(keys, place, action, held, kind, options, ...out) {
    const [, size, length, text] = out;
    const value = typed(layout)(place, held);
    assert(value.length <= size);
    length.writeUInt32LE(value.length);
    text.write(value, "utf16le");
    return 0;
  },
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: {
    struct: () => "point",
    decode: () => "name",
    load: () => ({
      symbol: () => "symbol",
      func: (signature) => system[signature.match(/\w+(?=\(|$)/)[0]],
    }),
  },
};
const driver = require("../app/native");
const { findKey } = require("../app/mac-keys");
const cmd = 1 << 20;
const press = (name, keys) => {
  layout = layouts[name];
  sent.length = 0;
  driver.press(keys);
  return sent.map(({ place, down, flags }) => [place, down, flags]);
};

test("a Mac shortcut presses the key with that letter on it", () => {
  const usual = (place) => [
    [55, true, cmd],
    [place, true, cmd],
    [place, false, cmd],
    [55, false, 0],
  ];
  assert.deepEqual(press("US", "primary+a"), usual(0));
  // A place that types A on a US keyboard would quit the app here.
  assert.deepEqual(press("French", "primary+a"), usual(12));
  assert.deepEqual(press("French", "primary+z"), usual(13));
  assert.deepEqual(press("French", "primary+w"), usual(6));
  assert.deepEqual(press("German", "primary+z"), usual(16));
  assert.deepEqual(press("German", "primary+-"), usual(44));
  // Russian has no A, except with Cmd.
  assert.deepEqual(press("Russian", "primary+a"), usual(0));
  // Digits are in the same place everywhere, on a French keyboard with Shift.
  assert.deepEqual(press("French", "primary+1"), usual(18));
  assert.deepEqual(press("French", "primary+left"), usual(123));
});

test("a Mac says which digits need Shift", () => {
  for (const [name, needed] of [
    ["US", false],
    ["French", true],
    ["German", false],
    ["Russian", false],
  ]) {
    layout = layouts[name];
    for (const digit of "1234567890")
      assert.equal(driver.needsShift(digit), needed, name + " " + digit);
  }
  // Without an answer from macOS, any digit can be chosen.
  layout = null;
  assert.equal(driver.needsShift("1"), false);
});

test("a Mac key that needs Shift gets it, and everything is let go", () => {
  const both = cmd | (1 << 17);
  const slash = [
    [55, true, cmd],
    [56, true, both],
    [26, true, both],
    [26, false, both],
    [56, false, cmd],
    [55, false, 0],
  ];
  assert.deepEqual(press("German", "primary+/"), slash);
  assert.deepEqual(press("German", "primary+shift+/"), slash);
});

test("a Mac keyboard without that key never presses another letter", () => {
  const keys = typed(layouts.German);
  // macOS puts “Back” and “Forward” on Ö and Ä here.
  assert.equal(press("German", "primary+[")[1][0], 41);
  assert.equal(press("German", "primary+]")[1][0], 39);
  // It leaves them in their usual place here, which types something else.
  assert.equal(press("French", "primary+[")[1][0], 33);
  assert.equal(press("French", "primary+]")[1][0], 30);
  // Here, that place would quit the app.
  assert.throws(() => press("Turkish-Standard", "primary+["), {
    message: "Unsupported shortcut",
  });
  assert.equal(sent.length, 0);
  // “Zoom in” is on the plus key.
  assert.equal(findKey("=", 24, keys, command).place, 30);
  assert.deepEqual(findKey("=", 24, typed(layouts.US), command), { place: 24 });
});

test("without an answer from macOS, a shortcut uses the usual places", () => {
  for (const none of [null, []]) {
    released = 0;
    layouts.none = none;
    assert.equal(press("none", "primary+a")[1][0], 0);
    assert.equal(released, none ? 1 : 0);
  }
});
