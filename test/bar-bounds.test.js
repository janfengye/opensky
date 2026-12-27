const test = require("node:test");
const assert = require("node:assert/strict");
const {
  compact,
  BarBounds,
  trim,
  onlyRoom,
  watchDisplays,
} = require("../app/bar-bounds");

const area = { x: -1440, y: 30, width: 1440, height: 850 };

test("the bar is compact and Settings opens around the same center", () => {
  const bar = new BarBounds();
  const initial = bar.place(area, null);
  assert.deepEqual(initial, { x: -840, y: 37, width: 240, height: 42 });
  const settings = bar.place(area, initial, { width: 352, height: 622 });
  assert.deepEqual(settings, { x: -896, y: 37, width: 352, height: 622 });
  assert.deepEqual(bar.place(area, settings, compact), initial);
});

test("a reply or Settings near a display edge never loses the dragged position", () => {
  const bar = new BarBounds();
  const dragged = { x: -240, y: 830, ...compact };
  const reply = bar.place(area, dragged, { width: 352, height: 211 });
  assert.deepEqual(reply, { x: -352, y: 669, width: 352, height: 211 });
  const settings = bar.place(area, reply, { width: 352, height: 622 });
  assert.equal(settings.y, 258);
  assert.deepEqual(bar.place(area, settings, compact), dragged);
});

test("dragging Settings to another screen updates the anchor", () => {
  const bar = new BarBounds();
  const settings = bar.place(area, null, { width: 352, height: 590 });
  const other = { x: 0, y: -900, width: 1600, height: 900 };
  const moved = { ...settings, x: 300, y: -777 };
  assert.deepEqual(bar.place(other, moved, compact), {
    x: 356,
    y: -777,
    ...compact,
  });
});

test("the bar never leaves a small display or takes a broken size", () => {
  const small = { x: 0, y: 22, width: 320, height: 514 };
  const bar = new BarBounds();
  const large = bar.place(small, null, { width: 352, height: 5000 });
  assert.deepEqual(large, { x: 0, y: 29, width: 320, height: 490 });
  const tiny = bar.place(small, null, { width: 1, height: -5 });
  assert.equal(tiny.width, 180);
  assert.equal(tiny.height, 42);
});

const primary = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const secondary = {
  bounds: { x: -1440, y: 0, width: 1440, height: 880 },
  workArea: area,
};

test("display changes don't grow the bar when Windows rounds its bounds", () => {
  const bar = new BarBounds();
  const screen = { getDisplayMatching: () => primary };
  const initial = bar.place(primary.workArea, null);
  // At 175% scaling Electron reports 241 by 44 for a 240 by 42 bar.
  const rounded = { ...initial, width: 241, height: 44 };
  assert.deepEqual(bar.fit(screen, rounded), initial);
  const dragged = { ...rounded, x: 320, y: 120 };
  assert.deepEqual(bar.fit(screen, dragged), { x: 320, y: 120, ...compact });
});

test("a change on the primary display leaves the bar on the other screen", () => {
  const bar = new BarBounds();
  bar.place(primary.workArea, null);
  const dragged = { x: -880, y: 350, ...compact };
  const screen = {
    getPrimaryDisplay: () => primary,
    getDisplayMatching: (bounds) => {
      assert.deepEqual(bounds, dragged);
      return secondary;
    },
  };
  assert.deepEqual(bar.fit(screen, dragged), dragged);
});

test("a smaller work area shifts Settings without forgetting the compact position", () => {
  const bar = new BarBounds();
  const dragged = { x: -360, y: 700, ...compact };
  const settings = bar.place(area, dragged, { width: 352, height: 622 });
  const screen = {
    getDisplayMatching: () => ({
      ...secondary,
      workArea: { ...area, height: 800 },
    }),
  };
  const moved = bar.fit(screen, settings);
  assert.deepEqual(moved, { ...settings, y: 208 });
  assert.deepEqual(bar.fit(screen, moved, compact), dragged);
});

test("a disconnected display resets the bar to the primary only when fully offscreen", () => {
  const bar = new BarBounds();
  const screen = {
    getPrimaryDisplay: () => primary,
    getDisplayMatching: () => primary,
  };
  assert.deepEqual(bar.fit(screen, { x: -100, y: 400, ...compact }), {
    x: 0,
    y: 400,
    ...compact,
  });
  assert.deepEqual(bar.fit(screen, { x: -360, y: 400, ...compact }), {
    x: 840,
    y: 7,
    ...compact,
  });
});

test("a Dock or taskbar that makes room isn't a changed display", () => {
  // Opening an app can do this, also when Opensky opens it.
  assert.equal(onlyRoom(["workArea"]), true);
  for (const metrics of [
    ["bounds", "workArea"],
    ["scaleFactor", "workArea"],
    ["rotation"],
    ["something new"],
    [],
    undefined,
  ])
    assert.equal(onlyRoom(metrics), false);
});

function monitors() {
  const displays = [primary, secondary].map(({ bounds }, i) => ({
    id: i + 1,
    bounds: { ...bounds },
    scaleFactor: i ? 1 : 2,
    rotation: 0,
  }));
  const screen = {
    getPrimaryDisplay: () => displays[0],
    getAllDisplays: () => displays,
  };
  return { displays, screen };
}

test("empty Mac notifications leave work running only for the same displays", () => {
  const { screen, displays } = monitors();
  const unchanged = watchDisplays(screen, true);
  const main = displays[0];
  assert.equal(unchanged(main, []), true);
  assert.equal(unchanged(main, []), true);
  assert.equal(unchanged({ ...main, id: 8 }, []), false);
  assert.equal(unchanged({ ...main, scaleFactor: 1 }, []), false);
  for (const metrics of [
    ["bounds"],
    ["scaleFactor"],
    ["rotation"],
    ["new"],
    undefined,
  ])
    assert.equal(unchanged(main, metrics), false);
  assert.equal(watchDisplays(screen, false)(main, []), false);
  assert.equal(unchanged(main, ["workArea"]), true);
});

test("an empty display notification cannot hide new, missing or uncertain geometry", () => {
  for (const change of [
    (a, b) => b.bounds.x++,
    (a, b) => b.bounds.width++,
    (a) => (a.scaleFactor = 1),
    (a) => (a.rotation = 180),
    (a, b) => (b.id = a.id),
    (a, b) => (b.id = 5),
    (a, b) => (b.bounds.height = NaN),
    (a, b, s) => (s.getPrimaryDisplay = () => b),
    (a, b, s) => (s.getAllDisplays = () => [a]),
    (a, b, s) =>
      (s.getAllDisplays = () => {
        throw Error("disconnected");
      }),
  ]) {
    const { screen, displays } = monitors();
    const unchanged = watchDisplays(screen, true);
    const room = watchDisplays(screen, true);
    change(displays[0], displays[1], screen);
    assert.equal(unchanged(displays[0], []), false);
    assert.equal(room(displays[0], ["workArea"]), false);
  }
});

test("the bar opens on the display in use until somebody drags it", () => {
  const layout = new BarBounds();
  const main = { x: 0, y: 25, width: 1440, height: 875 };
  const other = { x: 1440, y: 0, width: 1920, height: 1040 };
  const first = layout.place(main, null);
  assert.deepEqual(layout.open(other, first), {
    x: 1440 + 960 - 120,
    y: 7,
    width: 240,
    height: 42,
  });
  const back = layout.open(main, layout.last);
  assert.deepEqual(back, first);
  // Dragged since: it stays, also after the next time it grows.
  const dragged = { ...first, x: 40, y: 500 };
  assert.equal(layout.open(other, dragged), null);
  layout.place(main, dragged);
  assert.equal(layout.open(other, layout.last), null);
});

// Measured on X11 at 125%, 150%, 175% and 225%: Electron can put a window one
// unit further left and up than it was told to.
test("the bar neither creeps nor counts as dragged when X11 rounds its place", () => {
  const bar = new BarBounds();
  const screen = { getDisplayMatching: () => primary };
  const start = bar.place(primary.workArea, null);
  const rounded = ({ x, y, width, height }) => ({
    x: x - 1,
    y: y - 1,
    width: width + 1,
    height: height + 1,
  });
  let now = start;
  for (let i = 0; i < 20; i++) {
    const wide = bar.fit(screen, rounded(now), { width: 372, height: 42 });
    now = bar.fit(screen, rounded(wide), compact);
  }
  assert.deepEqual(now, start);
  const there = bar.open(secondary.workArea, rounded(now));
  assert.deepEqual(there, { x: -840, y: 37, ...compact });
});

// Measured on X11: the corner for up to 76 ms, in a quarter of the times on a
// busy computer. The bar moved 66 pixels aside and stopped changing screens.
test("a wrong place right after the bar appears isn’t a drag", () => {
  let now = 1000;
  const bar = new BarBounds(() => now);
  const screen = {
    getDisplayMatching: ({ x }) => (x < 0 ? secondary : primary),
  };
  const corner = { x: 0, y: 0, ...compact };
  const wide = { width: 372, height: 42 };
  const start = bar.place(primary.workArea, null);
  const there = bar.open(secondary.workArea, start);
  assert.deepEqual(bar.fit(screen, there), there);
  bar.appeared();
  now += 76;
  const grown = bar.fit(screen, corner, wide);
  assert.deepEqual(grown, { x: -906, y: 37, ...wide });
  now += 430;
  assert.deepEqual(bar.fit(screen, grown, compact), there);
  assert.deepEqual(bar.open(primary.workArea, there), start);
});

test("a dragged bar stays where it is when it appears again", () => {
  let now = 1000;
  const bar = new BarBounds(() => now);
  const screen = { getDisplayMatching: () => primary };
  bar.place(primary.workArea, null);
  const dragged = { x: 300, y: 200, ...compact };
  // They hid it right after dragging it.
  assert.equal(bar.open(secondary.workArea, dragged), null);
  assert.deepEqual(bar.fit(screen, dragged), dragged);
  bar.appeared();
  now += 5;
  const corner = { x: 0, y: 0, ...compact };
  assert.deepEqual(bar.fit(screen, corner), dragged);
  // A drag after that counts, also to the corner.
  now += 600;
  assert.deepEqual(bar.fit(screen, corner), corner);
});

test("the bar keeps its height on a display with a smaller scale", () => {
  // Windows makes no window lower than a title bar on the main display. With
  // that one at 150%, it's 56 pixels everywhere, and the rest stays invisible.
  const lowest = 56;
  for (const [scaleFactor, sizes] of [
    [1, [[240, 42]]],
    [1.25, [[300, 53]]],
    [1.5, []],
  ]) {
    let pixels = 0;
    const asked = [];
    const bar = {
      setBounds: ({ height }) =>
        (pixels = Math.max(lowest, Math.ceil(height * scaleFactor))),
      getBounds: () => ({
        x: 0,
        y: 0,
        width: 240,
        height: Math.ceil(pixels / scaleFactor),
      }),
      getNativeWindowHandle: () => "bar",
    };
    const resize = (window, ...size) => {
      assert.equal(window, "bar");
      asked.push(size);
      pixels = size[1];
    };
    const place = { x: 0, y: 7, width: 240, height: 42 };
    bar.setBounds(place);
    trim(bar, place, scaleFactor, resize);
    assert.deepEqual(asked, sizes);
    assert.equal(pixels, Math.ceil(42 * scaleFactor));
    // A panel that's open is taller than that anyway.
    const open = { ...place, height: 130 };
    bar.setBounds(open);
    trim(bar, open, scaleFactor, resize);
    assert.equal(asked.length, sizes.length);
  }
});
