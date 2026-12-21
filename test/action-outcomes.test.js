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
