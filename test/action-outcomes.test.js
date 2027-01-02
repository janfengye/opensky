const test = require("node:test");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");
const { compare, scrollMoved } = require("../app/controls/outcome");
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
// The scroll check gives up after a while. A busy computer must not decide these.
const unhurried = (t) => t.mock.method(performance, "now", () => 0);
test("verify vertical movement in the requested direction around the wheel target", (t) => {
  unhurried(t);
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
  list = null,
  box = null,
  loaded = 0,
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
      // A list on top of the page has words of its own and scrolls alone.
      const inside =
        list &&
        x >= list.x &&
        x < list.x + list.w &&
        y >= list.y &&
        y < list.y + list.h;
      if (inside && x >= list.x + list.words) continue;
      const row =
        y + (inside ? 7000 + list.shift : x >= still && !list ? shift : 0);
      // Once another picture has `loaded`, this part of the page or of the
      // window shows something else.
      const there = box?.fixed ? y : row;
      const other =
        box && x >= box.x && x < box.x + box.w && there % box.every < box.h;
      const line = (Math.floor(row / 20) % period) + (other ? loaded : 0);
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
test("a scroll is noticed on pale text, dark pages and beside empty space", (t) => {
  unhurried(t);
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
test("a long scroll is noticed on a page where pictures and ads change", (t) => {
  unhurried(t);
  const page = (shift, loaded) => (box) =>
    sheet({ left: 0, right: 600, shift, loaded, box });
  for (const [name, box, shifts] of [
    // Two thirds of the page, over its whole width.
    ["most of the page", { x: 0, w: 600, h: 200, every: 300 }, [150, 230]],
    // The columns next to the pointer show little of what was there before.
    ["around the pointer", { x: 200, w: 200, h: 340, every: 400 }, [150, 230]],
  ])
    for (const shift of shifts) {
      const [before, after] = [page(0, 0)(box), page(shift, 9000)(box)];
      const at = { x: 500, y: 500, dy: 300 };
      const why = `${name} ${shift}`;
      assert.equal(scrollMoved(before, after, at), true, why);
      assert.equal(scrollMoved(after, before, at), false, why);
      assert.equal(scrollMoved(before, after, { ...at, dy: -300 }), false, why);
      assert.equal(scrollMoved(after, before, { ...at, dy: -300 }), true, why);
      // The rest is new as well, so nothing shows where it went.
      const other = page(shift + 5000, 9000)(box);
      assert.equal(scrollMoved(before, other, at), false, why);
    }
});
test("the scroll check gives up in time, so Stop still works", (t) => {
  // It has to go far from the pointer here before it can tell.
  const box = { x: 200, w: 200, h: 340, every: 400 };
  const page = (shift, loaded) =>
    sheet({ left: 0, right: 600, shift, loaded, box });
  const pictures = [page(0, 0), page(150, 9000), { x: 500, y: 500, dy: 300 }];
  let now = 0,
    step = 0;
  t.mock.method(performance, "now", () => (now += step));
  assert.equal(compare(...pictures), true);
  step = 300;
  assert.equal(compare(...pictures), null);
  // Lines that repeat can look like a scroll the other way so far. That isn't
  // sure either.
  const rows = (shift, loaded) =>
    sheet({ left: 0, right: 600, shift, loaded, box, period: 7 });
  const alike = [rows(0, 0), rows(20, 9000), { x: 500, y: 500, dy: 300 }];
  assert.equal(compare(...alike), null);
  step = 0;
  assert.equal(compare(...alike), null);
});
test("a page that scrolls beside a video isn't a scroll of the video", (t) => {
  unhurried(t);
  const box = { x: 200, w: 200, h: 400, every: 400, fixed: true };
  const page = (shift, loaded) =>
    sheet({ left: 0, right: 600, shift, loaded, box });
  for (const shift of [33, 90, 150])
    for (const dy of [300, -300]) {
      const at = { x: 500, y: 500, dy };
      assert.equal(scrollMoved(page(0, 0), page(shift, 9000), at), false);
    }
  // The pointer is on the page itself.
  const at = { x: 850, y: 500, dy: 300 };
  assert.equal(scrollMoved(page(0, 0), page(90, 9000), at), true);
});
test("a scroll is noticed in a small list with other text all around it", (t) => {
  unhurried(t);
  const box = { x: 200, y: 140, w: 240, h: 120, words: 240 };
  const page = (list) => sheet({ left: 0, right: 600, list });
  for (const words of [240, 90]) {
    const before = page({ ...box, words, shift: 0 });
    for (const shift of [24, 50, 70]) {
      const after = page({ ...box, words, shift });
      // On the words, or on the empty space beside them.
      for (const x of [400, 600]) {
        const at = { x, y: 500, dy: 60 };
        const why = `${words} ${shift} ${x}`;
        assert.equal(scrollMoved(before, after, at), true, why);
        assert.equal(scrollMoved(after, before, at), false, why);
        assert.equal(scrollMoved(before, after, { ...at, dy: -60 }), false);
        assert.equal(scrollMoved(after, before, { ...at, dy: -60 }), true, why);
      }
      // The pointer is on the page around it, which didn't move.
      for (const [x, y] of [
        [500, 200],
        [500, 800],
        [150, 500],
        [900, 500],
      ])
        assert.equal(scrollMoved(before, after, { x, y, dy: 60 }), false);
    }
    // It shows other words, or it closed.
    for (const after of [page({ ...box, words, shift: 5000 }), page(null)])
      for (const dy of [60, -60])
        assert.equal(scrollMoved(before, after, { x: 400, y: 500, dy }), false);
  }
});
// An arrow that is the same in both pictures.
function pointed(picture, at) {
  const left = Math.round((at.x * 599) / 1000),
    top = Math.round((at.y * 399) / 1000);
  for (let row = 0; row < 16; row++)
    for (let i = 0; i <= Math.min(row, 10); i++) {
      const offset = ((top + row) * 600 + left + i) * 4;
      picture.bytes.fill(i * 20, offset, offset + 3);
    }
  return picture;
}
test("the mouse pointer in the picture doesn't hide a scroll", (t) => {
  unhurried(t);
  // It rests on the empty side of a page.
  const at = { x: 200, y: 500, dy: 90 };
  const page = (shift) => sheet({ left: 330, shift });
  for (const draw of [(picture) => picture, (p) => pointed(p, at)]) {
    const before = draw(page(0)),
      after = draw(page(60));
    assert.equal(scrollMoved(before, after, at), true);
    assert.equal(scrollMoved(after, before, at), false);
    assert.equal(scrollMoved(before, before, at), false);
  }
});
test("a scroll is noticed with the person's mouse resting nearby", (t) => {
  unhurried(t);
  // Opensky borrows the mouse for the scroll and puts it back. In the pictures
  // it's between the words of a small list and where Opensky scrolled.
  const list = { x: 200, y: 140, w: 240, h: 120, words: 90 };
  const at = { x: 620, y: 500, dy: 60 };
  for (const mouse of [
    { x: 520, y: 500 },
    { x: 540, y: 460 },
    { x: 480, y: 540 },
  ]) {
    const page = (shift) =>
      pointed(sheet({ left: 0, right: 600, list: { ...list, shift } }), mouse);
    const why = JSON.stringify(mouse);
    for (const shift of [24, 50]) {
      const before = page(0),
        after = page(shift);
      assert.equal(scrollMoved(before, after, { ...at, mouse }), true, why);
      assert.equal(scrollMoved(after, before, { ...at, mouse }), false, why);
      assert.equal(scrollMoved(before, before, { ...at, mouse }), false, why);
    }
  }
});
test("a change that isn't a scroll under the pointer is never confirmed", (t) => {
  unhurried(t);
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
test("the scroll check knows when it can't tell", (t) => {
  unhurried(t);
  const page = { left: 0, right: 600 };
  const list = { x: 200, y: 140, w: 240, h: 120, words: 240, shift: 0 };
  const at = { x: 500, y: 500, dy: 300 };
  const before = sheet(page);
  // Further than the page is high, so nothing on it was there before.
  assert.equal(compare(before, sheet({ ...page, shift: 5000 }), at), null);
  assert.equal(compare(before, sheet({ ...page, shift: 90 }), at), true);
  // It stayed, went the other way, or something else moved.
  assert.equal(compare(before, sheet(page), at), false);
  assert.equal(
    compare(before, sheet({ ...page, shift: 90 }), { ...at, dy: -300 }),
    false,
  );
  assert.equal(
    compare(
      sheet({ ...page, list }),
      sheet({ ...page, list: { ...list, shift: 5000 } }),
      { ...at, y: 850 },
    ),
    false,
  );
});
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
test("the AI can go on after scrolls that can't be measured, but not forever", async () => {
  const scroll = async (guard, result, step = down) => {
    guard.scrollChanged = () => result;
    await guard.observe("page " + result);
    await guard.before(step, noop);
    return guard.after(step, null, {
      settle: true,
      hand: { scroll: { x: 500, y: 500 } },
    });
  };
  const make = () => desk(async () => "changed", { scrollChanged: () => null });
  const guard = make();
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < 5; i++) {
      assert.match(await scroll(guard, null), /changed.*Look where it is now/);
      // The AI's answer can stand, but nothing is confirmed.
      assert.deepEqual([guard.unverified, guard.doubtful], [true, false]);
    }
    // One that is sure starts again.
    if (round) break;
    await scroll(guard, true);
    assert.deepEqual([guard.unverified, guard.doubtful], [false, false]);
  }
  assert.match(await scroll(guard, null), /Do not repeat this input/);
  assert.equal(guard.doubtful, true);
  await assert.rejects(scroll(guard, null), /no visible effect/);

  // A pane that stayed the same pauses the second time, as before.
  const stuck = make();
  assert.match(await scroll(stuck, false), /Do not repeat this input/);
  assert.equal(stuck.doubtful, true);
  await assert.rejects(scroll(stuck, null), /no visible effect/);

  // Other steps in the same call still wait for a new look.
  const held = make();
  await held.observe("first");
  await held.before(down, noop);
  const next = { action: "type", text: "private" };
  const said = await held.after(down, next, {
    hand: { scroll: { x: 500, y: 500 } },
  });
  assert.match(said, /Remaining actions were skipped/);
  await assert.rejects(held.before(next, noop), /Waiting/);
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
test("the scroll check knows where the person's mouse is in each picture", async () => {
  const seen = [];
  const guard = desk(async () => "clock", {
    scrollChanged: (_a, _b, at) => void seen.push(at),
  });
  await guard.observe("first");
  await guard.before(down, noop);
  let x = 100;
  const scroll = { x: 500, y: 500, mouse: () => ({ x: (x += 50), y: 300 }) };
  await guard.after(down, null, { hand: { scroll } });
  assert.deepEqual(seen.slice(0, 2), [
    { x: 500, y: 500, dy: 300, mouse: { x: 150, y: 300 } },
    { x: 500, y: 500, dy: 300, mouse: { x: 200, y: 300 } },
  ]);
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
  const said = await guard.after(step, false, {
    settle: true,
    hand: { atApp: () => false },
  });
  assert.equal(guard.unverified, true);
  assert.equal(guard.reason, "open");
  // Its window can be on the screen, behind the one in use. An AI that hears
  // that nothing changed opens another one.
  assert.match(said, /not in front yet.*Do not open it again/);
  assert.doesNotMatch(said, /No visible change/);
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
test("a slow app still gets credit once its result shows", async () => {
  const text = { action: "type", text: "sample" };
  const enter = { action: "press", text: "enter" };
  const open = { action: "open", text: "notes" };
  let ready;
  for (const [name, step, shows, hand = {}] of [
    ["typing", text, "typed"],
    ["a key", enter, "sent"],
    ["a scroll", down, "moved", { scroll: { x: 50, y: 50 } }],
    ["an app", open, "opened", { atApp: () => ready }],
  ]) {
    for (const looks of ["the AI looks again", "the AI has finished"]) {
      ready = false;
      let screen = "start";
      const guard = desk(async () => screen, {
        scrollChanged: (a, b) => b === "moved",
      });
      await guard.observe("start");
      await guard.before(step, noop);
      await guard.after(step, false, { settle: true, hand });
      assert.equal(guard.unverified, true, name);
      // Something else on the screen doesn't count for a scroll or an app.
      if (hand.scroll || hand.atApp) {
        screen = "clock";
        guard.saw(screen);
        await guard.observe(screen);
        assert.equal(guard.unverified, true, name);
      }
      screen = shows;
      ready = true;
      if (looks === "the AI has finished") await guard.late();
      else {
        guard.saw(screen);
        await guard.observe(screen);
      }
      assert.equal(guard.unverified, false, `${name}, ${looks}`);
      assert.equal(guard.uncertain, false, `${name}, ${looks}`);
    }
  }
});
test("a shortcut that shows late doesn’t stop the text that follows", async (t) => {
  const step = { action: "press", text: "primary+a" };
  const text = { action: "type", text: "sample" };
  let time = 0;
  t.mock.method(performance, "now", () => time);
  const after = async (shows, { counted = true, clicked = Infinity } = {}) => {
    time = 0;
    const guard = desk(
      async () => {
        time += 20;
        return time > shows ? "selected" : "start";
      },
      {
        delay: async (ms) => void (time += ms),
        clicks: () => (counted ? +(time > clicked) : undefined),
      },
    );
    await guard.observe("start");
    await guard.before(step, noop);
    const start = time;
    shows += start;
    clicked += start;
    const hand = { ...guard.hands(), own: {}, keys: text };
    const said = await guard.after(step, text, { settle: true, hand });
    return { said, stopped: guard.unverified, took: time - start };
  };
  for (const shows of [0, 160, 300, 450]) {
    const { said, stopped, took } = await after(shows);
    assert.equal(stopped, false, `${shows}: ${said}`);
    assert(took <= shows + 400, `${shows}: waited ${took}`);
  }
  // Something that never shows still stops the rest, and soon enough.
  const never = await after(Infinity);
  assert.equal(never.stopped, true);
  assert.match(never.said, /No visible change.*Remaining actions were skipped/);
  assert(never.took <= 900, String(never.took));
  // What shows after a click by the person can be theirs.
  const theirs = await after(300, { clicked: 250 });
  assert.equal(theirs.stopped, true);
  assert.match(theirs.said, /Remaining actions were skipped/);
  // Nobody can tell where clicks aren't counted, so don't wait for one.
  const uncounted = await after(300, { counted: false });
  assert.equal(uncounted.stopped, true);
  assert(uncounted.took <= 200, String(uncounted.took));
});
test("only a result that is there for sure lets the AI do the same again", async () => {
  for (const [step, shows, again] of [
    [down, "moved", true],
    [{ action: "press", text: "enter" }, "sent", false],
    [{ action: "click", x: 500, y: 500 }, "changed", false],
  ]) {
    let screen = "start";
    const guard = desk(async () => screen, {
      scrollChanged: (a, b) => b === "moved",
    });
    await guard.observe("start");
    await guard.before(step, noop);
    await guard.after(step, false, {
      settle: true,
      arrived: true,
      hand: { scroll: step === down && { x: 50, y: 50 } },
    });
    screen = shows;
    guard.saw(screen);
    await guard.observe(screen);
    assert.equal(guard.uncertain, false);
    if (again) await guard.before(step, noop);
    else
      await assert.rejects(
        guard.before(step, noop),
        /no visible effect/,
        shows,
      );
  }
});
test("a late change the person can have made confirms nothing", async () => {
  for (const [step, extra, scroll] of [
    [{ action: "press", text: "enter" }, {}],
    [down, { scrollChanged: (a, b) => b === "theirs" }, { x: 50, y: 50 }],
  ]) {
    for (const when of ["during the step", "while the AI answers", "never"]) {
      const name = `${step.action}, ${when}`;
      let clicks = 0;
      let screen = "start";
      const guard = desk(async () => screen, {
        clicks: () => clicks,
        strokes: () => 0,
        ...extra,
      });
      await guard.observe("start");
      await guard.before(step, noop);
      const hand = { ...guard.hands(), own: {}, scroll };
      if (when === "during the step") clicks++;
      await guard.after(step, false, { settle: true, hand });
      assert.equal(guard.unverified, true, name);
      if (when === "while the AI answers") clicks++;
      screen = "theirs";
      await guard.late();
      guard.saw(screen);
      await guard.observe(screen);
      // If they did nothing, it can only be the step's own late result.
      assert.equal(guard.unverified, when !== "never", name);
    }
  }
});
test("something that passes through one picture isn't a late result", async (t) => {
  const pictures = ["the bar", "start", "a toast", "start"];
  let time = 0;
  const guard = desk(async () => "start");
  const step = { action: "press", text: "enter" };
  await guard.observe("start");
  await guard.before(step, noop);
  await guard.after(step, false, { settle: true, hand: {} });
  guard.read = async () => pictures.shift() ?? "start";
  guard.delay = async (ms) => void (time += ms);
  t.mock.method(performance, "now", () => time);
  await guard.late();
  assert.equal(guard.unverified, true);
  assert(time >= 1000 && time <= 1300, String(time));
});
test("late pictures of a slow Windows app don’t read as a click that did nothing", async (t) => {
  let time = 0;
  t.mock.method(performance, "now", () => time);
  const step = { action: "click", x: 100, y: 700 };
  const after = async (reacts, lag, more, light = 150) => {
    time = 0;
    let clicked = Infinity;
    const guard = desk(
      async () => {
        time += 10;
        const since = time - lag - clicked;
        // The button lights up while the pointer is on it.
        return since >= reacts
          ? "changed"
          : since > 0 && since < light
            ? "lit"
            : "start";
      },
      {
        lag,
        delay: async (ms) => void (time += ms),
        // Only the button itself lit up.
        patchMatches: (a, b, _step, _area, except) =>
          a === b || (!!except && b === "lit"),
      },
    );
    await guard.observe("start");
    await guard.before(step, noop);
    clicked = time;
    time += 60;
    const said = await guard.after(step, more, { settle: true, arrived: true });
    return { said, took: time - clicked, seen: guard.takeFrame()?.frame };
  };
  // The AI looks next. A page can take most of a second to answer.
  for (const reacts of [0, 100, 300, 450, 600, 750]) {
    const { said, seen, took } = await after(reacts, 120);
    assert.equal(seen, "changed", `${reacts}: ${said}`);
    // What shows soon is over soon.
    assert(took <= reacts + 700, `${reacts}: took ${took}`);
  }
  assert((await after(0, 120)).took <= 450);
  const never = await after(Infinity, 120);
  assert.equal(never.seen, "start");
  assert(never.took <= 1400, String(never.took));
  // A button can also stay lit before a window opens.
  for (const reacts of [100, 300, 450])
    assert.equal((await after(reacts, 120, null, 9000)).seen, "changed");
  assert((await after(Infinity, 120, null, 9000)).took <= 900);
  // Text that follows waits for what the click does, or it goes on as if
  // somebody else had changed the screen.
  const text = { action: "type", text: "sample" };
  const box = await after(150, 120, text);
  assert.equal(box.seen, "changed", box.said);
  // Where pictures aren't late, nothing takes longer.
  assert((await after(Infinity, 0)).took <= 700);
});
