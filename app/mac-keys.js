// macOS presses a key by its place, but a shortcut goes by the letter on it.
// Where a US keyboard has A, a French one has Q, so “Select all” would quit the
// app. Some layouts change their letters while Cmd is down, so ask with it.
const command = 1,
  shift = 2;
const places = Array.from({ length: 51 }, (_, place) => place);
// Many keyboards have no [ and ] of their own. Where these two keys are left of
// Return, macOS moves Back and Forward there, such as to Cmd + Ö and Cmd + Ä on a
// German one. On the others they stay in the usual place.
const beside = { "[": 41, "]": 39 };
const moved = ["öä", "æø", "øæ", "æ´", "òà", "éà", "ç~", "ñ´"];

// Where that character is, and whether it needs Shift. `usual` is its place on a
// US keyboard, and `typed` says what a place types with these modifiers.
// Undefined if no key has it.
function findKey(key, usual, typed, held = 0) {
  const at = (character, modifiers) =>
    [usual, ...places].find(
      (place) => typed(place, modifiers)?.toLowerCase() === character,
    );
  const place =
    at(key, held) ??
    // “Zoom in” is on the plus key where that’s a key of its own.
    (key === "=" ? at("+", held) : undefined);
  if (place !== undefined) return { place };
  const shifted = at(key, shift);
  if (shifted !== undefined) return { place: shifted, shift: true };
  if (beside[key] && moved.includes(typed(41, held) + typed(39, held)))
    return { place: beside[key] };
  // Another letter is another shortcut, such as Cmd + W.
  if (/^[a-z]$/i.test(typed(usual, held))) throw Error("Unsupported shortcut");
}

// What the keys type on the keyboard that’s chosen now. It can change at any
// time, so read it again for each shortcut. Only the main thread may ask.
function currentKeyboard(ffi) {
  const lib = ffi.load("/System/Library/Frameworks/Carbon.framework/Carbon");
  const layout = ffi.decode(
    lib.symbol("kTISPropertyUnicodeKeyLayoutData", "void *"),
    "void *",
  );
  // With an input method such as Pinyin, this is the layout below it.
  const current = lib.func("void *TISCopyCurrentKeyboardLayoutInputSource()");
  const property = lib.func("void *TISGetInputSourceProperty(void *, void *)");
  const bytes = lib.func("void *CFDataGetBytePtr(void *)");
  const release = lib.func("void CFRelease(void *)");
  const kind = lib.func("uint8_t LMGetKbdType()");
  const translate = lib.func(
    "int UCKeyTranslate(void *, uint16_t, uint16_t, uint32_t, uint32_t, uint32_t, void *, unsigned long, void *, void *)",
  );
  return (use) => {
    const source = current();
    try {
      const data = source && property(source, layout);
      const keys = data && bytes(data);
      if (!keys) return;
      return use((place, modifiers) => {
        const dead = Buffer.alloc(4),
          length = Buffer.alloc(8),
          text = Buffer.alloc(16);
        // 3 is what a key shows, and 1 leaves out accents that wait for a letter.
        if (
          !translate(
            ...[keys, place, 3, modifiers, kind(), 1],
            ...[dead, 8, length, text],
          )
        )
          return text.toString("utf16le", 0, 2 * length.readUInt32LE());
      });
    } finally {
      if (source) release(source);
    }
  };
}

function macKeys(ffi) {
  let keyboard;
  const look = (use) => (keyboard ??= currentKeyboard(ffi))(use);
  return {
    find(key, usual, chord) {
      // Every layout has the digits in the same places, some only with Shift.
      // Apps expect them without it.
      if (!/^[a-z=,./[\]-]$/.test(key)) return;
      const held = chord.some((k) => k === "primary" || k === "meta");
      return look((typed) => findKey(key, usual, typed, held ? command : 0));
    },
    needsShift: (digit) =>
      !!look((typed) => {
        const types = (held) =>
          places.some((place) => typed(place, held) === digit);
        return !types(0) && types(shift);
      }),
  };
}
module.exports = { findKey, macKeys };
