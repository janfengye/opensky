const test = require("node:test");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");
const { scrollMoved } = require("../app/controls/outcome");
const { unsure } = require("../app/trouble");
const frame = (shift = 0, side = "all", noise = 0) => {
  const width = 240,
    height = 170;
  const bytes = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const row = y + (side === "all" || x > 165 ? shift : 0);
      const c =
        30 +
        (Math.abs(Math.floor(Math.sin(row * 45 + x * 113) * 100000)) % 180) +
        noise;
      const offset = (y * width + x) * 4;
      bytes.fill(c, offset, offset + 3);
      bytes[offset + 3] = 255;
    }
  }
  return { width, height, bytes };
};
test("verify vertical movement in the requested direction around the wheel target", () => {
  const a = frame();
  const at = { x: 200, y: 550, dy: 600 };
  assert.equal(scrollMoved(a, frame(37, "all", 4), at), true);
  assert.equal(scrollMoved(a, frame(-13), { ...at, dy: -130 }), true);
  assert.equal(scrollMoved(a, frame(-13), at), false);
  assert.equal(scrollMoved(a, frame(31, "right"), at), false);
  assert.equal(scrollMoved(a, frame(31, "right"), { ...at, x: 875 }), true);
  assert.equal(scrollMoved(a, frame(0, "all", 5), at), false);
  assert.equal(scrollMoved(a, { ...a, width: 180 }, at), false);
  assert.equal(scrollMoved(a, frame(18), { ...at, x: -100 }), false);
});
// A made-up page: lines of words that all differ, on a plain background.
// `left` and `right` bound the text, so there can be empty space beside it.
const sheet = ({
  shift = 0,
  ink = 40,
  paper = 255,
  left = 60,
  right = 540,
  period = Infinity,
  still = 0,
  light = 1,
} = {}) => {
  const width = 600,
    height = 400;
  const bytes = Buffer.alloc(width * height * 4, 255);
  const chance = (n) => {
    const value = Math.sin(n) * 43758.5453;
    return value - Math.floor(value);
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const row = y + (x >= still ? shift : 0);
      const line = Math.floor(row / 20) % period;
      // Letters are 10 pixels tall with 10 pixels between the lines.
      const letter =
        row % 20 < 10 &&
        x >= left &&
        x < right &&
        chance(line * 71 + Math.floor(x / 25) * 13) > 0.2 &&
        chance(line * 311 + (row % 20) * 37 + (x >> 1) * 7) > 0.5;
      const at = (y * width + x) * 4;
      bytes.fill(Math.round((letter ? ink : paper) * light), at, at + 3);
    }
  return { width, height, bytes };
};
test("a scroll is noticed on pale text, dark pages and beside empty space", () => {
  const at = { x: 500, y: 500, dy: 300 };
  for (const [name, look, where] of [
    ["black on white", {}, at],
    ["pale gray on white", { ink: 225 }, at],
    ["dark gray on black", { ink: 58, paper: 30 }, at],
    ["empty space beside the text", { left: 330 }, { ...at, x: 200 }],
  ]) {
    const before = sheet(look);
    for (const shift of [33, 90, 230]) {
      const after = sheet({ ...look, shift });
      assert.equal(scrollMoved(before, after, where), true, `${name} ${shift}`);
      assert.equal(
        scrollMoved(before, after, { ...where, dy: -300 }),
        false,
        `${name} ${shift}, the other way`,
      );
      assert.equal(
        scrollMoved(after, before, { ...where, dy: -300 }),
        true,
        `${name} ${shift}, back up`,
      );
    }
  }
});
test("a change that isn't a scroll under the pointer is never confirmed", () => {
  const at = { x: 500, y: 500, dy: 300 };
  const both = (a, b, where, why) => {
    for (const dy of [300, -300])
      assert.equal(scrollMoved(a, b, { ...where, dy }), false, why);
  };
  const page = sheet();
  both(page, sheet(), at, "nothing changed");
  both(page, sheet({ light: 0.88 }), at, "the screen got darker");
  both(page, sheet({ ink: 225 }), at, "the text got paler");
  both(page, sheet({ shift: 5000 }), at, "another page opened");
  // The list on the left stays while the page on the right scrolls. This also
  // holds for a pointer between the lines of the list, or close to its edge.
  for (const ink of [40, 225]) {
    const parts = { left: 0, right: 600, still: 300, ink };
    for (const shift of [40, 90, 230])
      for (const x of [100, 250, 420])
        for (const y of [480, 500, 512])
          both(
            sheet(parts),
            sheet({ ...parts, shift }),
            { x, y },
            `another pane moved ${shift}, pointer at ${x}, ${y}`,
          );
    assert.equal(
      scrollMoved(sheet(parts), sheet({ ...parts, shift: 90 }), {
        ...at,
        x: 800,
      }),
      true,
    );
  }
  // Every line is the same, so it could have moved either way.
  both(sheet({ period: 1 }), sheet({ period: 1, shift: 10 }), at, "a pattern");
});
function desk(read, extra = {}) {
  return new Guard({
    access: { close() {}, run: async () => null },
    bounds: () => null,
    delay: async () => {},
    read,
    patchMatches: (a, b) => a === b,
    approve: async () => true,
    ...extra,
  });
}
const noop = async () => {};
const down = { action: "scroll", dy: 300 };
test("a failed wheel action holds back typing even when a clock changes", async () => {
  const guard = desk(async () => "clock", { scrollChanged: () => false });
  await guard.observe("first");
  await guard.before(down, noop);
  const answer = await guard.after(
    down,
    { action: "type", text: "private" },
    { hand: { scroll: { x: 500, y: 500 } } },
  );
  assert.match(answer, /scroll.*skipped/i);
  assert.equal(guard.unverified, true);
  assert.equal(guard.reason, "scroll");
  await assert.rejects(
    guard.before({ action: "type", text: "private" }, noop),
    /Waiting/,
  );
  assert.match(unsure((s) => s, guard.reason).text, /scroll/i);
});
test("a late scroll is verified with reads only", async () => {
  let reads = 0;
  const guard = desk(async () => (++reads === 1 ? "clock" : "moved"), {
    scrollChanged: (a, b) => b === "moved",
  });
  await guard.observe("first");
  await guard.before(down, noop);
  await guard.after(down, null, { hand: { scroll: { x: 500, y: 500 } } });
  assert.equal(reads, 2);
  assert.equal(guard.unverified, false);
});
test("typing cannot be confirmed by a change outside the focused field", async () => {
  const field = { id: "one", x: 30, y: 40, w: 250, h: 35 };
  const guard = desk(async () => "clock", {
    patchMatches: (_a, _b, _s, area) => area?.x === 30,
  });
  await guard.observe("first");
  guard.aimed = { window: "editor", field };
  await guard.after(
    { action: "type", text: "sample" },
    { action: "press", text: "enter" },
  );
  assert.equal(guard.unverified, true);
  assert.equal(guard.reason, "type");
});
test("alternating ineffective attempts stop before repeating and clear on a new request", async () => {
  const guard = desk(async () => "first");
  const first = { action: "click", x: 100, y: 700 },
    second = { action: "press", text: "tab" };
  for (const step of [first, second]) {
    await guard.observe("first");
    await guard.before(step, noop);
    await guard.after(step, false);
  }
  await guard.observe("first");
  await assert.rejects(
    guard.before({ ...first, x: 101 }, noop),
    /no visible effect/,
  );
  guard.reset();
  await guard.observe("first");
  await guard.before(first, noop);
});
test("a scroll that bounces back cannot authorize a dependent click", async () => {
  let frames = ["moved", "start", "start"];
  const guard = desk(async () => frames.shift() ?? "start", {
    scrollChanged: (_a, b) => b === "moved",
  });
  await guard.observe("start");
  await guard.before(down, noop);
  await guard.after(
    down,
    { action: "click", x: 5, y: 5 },
    { settle: true, hand: { scroll: { x: 50, y: 50 } } },
  );
  assert.equal(guard.unverified, true);
});
test("takeover while a scroll settles prevents the next capture", async () => {
  let reads = 0;
  let moved = false;
  const guard = desk(
    async () => {
      reads++;
      return "shifted";
    },
    {
      scrollChanged: () => true,
      delay: async () => {
        moved = true;
      },
    },
  );
  await guard.observe("start");
  await guard.before(down, noop);
  await assert.rejects(
    guard.after(down, down, {
      settle: true,
      hand: { scroll: { x: 400, y: 600 } },
      checkTakeover: async () => {
        if (moved) throw Error("Paused · You took control");
      },
    }),
    /You took control/,
  );
  assert.equal(reads, 1);
  assert.equal(guard.takeFrame(), null);
});
test("a final launch must reach the named app even when another window opens", async () => {
  const guard = desk(async () => "wrong window");
  await guard.observe("first");
  const step = { action: "open", text: "notes" };
  await guard.before(step, noop);
  await guard.after(step, false, {
    settle: true,
    hand: { atApp: () => false },
  });
  assert.equal(guard.unverified, true);
  assert.equal(guard.reason, "open");
});
test("a cancelled result check discards a late change without consuming another frame", async () => {
  const late = Promise.withResolvers();
  let reads = 0;
  const guard = desk(
    async () => {
      reads++;
      return late.promise;
    },
    { scrollChanged: () => true },
  );
  await guard.observe("first");
  await guard.before(down, noop);
  const answer = guard.after(
    down,
    { action: "type", text: "sample" },
    { settle: true, hand: { scroll: { x: 400, y: 600 } } },
  );
  guard.reset();
  late.resolve("moved");
  await assert.rejects(answer, { name: "AbortError" });
  assert.equal(reads, 1);
  assert.equal(guard.takeFrame(), null);
  assert.deepEqual(guard.stalled, []);
});
