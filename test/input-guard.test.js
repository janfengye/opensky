const test = require("node:test");
const assert = require("node:assert/strict");
const {
  pointerMode,
  movedDuringAction,
  watchMovement,
  alignWindowsPointer,
  windowsTyping,
  windowsClick,
  countPresses,
  countStrokes,
  typeWindowsText,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("../app/input-guard");

const point = (x, y = 0) => ({ x, y });

test("Windows gamepad state cannot masquerade as typing or mask real keys", () => {
  const held = new Set();
  const state = (vk) => (held.has(vk) ? -32768 : 0);
  for (let vk = 0xc3; vk <= 0xda; vk++) held.add(vk);
  assert.equal(windowsTyping(state), false);
  // The last two are ! on a French keyboard and < beside its left Shift.
  for (const key of [8, 13, 16, 27, 65, 0xc0, 0xdb, 0xde, 0xdf, 0xe2]) {
    held.add(key);
    assert.equal(windowsTyping(state), true);
    held.delete(key);
  }
  // Characters that Opensky sends, and the switches of an input method, which
  // can stay down.
  for (const key of [0xe5, 0xe7, 0xf0, 0xf2, 0xf3, 0xf4]) held.add(key);
  assert.equal(windowsTyping(state), false);
  assert.equal(
    windowsTyping(() => 1),
    false,
  );
});

test("a Windows click carries its own position, on any display", () => {
  // Two displays side by side, the first one left of the main one.
  const area = [-1920, 0, 4480, 1440];
  for (const [x, y] of [
    [0, 0],
    [-1920, 1439],
    [1279, 719],
    [2559, 1],
  ]) {
    const events = windowsClick({ x, y }, area, 2, 2);
    const flags = [...Array(events.length / 40).keys()].map((i) =>
      events.readUInt32LE(i * 40 + 20),
    );
    assert.deepEqual(flags, [0xc001, 2, 4, 2, 4]);
    const pixel = (at, size) =>
      Math.floor((events.readInt32LE(at) * size) / 65536);
    assert.deepEqual([pixel(8, 4480) - 1920, pixel(12, 1440)], [x, y]);
  }
});

test("Windows types one Unicode code point per turn with a fresh check", async () => {
  const text = "hello 123\n你好🌐!";
  const events = [];
  await typeWindowsText(
    text,
    { active: () => 1n, type: (value) => events.push(value) },
    () => events.push("check"),
    (ms) => events.push(ms),
    1n,
  );
  assert.deepEqual(
    events,
    [...text].flatMap((c) => ["check", c, 15]),
  );
});

test("Windows types one line break for each, however the text writes it", async () => {
  const typed = [];
  const driver = { active: () => 1n, type: (value) => typed.push(value) };
  const nothing = async () => {};
  await typeWindowsText("a\r\nb\rc\n\nd", driver, nothing, nothing, 1n);
  assert.equal(typed.join(""), "a\nb\nc\n\nd");
});

test("Windows sends the next character once the one before has arrived", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const run = async ({ arrives = [], check = () => {}, box = true } = {}) => {
    const typed = [];
    let place = 7,
      late = 0,
      asked = 0;
    const problem = await typeWindowsText(
      "abcd",
      {
        active: () => 1n,
        type(value) {
          // Nothing else may wait with it, or it would become the last one.
          assert(late <= now || late === Infinity, typed.join("") + value);
          typed.push(value);
          late = now + (arrives[typed.length - 1] ?? 0);
        },
        caret() {
          asked++;
          if (!box) return;
          if (now >= late) return place + typed.length;
          // Too busy to answer, or not there yet.
          return asked % 2 ? null : place + typed.length - 1;
        },
      },
      () => check(now),
      async (ms) => void (now += ms),
      1n,
    ).catch((e) => e.message);
    return [typed.join(""), problem];
  };
  assert.deepEqual(await run(), ["abcd", undefined]);
  assert.deepEqual(await run({ arrives: [0, 5000, 30] }), ["abcd", undefined]);
  // A box that ignores a character gets the rest too, after one wait.
  now = 0;
  assert.deepEqual(await run({ arrives: [0, Infinity] }), ["abcd", undefined]);
  assert(now >= 8000 && now < 8200, String(now));
  // Stop also works while it waits.
  now = 0;
  const check = (at) => {
    if (at > 300) throw Error("Cancelled");
  };
  assert.deepEqual(await run({ arrives: [0, 2000], check }), [
    "ab",
    "Cancelled",
  ]);
  // Other boxes don't say where the caret is.
  now = 0;
  await run({ box: false });
  assert.equal(now, 60);
});
test("Stop or takeover during a Windows typing pause prevents further input", async () => {
  for (const reason of ["Cancelled", "You took control"]) {
    const typed = [];
    const driver = { active: () => 1n, type: (value) => typed.push(value) };
    let stopped = false;
    const check = async () => {
      if (stopped) throw Error(reason);
    };
    await assert.rejects(
      typeWindowsText(
        "abc",
        driver,
        check,
        async () => {
          await Promise.resolve();
          stopped = true;
        },
        1n,
      ),
      { message: reason },
    );
    assert.deepEqual(typed, ["a"]);
  }
});

test("Windows never sends the rest of a string to another window", async () => {
  for (const next of [2n, null]) {
    const typed = [];
    let active = 1n;
    const driver = { active: () => active, type: (value) => typed.push(value) };
    await assert.rejects(
      typeWindowsText(
        "abc",
        driver,
        () => {},
        () => {
          active = next;
        },
        1n,
      ),
      /target changed/,
    );
    assert.deepEqual(typed, ["a"]);
  }
  for (const target of [null, undefined, 1n]) {
    const driver = { active: () => 2n, type: assert.fail };
    await assert.rejects(
      typeWindowsText("abc", driver, () => {}, assert.fail, target),
      /target changed/,
    );
  }
});

test("an input method is off for the text on Windows and always comes back", async () => {
  const run = async ({
    stopAt,
    active = () => 1n,
    off = true,
    prepare,
  } = {}) => {
    const events = [];
    const driver = {
      active,
      literal() {
        events.push("off");
        prepare?.();
        if (off) return () => events.push("on");
      },
      type: (value) => events.push(value),
    };
    let checks = 0;
    const check = () => {
      if (++checks === stopAt) throw Error("Cancelled");
    };
    const problem = await typeWindowsText(
      "はい",
      driver,
      check,
      (ms) => events.push(ms),
      1n,
    ).catch((e) => e.message);
    return [events, problem];
  };
  // The app needs a moment for the last character before it's on again.
  assert.deepEqual(await run(), [
    ["off", "は", 15, "い", 15, 100, "on"],
    undefined,
  ]);
  assert.deepEqual(await run({ off: false }), [
    ["off", "は", 15, "い", 15],
    undefined,
  ]);
  // The window can change while Windows checks the input method, even if
  // there's nothing to switch off.
  for (const off of [true, false]) {
    let window = 1n;
    const [events, problem] = await run({
      off,
      active: () => window,
      prepare: () => (window = 2n),
    });
    assert.match(problem, /target changed/);
    assert.deepEqual(events, off ? ["off", "on"] : ["off"]);
  }
  assert.deepEqual(await run({ stopAt: 2 }), [["off", "on"], "Cancelled"]);
  assert.deepEqual(await run({ stopAt: 3 }), [
    ["off", "は", 15, "on"],
    "Cancelled",
  ]);
  // Nothing changes in a window that doesn't get the text.
  assert.deepEqual(await run({ stopAt: 1 }), [[], "Cancelled"]);
  const [events, problem] = await run({ active: () => 2n });
  assert(!events.includes("off"));
  assert.match(problem, /target changed/);
});

function keySamples(waitForRelease, samples, { interruptAt, stopAt } = {}) {
  const controller = new AbortController();
  let index = 0,
    elapsed = 0;
  const held = (key) =>
    samples[Math.min(index, samples.length - 1)].includes(key) ? -32768 : 0;
  return {
    held,
    elapsed: () => elapsed,
    run: () =>
      waitForRelease(held, {
        signal: controller.signal,
        interrupted: () => index === interruptAt,
        now: () => elapsed,
        delay: async (ms) => {
          elapsed += ms;
          if (++index === stopAt) controller.abort();
        },
      }),
  };
}

const approvalKeys = (samples, options) =>
  keySamples(waitForApprovalRelease, samples, options);
const enterKeys = (samples, options) =>
  keySamples(waitForEnterRelease, samples, options);

test("Windows waits for the approval keys to lift before allowing input", async () => {
  const chord = [13, 16, 17, 0xa0, 0xa3];
  const keys = approvalKeys([...Array(12).fill(chord), [17, 0xa3], []]);
  assert(windowsTyping(keys.held));
  await keys.run();
  assert(keys.elapsed() > 85);
  assert(!windowsTyping(keys.held));
  const released = approvalKeys([[]]);
  await released.run();
  assert.equal(released.elapsed(), 0);
});

test("Windows rejects other input, a fresh modifier or re-pressed Enter during approval", async () => {
  for (const key of [1, 2, 4, 5, 6, 13, 18, 27, 65, 0xa1, 0xa3]) {
    const keys = approvalKeys([[13, 16, 17], [16, 17], [16, 17, key], []]);
    await assert.rejects(keys.run(), /You took control/);
  }
  const changed = approvalKeys([[16], [16], []], { interruptAt: 1 });
  await assert.rejects(changed.run(), /You took control/);
});

test("Windows fails closed on a stuck approval shortcut or Stop", async () => {
  const stuck = approvalKeys([[13, 16, 17]]);
  await assert.rejects(stuck.run(), /You took control/);
  assert.equal(stuck.elapsed(), 600);
  const stopped = approvalKeys([[13], []], { stopAt: 1 });
  await assert.rejects(stopped.run(), { name: "AbortError" });
});

test("Windows waits for the submitting Enter to lift alone", async () => {
  const keys = enterKeys([[13], [13], [13], []]);
  await keys.run();
  assert(keys.elapsed() > 0);
  const released = enterKeys([[]]);
  await released.run();
  assert.equal(released.elapsed(), 0);
});

test("Windows pauses typed commands on another key, focus change, pointer input, Stop or a stuck Enter", async () => {
  for (const key of [1, 2, 4, 5, 6, 16, 17, 18, 27, 65, 0xdf, 0xe2]) {
    const keys = enterKeys([[13], [13, key], []]);
    await assert.rejects(keys.run(), /You took control/);
  }
  const focus = enterKeys([[13], [13], []], { interruptAt: 2 });
  await assert.rejects(focus.run(), /You took control/);
  const stopped = enterKeys([[13], [13], []], { stopAt: 1 });
  await assert.rejects(stopped.run(), { name: "AbortError" });
  const stuck = enterKeys([[13]]);
  await assert.rejects(stuck.run(), /You took control/);
  assert.equal(stuck.elapsed(), 600);
});

test("pointer modes have bounded defaults even with malformed preferences", () => {
  for (const mode of [
    null,
    undefined,
    "",
    "off",
    "constructor",
    ["controller"],
    999,
  ]) {
    assert.equal(pointerMode(mode, "win32"), "standard");
    assert.equal(pointerMode(mode, "darwin"), "sensitive");
    assert.equal(pointerMode(mode, "linux"), "sensitive");
  }
  assert.equal(pointerMode("controller", "win32"), "controller");
});

test("action drift is relative to the target, including diagonal movement", () => {
  for (const [mode, limit] of [
    ["sensitive", 5],
    ["standard", 10],
    ["controller", 16],
  ]) {
    const target = point(-20, 80);
    for (let x = 0; x <= limit; x++)
      assert.equal(movedDuringAction(mode, target, point(x - 20, 80)), false);
    assert.equal(movedDuringAction(mode, target, point(limit - 20, 81)), true);
    assert.equal(movedDuringAction(mode, target, point(-20, 79 - limit)), true);
  }
});

test("standard tolerates seven pixels of stick drift, sensitive keeps the old thresholds", () => {
  for (const [mode, limit] of [
    ["standard", 10],
    ["sensitive", 6],
  ]) {
    const moved = watchMovement(mode);
    for (let i = 0; i <= limit; i++)
      assert.equal(moved(point(i), 45 * i), false);
    assert.equal(moved(point(limit + 1), 45 * (limit + 1)), true);
    assert.equal(watchMovement(mode)(point(300), 0), false);
  }
});

test("Controller tolerates slow drift while waiting but stops at the outer limit", () => {
  const moved = watchMovement("controller");
  for (let i = 0; i <= 64; i++) assert.equal(moved(point(i), 45 * i), false);
  assert.equal(moved(point(65), 45 * 65), true);
});

test("Controller still catches deliberate jumps and sustained movement", () => {
  const jump = watchMovement("controller");
  jump(point(0), 0);
  assert.equal(jump(point(17), 10000), true);

  const sustained = watchMovement("controller");
  sustained(point(0), 0);
  assert.equal(sustained(point(8), 45), false);
  assert.equal(sustained(point(16), 90), false);
  assert.equal(sustained(point(24), 135), true);

  const stalled = watchMovement("controller");
  stalled(point(0), 0);
  assert.equal(stalled(point(16), 10000), false);
  assert.equal(stalled(point(20), 10045), true);
});

test("Windows realigns tolerated drift in physical coordinates and fails closed on a miss", () => {
  const target = point(-500, 300);
  const screen = {
    dipToScreenPoint: ({ x, y }) => point(x * 2, y * 2),
    getCursorScreenPoint: () => target,
  };
  const moves = [];
  const move = (p) => moves.push(p);
  alignWindowsPointer(target, { ...target }, screen, move);
  assert.deepEqual(moves, []);
  alignWindowsPointer(target, point(-494, 300), screen, move);
  assert.deepEqual(moves, [point(-1000, 600)]);
  screen.getCursorScreenPoint = () => point(-493, 300);
  assert.throws(
    () => alignWindowsPointer(target, point(-494, 300), screen, move),
    /off target/,
  );
});

test("Windows retries transient stick drift once and requires an exact final cursor position", () => {
  const target = point(-500, 300);
  for (const [mode, offset, finalOffset, attempts, ok] of [
    ["controller", 1, 0, 2, true],
    ["controller", 16, 0, 2, true],
    ["controller", 16, 1, 2, false],
    ["controller", 17, 0, 1, false],
    ["standard", 10, 0, 2, true],
    ["standard", 11, 0, 1, false],
    ["sensitive", 6, 0, 1, false],
  ]) {
    const moves = [];
    const screen = {
      dipToScreenPoint: ({ x, y }) => point(2 * x, 2 * y),
      getCursorScreenPoint: () =>
        point(target.x + (moves.length === 1 ? offset : finalOffset), target.y),
    };
    const click = () =>
      alignWindowsPointer(
        target,
        point(-499, 300),
        screen,
        (p) => moves.push(p),
        mode,
      );
    if (ok) assert.doesNotThrow(click);
    else assert.throws(click, /off target/);
    assert.deepEqual(moves, Array(attempts).fill(point(-1000, 600)));
  }
});

test("mouse presses are counted once each, however they're noticed", () => {
  const state = new Map();
  const held = countPresses((key) => {
    const value = state.get(key) ?? 0;
    // Windows forgets "pressed since the last look" once it has said so.
    if (value & 1) state.set(key, value & ~1);
    return value;
  });
  assert.equal(held.clicks(), 0);
  // Pressed and released between two looks.
  state.set(1, 1);
  assert.equal(held.clicks(), 1);
  assert.equal(held.clicks(), 1);
  // Seen by another check first, and held down for a while.
  state.set(2, -32767);
  assert.equal(held(2) < 0, true);
  assert.equal(held.clicks(), 2);
  // Another app already asked, so only the button itself still says so.
  state.set(2, 0);
  held.clicks();
  state.set(2, -32768);
  assert.equal(held.clicks(), 3);
  // Keys don't count.
  state.set(13, -32767);
  held(13);
  assert.equal(held.clicks(), 3);
});

test("Opensky's own double click counts as one press, and the next click doesn't", () => {
  // When each half goes down and comes up again, in ms after it was sent.
  for (const [name, halves, most] of [
    [
      "both before the first look",
      [
        [-0.2, -0.1],
        [-0.1, -0.05],
      ],
      4,
    ],
    [
      "a look in between",
      [
        [-0.1, 0.05],
        [0.3, 0.4],
      ],
      1,
    ],
    [
      "seen while they are down",
      [
        [0.1, 0.5],
        [1, 1.5],
      ],
      2,
    ],
    [
      "Windows was busy",
      [
        [18, 18.1],
        [18.3, 18.4],
      ],
      19,
    ],
    // Then the next look decides. It can only be too careful.
    [
      "Windows took too long",
      [
        [40, 40.1],
        [40.1, 40.2],
      ],
      26,
    ],
  ]) {
    let time = 0,
      looked = -1;
    const read = (key) => {
      if (key !== 1) return 0;
      // Windows forgets "pressed since the last look" once it has said so.
      const pressed = presses.some(([at]) => at > looked && at <= time);
      const down = presses.some(([at, up]) => at <= time && time < up);
      looked = time;
      return (down ? -32768 : 0) | +pressed;
    };
    const presses = [...halves];
    const held = countPresses(read, () => (time += 0.01));
    held.twice(1);
    assert(time <= most, `${name}: it waited ${time} ms`);
    time = 41;
    assert.equal(held.clicks(), 1, name);
    // The person can click right after it.
    presses.push([41.5, 41.6]);
    time = 42;
    assert.equal(held.clicks(), 2, name);
  }
});

test("key presses are counted, but not which ones or the modifiers", () => {
  const down = new Set();
  const strokes = countStrokes((key) => (down.has(key) ? -32768 : 0));
  assert.equal(strokes(), 0);
  // The shortcut for Allow is one press.
  for (const key of [17, 0xa2, 16, 0xa0, 13]) {
    down.add(key);
    strokes();
  }
  assert.equal(strokes(), 1);
  down.clear();
  strokes();
  down.add(13).add(65);
  assert.equal(strokes(), 3);
  // Mouse buttons are counted on their own.
  down.add(1);
  assert.equal(strokes(), 3);
  // Keys that only some keyboards have.
  down.add(0xdf).add(0xe2);
  assert.equal(strokes(), 5);
  assert.equal(strokes(), 5);
});
