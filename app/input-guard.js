// Distances use the logical screen coordinates reported by the desktop.
const limits = { sensitive: 5, standard: 10, controller: 16 };
function pointerMode(value, platform = process.platform) {
  if (typeof value === "string" && Object.hasOwn(limits, value)) return value;
  return platform === "win32" ? "standard" : "sensitive";
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// While executing, always measure from the intended position. An accepted
// offset must never let the next step drift farther from its target.
function movedDuringAction(mode, expected, current) {
  return distance(expected, current) > limits[pointerMode(mode)];
}

// Start fresh for each model wait. Only Controller follows gradual drift.
// Compare before following, and cap both the per-sample and total allowance
// so a long event-loop stall or a series of small moves can't hide a takeover.
function watchMovement(mode) {
  const limit = Math.max(6, limits[pointerMode(mode)]);
  let origin, anchor, previous;
  return (point, now = performance.now()) => {
    if (!origin) {
      origin = anchor = point;
      previous = now;
      return false;
    }
    const offset = distance(anchor, point);
    if (offset > limit) return true;
    if (mode === "controller") {
      if (distance(origin, point) > 64) return true;
      // Allow up to 25 logical pixels per second of slow stick drift.
      const allowance = Math.min(150, Math.max(0, now - previous)) / 40;
      previous = now;
      const fraction = offset ? Math.min(1, allowance / offset) : 0;
      anchor = {
        x: anchor.x + (point.x - anchor.x) * fraction,
        y: anchor.y + (point.y - anchor.y) * fraction,
      };
    }
    return false;
  };
}

// Windows sends a click wherever the cursor is. Use the user's tolerance to
// decide whether to retry a drifting pointer, never to accept a nearby click.
function alignWindowsPointer(target, current, screen, move, mode) {
  const atTarget = (p) => p.x === target.x && p.y === target.y;
  if (atTarget(current)) return;
  const physical = screen.dipToScreenPoint(target);
  move(physical);
  const observed = screen.getCursorScreenPoint();
  if (atTarget(observed)) return;
  if (mode && !movedDuringAction(mode, target, observed)) {
    move(physical);
    if (atTarget(screen.getCursorScreenPoint())) return;
  }
  throw Error("Paused · The pointer moved off target");
}

// Held down, these neither type, move nor change what another key does: locks,
// input method keys, F13 to F24, controller navigation, browser, volume, media
// and app keys, and codes without a meaning.
const idleKeys = [
  ...[0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x1c, 0x1d, 0x1e, 0x1f],
  ...[0x29, 0x2a, 0x2b, 0x2c, 0x2f, 0x5e, 0x5f],
  ...Array.from({ length: 0xa0 - 0x7c }, (_, i) => 0x7c + i),
  ...Array.from({ length: 0xba - 0xa6 }, (_, i) => 0xa6 + i),
];
// An input method, a media driver or a macro pad can leave one of them reported
// down indefinitely. Only discount a state that predates the request. The first
// release or fresh press ends the exception.
function windowsKeyboard(read) {
  const latched = new Set();
  let before = new Set();
  function held(key) {
    const state = read(key);
    if (state >= 0) before.delete(key);
    if (!latched.has(key)) return state;
    if (state < 0 && !(state & 1)) return 0;
    latched.delete(key);
    return state;
  }
  held.begin = () => {
    latched.clear();
    before = new Set();
    for (const key of idleKeys) if (read(key) < 0) latched.add(key);
    for (const key of windowsKeys(held)) before.add(key);
  };
  // Is another key still down from before the request? Then nobody pressed it
  // to take over. It would still change what Opensky types, so the pause stays.
  held.stuck = () => [...windowsKeys(held)].some((key) => before.has(key));
  return held;
}

function* windowsKeys(held) {
  for (let vk = 8; vk <= 0xe2; vk++) {
    // VK_GAMEPAD_A through VK_GAMEPAD_RIGHT_THUMBSTICK_LEFT are controller
    // states. A separately mapped keyboard key still counts as typing.
    if (vk >= 0xc3 && vk <= 0xda) continue;
    // Only some keyboards have the last two: 0xdf is ! on a French one and
    // 0xe2 the key beside its left Shift. In between, no key has a character.
    if (vk === 0xe0 || vk === 0xe1) continue;
    if (held(vk) < 0) yield vk;
  }
}
function windowsTyping(held) {
  return !windowsKeys(held).next().done;
}

// MOUSEINPUT records: one that places the pointer, then each press and release.
// Windows counts positions across all displays in 65,536 steps. Rounding up
// lands on the same pixel when Windows rounds down.
function windowsClick({ x, y }, [left, top, width, height], flag, count) {
  const step = (value, size) => {
    const encoded = Math.ceil((value * 65536) / size);
    // The virtual desktop can change after the monitor was checked. Never
    // send a point that Windows would clamp or round onto a different pixel.
    if (
      !(value >= 0 && value < size) ||
      encoded >= 65536 ||
      Math.floor((encoded * size) / 65536) !== value
    )
      throw Error("Display changed. Ask again.");
    return encoded;
  };
  const flags = [0xc001]; // Move, absolute, all displays.
  for (let i = 0; i < count; i++) flags.push(flag, flag * 2);
  const events = Buffer.alloc(flags.length * 40);
  flags.forEach((value, i) => {
    if (!i) {
      events.writeInt32LE(step(x - left, width), 8);
      events.writeInt32LE(step(y - top, height), 12);
    }
    events.writeUInt32LE(value, i * 40 + 20);
  });
  return events;
}

// Counts how often a mouse button went down, whoever asks about it. Windows says
// once if a button was pressed since the last look, even if it's up again.
function countPresses(read, now = () => performance.now()) {
  const buttons = [1, 2, 4, 5, 6];
  const down = new Set();
  let count = 0;
  function held(key) {
    const state = read(key);
    if (!buttons.includes(key)) return state;
    if (state & 1 || (state < 0 && !down.has(key))) count++;
    if (state < 0) down.add(key);
    else down.delete(key);
    return state;
  }
  held.clicks = () => {
    buttons.forEach(held);
    return count;
  };
  // Opensky just sent a double click with this button. Windows gets to the
  // second half a moment after the first, so a look could come in between and
  // take it for a click of the person. Wait here until Windows is done, and
  // count both as one press. Whatever comes after that is the person's.
  held.twice = (key) => {
    const first = count + 1,
      last = now() + 25;
    let end = last;
    while (count <= first && now() < end) {
      held(key);
      if (count === first && end === last) end = Math.min(last, now() + 3);
    }
    if (count > first) count = first;
  };
  return held;
}

// Counts how often a key went down. Shift, Ctrl, Alt and the Windows key do
// nothing by themselves. Opensky's own keys are up again before anyone looks.
const modifiers = new Set([
  16, 17, 18, 91, 92, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5,
]);
function countStrokes(held) {
  let down = new Set(),
    count = 0;
  return () => {
    const now = new Set(windowsKeys(held));
    for (const key of now) if (!down.has(key) && !modifiers.has(key)) count++;
    down = now;
    return count;
  };
}

// While the keyboard moves from one app to another, Windows names no window in
// front, and often the taskbar in between. That usually takes less than 15 ms and
// isn't a person taking over, so look again for a moment. Nothing may be sent
// until a window is back, and the caller decides if it's the right one. `check`
// runs after every pause and throws if someone takes over meanwhile. `passing`
// tells which windows only pass through, unless it's the `expected` one.
async function foreground(
  active,
  check,
  delay = require("node:timers/promises").setTimeout,
  { expected, passing = () => false } = {},
) {
  const deadline = performance.now() + 400;
  for (;;) {
    const window = active();
    if (
      (window && (window === expected || !passing(window))) ||
      performance.now() >= deadline
    )
      return window;
    await delay(5);
    await check();
  }
}

// Notepad can repeat the last VK_PACKET character in a burst. Give the
// receiving window time to process each code point, including surrogate pairs.
// While the app is busy, characters that wait for it can all become the last one.
// So the next one waits until the caret has moved.
// The caller must supply the window selected before any approval wait.
async function typeWindowsText(text, driver, check, delay, target) {
  const characters = [...text.replace(/\r\n?/g, "\n")];
  async function checkTarget() {
    await check();
    const { active, passing } = driver;
    const now =
      target &&
      (await foreground(active, check, delay, { expected: target, passing }));
    if (!target || now !== target)
      throw Error("Paused · The target changed. Ask again.");
  }
  // Where the caret is once it has left the old place. An app can stand still for
  // seconds when it starts. After eight, the rest goes on without asking, because
  // a box can also ignore a character.
  let asks = !!driver.caret;
  async function caret(old) {
    const until = performance.now() + 8000;
    while (asks) {
      const place = driver.caret();
      if (place === undefined || (place !== null && place !== old))
        return place;
      asks = performance.now() < until;
      await check();
      await delay(15);
    }
  }
  let restore;
  try {
    if (characters.length && driver.literal) {
      await checkTarget();
      restore = driver.literal();
    }
    // Focus can move while Windows checks the input method.
    let place = await caret();
    for (const character of characters) {
      await checkTarget();
      await driver.type(character);
      await delay(15);
      place = await caret(place);
    }
    // The app can still be busy with the last characters.
    if (restore) await delay(100);
  } finally {
    restore?.();
  }
}

// Split text into key events for a Mac, in parts of at most 60 characters. The
// caller checks the window before each part. Calculator and other apps without
// a text box read only the first character of an event, so short text and
// numbers get an event for each. Long text would arrive too slowly that way.
// A line break or tab on its own could press a button, so it stays with its
// neighbors. Emoji, accents and joined letters are never cut, unless one is
// longer than the 20 code units that macOS accepts.
//
// No event starts with a space if there's another way. macOS takes two such
// events in a row for a double space. It can turn that into a full stop, and in
// Mail and Safari the text after it arrives first. Only a gap of more than 17
// spaces needs one. From the second one on, each is a part of its own. After a
// double space a new event starts, or Mail keeps only one of the two.
function* macText(text) {
  const segments = new Intl.Segmenter("und", { granularity: "grapheme" });
  const pieces = [...segments.segment(text)].flatMap(({ segment }) =>
    segment.length > 20 ? segment.match(/.{1,10}/gsu) : segment,
  );
  const alone =
    !/\p{Cc}/u.test(text) && (pieces.length <= 60 || !/\p{L}/u.test(text));
  const size = (value) => [...value].length;
  const isControl = (piece) => /^\p{Cc}+$/u.test(piece);
  const events = [];
  for (const piece of pieces) {
    const control = isControl(piece),
      space = piece === " ";
    const last = events.at(-1);
    const joined = (last?.join("") ?? "") + piece;
    if (
      last &&
      (!alone || space) &&
      (space || control || !last.join("").endsWith("  ")) &&
      // Leave room for a space and a line break after it.
      joined.length <= (control ? 20 : space ? 18 : 17) &&
      (size(joined) <= 12 || control || space)
    ) {
      last.push(piece);
      continue;
    }
    // Take the character before the gap along.
    const from = space
      ? last?.findLastIndex((before) => before !== " " && !isControl(before))
      : 0;
    events.push([...(from > 0 ? last.splice(from) : []), piece]);
  }
  let part = [],
    total = 0,
    gap = false;
  for (const event of events) {
    const again = gap && event[0] === " ";
    const length = size(event.join(""));
    if (part.length && (again || total + length > 60)) {
      yield part;
      part = [];
      total = 0;
    }
    part.push(event.join(""));
    total += length;
    gap = event[0] === " ";
    if (!again) continue;
    yield part;
    part = [];
    total = 0;
  }
  if (part.length) yield part;
}
// How long to wait after a part. The next one can start with a space as well,
// and macOS first has to be done with this one.
const macRest = (part) => (part.at(-1).startsWith(" ") ? 100 : 12);

// Windows fires on key down. Only keys held at the first sample may
// remain down, and each loses its exception as soon as it's released.
async function waitForRelease(
  held,
  allowed,
  {
    signal,
    interrupted,
    ready = () => true,
    delay = require("node:timers/promises").setTimeout,
    now = () => performance.now(),
  },
) {
  let remaining = new Set(allowed);
  const deadline = now() + 600;
  for (;;) {
    signal.throwIfAborted();
    const down = [...windowsKeys(held)];
    if (
      now() >= deadline ||
      interrupted() ||
      [1, 2, 4, 5, 6].some((button) => held(button) < 0) ||
      down.some((key) => !remaining.has(key))
    )
      throw Error("Paused · You took control");
    if (!down.length && ready()) return;
    remaining = new Set(down);
    await delay(12);
  }
}

function waitForApprovalRelease(held, options) {
  // Ctrl+Shift+Enter including the left and right modifier variants.
  return waitForRelease(held, [13, 16, 17, 0xa0, 0xa1, 0xa2, 0xa3], options);
}

// People who type fast press Enter before the last letter is up. `keys` are the
// ones that were down when they sent the command. All of them have to lift.
function waitForEnterRelease(held, { keys = [13], ...options }) {
  return waitForRelease(held, keys, options);
}

module.exports = {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  windowsKeys,
  windowsKeyboard,
  windowsTyping,
  windowsClick,
  countPresses,
  countStrokes,
  foreground,
  typeWindowsText,
  macText,
  macRest,
  waitForApprovalRelease,
  waitForEnterRelease,
};
