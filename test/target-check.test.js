const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { Guard } = require("../app/controls/guard");

// The real picture comparison and the real Guard, on a drawn desktop. Pictures
// are bitmaps in memory. Nothing here reads or touches a real screen.
const size = { width: 720, height: 450 };
const bounds = { x: 0, y: 0, width: 1440, height: 900 };
const pictures = new Map();
function nativeImage(bitmap, { width, height }) {
  return {
    isEmpty: () => !bitmap.length,
    getSize: () => ({ width, height }),
    toBitmap: () => bitmap,
    crop(r) {
      assert(r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0);
      assert(r.x + r.width <= width && r.y + r.height <= height);
      const out = Buffer.alloc(r.width * r.height * 4);
      for (let y = 0; y < r.height; y++) {
        const from = ((r.y + y) * width + r.x) * 4;
        bitmap.copy(out, y * r.width * 4, from, from + r.width * 4);
      }
      return nativeImage(out, r);
    },
  };
}
function loadReview() {
  const filename = require.resolve("../app/controls/review");
  const load = createRequire(filename);
  const electron = {
    nativeImage: {
      createFromDataURL: (url) => nativeImage(pictures.get(url), size),
    },
  };
  const module = { exports: {} };
  compileFunction(
    readFileSync(filename, "utf8"),
    ["require", "module", "__dirname"],
    { filename },
  )(
    (name) =>
      name === "electron"
        ? electron
        : name === "../visibility"
          ? { everywhere() {}, onTop() {} }
          : load(name),
    module,
    "",
  );
  return module.exports;
}
const { patchMatches, leftText, smallChange, movement } = loadReview();

// Places are in the units of the screen, as the system reports them.
const box = (x, y, width, height) => ({ x, y, width, height });
const places = {
  address: box(200, 60, 800, 32),
  list: box(200, 100, 800, 240),
  video: box(60, 400, 700, 400),
  clock: box(1300, 0, 140, 24),
  caret: box(920, 410, 4, 16),
  digit: box(300, 200, 12, 28),
  // Right above the button in the middle, as in a small window.
  near: box(736, 380, 8, 28),
  cursor: box(330, 190, 4, 44),
  ring: box(690, 420, 60, 4),
  search: box(900, 400, 300, 32),
  words: box(210, 66, 120, 20),
  browser: box(0, 30, 1200, 860),
  bar: box(600, 40, 240, 42),
  // In another window, right beside the browser.
  terminal: box(1220, 300, 200, 200),
};
const address = { id: "address", ...places.address };
const search = { id: "search", ...places.search };
const type = { action: "type", text: "example.org" };
const enter = { action: "press", text: "enter" };
const click = { action: "click", x: 500, y: 500 };
const fine = async () => {};

function desktop({ focus, approve = () => true, time = {} } = {}) {
  let last;
  const desk = {
    shades: {},
    focus:
      focus === undefined
        ? { window: "browser", frame: places.browser, field: address }
        : focus,
    reads: 0,
    waits: 0,
    asked: 0,
    // How often the person pressed a mouse button.
    clicks: 0,
    strokes: 0,
    // Change what a place looks like.
    draw(name, shade) {
      this.shades = { ...this.shades, [name]: shade };
    },
    picture() {
      const key = JSON.stringify(this.shades);
      if (!pictures.has(key)) {
        const bitmap = Buffer.alloc(size.width * size.height * 4, 240);
        for (const [name, shade] of Object.entries(this.shades)) {
          const b = places[name];
          for (let y = b.y / 2; y < (b.y + b.height) / 2; y++)
            bitmap.fill(
              shade,
              (y * size.width + b.x / 2) * 4,
              (y * size.width + (b.x + b.width) / 2) * 4,
            );
        }
        pictures.set(key, bitmap);
      }
      return (last = key);
    },
  };
  const guard = new Guard({
    // Positions of controls mean nothing on Hyprland, or on X11 with a scale.
    bounds: () => (desk.window?.bounds || desk.area ? null : bounds),
    area: () => desk.area ?? bounds,
    access: {
      close() {},
      run: async (op, target) => desk.run?.(op, target) ?? null,
      focus: async () => {
        desk.asked++;
        return structuredClone(desk.focus);
      },
    },
    read: async () => {
      desk.reads++;
      desk.onRead?.(desk.reads);
      return desk.picture();
    },
    patchMatches,
    leftText,
    smallChange,
    movement,
    longest: () => desk.longest,
    approve: async () => approve(desk),
    showLabel() {},
    delay: async () => {
      desk.waits++;
      desk.onWait?.(desk.waits);
    },
    reviewMode: () => (time.review ? "all" : "never"),
    front: () => ({ id: desk.app ?? "browser" }),
    clicks: () => desk.clicks,
    strokes: () => desk.strokes,
    windowAt: async () => desk.window ?? null,
    untouched: async (since) => desk.quiet?.(since) ?? false,
    pressed: async (since) => desk.pressed?.(since) ?? false,
    barWas: () => desk.barWas ?? null,
    mouse: () => desk.mouse ?? null,
  });
  // The app does this with each picture for a request.
  const look = async () => {
    const frame = desk.picture();
    guard.saw?.(frame, guard.hands());
    await guard.observe(frame);
    await guard.observation.focus;
  };
  return Object.assign(desk, { guard, look, last: () => last });
}
const changed = /target changed/;

test("a highlight around the button is told from a change elsewhere", () => {
  const desk = desktop();
  const start = desk.picture();
  const wait = { action: "wait" };
  const box = { action: "click", x: 729, y: 462 };
  const beside = (now) => patchMatches(start, now, wait, null, box);
  // The box at the click lights up. Then something opens further away.
  desk.draw("search", 90);
  const lit = desk.picture();
  assert.equal(patchMatches(start, lit, wait), false);
  assert.equal(beside(lit), true);
  desk.draw("list", 90);
  assert.equal(beside(desk.picture()), false);
  // A click at the edge of the screen has less around it.
  const corner = { action: "click", x: 0, y: 1000 };
  assert.equal(patchMatches(start, lit, wait, null, corner), false);
});

// The arrow of a calendar turns the page below it, and a key of a calculator
// changes the display. Nothing changes at the button itself.
test("a click counts when only the rest of its window shows what it did", async () => {
  const arrow = { ...click, effect: "none" };
  const go = async ({
    how = { arrived: true },
    step = arrow,
    next = false,
    react = (desk) => desk.draw("list", 90),
    wait,
  }) => {
    const desk = desktop();
    await desk.look();
    await desk.guard.before(step, fine);
    const hand = { ...desk.guard.hands(), own: {} };
    react(desk);
    desk.onWait = () => wait?.(desk);
    const said = await desk.guard.after(step, next, {
      settle: true,
      hand,
      ...how,
    });
    const again = async () => {
      desk.onWait = null;
      await desk.look();
      await desk.guard.before(step, fine);
    };
    return { said, again, guard: desk.guard };
  };
  // The pointer clicked it, or the app took the press of the button itself.
  for (const how of [{ arrived: true }, { handed: true }]) {
    const { said, again, guard } = await go({ how });
    assert.match(said, /window changed, but not near the click/);
    assert.equal(guard.unverified || guard.unverifiedClick, false);
    // Three months ahead takes the same button three times.
    await again();
  }
  // On X11, the time since the last input tells that nobody did anything.
  for (const quiet of [true, false, null]) {
    const desk = desktop();
    desk.clicks = desk.strokes = null;
    await desk.look();
    await desk.guard.before(arrow, fine);
    const hand = { ...desk.guard.hands(), own: {} };
    desk.draw("list", 90);
    await desk.guard.after(arrow, false, {
      settle: true,
      arrived: true,
      hand,
      still: async () => quiet,
    });
    await desk.look();
    const again = desk.guard.before(arrow, fine);
    if (quiet) await again;
    else await assert.rejects(again, /no visible effect/);
  }
  // So it does if the app took the press, without the mouse being there.
  for (const quiet of [true, false, null]) {
    const desk = desktop();
    desk.clicks = desk.strokes = null;
    let asked;
    desk.quiet = (since) => ((asked = since), quiet);
    await desk.look();
    await desk.guard.before(arrow, fine);
    const hand = { ...desk.guard.hands(), own: {} };
    desk.draw("list", 90);
    await desk.guard.after(arrow, false, { settle: true, handed: true, hand });
    assert.equal(asked, hand.at);
    await desk.look();
    const again = desk.guard.before(arrow, fine);
    if (quiet) await again;
    else await assert.rejects(again, /no visible effect/);
  }
  // One digit in the display of a calculator is enough, but a blinking cursor
  // isn't, nor something small that keeps moving.
  for (const how of [{ arrived: true }, { handed: true }]) {
    const digit = await go({ how, react: (desk) => desk.draw("digit", 0) });
    assert.match(digit.said, /window changed, but not near the click/);
    assert.equal(digit.guard.unverifiedClick, false);
    await digit.again();
    const cursor = await go({ how, react: (desk) => desk.draw("cursor", 0) });
    assert.equal(cursor.guard.unverifiedClick, true);
    await assert.rejects(cursor.again(), /no visible effect/);
    let shade = 0;
    const busy = await go({
      how,
      react() {},
      wait: (desk) => desk.draw("digit", (shade += 120) % 240),
    });
    assert.equal(busy.guard.unverifiedClick, true);
  }
  // The button can light up a little under the mouse. That's no result.
  const lit = (desk) => desk.draw("ring", 0);
  const hovered = await go({ react: lit });
  assert.equal(hovered.guard.unverifiedClick, true);
  await assert.rejects(hovered.again(), /no visible effect/);
  const near = await go({ how: { handed: true }, react: lit });
  assert.equal(near.guard.unverifiedClick, false);
  // Nobody knows whether this one reached anything.
  const lost = await go({ how: {} });
  assert.match(lost.said, /No visible change near the click/);
  assert.equal(lost.guard.unverifiedClick, true);
  await assert.rejects(lost.again(), /no visible effect/);
  // Nothing changed at all.
  const still = await go({ how: { handed: true }, react() {} });
  assert.equal(still.guard.unverifiedClick, true);
  await assert.rejects(still.again(), /no visible effect/);
  // What depends on a press still needs to see it.
  const more = await go({ how: { handed: true }, next: enter });
  assert.match(more.said, /skipped/);
  assert.equal(more.guard.unverified, true);
});
// The picture of a very wide screen is so small that a whole calculator fits
// where a button lights up on a laptop.
test("a click counts on a wide screen when a small window shows what it did", async () => {
  const step = { ...click, effect: "none" };
  const works = async (longest, what) => {
    const desk = desktop();
    desk.longest = longest;
    await desk.look();
    await desk.guard.before(step, fine);
    const hand = { ...desk.guard.hands(), own: {} };
    desk.draw(what, 0);
    await desk.guard.after(step, false, { settle: true, arrived: true, hand });
    return !desk.guard.unverifiedClick;
  };
  assert.equal(await works(2560, "near"), true);
  // On a laptop, this could be the button under the mouse.
  for (const longest of [720, 600, undefined])
    assert.equal(await works(longest, "near"), false);
  // The button itself still doesn't count.
  assert.equal(await works(2560, "ring"), false);
});
test("the same click isn't sent again if something else can be the reason for a change", async () => {
  const arrow = { ...click, effect: "none" };
  let shade = 0;
  for (const [react, wait, step = arrow] of [
    // Another window, a clock, or a video that never comes to rest.
    [(desk) => desk.draw("terminal", 90)],
    [(desk) => desk.draw("clock", 90)],
    [() => {}, (desk) => desk.draw("list", (shade += 40) % 240)],
    // The person clicked or typed.
    [(desk) => (desk.draw("list", 90), desk.clicks++)],
    [(desk) => (desk.draw("list", 90), desk.strokes++)],
    // Another window has the keyboard now.
    [
      (desk) => {
        desk.draw("list", 90);
        desk.focus = { window: "chat", frame: places.browser, field: null };
      },
    ],
    // Twice would cost something.
    [(desk) => desk.draw("list", 90), null, { ...click, effect: "send" }],
    [(desk) => desk.draw("list", 90), null, click],
  ]) {
    const desk = desktop();
    await desk.look();
    await desk.guard.before(step, fine);
    const hand = { ...desk.guard.hands(), own: {} };
    react(desk);
    desk.onWait = () => wait?.(desk);
    const said = await desk.guard.after(step, false, {
      settle: true,
      arrived: true,
      hand,
    });
    assert.match(said, /No visible change near the click/);
    desk.onWait = null;
    await desk.look();
    await assert.rejects(desk.guard.before(step, fine), /no visible effect/);
  }
});

test("a video or a clock elsewhere doesn't stop typing or keys", async () => {
  for (const step of [type, enter]) {
    const desk = desktop();
    await desk.look();
    desk.draw("video", 20);
    desk.draw("clock", 90);
    await desk.guard.before(step, fine);
  }
});

test("something unrelated can move while a question about keys is open", async () => {
  for (const step of [type, enter]) {
    const desk = desktop({
      time: { review: true },
      approve(desk) {
        desk.draw("video", 30);
        return true;
      },
    });
    await desk.look();
    await desk.guard.before(step, fine);
  }
});

// Some apps reuse one message box for every chat. After the person clicked
// another one, the same box in the same place says too little.
test("clicking another chat that reuses the same box stops the keys", async () => {
  const stops = (desk) =>
    assert.rejects(desk.guard.before(type, fine), /target changed/);
  const desk = desktop();
  await desk.look();
  desk.clicks++;
  desk.draw("video", 90);
  await stops(desk);

  // A click that changed nothing in the window doesn't matter.
  const same = desktop();
  await same.look();
  same.clicks++;
  same.draw("clock", 10);
  await same.guard.before(type, fine);
});

test("only the click on Allow is free while a question is open", async () => {
  const ask = (clicks, answer) => {
    const desk = desktop({
      time: { review: true },
      approve: (desk) => {
        if (clicks == null) desk.clicks = null;
        else desk.clicks += clicks;
        desk.draw("video", 90);
        return answer;
      },
    });
    return desk.look().then(() => desk.guard.before(type, fine));
  };
  await ask(1, { clicks: 1 });
  await ask(0, true);
  // One more click than the one on Allow, or a click and then the keys.
  await assert.rejects(ask(2, { clicks: 1 }), /target changed/);
  await assert.rejects(ask(1, true), /target changed/);
  // So can a shortcut, such as the one for the next chat.
  const press = (strokes, answer) => {
    const desk = desktop({
      time: { review: true },
      approve: (desk) => {
        desk.strokes += strokes;
        desk.clicks += answer.clicks ?? 0;
        desk.draw("video", 90);
        return answer;
      },
    });
    return desk.look().then(() => desk.guard.before(type, fine));
  };
  await press(1, { strokes: 1 });
  // The keys also turn the pages of a long text.
  await press(3, { strokes: 3 });
  await press(2, { strokes: 2, clicks: 1 });
  await assert.rejects(press(2, { strokes: 1 }), /target changed/);
  await assert.rejects(press(1, { clicks: 1 }), /target changed/);
  await assert.rejects(press(1, true), /target changed/);
  // Nobody counted, such as on Linux. Then the whole window has to match.
  await assert.rejects(ask(null, true), /target changed/);
});

test("keys don't follow a click the person made right after Opensky's", async () => {
  // Another window is in front before Opensky looks at the result. Everything
  // looks calm by then, but the sentence was meant for the first one.
  const after = async (clicks, hand) => {
    const desk = desktop();
    await desk.look();
    await desk.guard.before(click, fine);
    desk.clicks += clicks;
    desk.focus = { window: "chat", frame: places.browser, field: search };
    desk.draw("video", 60);
    const said = await desk.guard.after(click, hand.keys ? type : click, {
      arrived: true,
      settle: true,
      hand: { clicks: 0, own: { clicks: 1 }, ...hand },
    });
    return [desk.guard.unverified, said, desk.guard.unfinished];
  };
  const [stopped, said, unfinished] = await after(2, { keys: true });
  assert.equal(stopped, true);
  // A bare “Done” from the AI isn't true then.
  assert.equal(unfinished, true);
  assert.equal((await after(1, { keys: true }))[2], false);
  assert.equal((await after(2, { keys: false }))[2], false);
  assert.match(said, /may have the keyboard now.*skipped/);
  // Opensky's own click can open another window, and the text belongs there.
  assert.equal((await after(1, { keys: true }))[0], false);
  // The person can use the mouse while Opensky only clicks.
  assert.equal((await after(2, { keys: false }))[0], false);
});

test("clicking another box while Opensky types stops the rest", async () => {
  const desk = desktop();
  await desk.look();
  await desk.guard.before(type, fine);
  const stays = desk.guard.stays();
  stays();
  // A page moves on to the next box of a code by itself.
  desk.focus.field = search;
  stays();
  // The same box can belong to another chat now, so it doesn't matter which one
  // they clicked or how soon it gets the keyboard.
  desk.clicks++;
  for (let i = 0; i < 3; i++) assert.throws(stays, /You took control/);
});

test("keys from a second answer don't follow the person's click either", async () => {
  // Some AIs send the click and the text in two calls, without looking again.
  const go = async (clicks) => {
    const desk = desktop();
    await desk.look();
    await desk.guard.before(click, fine);
    desk.clicks += clicks;
    desk.focus = { window: "browser", frame: places.browser, field: search };
    desk.draw("video", 60);
    const hand = { clicks: 0, own: { clicks: 1 }, keys: false };
    await desk.guard.after(click, undefined, {
      arrived: true,
      settle: true,
      hand,
    });
    return desk;
  };
  await (await go(1)).guard.before(type, fine);
  const desk = await go(2);
  await assert.rejects(desk.guard.before(type, fine), /new screen/);
  // The AI has seen where things are now.
  await desk.look();
  await desk.guard.before(type, fine);
});

test("typing right after Opensky's input holds the rest back", async () => {
  for (const [strokes, own, stopped] of [
    [1, {}, true],
    // A Mac counts Opensky's own shortcut as one press.
    [1, { strokes: 1 }, false],
    [2, { strokes: 1 }, true],
  ]) {
    const desk = desktop();
    await desk.look();
    await desk.guard.before(type, fine);
    desk.strokes += strokes;
    desk.draw("words", 60);
    const hand = { clicks: 0, strokes: 0, own, keys: true };
    await desk.guard.after(type, enter, { settle: true, hand });
    assert.equal(desk.guard.unverified, stopped);
  }
});

test("scrolling doesn't make Opensky forget the person's click", async () => {
  const desk = desktop();
  const scroll = { action: "scroll", dy: 100 };
  await desk.look();
  const hand = { clicks: 0, strokes: 0, own: { clicks: 1 }, keys: false };
  desk.clicks = 2;
  desk.draw("video", 60);
  await desk.guard.after(click, undefined, { settle: true, hand });
  await desk.guard.after(scroll, undefined, {
    settle: true,
    hand: { ...hand, clicks: 2 },
  });
  await assert.rejects(desk.guard.before(type, fine), /new screen/);
});

test("a picture from a moment ago keeps the counts from back then", async () => {
  const desk = desktop();
  await desk.look();
  await desk.guard.after(type, undefined, { settle: true });
  desk.clicks++;
  const { frame, hands } = desk.guard.takeFrame();
  assert.equal(hands.clicks, 0);
  assert.equal(frame, desk.last());
});

test("an app that never opened isn't called done", async () => {
  const open = { action: "open", text: "editor" };
  const desk = desktop();
  await desk.look();
  await desk.guard.after(open, type, { settle: true });
  assert.equal(desk.guard.lost, true);
  await desk.look();
  assert.deepEqual([desk.guard.lost, desk.guard.unverified], [false, true]);
});

test("a request that went well doesn't end with a pause", async () => {
  // The page went to the next box itself, so Enter was held back. The AI looks
  // again and sees that it wasn't needed.
  const desk = desktop();
  await desk.look();
  await desk.guard.before(type, fine);
  desk.focus = { ...desk.focus, field: search };
  desk.draw("words", 60);
  await desk.guard.after(type, enter, { settle: true });
  assert.deepEqual([desk.guard.lost, desk.guard.unverified], [true, true]);
  // An older picture says nothing about it.
  await desk.guard.observe("old");
  assert.equal(desk.guard.lost, true);
  await desk.look();
  assert.deepEqual([desk.guard.lost, desk.guard.unverified], [false, false]);
});

test("Tab after typing isn't a takeover because of an earlier click", async () => {
  const desk = desktop();
  await desk.look();
  await desk.guard.before(type, fine);
  desk.guard.stays()();
  await desk.guard.after(type, null, { settle: true });
  // While the AI thinks, the person clicks something. It looks again.
  desk.clicks++;
  await desk.look();
  await desk.guard.before({ action: "press", text: "tab" }, fine);
  desk.guard.stays()();
  // A click after that still counts.
  const still = desk.guard.stays();
  desk.clicks++;
  assert.throws(still, /took control/);
});

test("a spreadsheet may edit a cell in a box on top of it", async () => {
  const desk = desktop();
  await desk.look();
  await desk.guard.before(type, fine);
  desk.focus = { ...desk.focus, field: { ...address, id: "editor" } };
  desk.draw("words", 60);
  await desk.guard.after(type, enter, { settle: true });
  assert.equal(desk.guard.unverified, false);
  await desk.guard.before(enter, fine);
});

test("a box as small as a cursor doesn't hide what changed around it", async () => {
  // Code editors and terminals put one there. The question next to it is new.
  const desk = desktop({
    focus: {
      window: "browser",
      frame: places.browser,
      field: { id: "caret", ...places.caret, width: 2 },
    },
  });
  await desk.look();
  desk.draw("caret", 20);
  await desk.guard.before(enter, fine);
  desk.draw("video", 20);
  await assert.rejects(desk.guard.before(enter, fine), changed);
});

test("opening an app that's already in front isn't waited for", async () => {
  const open = { action: "open", text: "editor" };
  const desk = desktop();
  await desk.look();
  desk.onWait = (n) => n === 1 && desk.draw("video", 60);
  const hand = { clicks: 0, own: {}, keys: true, there: true };
  await desk.guard.after(open, type, { settle: true, hand });
  assert.equal(desk.guard.unverified, false);
  assert(desk.waits < 8, "waited " + desk.waits + " times");
  await desk.guard.before(type, fine);
});

test("the bar may still be fading in the first picture after Allow", async () => {
  for (const step of [type, enter, click])
    for (const [gone, stops] of [
      [3, false],
      [Infinity, true],
    ]) {
      let asked = false;
      const desk = desktop({
        // Nothing says where the keys go yet, so the whole screen counts.
        focus: null,
        time: { review: true },
        approve(desk) {
          desk.draw("list", 20);
          desk.draw("video", 20);
          desk.waits = 0;
          return (asked = true);
        },
      });
      await desk.look();
      desk.onWait = (n) => asked && n >= gone && (desk.shades = {});
      const doing = desk.guard.before(step, fine);
      if (stops) await assert.rejects(doing, changed);
      else await doing;
      assert(desk.waits < 8);
    }
  // Without a question, the first look decides.
  const desk = desktop({ focus: null });
  await desk.look();
  desk.draw("video", 20);
  desk.onWait = () => (desk.shades = {});
  await assert.rejects(desk.guard.before(type, fine), changed);
});

test("Opensky's own bar can still be in the first pictures after it hid", async () => {
  const barWas = [600 / 1440, 40 / 900, 240 / 1440, 42 / 900];
  const under = { action: "click", x: 500, y: 100 };
  const desk = (fields) =>
    Object.assign(desktop({ time: { review: false } }), { barWas, ...fields });
  for (const step of [type, enter, under])
    for (const [gone, stops] of [
      [1, false],
      [3, false],
      [Infinity, true],
    ]) {
      const one = desk();
      await one.look();
      one.draw("bar", 20);
      one.waits = 0;
      one.onWait = (n) => n >= gone && (one.shades = {});
      const doing = one.guard.before(step, fine);
      if (stops) await assert.rejects(doing, changed);
      else await doing;
      assert(one.waits < 12);
    }
  // Something else changed, where the bar wasn't, or it hid long ago.
  for (const [step, fields, place] of [
    [click, {}, "video"],
    [type, { barWas: null }, "bar"],
    [under, { barWas: null }, "bar"],
  ]) {
    const one = desk(fields);
    await one.look();
    one.draw(place, 20);
    one.onRead = () => one.waits && (one.shades = {});
    one.guard.movement = undefined;
    await assert.rejects(one.guard.before(step, fine), changed);
    assert.equal(one.waits, 0);
  }
  // Everything else is still checked each time.
  const one = desk();
  await one.look();
  one.draw("bar", 20);
  one.onWait = () => {
    one.shades = {};
    one.focus = { ...one.focus, window: "chat" };
  };
  await assert.rejects(one.guard.before(type, fine), changed);
});

test("clicks before Opensky's latest picture don't count", async () => {
  const desk = desktop();
  desk.clicks = 7;
  await desk.look();
  desk.draw("video", 90);
  await desk.guard.before(type, fine);
});

test("text that shows late in its box counts only if the person did nothing", async () => {
  for (const theirs of [false, "clicks", "strokes"]) {
    const desk = desktop();
    await desk.look();
    await desk.guard.before(type, fine);
    const hand = { ...desk.guard.hands(), own: {} };
    await desk.guard.after(type, false, { settle: true, hand });
    assert.equal(desk.guard.unverified, true);
    if (theirs) desk[theirs]++;
    desk.draw("words", 90);
    await desk.guard.late();
    assert.equal(desk.guard.unverified, !!theirs);
  }
});
test("suggestions open after Opensky's own typing, and Enter follows", async () => {
  const desk = desktop();
  await desk.look();
  await desk.guard.before(type, fine);
  // The words appear, the box completes them, and the list opens even later.
  desk.draw("words", 60);
  desk.onWait = (n) => {
    if (n === 1) desk.draw("words", 120);
    if (n === 3) desk.draw("list", 200);
  };
  await desk.guard.after(type, enter, { settle: true });
  desk.draw("list", 130);
  desk.draw("video", 10);
  await desk.guard.before(enter, fine);
});

test("Enter isn't pressed on words that changed after they settled", async () => {
  const desk = desktop();
  await desk.look();
  await desk.guard.before(type, fine);
  desk.draw("words", 60);
  await desk.guard.after(type, enter, { settle: true });
  desk.draw("words", 180);
  await assert.rejects(desk.guard.before(enter, fine), changed);
});

test("Enter doesn't follow the person into another box after typing", async () => {
  for (const focus of [
    { window: "browser", frame: places.browser, field: search },
    { window: "chat", frame: places.browser, field: null },
  ]) {
    const desk = desktop();
    await desk.look();
    await desk.guard.before(type, fine);
    desk.draw("words", 60);
    desk.onWait = () => (desk.focus = focus);
    const said = await desk.guard.after(type, enter, { settle: true });
    assert.match(said, /something else.*Remaining actions were skipped/i);
    await assert.rejects(desk.guard.before(enter, fine), /Waiting/);
  }
});

test("keys stop when another window, field or dialog has the focus", async () => {
  for (const focus of [
    { window: "chat", frame: places.browser, field: address },
    { window: "browser", frame: places.browser, field: search },
    {
      window: "browser",
      frame: places.browser,
      field: { ...search, id: "ok" },
    },
    // The same box, but it moved or grew.
    {
      window: "browser",
      frame: places.browser,
      field: { ...address, y: 90 },
    },
    {
      window: "browser",
      frame: places.browser,
      field: { ...address, height: 64 },
    },
  ])
    for (const review of [true, false])
      for (const step of [type, enter]) {
        // The screen looks exactly the same.
        const desk = desktop({
          time: { review },
          approve(desk) {
            desk.focus = focus;
            return true;
          },
        });
        await desk.look();
        if (!review) desk.focus = focus;
        await assert.rejects(desk.guard.before(step, fine), changed);
      }
});

test("a field that somebody else changed stops the keys", async () => {
  const desk = desktop();
  await desk.look();
  desk.draw("words", 60);
  await assert.rejects(desk.guard.before(type, fine), changed);
});

test("an unknown control falls back to its window, and then to the screen", async () => {
  const unknown = { window: "browser", frame: places.browser, field: null };
  for (const [focus, place, stops] of [
    [unknown, "clock", false],
    [unknown, "video", true],
    [{ ...unknown, frame: null }, "video", true],
    [{ ...unknown, frame: null }, "clock", true],
    [null, "video", true],
    [null, "clock", true],
  ]) {
    const desk = desktop({ focus });
    await desk.look();
    desk.draw(place, 20);
    const keys = desk.guard.before(type, fine);
    if (stops) await assert.rejects(keys, changed, place);
    else await keys;
  }
});

// On Linux, an app without accessibility names no box. X11 and Hyprland still know
// its window.
test("when an app doesn't answer on Linux, its window still has to look the same", async () => {
  const window = { source: "42", frame: places.browser };
  const other = { source: "43", frame: places.browser };
  for (const [now, place, stops] of [
    [window, "clock", false],
    [window, "video", true],
    [other, "clock", true],
    [{ ...window, frame: box(60, 30, 900, 700) }, "clock", true],
    // Then nobody knows, so the whole screen counts.
    [null, "clock", true],
  ]) {
    const desk = desktop({ focus: null });
    desk.clicks = desk.strokes = null;
    desk.window = window;
    await desk.look();
    desk.window = now;
    desk.draw(place, 20);
    const keys = desk.guard.before(enter, fine);
    if (stops) await assert.rejects(keys, changed, place);
    else await keys;
  }
  // Hyprland measures the window on its own display, in other units. X11 does so
  // in the pixels of the shared one, whatever its scale is.
  const twice = ({ x, y, width, height }) =>
    box(2 * x, 2 * y, 2 * width, 2 * height);
  for (const [place, stops, x11] of [
    ["terminal", false],
    ["video", true],
    ["terminal", false, true],
    ["video", true, true],
  ]) {
    const desk = desktop({ focus: null });
    desk.window = { ...window, frame: twice(window.frame) };
    if (x11) desk.area = twice(bounds);
    else desk.window.bounds = twice(bounds);
    await desk.look();
    desk.draw(place, 20);
    const keys = desk.guard.before(type, fine);
    if (stops) await assert.rejects(keys, changed, place);
    else await keys;
  }
  // It can answer once and not the next time. That's the same window.
  const named = { window: "browser", source: "42", frame: places.browser };
  for (const [first, then] of [
    [{ ...named, field: null }, null],
    [null, { ...named, field: address }],
  ]) {
    const desk = desktop({ focus: first });
    desk.window = window;
    await desk.look();
    desk.focus = then;
    desk.draw("clock", 20);
    await desk.guard.before(enter, fine);
  }
});

test("a control that is nearly the whole window counts as the window", async () => {
  const page = { id: "page", ...box(0, 100, 1200, 790) };
  const focus = { window: "browser", frame: places.browser, field: page };
  for (const [place, stops] of [
    // The address bar is outside the page, but it may be what has the keys.
    ["address", true],
    ["clock", false],
  ]) {
    const desk = desktop({ focus });
    await desk.look();
    desk.draw(place, 20);
    const keys = desk.guard.before(type, fine);
    if (stops) await assert.rejects(keys, changed);
    else await keys;
  }
});

test("an answer that goes missing never makes the check weaker", async () => {
  const known = { window: "browser", frame: places.browser, field: address };
  for (const [before, after, place, stops] of [
    // The control can't be named any more, so its whole window counts.
    [known, { ...known, field: null }, "video", true],
    [known, { ...known, field: null }, "clock", false],
    // It couldn't be named in the picture that was judged.
    [{ ...known, field: null }, known, "video", true],
    // Nothing is known any more, so the whole screen counts.
    [known, null, "clock", true],
    [null, known, "clock", true],
    // The window moved.
    [
      { ...known, field: null },
      { ...known, field: null, frame: { ...places.browser, x: 60 } },
      "clock",
      true,
    ],
  ]) {
    const desk = desktop({ focus: before });
    await desk.look();
    desk.focus = after;
    desk.draw(place, 20);
    const keys = desk.guard.before(type, fine);
    if (stops) await assert.rejects(keys, changed);
    else await keys;
  }
});

test("an app that is busy for a moment is asked again", async () => {
  const desk = desktop();
  await desk.look();
  const { focus } = desk;
  desk.focus = null;
  desk.onWait = () => (desk.focus = focus);
  desk.draw("video", 20);
  await desk.guard.before(type, fine);
});

test("a slow answer doesn't hide a click since a picture from a moment ago", async () => {
  const desk = desktop();
  const { focus } = desk.guard.access;
  desk.guard.access.focus = async () => {
    await new Promise((resolve) => setTimeout(resolve, 450));
    return focus();
  };
  const frame = desk.picture();
  const hands = desk.guard.hands();
  desk.clicks++;
  desk.guard.saw(frame, hands);
  await desk.guard.observe(frame);
  assert.equal((await desk.guard.observation.focus).field, null);
});

test("a reader that is still starting is waited for, unless the person did something", async () => {
  // Windows ends its reader on Stop. The next request can come before a new one
  // is ready, and then something else moving must not stop the keys.
  for (const [meanwhile, stops] of [
    [() => {}, false],
    [(desk) => desk.clicks++, true],
    [(desk) => desk.strokes++, true],
    [(desk) => (desk.failed = true), true],
  ]) {
    const desk = desktop();
    const { access } = desk.guard;
    const { focus } = access;
    let ready = false;
    access.focus = async () => (ready ? focus() : null);
    access.warm = () =>
      ready
        ? undefined
        : new Promise((resolve) =>
            setTimeout(() => {
              meanwhile(desk);
              ready = !desk.failed;
              resolve(ready);
            }, 450),
          );
    await desk.look();
    desk.draw("video", 20);
    const keys = desk.guard.before(type, fine);
    if (stops) await assert.rejects(keys, changed);
    else await keys;
  }
});

test("an app that names the control a moment later is asked again", async () => {
  // A browser can name only its window the first time somebody asks.
  const desk = desktop();
  const { field } = desk.focus;
  desk.focus = { ...desk.focus, field: null };
  desk.onWait = () => (desk.focus = { ...desk.focus, field });
  await desk.look();
  desk.draw("video", 20);
  await desk.guard.before(type, fine);
  // Another window by then says nothing about the one in the picture.
  const gone = desktop();
  gone.focus = { ...gone.focus, field: null };
  gone.onWait = () =>
    (gone.focus = { window: "chat", frame: places.browser, field });
  await gone.look();
  const seen = await gone.guard.observation.focus;
  assert.deepEqual([seen.window, seen.field], ["browser", null]);
  // A click meanwhile isn't forgotten: the same box can belong to another chat.
  for (const counted of [true, false]) {
    const chat = desktop();
    chat.focus = { ...chat.focus, field: null };
    chat.onWait = () => {
      chat.clicks++;
      chat.focus = { ...chat.focus, field };
    };
    const frame = chat.picture();
    chat.guard.saw(frame, counted ? chat.guard.hands() : undefined);
    await chat.guard.observe(frame);
    await chat.guard.observation.focus;
    chat.onWait = null;
    chat.draw("video", 20);
    await assert.rejects(chat.guard.before(type, fine), changed);
  }
});

test("an old picture never borrows the focus from now", async () => {
  // A live model can act on a picture from seconds ago. Somebody may have
  // chosen another box since, and that box has not changed.
  const desk = desktop();
  await desk.guard.observe(desk.picture());
  assert.equal(desk.asked, 0);
  desk.draw("video", 20);
  await assert.rejects(desk.guard.before(type, fine), changed);
  // Nor does an answer that took too long, if the person did something
  // meanwhile or nobody can tell.
  for (const [meanwhile, known, from] of [
    [() => {}, true],
    [(desk) => desk.clicks++, false],
    [(desk) => desk.strokes++, false],
    [(desk) => (desk.clicks = null), false],
    [() => {}, false, null],
  ]) {
    const slow = desktop();
    if (from !== undefined) slow.clicks = from;
    const { focus } = slow.guard.access;
    slow.guard.access.focus = async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
      meanwhile(slow);
      return focus();
    };
    await slow.look();
    const { field } = await slow.guard.observation.focus;
    assert.equal(!!field, known);
  }
});

test("typing goes into an app that finished drawing after it opened", async () => {
  const open = { action: "open", text: "editor" };
  const desk = desktop();
  await desk.look();
  const editor = { window: "editor", frame: box(100, 100, 900, 600) };
  desk.onWait = (n) => {
    if (n === 1) {
      desk.focus = { ...editor, field: null };
      desk.draw("video", 250);
    }
    if (n === 2) desk.draw("video", 150);
    if (n === 4) {
      desk.draw("search", 200);
      desk.focus = { ...editor, field: search };
    }
  };
  await desk.guard.before(open, fine);
  const said = await desk.guard.after(open, type, { settle: true });
  assert.match(said, /screen changed/);
  assert.equal(desk.guard.unverified, false);
  desk.draw("clock", 10);
  await desk.guard.before(type, fine);
});

test("an app that opens slowly the first time still gets its text", async () => {
  // Nothing says which box has the keyboard yet, only which window is in front.
  // It can be in front long before anything is drawn in it.
  const open = { action: "open", text: "editor" };
  for (const [opens, types, draws = opens] of [
    [25, true],
    [5, true, 30],
    [Infinity, false],
  ]) {
    const desk = desktop({ focus: null });
    let front = "browser";
    desk.guard.inFront = () => front;
    await desk.look();
    desk.onWait = (n) => {
      if (n >= opens) front = n < opens + 2 ? null : "editor";
      if (n < draws) return;
      if (n < draws + 4) desk.draw("video", (n * 60) % 250);
      else desk.shades = { video: 100 };
    };
    await desk.guard.before(open, fine);
    const hand = { clicks: 0, own: {}, keys: true, window: "browser" };
    await desk.guard.after(open, type, { settle: true, hand });
    assert.equal(desk.guard.unverified, !types);
    assert.equal(desk.guard.lost, !types);
    assert(types ? desk.waits > draws + 4 : desk.waits < 60);
  }
});

test("a new window isn't ready because a clock moved meanwhile", async () => {
  const open = { action: "open", text: "editor" };
  const desk = desktop();
  await desk.look();
  const frame = box(60, 400, 700, 400);
  desk.onWait = (n) => {
    if (n === 1) desk.draw("clock", 90);
    if (n === 2) desk.focus = { window: "editor", frame, field: null };
    if (n === 12) desk.draw("video", 100);
  };
  const hand = { clicks: 0, own: {}, keys: true };
  await desk.guard.after(open, type, { settle: true, hand });
  assert.equal(desk.guard.unverified, false);
  assert(desk.waits > 12 && desk.waits < 20, "waited " + desk.waits);
  await desk.guard.before(type, fine);

  // One on another display is never seen here, so it isn't waited for as long.
  const far = desktop();
  await far.look();
  far.onWait = (n) => {
    // Too small to count as a change of the screen.
    if (n === 1) far.draw("caret", 90);
    if (n === 2)
      far.focus = { window: "editor", frame: box(1500, 0, 600, 600) };
  };
  await far.guard.after(open, type, { settle: true, hand });
  assert(far.waits < 12, "waited " + far.waits);
});

test("nothing is typed into the old window when an app is slow to open", async () => {
  const open = { action: "open", text: "editor" };
  const desk = desktop();
  await desk.look();
  // Only a clock moves. The browser still has the keys.
  desk.onRead = (n) => desk.draw("clock", n % 200);
  const said = await desk.guard.after(open, type, { settle: true });
  assert.match(said, /Remaining actions were skipped/);
  await assert.rejects(desk.guard.before(type, fine), /Waiting/);
});

test("a screen that never stops moving is only waited for briefly", async () => {
  for (const [step, next, limit] of [
    [{ action: "open", text: "editor" }, undefined, 12],
    [enter, undefined, 6],
    [type, undefined, 3],
    [click, click, 8],
  ]) {
    const desk = desktop();
    await desk.look();
    desk.onRead = (n) => desk.draw("video", (n * 60) % 250);
    await desk.guard.after(step, next, { settle: true, arrived: true });
    assert(desk.reads <= limit, step.action + " " + desk.reads);
  }
});

test("nothing is waited for when the next step isn't compared", async () => {
  const down = { action: "press", text: "down" };
  const scroll = { action: "scroll", dy: 600 };
  for (const [step, next] of [
    [down, down],
    [type, scroll],
    [scroll, undefined],
  ]) {
    const desk = desktop();
    await desk.look();
    desk.draw("video", 20);
    await desk.guard.after(step, next, { settle: true });
    assert.deepEqual([desk.reads, desk.waits], [1, 0]);
  }
});

// The AI reads the next picture, so it has to show the page of the new tab.
for (const [name, step, options] of [
  ["a tab shortcut", { action: "press", text: "ctrl+tab" }, {}],
  ["a click on a tab", click, { arrived: true }],
  ["a button pressed through the system", click, {}],
])
  test(name + " waits for the page it opens", async () => {
    for (const strip of [false, true]) {
      const desk = desktop();
      await desk.look();
      await desk.guard.before(step, fine);
      // First nothing, or only something small. The page follows.
      if (strip) desk.draw("caret", 10);
      desk.onWait = (n) => n === 3 && desk.draw("video", 90);
      await desk.guard.after(step, undefined, { ...options, settle: true });
      const { frame } = desk.guard.observation;
      assert.equal(JSON.parse(frame).video, 90);
    }
  });

test("a key that does nothing is only waited for briefly", async () => {
  const desk = desktop();
  await desk.look();
  const step = { action: "press", text: "ctrl+tab" };
  await desk.guard.before(step, fine);
  await desk.guard.after(step, undefined, { settle: true });
  assert(desk.waits <= 6, desk.waits + " waits");
});

test("a button that redraws itself after each click can be clicked again", async () => {
  // It fades for a while: too little for the whole screen, not for the spot.
  places.ripple = box(690, 440, 20, 20);
  const desk = desktop();
  await desk.look();
  for (let i = 1; i <= 4; i++) {
    await desk.guard.before(click, fine);
    const start = desk.reads;
    desk.onRead = (n) =>
      desk.draw("ripple", 20 * i + Math.min(n - start, 4) * 45);
    await desk.guard.after(click, click, { settle: true, arrived: true });
  }
});

test("a Windows icon redraw must return to the original pixels before activation", async () => {
  places.icon = box(706, 436, 28, 28);
  for (const transient of [true, false]) {
    const desk = desktop();
    const actions = [];
    desk.guard.inFront = () => "browser";
    desk.guard.access.run = async (op, target) => {
      if (op === "snapshot")
        return {
          window: "browser",
          controls: [
            { id: "inbox", role: "button", name: "Inbox", ...places.icon },
          ],
        };
      assert.equal(target.window, "browser");
      assert.equal(target.control.id, "inbox");
      if (op === "press") {
        await target.check();
        actions.push(op);
      }
      return true;
    };
    await desk.look();
    desk.draw("icon", 0);
    if (transient) desk.onWait = () => desk.draw("icon", 240);
    const pending = desk.guard.before(click, fine);
    if (transient) await pending;
    else await assert.rejects(pending, changed);
    // Otherwise two more looks tell whether this place ever stands still.
    assert.equal(desk.waits, transient ? 1 : 3);
    assert.deepEqual(actions, transient ? ["press"] : []);
  }
});

test("a click still stops when its target changed, whatever has the focus", async () => {
  places.button = box(680, 430, 80, 40);
  const desk = desktop();
  await desk.look();
  desk.draw("button", 60);
  await assert.rejects(desk.guard.before(click, fine), changed);
  const later = desktop();
  await later.look();
  const before = await later.guard.before(click, fine);
  later.draw("button", 60);
  await assert.rejects(later.guard.recheck(before, click), changed);
});

// Nothing was sent, so the AI can decide again from a new picture. The checks
// stay as strict as they are, and the same answer never runs by itself.
const skip = async (desk, step, ran) => {
  const error = await desk.guard.before(step, fine).then(
    () => assert.fail("It was sent"),
    (error) => error,
  );
  assert.match(error.message, changed);
  return desk.guard.lookAgain(error, ran);
};
test("a click whose target changed while the AI was thinking is decided again", async () => {
  places.button = box(680, 430, 80, 40);
  for (const counted of [true, false]) {
    const desk = desktop();
    if (!counted) desk.clicks = desk.strokes = null;
    await desk.look();
    desk.draw("button", 60);
    assert.match(await skip(desk, click), /was not sent.*Inspect/);
    // Another call from the same answer hasn't seen the new picture.
    for (const step of [click, type, { action: "scroll", dy: 100 }])
      await assert.rejects(desk.guard.before(step, fine), /new screen/);
    await desk.look();
    await desk.guard.before(click, fine);
  }
  // It can also change on the way there.
  const desk = desktop();
  await desk.look();
  const before = await desk.guard.before(click, fine);
  desk.draw("button", 60);
  const error = await desk.guard.recheck(before, click).catch((e) => e);
  assert.match(await desk.guard.lookAgain(error, [type]), /first step ran/);
});
test("clicking Allow with a shared pointer doesn't look like a change", async () => {
  // Opensky ticked the box above the button and left the pointer there. The page
  // lights up under it. Then the person takes it to Allow.
  places.lit = box(620, 440, 200, 24);
  places.under = box(640, 470, 60, 40);
  const box0 = { x: 460, y: 500 };
  const pay = { ...click, effect: "pay" };
  const start = async (allowed) => {
    const desk = desktop({
      time: { review: true },
      approve() {
        desk.draw("lit", 240);
        desk.mouse = { x: 700, y: 300 };
        allowed?.(desk);
        return true;
      },
    });
    desk.moved = [];
    desk.options = {
      putBack: async (place) => {
        desk.moved.push(place);
        desk.mouse = place;
        desk.back?.();
        // The page takes a moment to light up again.
        const { waits } = desk;
        desk.onWait = (n) => n > waits + 1 && desk.draw("lit", 60);
        return true;
      },
    };
    desk.mouse = box0;
    desk.draw("lit", 60);
    await desk.look();
    return desk;
  };
  const desk = await start();
  await desk.guard.recheck(
    await desk.guard.before(pay, fine, desk.options),
    pay,
  );
  assert.deepEqual(desk.moved, [box0]);
  // It goes back once at most, and nothing else may have changed.
  const other = await start((desk) => desk.draw("under", 60));
  await assert.rejects(other.guard.before(pay, fine, other.options), changed);
  assert.deepEqual(other.moved, [box0]);
  // Stop while it goes back.
  const stopped = await start();
  stopped.back = () => stopped.guard.reset();
  await assert.rejects(stopped.guard.before(pay, fine, stopped.options));
  // It stays where it is if the button looks the same anyway.
  const same = await start((desk) => desk.draw("lit", 60));
  await same.guard.before(pay, fine, same.options);
  assert.deepEqual(same.moved, []);
  // With a pointer of its own, Opensky never moves the person's.
  const own = await start((desk) => (desk.mouse = null));
  own.guard.observation.hands = null;
  await assert.rejects(own.guard.before(pay, fine, own.options), changed);
  assert.deepEqual(own.moved, []);
});
test("a control that its page put there anew is clicked once", async () => {
  // Such as after a reload. The old one is gone then, so nothing was sent. An
  // app presses a button itself, and the pointer clicks a link.
  places.save = box(680, 430, 80, 40);
  const start = async (then = {}, options) => {
    const old = { id: "old", role: "button", name: "Save", ...places.save };
    if (then.link) old.role = "link";
    const desk = desktop(options);
    let shown = old;
    desk.sent = [];
    desk.run = (op, { control } = {}) => {
      if (op === "snapshot") {
        if (shown !== old) then.look?.(desk);
        const window = shown === old ? "browser" : then.window || "browser";
        return { window, controls: [shown] };
      }
      desk.sent.push(control.id);
      if (control.id === "new") return then.again ?? true;
      shown = { ...old, id: "new", ...then.change };
      return op === "press" && "changed";
    };
    await desk.look();
    [desk.item] = await desk.guard.observation.map;
    return desk;
  };
  const middle = { action: "click", x: 500, y: 500, effect: "none" };
  const go = async ({ guard }) => {
    const before = await guard.before(middle, fine);
    if (!before.pressed) await guard.recheck(before, middle);
    return before;
  };
  const again = async (desk) => {
    const error = await go(desk).then(
      () => assert.fail("It was sent"),
      (error) => error,
    );
    assert.match(error.message, changed);
    return desk.guard.lookAgain(error);
  };
  for (const link of [false, true]) {
    const desk = await start({ link });
    assert.equal(!!(await go(desk)).pressed, !link);
    assert.deepEqual(desk.sent, ["old", "new"]);
    // Anything else about it, and the AI looks at the screen again.
    for (const then of [
      { change: { name: "Send" } },
      { change: { role: "tab" } },
      { change: { state: true } },
      { change: { x: places.save.x + 2 } },
      { change: { pointer: true } },
      { window: "another" },
      { look: (desk) => desk.draw("save", 60) },
    ]) {
      const other = await start({ link, ...then });
      assert.match(await again(other), /was not sent.*Inspect/);
      assert.deepEqual(other.sent, ["old"]);
    }
    // It went away once more. Looking for it twice is enough.
    const twice = await start({ link, again: link ? false : "changed" });
    assert.match(await again(twice), /was not sent.*Inspect/);
    assert.deepEqual(twice.sent, ["old", "new"]);
    // The person allowed exactly the one they saw, or chose it by its number.
    const allowed = await start({ link }, { time: { review: true } });
    assert.equal(await again(allowed), null);
    assert.deepEqual(allowed.sent, ["old"]);
    const chosen = await start({ link });
    const { run } = chosen;
    chosen.run = () => true;
    await chosen.guard.select(chosen.item);
    chosen.run = run;
    await assert.rejects(go(chosen), changed);
    assert.deepEqual(chosen.sent, ["old"]);
  }
});
test("a new row can't move another row's button under a click", async () => {
  // Every row has the same button, and what tells the rows apart is far from it.
  const row = (i) => 100 + i * 100;
  for (let i = 0; i < 5; i++) {
    places["subject" + i] = box(100, row(i), 260, 20);
    places["preview" + i] = box(900, row(i) - 10, 100, 40);
  }
  const shade = { revision: 40, draft: 90, older: 140, fresh: 190 };
  const open = async (first, then, { link, name, cut, same, low } = {}) => {
    const desk = desktop();
    let rows, load;
    const opened = [];
    const show = (list) => {
      rows = list;
      load = same ? 1 : (load ?? 0) + 1;
      desk.shades = {};
      for (const [i, mail] of list.entries()) {
        desk.draw("subject" + i, shade[mail]);
        desk.draw("preview" + i, 200);
      }
    };
    desk.run = (op, { control } = {}) => {
      if (op === "snapshot") {
        const role = link ? "link" : "button";
        const controls = rows.map((mail, i) => ({
          id: load + "-" + i,
          role,
          name: name?.(mail) ?? "Preview",
          ...places["preview" + i],
        }));
        if (low)
          controls.push({ ...controls[0], id: "0-9", y: bounds.height - 20 });
        return { window: "browser", truncated: cut === load, controls };
      }
      const [from, i] = control.id.split("-").map(Number);
      if (from !== load) return op === "press" && "changed";
      if (op === "press") opened.push(rows[i]);
      return true;
    };
    show(first);
    await desk.look();
    const at = first.indexOf("draft");
    const step = {
      action: "click",
      x: (950 * 1000) / 1440,
      y: ((row(at) + 10) * 1000) / 900,
      effect: "none",
    };
    show(then);
    try {
      const before = await desk.guard.before(step, fine);
      if (!before.pressed) {
        await desk.guard.recheck(before, step);
        opened.push(rows[at]);
      }
      return opened;
    } catch (error) {
      assert.match(error.message, changed);
      assert.match(await desk.guard.lookAgain(error), /was not sent.*Inspect/);
      return opened;
    }
  };
  const mails = ["revision", "draft", "older", "older"];
  const own = { name: (mail) => "Preview " + mail };
  for (const link of [false, true]) {
    // New mail, or one that went away. The button and its place stay the same.
    assert.deepEqual(await open(mails, ["fresh", ...mails], { link }), []);
    assert.deepEqual(await open(mails, mails.slice(1), { link }), []);
    assert.deepEqual(await open(["draft", "older"], ["older"], { link }), []);
    assert.deepEqual(await open(["draft"], ["fresh", "draft"], { link }), []);
    assert.deepEqual(await open(["draft"], ["fresh"], { link }), []);
    // A row that is only partly on the screen counts too.
    assert.deepEqual(await open(["draft"], ["draft"], { link, low: 1 }), []);
    // Nobody knows what a list that was cut short leaves out.
    for (const cut of [1, 2])
      assert.deepEqual(await open(["draft"], ["draft"], { link, cut }), []);
    // The same list again, where the names tell or the buttons stayed.
    assert.deepEqual(await open(mails, mails, { link, ...own }), ["draft"]);
    assert.deepEqual(await open(["draft"], ["draft"], { link }), ["draft"]);
    assert.deepEqual(await open(mails, mails, { link, same: 1 }), ["draft"]);
  }
});
test("a window that came forward can show more around an ordinary click", async () => {
  // The other window covered this until now, 40 units beside the pointer.
  places.uncovered = box(760, 380, 80, 160);
  places.button = box(705, 440, 30, 20);
  const other = { window: "editor", frame: places.browser, field: null };
  const run = async (step, uncover) => {
    const desk = desktop({ focus: other });
    await desk.look();
    const before = await desk.guard.before(step, fine);
    desk.focus = { window: "browser", frame: places.browser, field: null };
    desk.draw(uncover, 60);
    const error = await desk.guard.cameForward(before, step).then(
      () => null,
      (error) => error,
    );
    return { desk, error };
  };
  const ordinary = { ...click, effect: "none" };
  assert.equal((await run(ordinary, "uncovered")).error, null);
  // What's right at the pointer has to stay the same. A mistake that would cost
  // something needs everything around it as well.
  for (const [step, uncover] of [
    [ordinary, "button"],
    [{ ...click, effect: "send" }, "uncovered"],
  ]) {
    const { desk, error } = await run(step, uncover);
    assert.match(error.message, changed);
    // Opensky changed windows itself, so the AI can look at this one again.
    assert.match(await desk.guard.lookAgain(error), /was not sent.*Inspect/);
  }
});
test("typing is decided again after something else appeared", async () => {
  const window = { window: "browser", frame: places.browser, field: null };
  for (const [focus, place] of [
    [undefined, "words"],
    [window, "video"],
  ]) {
    const desk = desktop({ focus });
    await desk.look();
    desk.draw(place, 60);
    const said = await skip(desk, type, [click, enter]);
    assert.match(said, /first 2 steps ran.*was not sent/);
    assert.doesNotMatch(said, /Click the box/);
    await desk.look();
    await desk.guard.before(type, fine);
  }
});
test("where nobody knows who has the keyboard, only a click lets typing go on", async () => {
  const desk = desktop({ focus: null });
  desk.clicks = desk.strokes = null;
  const from = performance.now();
  // Since the picture, not since some other time.
  desk.quiet = (since) => since >= from && since <= performance.now();
  await desk.look();
  desk.draw("clock", 60);
  assert.match(await skip(desk, type), /Click the box where the text belongs/);
  await desk.look();
  // The picture is the same as the AI saw, but another window can have the keys.
  assert.match(await skip(desk, type), /Click the box where the text belongs/);
  await desk.look();
  await desk.guard.before(click, fine);
  desk.draw("caret", 60);
  await desk.guard.after(click, type, { arrived: true, settle: true });
  await desk.guard.before(type, fine);
});
test("an app that doesn't name its window in time doesn't end the request", async () => {
  // A Mac and Windows count clicks and keys, so it's clear that nobody did
  // anything. The AI has to click the box again before any text.
  for (const later of [null, desktop().focus]) {
    const desk = desktop({ focus: null });
    await desk.look();
    desk.draw("clock", 60);
    const error = await desk.guard.before(type, fine).catch((e) => e);
    assert.match(error.message, changed);
    desk.focus = later;
    const said = await desk.guard.lookAgain(error);
    assert.match(said, /Click the box where the text belongs/);
    await desk.look();
    assert.match(await skip(desk, type), /Click the box where the text/);
  }
  // The same after Opensky's own click, which counts as well.
  const desk = desktop({ focus: null });
  await desk.look();
  await desk.guard.before(click, fine);
  desk.clicks++;
  desk.draw("caret", 60);
  await desk.guard.after(click, type, { arrived: true, settle: true });
  desk.draw("clock", 60);
  assert.match(await skip(desk, type, [click]), /first step ran.*Click the/);
  // A button gets the new picture too.
  const button = desktop({ focus: null });
  await button.look();
  button.draw("button", 60);
  assert.match(await skip(button, click), /was not sent.*Inspect/);
  // Not if they did something, even while Opensky waits for calm. A gesture can
  // bring another app forward without a click or a key.
  const acts = [
    (desk) => desk.clicks++,
    (desk) => desk.strokes++,
    (desk) => (desk.app = "chat"),
  ];
  for (const act of acts)
    for (const waiting of [true, false])
      for (const step of [type, click]) {
        const theirs = desktop({ focus: null });
        await theirs.look();
        theirs.draw("clock", 60);
        theirs.draw("button", 60);
        if (waiting) theirs.onWait = () => act(theirs);
        else act(theirs);
        assert.equal(await skip(theirs, step), null);
      }
});
test("a shortcut has no text box to click, so the AI hears what else works", async () => {
  const desk = desktop({ focus: null });
  desk.clicks = desk.strokes = null;
  desk.quiet = () => true;
  await desk.look();
  desk.draw("clock", 60);
  const said = await skip(desk, { action: "press", text: "ctrl+s" }, []);
  assert.match(said, /visible button instead of the keys/);
  assert.doesNotMatch(said, /text belongs/);
});
test("an AI that sends one step at a time isn't asked for two", async () => {
  for (const step of [type, enter])
    for (const alone of [true, false]) {
      const desk = desktop({ focus: null });
      desk.clicks = desk.strokes = null;
      desk.quiet = () => true;
      desk.guard.oneStep = () => alone;
      await desk.look();
      desk.draw("clock", 60);
      const said = await skip(desk, step);
      assert.match(said, /click the box.*first/i);
      assert.equal(/in the same call/.test(said), !alone);
      assert.equal(/after that\./.test(said), alone);
    }
});
test("text doesn't follow a click that wasn't sent", async () => {
  const desk = desktop();
  await desk.look();
  desk.draw("button", 60);
  await skip(desk, click);
  await desk.look();
  assert.match(await skip(desk, type), /Click the box where the text belongs/);
  // Leaving a menu with Escape is fine.
  await desk.look();
  await desk.guard.before({ action: "press", text: "escape" }, fine);
});
test("a change is looked at again only twice, and only once it's calm", async () => {
  const desk = desktop();
  for (let shade = 10; shade <= 20; shade += 10) {
    await desk.look();
    desk.draw("button", shade * 5);
    assert(await skip(desk, click));
  }
  await desk.look();
  desk.draw("button", 200);
  assert.equal(await skip(desk, click), null);
  // A new request starts again.
  desk.guard.reset();
  await desk.look();
  desk.draw("button", 10);
  assert(await skip(desk, click));

  const video = desktop({ focus: null });
  await video.look();
  let shade = 0;
  video.onRead = () => video.draw("video", (shade = (shade + 40) % 240));
  assert.equal(await skip(video, type), null);
  assert(video.waits <= 15, "It waits only briefly");
});
test("text that never gets through isn't tried forever, even if the click works", async () => {
  // The AI clicks the box again each time. That works, but the text doesn't.
  let desk = desktop();
  let shade = 0;
  const round = async () => {
    await desk.look();
    await desk.guard.before(click, fine);
    desk.draw("video", (shade += 60));
    await desk.guard.after(click, type, { arrived: true, settle: true });
    desk.draw("words", shade);
    return skip(desk, type, [click]);
  };
  assert(await round());
  assert(await round());
  assert.equal(await round(), null);
  // Nor is a key, whatever other keys and texts work.
  for (const other of [{ action: "press", text: "tab" }, type]) {
    desk = desktop();
    shade = 0;
    for (const again of [true, true, false]) {
      await desk.look();
      desk.draw("words", (shade = (shade + 50) % 240));
      assert.equal(!!(await skip(desk, enter)), again);
      if (!again) break;
      await desk.look();
      await desk.guard.before(other, fine);
      desk.draw("words", (shade = (shade + 50) % 240));
      await desk.guard.after(other, undefined, { settle: true });
    }
  }
  // Text that did get through starts again.
  desk = desktop();
  shade = 0;
  for (let i = 0; i < 4; i++) {
    await desk.look();
    desk.draw("words", (shade = (shade + 90) % 240));
    assert(await skip(desk, type));
    await desk.look();
    await desk.guard.before(type, fine);
    desk.draw("words", (shade = (shade + 90) % 240));
    await desk.guard.after(type, undefined, { settle: true });
  }
});
test("another window, the person's own click and an answered question still end it", async () => {
  // Another window or box has the keyboard.
  for (const focus of [
    { window: "chat", frame: places.browser, field: search },
    { window: "browser", frame: places.browser, field: search },
  ]) {
    const desk = desktop();
    await desk.look();
    desk.focus = focus;
    assert.equal(await skip(desk, type), null);
  }
  // The person chose another chat or pressed a key.
  for (const what of ["clicks", "strokes"]) {
    const desk = desktop();
    await desk.look();
    desk[what]++;
    desk.draw("video", 60);
    assert.equal(await skip(desk, type), null);
  }
  // Nobody can tell whether they did.
  for (const focus of [
    null,
    { window: "browser", frame: places.browser, field: null },
  ]) {
    const desk = desktop({ focus });
    desk.clicks = desk.strokes = null;
    await desk.look();
    desk.draw("video", 60);
    assert.equal(await skip(desk, type), null);
  }
  // They allowed exactly what they saw.
  const asked = desktop({
    time: { review: true },
    approve: (desk) => (desk.draw("button", 60), true),
  });
  await asked.look();
  assert.equal(await skip(asked, click), null);
  // Stop, and anything that isn't a changed picture.
  const stopped = desktop();
  await stopped.look();
  stopped.draw("button", 60);
  const error = await stopped.guard.before(click, fine).catch((e) => e);
  stopped.onWait = () => stopped.guard.reset();
  await assert.rejects(stopped.guard.lookAgain(error), /abort/i);
  assert.equal(await stopped.guard.lookAgain(Error("Cancelled")), null);
});
test("what the person does while Opensky waits for calm counts too", async () => {
  const chat = { window: "chat", frame: places.browser, field: search };
  for (const [step, act, ends] of [
    [type, (desk) => desk.clicks++, true],
    [type, (desk) => desk.strokes++, true],
    [type, (desk) => (desk.focus = chat), true],
    // Nobody knows where they are now.
    [type, (desk) => (desk.focus = null), true],
    // A click in another window goes with them, but not one in this window.
    [click, (desk) => (desk.focus = chat), true],
    [click, (desk) => desk.clicks++, false],
  ])
    for (const moment of [1, 2]) {
      const desk = desktop();
      await desk.look();
      desk.draw(step === type ? "words" : "button", 60);
      let waits = 0;
      desk.onWait = () => {
        // It keeps moving for a moment.
        if (++waits < 3) desk.draw(step === type ? "words" : "button", waits);
        if (waits === moment) act(desk);
      };
      assert.equal(!(await skip(desk, step)), ends);
    }
  // They were in another window before the click was tried.
  const desk = desktop();
  await desk.look();
  desk.focus = chat;
  desk.draw("button", 60);
  assert.equal(await skip(desk, click), null);
});
test("a click that the AI needs again is no repeat, even if it showed nothing", async () => {
  // The box had the keyboard already, and nobody knows that, as on GNOME.
  // The text can come in the same call or in the next one.
  for (const more of [type, undefined]) {
    const desk = desktop({ focus: null });
    desk.clicks = desk.strokes = null;
    desk.quiet = () => true;
    await desk.look();
    const { guard } = desk;
    const into = async () => {
      await guard.before(click, fine);
      const hand = { clicks: null, strokes: null, own: {}, keys: more };
      const options = { arrived: true, settle: true, hand };
      await guard.after(click, more, options);
      if (!more) await desk.look();
    };
    await into();
    desk.draw("video", 60);
    assert.match(await skip(desk, type, [click]), /Click the box.*first/);
    await desk.look();
    await into();
    await guard.before(type, fine);
    // A button that the app names can do something twice.
    guard.retry = "a button";
    guard.stalled = [{ attempt: "a button" }];
    desk.draw("video", 120);
    await skip(desk, type, [click]);
    assert.deepEqual(
      [guard.retry, guard.stalled],
      ["a button", [{ attempt: "a button" }]],
    );
  }
});
test("after a key of theirs, the AI can choose the same box again", async () => {
  // A box that shows no change, or a ring. X11 can't count, but it can tell.
  const go = async ({ x11, shade, clicks = 0, target, times = 1 } = {}) => {
    const desk = desktop(x11 ? { focus: null } : {});
    if (x11) {
      desk.clicks = desk.strokes = null;
      desk.window = { source: "42", frame: places.browser };
    }
    await desk.look();
    const { guard } = desk;
    for (let i = 1; ; i++) {
      const run = guard.bind(guard.observation.frame, fine);
      await guard.before(click, fine);
      if (i > times) return desk;
      if (!x11) desk.clicks++;
      const hand = { ...guard.hands(), own: {}, keys: type };
      if (!x11) desk.strokes++;
      desk.clicks &&= desk.clicks + clicks;
      if (shade) desk.draw("button", shade + i * 90);
      const options = { arrived: true, settle: true, hand, target };
      if (x11) options.still = async () => "used";
      const said = await guard.after(click, type, options);
      assert.match(said, /have the keyboard now.*skipped/);
      assert.equal(/Click the box.*first/.test(said), !!x11);
      assert.equal(run.unsent(), i < 3 && !clicks && !target);
      await assert.rejects(guard.before(type, fine), /new screen/);
      await desk.look();
      // On X11 nobody knows where the keys go before that click.
      if (x11) await assert.rejects(guard.before(type, fine), changed);
    }
  };
  for (const x11 of [false, true])
    for (const shade of [0, 10]) {
      const desk = await go({ x11, shade });
      // The text can follow now.
      const hand = { ...desk.guard.hands(), own: {}, keys: type };
      const still = async () => true;
      const options = { arrived: true, settle: true, hand, still };
      await desk.guard.after(click, type, options);
      await desk.guard.before(type, fine);
      // Not forever.
      await go({ x11, shade, times: 2 });
      await assert.rejects(go({ x11, times: 3 }), /no visible effect/);
    }
  // They may have chosen another chat, and a button can do something twice.
  await assert.rejects(go({ clicks: 1 }), /no visible effect/);
  const target = { control: { role: "button" } };
  await assert.rejects(go({ target }), /no visible effect/);
});
test("only a call that didn't run can come again", async () => {
  for (const [focus, step, ran, unsent] of [
    [undefined, click, [], true],
    [undefined, click, [{ action: "wait" }, { action: "move" }], true],
    [undefined, click, [type], false],
    [undefined, type, [click], false],
    // Then the click into the box is needed again.
    [null, type, [click], true],
    [null, type, [click, type], false],
  ]) {
    const desk = desktop({ focus });
    if (focus === null) {
      desk.clicks = desk.strokes = null;
      desk.quiet = () => true;
    }
    await desk.look();
    const run = desk.guard.bind(desk.guard.observation.frame, fine);
    desk.draw(step === type ? "words" : "button", 60);
    assert.equal(run.unsent(), false);
    assert(await skip(desk, step, ran));
    assert.equal(run.unsent(), unsent);
    assert.equal(desk.guard.unfinished, true);
  }
});
test("on Linux, text doesn't follow the person after a click that changed nothing", async () => {
  const window = { source: "42", frame: places.browser };
  const go = async ({ still = true, now = window, act }) => {
    const desk = desktop({ focus: null });
    desk.clicks = desk.strokes = null;
    desk.window = window;
    await desk.look();
    await desk.guard.before(click, fine);
    const from = desk.waits;
    desk.onWait = (waits) => {
      desk.window = now;
      act?.(desk, waits - from);
    };
    const said = await desk.guard.after(click, type, {
      arrived: true,
      settle: true,
      hand: { clicks: null, strokes: null, own: {}, keys: true },
      still: async () => still,
    });
    return [desk.guard.unverified, said];
  };
  // X11's pictures include the mouse pointer, which can appear a moment later.
  places.pointer = box(720, 450, 24, 32);
  places.button = box(680, 430, 80, 40);
  const pointer = (desk, waits) => waits > 1 && desk.draw("pointer", 20);
  for (const act of [null, pointer]) {
    assert.equal((await go({ act }))[0], false);
    assert.equal((await go({ still: null, act }))[0], false);
  }
  // They moved the mouse, but the click did something. A click elsewhere can't be
  // told from that, and moving the mouse alone doesn't matter.
  const ring = (desk) => desk.draw("button", 60);
  assert.equal((await go({ still: false, act: ring }))[0], false);
  for (const change of [
    { still: false },
    { still: false, act: pointer },
    // On X11 they pressed a key, or clicked without moving the mouse.
    { still: "used" },
    { still: "used", act: ring },
    { now: { ...window, source: "43" } },
    // Another chat in the same window, chosen with the mouse.
    { still: false, act: (desk) => desk.draw("list", 60) },
    // Or with a key, where nobody can tell. Something in the window changed.
    { still: null, act: (desk) => desk.draw("list", 60) },
    {
      still: null,
      act: (desk, n) => (pointer(desk, n), desk.draw("list", 60)),
    },
  ]) {
    const [stopped, said] = await go(change);
    assert.equal(stopped, true);
    assert.match(said, /skipped/);
  }
});

// A page that never stands still, such as a game. `moves` are the places that
// look different each time, and `calm` is when they come to rest.
Object.assign(places, {
  waves: box(740, 360, 520, 180),
  start: box(920, 430, 160, 40),
  label: box(960, 442, 80, 16),
  row: box(770, 430, 130, 40),
  gif: box(1090, 400, 100, 100),
});
const button = { action: "click", x: (1000 * 1000) / 1440, y: 500 };
async function lively({
  moves = ["waves"],
  over = { start: 200, label: 20 },
  calm = Infinity,
  name = "Start game",
  known = true,
  focus,
  matches = () => true,
  ...options
} = {}) {
  const desk = desktop({ focus, ...options });
  desk.matches = 0;
  desk.run = (op) => {
    if (op === "matches") return matches(++desk.matches, desk);
    if (op !== "snapshot" || !known) return null;
    const control = { role: "link", id: "start", name, ...places.start };
    return { window: "browser", controls: [control] };
  };
  // What's on top has to be drawn last.
  const show = (n) => {
    const { shades } = desk;
    desk.shades = {};
    for (const [i, place] of moves.entries())
      desk.shades[place] = place.startsWith("stripe")
        ? 60 + 100 * ((n >> i) & 1)
        : n
          ? 100 + ((n * 37 + i * 50) % 110)
          : 30;
    for (const [place, shade] of Object.entries({ ...over, ...shades }))
      if (!moves.includes(place)) desk.shades[place] = shade;
  };
  show(0);
  await desk.look();
  let n = 1;
  show(n);
  const { onRead } = desk;
  desk.onRead = (reads) => {
    onRead?.(reads);
    if (reads < calm) show(++n);
    desk.drawn?.(reads);
  };
  return desk;
}
const press = async (desk, step = button) => {
  const before = await desk.guard.before(step, fine);
  await desk.guard.recheck(before, step);
};

test("a button on a page that never stands still can be clicked", async () => {
  // Whether the app names the button or not, as in a game.
  for (const known of [true, false]) await press(await lively({ known }));
  // Also after a question, and if only something beside it moves.
  await press(await lively({ time: { review: true } }));
  await press(await lively({ moves: ["gif"], name: "Send" }));
  await press(
    await lively({ moves: ["gif"], name: "Send", time: { review: true } }),
  );
});

test("a button that changed on such a page still isn't clicked", async () => {
  for (const known of [true, false]) {
    const desk = await lively({ known });
    desk.draw("label", 120);
    await assert.rejects(press(desk), changed);
    // It changes right before the click.
    const late = await lively({ known });
    const before = await late.guard.before(button, fine);
    late.draw("label", 120);
    await assert.rejects(late.guard.recheck(before, button), changed);
  }
  // Another control is there now, or nobody can say.
  for (const answer of [false, null, "late"])
    await assert.rejects(
      press(await lively({ matches: () => answer })),
      changed,
    );
});

test("a change that comes to rest isn't taken for a lively page", async () => {
  // A notification slides in, right beside the button.
  for (const calm of [1, 3, 5]) {
    const desk = await lively({ calm });
    await assert.rejects(press(desk), changed);
  }
});

test("the AI looks again if something else is there on a lively page", async () => {
  // A game went on to its next screen while the AI was thinking. Waiting for a
  // calm picture would never end.
  const desk = await lively({ known: false });
  desk.draw("label", 120);
  const waits = desk.waits;
  assert.match(await skip(desk, button), /was not sent.*decide again/);
  assert(desk.waits - waits < 10);
  await desk.look();
  await press(desk);
  // Not forever, and never after the person allowed what they saw.
  for (let i = 0; i < 2; i++) {
    desk.draw("label", 60 - i * 40);
    assert.equal(!(await skip(desk, button)), i > 0);
    await desk.look();
  }
  const asked = await lively({ known: false, time: { review: true } });
  asked.draw("label", 120);
  assert.equal(await skip(asked, button), null);
});

test("something that only passes over the button doesn't stop the click", async () => {
  // Such as a snowflake, right when Opensky compares the button.
  const passing = async (over, options) => {
    const desk = await lively({ known: false, ...options });
    const from = desk.reads;
    const label = (n) => desk.draw("label", over(n) ? 120 : 20);
    label(1);
    desk.drawn = (reads) => label(reads - from + 1);
    return desk;
  };
  // While it watches, nothing passes. After that, once.
  await press(await passing((n) => n === 1 || n === 9));
  // On the last look before the click.
  await press(await passing((n) => n === 1 || n === 10));
  // Something that stays there is no snowflake.
  await assert.rejects(press(await passing((n) => n >= 9)), changed);
  await assert.rejects(press(await passing((n) => n >= 10)), changed);
  // Another button never becomes the right one by looking again.
  let asked = 0;
  const other = await lively({ matches: () => ++asked > 1 });
  await assert.rejects(press(other), changed);
});
test("a button that glows can be clicked only if the app confirms it", async () => {
  const glow = { moves: ["waves", "start"], over: { label: 20 } };
  await press(await lively(glow));
  await press(await lively({ moves: ["start"] }));
  await press(await lively({ ...glow, time: { review: true } }));
  // Its picture says nothing, so everything else has to be clear.
  for (const other of [
    { known: false },
    { name: "Delete" },
    { name: "Buy now" },
    { matches: () => false },
    { matches: () => "late" },
    // It's another one by the time of the click.
    { matches: (count) => count < 2 },
  ])
    await assert.rejects(press(await lively({ ...glow, ...other })), changed);
  const twice = { ...button, action: "double_click" };
  await assert.rejects(press(await lively(glow), twice), changed);
});

test("what stands still beside such a button counts if a mistake costs something", async () => {
  // The list has moved up, so the same button now deletes another row.
  const row = (name, options) =>
    lively({
      moves: ["gif"],
      over: { start: 200, label: 20, row: 90 },
      name,
      ...options,
    });
  for (const review of [true, false]) {
    const desk = await row("Delete", { time: { review } });
    await press(desk);
    const other = await row("Delete", { time: { review } });
    other.draw("row", 160);
    await assert.rejects(press(other), changed);
  }
});

test("stopping or taking over still ends it while Opensky watches a lively page", async () => {
  const stopped = await lively();
  stopped.onWait = (waits) => waits === 2 && stopped.guard.reset();
  await assert.rejects(stopped.guard.before(button, fine), /abort/i);
  const taken = await lively();
  let calls = 0;
  const check = async () => {
    if (++calls > 4) throw Error("Paused · You took control");
  };
  await assert.rejects(taken.guard.before(button, check), /You took control/);
});

test("a text box on a page that never stands still can be typed in", async () => {
  Object.assign(places, {
    around: box(880, 380, 340, 72),
    glass: box(900, 400, 300, 32),
    hint: box(920, 410, 90, 12),
  });
  const focus = { window: "browser", frame: places.browser, field: search };
  const over = { glass: 230, hint: 120 };
  const write = (desk) => desk.guard.before(type, fine);
  await write(await lively({ focus, moves: ["around"], over }));
  // The page shows through the box.
  await write(await lively({ focus, moves: ["around", "glass"], over }));

  const other = await lively({ focus, moves: ["around"], over });
  other.draw("hint", 20);
  await assert.rejects(write(other), changed);
  // The same box can belong to another chat after a click or a shortcut.
  for (const what of ["clicks", "strokes"])
    for (const when of [1, 4]) {
      const desk = await lively({ focus, moves: ["around", "glass"], over });
      desk.drawn = (reads) => reads === when && desk[what]++;
      await assert.rejects(write(desk), changed);
    }
  // Or the keys go to another box.
  const moved = await lively({ focus, moves: ["around", "glass"], over });
  moved.drawn = (reads) =>
    reads === 4 && (moved.focus = { ...focus, field: address });
  await assert.rejects(write(moved), changed);
  // Nobody can say which box it is.
  const { field, ...window } = focus;
  await assert.rejects(
    write(await lively({ focus: window, moves: ["around"], over })),
    changed,
  );
});

// X11 doesn't count clicks and keys, but it tells how long nobody used the mouse
// or keyboard. The app names only its window here.
async function onX11(options = {}) {
  const focus = { source: "42", frame: places.browser };
  // Each stripe turns at its own pace, so no two pictures nearby are the same.
  const stripes = [312, 336, 360, 440, 464].map((y, i) => {
    places["stripe" + i] = box(760, y, 400, 20);
    return "stripe" + i;
  });
  const desk = await lively({
    focus: null,
    known: false,
    moves: stripes,
    over: { glass: 230, hint: 120 },
    ...options,
  });
  desk.clicks = desk.strokes = null;
  desk.window = options.window ?? focus;
  desk.touched = -Infinity;
  desk.quiet = (since) => desk.touched <= since;
  desk.guard.observation.focus = Promise.resolve(await desk.guard.focused());
  return desk;
}
const into = { action: "click", x: (960 * 1000) / 1440, y: (416 * 1000) / 900 };
async function clickInto(desk, step = into, more = type) {
  await desk.guard.before(step, fine);
  const at = performance.now();
  desk.touched = at;
  await desk.guard.after(step, more, {
    arrived: true,
    settle: true,
    hand: { clicks: null, strokes: null, own: {}, keys: true, at },
    still: async () => true,
  });
}

test("on X11, text follows Opensky's click on a page that never stands still", async () => {
  const desk = await onX11();
  await clickInto(desk);
  await desk.guard.before(type, fine);
  // So does Enter after the text. X11 can't tell Opensky's keys from others, so
  // what counts is the time after the last one.
  desk.touched = performance.now();
  desk.draw("hint", 60);
  const hand = { own: {}, at: performance.now() };
  await desk.guard.after(type, enter, { settle: true, hand });
  await desk.guard.before({ ...enter, effect: "none" }, fine);
});

// X11 can need up to a second to answer.
const slowly = (desk, act) => {
  const { quiet } = desk;
  desk.quiet = async (since) => {
    desk.quiet = quiet;
    await new Promise((done) => setTimeout(done, 60));
    act?.();
    return quiet(since);
  };
};
test("on X11, what changes while Opensky waits for an answer counts too", async () => {
  // A page that never stands still, and one where something changed once.
  const lively = async () => {
    const desk = await onX11();
    await clickInto(desk);
    return desk;
  };
  const once = async () => {
    const desk = await onX11({ moves: [] });
    const { browser } = places;
    desk.focus = { window: "browser", frame: browser, field: search };
    desk.guard.observation.focus = Promise.resolve(await desk.guard.focused());
    desk.draw("list", 60);
    return desk;
  };
  for (const [open, act, sent] of [
    [lively, null, true],
    [lively, (desk) => desk.draw("hint", 20), false],
    [once, null, true],
    [once, (desk) => desk.draw("search", 20), false],
    // The page opened something that took the keyboard.
    [once, (desk) => (desk.focus = { ...desk.focus, field: address }), false],
  ]) {
    const desk = await open();
    slowly(desk, () => act?.(desk));
    const result = desk.guard.before(type, fine);
    if (sent) await result;
    else await assert.rejects(result, changed);
  }
});
test("on X11, a key pressed after Opensky's click counts even if nothing looks different", async () => {
  // Tab can go on to a box that shows no ring.
  for (const pressed of [true, false]) {
    const desk = await onX11({ moves: [] });
    await clickInto(desk);
    const { at } = desk.guard.placed;
    desk.pressed = (since) => pressed && since === at;
    if (!pressed) {
      await desk.guard.before(type, fine);
      continue;
    }
    // The AI looks again and clicks the box once more.
    desk.quiet = () => false;
    assert.match(await skip(desk, type), /Click the box.*first/);
    await desk.look();
    await assert.rejects(desk.guard.before(type, fine), changed);
    desk.pressed = desk.quiet = null;
    await clickInto(desk);
    await desk.guard.before(type, fine);
  }
  // Not if they went on to another window, or can have clicked somewhere.
  for (const act of [
    (desk) => (desk.window = { ...desk.window, source: "43" }),
    (desk) => (desk.pressed = () => false),
  ]) {
    const gone = await onX11({ moves: [] });
    await clickInto(gone);
    gone.pressed = () => true;
    const error = await gone.guard.before(type, fine).catch((e) => e);
    act(gone);
    assert.equal(await gone.guard.lookAgain(error), null);
  }
  // Nothing of Opensky's own came before that.
  const desk = await onX11({ moves: [] });
  desk.pressed = () => true;
  await desk.guard.before(type, fine);
  // The app says that it's still the same box.
  const named = await onX11({ moves: [] });
  const { browser } = places;
  named.focus = { window: "browser", frame: browser, field: search };
  await named.look();
  await clickInto(named);
  named.pressed = () => true;
  await named.guard.before(type, fine);
});
test("on X11, a slow answer leaves time for the screen to get calm", async () => {
  const desk = desktop({ focus: null });
  desk.clicks = desk.strokes = null;
  desk.window = { source: "42", frame: places.browser };
  await desk.look();
  desk.draw("video", 60);
  const { quiet } = Object.assign(desk, { quiet: () => true });
  desk.quiet = async () => {
    desk.quiet = quiet;
    await new Promise((done) => setTimeout(done, 1250));
    return true;
  };
  // It fades in for a few pictures.
  let shade = 60;
  desk.onRead = () => shade < 200 && desk.draw("video", (shade += 40));
  assert(await skip(desk, type));
});
test("what a stopped request still finds out isn't kept", async () => {
  const desk = await onX11();
  await desk.guard.before(into, fine);
  let answer;
  desk.guard.observation.focus = new Promise((done) => (answer = done));
  const after = desk.guard.after(into, undefined, {
    arrived: true,
    settle: true,
    hand: { own: {}, at: performance.now() },
  });
  await new Promise((done) => setTimeout(done, 50));
  desk.guard.reset();
  answer({ source: "42", frame: null });
  await assert.rejects(after, /abort/i);
  assert(!desk.guard.observation && !desk.guard.cached && !desk.guard.placed);
});

test("on X11, the text stays back if anything about that click is unclear", async () => {
  for (const [name, act] of Object.entries({
    "the person did something": (d) => (d.touched = performance.now() + 1e6),
    "they do it while Opensky watches the page": (d) => {
      const from = d.reads;
      d.drawn = (reads) =>
        reads === from + 4 && (d.touched = performance.now() + 1e6);
    },
    "something else is there": (d) => d.draw("hint", 20),
    "another window has the keyboard": (d) =>
      (d.window = { ...d.window, source: "43" }),
    "the window moved": (d) =>
      (d.window = { ...d.window, frame: { ...places.browser, x: 40 } }),
  })) {
    const desk = await onX11();
    await clickInto(desk);
    act(desk);
    await assert.rejects(desk.guard.before(type, fine), changed, name);
  }
  // Nothing was clicked, or not to place the cursor.
  const none = await onX11();
  await assert.rejects(none.guard.before(type, fine), changed);
  const menu = await onX11();
  await clickInto(menu, { ...into, action: "right_click" });
  await assert.rejects(menu.guard.before(type, fine), changed);
  // A key can move on to another box, and scrolling moves the box.
  for (const step of [
    { action: "press", text: "tab" },
    { action: "scroll", dy: 100 },
  ]) {
    const desk = await onX11();
    await clickInto(desk);
    await desk.guard.after(step, type, { settle: true, hand: { own: {} } });
    await assert.rejects(desk.guard.before(type, fine), changed, step.action);
  }
  // The click opened another window.
  const other = await onX11();
  await other.guard.before(into, fine);
  other.window = { ...other.window, source: "43" };
  other.touched = performance.now();
  await other.guard.after(into, type, {
    arrived: true,
    settle: true,
    hand: { own: {}, at: performance.now() },
    still: async () => true,
  });
  await assert.rejects(other.guard.before(type, fine), changed);
});

test("on X11, a box the app names is enough if nobody did anything", async () => {
  // Something else in the window changed once.
  for (const touched of [false, true]) {
    const desk = await onX11({ moves: [] });
    desk.focus = { window: "browser", frame: places.browser, field: search };
    desk.guard.observation.focus = Promise.resolve(await desk.guard.focused());
    desk.guard.observation.hands = desk.guard.hands();
    desk.draw("list", 60);
    if (touched) desk.touched = performance.now() + 1e6;
    const typing = desk.guard.before(type, fine);
    if (touched) await assert.rejects(typing, changed);
    else await typing;
  }
});

test("a question about one app is never answered in another", async () => {
  const desk = desktop({
    time: { review: true },
    approve(desk) {
      desk.app = "terminal";
      return true;
    },
  });
  await desk.look();
  await assert.rejects(desk.guard.before(enter, fine), changed);
});

test("a link that lights up under Opensky's own pointer can be clicked", async () => {
  places.link = box(680, 430, 80, 40);
  const move = { action: "move", x: 500, y: 500 };
  const far = { action: "click", x: 200, y: 700 };
  for (const [when, step, stops] of [
    ["own", click, false],
    // It had already changed before the pointer got there.
    ["earlier", click, true],
    // It changed again afterwards.
    ["later", click, true],
    // Another place changed, and nobody looked at it since.
    ["elsewhere", far, true],
  ]) {
    const desk = desktop();
    await desk.look();
    if (when === "earlier") desk.draw("link", 60);
    const before = await desk.guard.before(move, fine);
    if (when !== "earlier") desk.draw("link", 60);
    if (when === "elsewhere") desk.draw("video", 60);
    await desk.guard.hover(move, before);
    if (when === "later") desk.draw("link", 180);
    const result = desk.guard.before(step, fine);
    if (stops) await assert.rejects(result, changed, when);
    else await result;
  }
});

test("a few words in a large text box count as typed, and its cursor doesn't", async () => {
  // Notepad, an email or a chat. On a large screen, “hello” is only 13 pixels
  // wide in the picture, and it changes far fewer of them than a page has.
  const page = { id: "page", ...places.browser };
  let shade = 20;
  for (const [text, width, height, typed] of [
    ["hello", 26, 12, true],
    ["5", 10, 12, true],
    ["See you at 5 tomorrow", 150, 4, true],
    // Only the cursor blinks, or a box around it does.
    ["hello", 4, 36, false],
    ["See you at 5 tomorrow", 12, 24, false],
    // Nothing happened.
    ["hello", 0, 0, false],
  ]) {
    const desk = desktop({
      focus: { window: "browser", frame: places.browser, field: page },
    });
    const step = { action: "type", text };
    places.typed = box(300, 200, width, height);
    await desk.look();
    await desk.guard.before(step, fine);
    // Pictures are kept by their shades, so each needs its own.
    desk.draw(width ? "typed" : "clock", shade++);
    await desk.guard.after(step, null, { settle: true });
    assert.equal(desk.guard.unverified, !typed, text + " " + width);
  }
});

test("text counts as typed where an editor names only the spot at its cursor", async () => {
  // Code editors and terminals keep a tiny box there, and it moves on with it.
  places.typed = box(400, 300, 150, 12);
  places.spot = box(400, 296, 4, 20);
  for (const [draws, typed] of [
    ["typed", true],
    ["spot", false],
    [null, false],
  ]) {
    const field = { id: "cursor", ...places.spot };
    const desk = desktop({
      focus: { window: "browser", frame: places.browser, field },
    });
    const step = { action: "type", text: "See you at 5 tomorrow" };
    await desk.look();
    await desk.guard.before(step, fine);
    if (draws) desk.draw(draws, 30);
    await desk.guard.after(step, null, { settle: true });
    assert.equal(desk.guard.unverified, !typed, String(draws));
  }
});
test("a code counts as typed once the page goes on to the next box", async () => {
  // Each box takes one digit, and a 1 is narrow. The ring moves on with it.
  const first = box(300, 200, 64, 72);
  places.digit = box(324, 222, 8, 26);
  places.under = box(300, 268, 64, 4);
  for (const [what, act, typed] of [
    ["it went on", (desk) => (desk.focus.field.id = "last"), true],
    ["it stayed", () => {}, false],
    [
      "the person clicked there",
      (desk) => ((desk.focus.field.id = "last"), desk.clicks++),
      false,
    ],
  ]) {
    const field = { id: "first", ...first };
    const desk = desktop({
      focus: { window: "browser", frame: places.browser, field },
    });
    const step = { action: "type", text: "182913" };
    desk.draw("under", 90);
    await desk.look();
    await desk.guard.before(step, fine);
    const hand = { ...desk.guard.hands(), own: {} };
    desk.draw("under", 230);
    desk.draw("digit", 20);
    act(desk);
    await desk.guard.after(step, undefined, { settle: true, hand });
    assert.equal(desk.guard.unverified, !typed, what);
  }
});
test("a line or a ring at a text box isn't text", async () => {
  // Such as the line that some apps draw below the box in use.
  const { x, y, width, height } = address;
  const at = {
    text: [box(x + 10, y + 10, 60, 12)],
    letter: [box(x + 10, y + 10, 10, 12)],
    dots: [box(x + 10, y + 20, 12, 2)],
    bar: [box(x + 10, y + 16, 48, 2)],
    line: [box(x, y + height - 4, width, 4)],
    top: [box(x, y, width * 0.6, 4)],
    ring: [
      box(x - 2, y - 2, width + 4, 4),
      box(x - 2, y + height - 2, width + 4, 4),
      box(x - 2, y, 4, height),
      box(x + width - 2, y, 4, height),
    ],
  };
  let shade = 20;
  for (const [what, text, typed] of [
    ["text", "example.org", true],
    ["letter", "5", true],
    ["dots", "...", true],
    ["bar", "example.org", false],
    ["line", "example.org", false],
    ["top", "example.org", false],
    ["ring", "example.org", false],
  ]) {
    const desk = desktop();
    const step = { action: "type", text };
    for (const [i, part] of at[what].entries()) places[what + i] = part;
    await desk.look();
    await desk.guard.before(step, fine);
    for (const i of at[what].keys()) desk.draw(what + i, shade);
    shade++;
    await desk.guard.after(step, null, { settle: true });
    assert.equal(desk.guard.unverified, !typed, what);
  }
});

test("a blinking caret is not a change", async () => {
  places.caret = box(330, 64, 2, 24);
  const desk = desktop();
  await desk.look();
  desk.draw("caret", 0);
  await desk.guard.before(type, fine);
});

test("no name or text of the control is kept", async () => {
  const focus = { window: "browser", frame: places.browser };
  const desk = desktop({
    focus: { ...focus, field: { ...address, name: "secret", value: "secret" } },
  });
  await desk.look();
  const seen = await desk.guard.observation.focus;
  assert.doesNotMatch(JSON.stringify(seen), /secret/);
});
