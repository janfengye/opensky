const { test } = require("node:test");
const assert = require("node:assert/strict");

// Load the Windows driver against a pretend user32.dll. Each test file runs
// in its own process, so the platform override stays here.
Object.defineProperty(process, "platform", { value: "win32" });
let devices = [];
let names = [];
let monitor;

const asked = [];
const user32 = {
  func: (signature) =>
    signature.includes("EnumDisplayDevicesW")
      ? (name, index, out, flags) => {
          asked.push({ name, flags, size: out.readUInt32LE(0) });
          if (index >= devices.length) return 0;
          out.writeUInt32LE(devices[index], 324);
          if (names[index]) out.write(names[index], 4, "utf16le");
          return 1;
        }
      : signature.includes("GetMonitorInfoW")
        ? (_, out) => {
            if (!monitor) return 0;
            assert.equal(out.readUInt32LE(0), 104);
            monitor.rect.forEach((value, i) =>
              out.writeInt32LE(value, 4 + i * 4),
            );
            out.write(monitor.name, 40, "utf16le");
            return 1;
          }
        : () => 1,
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: { load: () => user32 },
};
const { primaryScreen, screenNumber } = require("../app/native");
const { createShare, primarySource, WorkScreen } = require("../app/share");
const { twoScreens } = require("../scripts/screen-fixture");

const source = (id, display_id = "") => ({ id, display_id, name: id });
const later = () => {
  let resolve, reject;
  const promise = new Promise((...both) => ([resolve, reject] = both));
  return { promise, resolve, reject };
};

test("Windows says which screen number is the main one", () => {
  const active = 1,
    main = 5;
  devices = [active, main];
  assert.equal(primaryScreen(), 1);
  assert.deepEqual(asked[0], { name: null, flags: 0, size: 840 });
  devices = [main, active];
  assert.equal(primaryScreen(), 0);
  // A disconnected output keeps its number, as it does in the screen's name.
  devices = [0, active, 0, main];
  assert.equal(primaryScreen(), 3);
  // Unknown, switched off or claimed twice: no answer is better than a guess.
  for (const unclear of [[], [active, active], [4], [main, main]]) {
    devices = unclear;
    assert.equal(primaryScreen(), null);
  }
});

test("the main screen is shared even when Windows leaves its name out", () => {
  const screens = [source("screen:0:0"), source("screen:1:0")];
  assert.equal(
    primarySource(screens, 42, () => 1),
    screens[1],
  );
  assert.equal(
    primarySource(screens, 42, () => 0),
    screens[0],
  );
  const ten = [source("screen:10:0"), source("screen:1:0")];
  assert.equal(
    primarySource(ten, 42, () => 1),
    ten[1],
  );
});

test("a screen that names its display wins, and one screen needs no name", () => {
  const unused = () => assert.fail("no need to ask Windows");
  const named = [source("screen:0:0", "7"), source("screen:1:0", "42")];
  assert.equal(primarySource(named, 42, unused), named[1]);
  const only = [source("screen:0:0")];
  assert.equal(primarySource(only, 42, unused), only[0]);
});

test("Opensky shares nothing when it can't tell which screen is the main one", () => {
  const screens = [source("screen:0:0"), source("screen:1:0")];
  assert.equal(
    primarySource(screens, 42, () => null),
    null,
  );
  assert.equal(
    primarySource(screens, 42, () => 2),
    null,
  );
  assert.equal(primarySource(screens, 42), null);
  assert.equal(
    primarySource([], 42, () => 0),
    null,
  );
  // Some screens have names and none of them is the main one.
  const partly = [source("screen:0:0", "7"), source("screen:1:0")];
  assert.equal(
    primarySource(partly, 42, () => 1),
    null,
  );
  const twice = [source("screen:1:0"), source("screen:1:0")];
  assert.equal(
    primarySource(twice, 42, () => 1),
    null,
  );
});

test("unnamed Windows sources need a distinct number for every active display", () => {
  const main = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const other = { id: 2, bounds: { ...main.bounds, x: 1920 } };
  const work = new WorkScreen({
    getPrimaryDisplay: () => main,
    getAllDisplays: () => [main, other],
  });
  const first = source("screen:0:0");
  const second = source("screen:1:0");
  for (const display of [main, other]) {
    if (display === other) work.choose(other.id);
    const number = () => 0;
    assert.equal(work.source([second, first], number), first);
    for (const conflicting of [
      source("screen:0:1"),
      source("screen:00:0"),
      source("screen:1:extra"),
      source("window:1:0"),
    ])
      assert.equal(work.source([first, conflicting], number), null);
    assert.equal(
      work.source([first, second, source("screen:2:0")], number),
      null,
    );
  }
  // Even if the count matches, duplicate non-selected numbers make the
  // enumeration ambiguous.
  assert.equal(
    primarySource([first, second, second], main.id, () => 0),
    null,
  );
});

test("a Windows screen that DirectX leaves out is asked for by its number", () => {
  // As on a laptop with two graphics cards. DirectX only lists the screens of
  // one of them, and names their displays.
  const main = { id: 7, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const other = { id: 9, bounds: { ...main.bounds, x: 1920 } };
  const third = { id: 11, bounds: { ...main.bounds, x: 3840 } };
  const displays = [main, other];
  const work = new WorkScreen({
    getPrimaryDisplay: () => main,
    getAllDisplays: () => displays,
  });
  const listed = source("screen:4:0", "9");
  const number = (display) => (display === main ? 0 : 5);
  const missing = work.source([listed], number);
  // Electron needs a name as well.
  assert.deepEqual(missing, { id: "screen:0:0", name: "screen:0:0" });
  // The other one is still taken from the list.
  work.choose(9);
  assert.equal(work.source([listed], number), listed);
  work.choose("auto");
  displays.push(third);
  assert.equal(work.source([listed], number).id, "screen:0:0");
  // Not on a guess: Windows has to say the number, no listed screen may have it,
  // and each of them has to be another display that is there now.
  for (const [sources, says] of [
    [[listed], () => null],
    [[listed], () => undefined],
    [[listed], () => 4],
    [[], number],
    [[source("screen:4:0")], number],
    [[source("screen:4:0", "42")], number],
    [[listed, source("screen:5:0")], number],
    [[listed, source("screen:5:0", "9")], number],
    [[source("window:4:0", "9")], number],
  ])
    assert.equal(work.source(sources, says), null);
  // Only Windows numbers its screens this way.
  assert.equal(work.source([listed]), null);
});

test("the person chooses a screen for this run, never the pointer or source order", () => {
  const main = { id: 5, bounds: { x: 0, y: 0, width: 1000, height: 700 } };
  const editor = { id: 8, bounds: { ...main.bounds, x: -1000 } };
  let displays = [editor, main];
  const screen = {
    getAllDisplays: () => displays,
    getPrimaryDisplay: () => main,
  };
  const work = new WorkScreen(screen);
  const sources = [source("screen:0:0", "5"), source("screen:1:0", "8")];
  assert.equal(work.display(), main);
  assert.equal(work.source(sources), sources[0]);
  assert.deepEqual(
    work.options().map((d) => [d.id, d.selected]),
    [
      ["auto", true],
      [5, false],
      [8, false],
    ],
  );
  for (const id of ["8", {}, 1234, NaN]) assert.throws(() => work.choose(id));
  work.choose(8);
  displays.reverse();
  assert.equal(work.follow(5), false, "a chosen screen stays");
  assert.equal(work.display(), editor);
  assert.equal(work.source(sources), sources[1]);
  for (const other of [
    [sources[0]],
    [sources[1], sources[1]],
    [source("screen:0:0")],
  ])
    assert.equal(work.source(other), null);
  displays = [main];
  work.removed(editor.id);
  assert.throws(() => work.display(), /screen/i);
  assert.throws(() => work.source(sources), /screen/i);
  assert.deepEqual(
    work.options().map((d) => d.id),
    ["auto", 5],
  );
  displays.push({ ...editor, label: "A different screen" });
  assert.throws(() => work.display(), /screen/i);
  assert.ok(!work.options().some((d) => d.selected));
  displays.pop();
  work.choose(5);
  assert.equal(work.display(), main);
  assert.equal(work.automatic, false);
  work.choose("auto");
  assert.equal(work.options().length, 0);
  assert.equal(new WorkScreen(screen).display(), main);
});

test("without a choice, the shared screen follows the window in use", () => {
  const main = { id: 5, bounds: { x: 0, y: 0, width: 1000, height: 700 } };
  const other = { id: 8, bounds: { ...main.bounds, x: 1000 } };
  let displays = [main, other];
  const screen = {
    getAllDisplays: () => displays,
    getPrimaryDisplay: () => main,
  };
  const work = new WorkScreen(screen);
  const sources = [source("screen:0:0", "5"), source("screen:1:0", "8")];
  assert.equal(work.automatic, true);
  assert.equal(work.follow(8), true);
  assert.equal(work.follow(8), false, "nothing changed");
  assert.equal(work.display(), other);
  assert.equal(work.source(sources), sources[1]);
  // Settings shows how it works, not which screen it happens to be on.
  assert.equal(work.options().find((d) => d.selected).id, "auto");
  for (const id of [undefined, NaN, 1234, -1])
    assert.equal(work.follow(id), false);
  assert.equal(work.display(), other);
  // Windows can leave out the names. It then has to say which number it is.
  const unnamed = [source("screen:0:0"), source("screen:1:0")];
  assert.equal(
    work.source(unnamed, (display) => (display === other ? 1 : 0)),
    unnamed[1],
  );
  assert.equal(
    work.source(unnamed, () => null),
    null,
  );
  assert.equal(work.source([source("screen:0:0")]), null);
  // The one it followed was unplugged. The next request looks again.
  displays = [main];
  work.removed(8);
  assert.equal(work.display(), main);
  assert.equal(work.options().length, 0);
  // Coming back to automatic forgets the choice, also a missing one.
  displays = [main, other];
  work.choose(8);
  assert.equal(work.automatic, false);
  work.choose("auto");
  assert.equal(work.automatic, true);
  assert.equal(work.display(), main);
});

test("a lone mismatched source is never the chosen display", () => {
  assert.equal(primarySource([source("screen:1:0", "7")], 42), null);
});

test("X11 can match Electron's 32-bit capture ID to one active output", () => {
  // Chromium combines the EDID manufacturer, product hash and XRandR output.
  // The latter can lose a bit or two in Electron's JavaScript Number.
  for (const manufacturer of [0x1234n, 0x4c2dn]) {
    const id = (manufacturer << 40n) | (0x12345678n << 8n) | 0x43n;
    const display = { id: Number(id) };
    const screen = {
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
    };
    const compact = String(BigInt.asUintN(32, id));
    const monitor = source("screen:315:0", compact);
    const work = new WorkScreen(screen, { x11: true });
    assert.equal(work.source([monitor]), monitor);
    assert.equal(new WorkScreen(screen).source([monitor]), null);
    for (const other of [
      source("screen:315:0", String(Number(compact) + 256)),
      source("screen:315:0", "0" + compact),
      source("window:315:0", compact),
      source("screen:315:0", Number(compact)),
      source("screen:315:0", "4294967296"),
    ])
      assert.equal(work.source([other]), null);
    assert.equal(work.source([monitor, monitor]), null);
    screen.getAllDisplays = () => [{ id: 7 }];
    assert.equal(work.source([monitor]), null);
    // With several screens, the number still says which one this is.
    const second = { id: Number(id + (0x55n << 8n)) };
    const other = source(
      "screen:316:0",
      String(BigInt.asUintN(32, id + (0x55n << 8n))),
    );
    screen.getAllDisplays = () => [display, second];
    assert.equal(work.source([monitor]), null, "an incomplete list is unsafe");
    assert.equal(work.source([other, monitor]), monitor);
    assert.equal(work.follow(second.id), true);
    assert.equal(work.source([other, monitor]), other);
    assert.equal(work.source([monitor]), null);
    // Two of the same model from different makers can end the same way.
    const twin = { id: display.id + 2 ** 40 };
    screen.getAllDisplays = () => [display, second, twin];
    assert.equal(work.follow(display.id), true);
    assert.equal(work.source([other, monitor]), null);
    assert.equal(
      work.source([other, monitor, source("screen:317:0", String(twin.id))]),
      null,
      "the source count matches but two displays claim the same short ID",
    );
  }
});

test("X11 tells two screens apart when a rounded ID fits both", () => {
  // From a real computer. The full ID ends in 65. JavaScript can't hold it and
  // rounds it to one that ends in 64, which is the number of the other screen.
  const full = (0x48f4n << 40n) | 65n;
  const main = { id: Number(full) };
  const second = { id: 64 };
  assert.equal(BigInt(main.id) & 0xffffffffn, 64n);
  const mainScreen = source("screen:370:0", "65");
  const secondScreen = source("screen:369:0", "64");
  for (const displays of [
    [main, second],
    [second, main],
  ])
    for (const sources of [
      [mainScreen, secondScreen],
      [secondScreen, mainScreen],
    ]) {
      const work = new WorkScreen(
        {
          // Electron answers with new objects every time.
          getPrimaryDisplay: () => ({ ...main }),
          getAllDisplays: () => displays.map((d) => ({ ...d })),
        },
        { x11: true },
      );
      assert.equal(work.source(sources), mainScreen);
      assert.equal(work.follow(second.id), true);
      assert.equal(work.source(sources), secondScreen);
      // A missing, repeated or strange screen leaves nothing to be sure about.
      for (const others of [
        [secondScreen],
        [secondScreen, secondScreen],
        [secondScreen, { ...secondScreen, id: "screen:371:0" }],
        [secondScreen, source("screen:370:0", "70")],
        [...sources, source("screen:371:0", "70")],
      ])
        for (const id of [main.id, second.id]) {
          work.follow(id);
          assert.equal(work.source(others), null);
        }
    }

  // Both ways of pairing these work, so Opensky can't know which is which.
  const twins = [main, { id: main.id + 2 ** 40 }];
  const unclear = new WorkScreen(
    { getPrimaryDisplay: () => twins[0], getAllDisplays: () => twins },
    { x11: true },
  );
  assert.equal(unclear.source([mainScreen, secondScreen]), null);
  // The same with a third screen that is clear.
  const third = { id: 7 };
  twins.push(third);
  const sources = [mainScreen, secondScreen, source("screen:372:0", "7")];
  assert.equal(unclear.source(sources), null);
  assert.equal(unclear.follow(third.id), true);
  assert.equal(unclear.source(sources), sources[2]);
});

test("a delayed X11 share needs the same displays as the capture fixture", async () => {
  const main = { id: 60, bounds: { x: 0, y: 0, width: 1280, height: 1024 } };
  const { displays, sources } = twoScreens(main);
  let active = displays;
  const work = new WorkScreen(
    { getPrimaryDisplay: () => main, getAllDisplays: () => active },
    { x11: true },
  );
  const open = async (current) => {
    const slow = later();
    const answers = [];
    const share = createShare(async () => work.source(await slow.promise));
    const pending = share.answer((answer) => answers.push(answer));
    active = current;
    slow.resolve(sources);
    await pending;
    return answers;
  };
  assert.deepEqual(await open(displays), [{ video: sources[1] }]);
  work.choose(main.id);
  assert.deepEqual(await open(displays), [{ video: sources[1] }]);
  // Even an exact ID can't reconcile two sources with one active display.
  assert.deepEqual(await open([main]), [null]);
});

test("speaking while the share opens doesn't cancel it, but Stop does", async () => {
  const slow = later();
  const answers = [];
  const share = createShare(() => slow.promise);
  const open = share.answer((value) => answers.push(value));
  slow.resolve("screen");
  await open;
  assert.deepEqual(answers, [{ video: "screen" }]);

  const stopped = later();
  const second = createShare(() => stopped.promise);
  const late = second.answer((value) => answers.push(value));
  second.end();
  stopped.resolve("screen");
  await late;
  assert.deepEqual(answers.slice(1), [null]);
});

test("every request gets exactly one answer, also when something fails", async () => {
  for (const find of [
    async () => null,
    async () => {
      throw Error("no screens");
    },
    () => {
      throw Error("no screens");
    },
  ]) {
    const answers = [];
    await createShare(find).answer((value) => answers.push(value));
    assert.deepEqual(answers, [null]);
  }
  // Electron throws from the callback if the window has gone.
  let calls = 0;
  await createShare(async () => "screen").answer(() => {
    calls++;
    throw Error("window closed");
  });
  assert.equal(calls, 1);
});

test("a large X11 display ID can round across the 32-bit boundary", () => {
  const raw = (0x4c2dn << 40n) | 0xffffffffn;
  const display = { id: Number(raw) };
  const desktop = new WorkScreen(
    {
      getPrimaryDisplay: () => display,
      getAllDisplays: () => [display],
    },
    { x11: true },
  );
  const compact = source("screen:255:0", "4294967295");
  assert.equal(desktop.source([compact]), compact);
  assert.equal(desktop.source([source("screen:255:0", "4294967280")]), null);
});

test("the chosen secondary screen can be identified without DirectX in any source order", (t) => {
  const main = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
  const left = {
    id: 2,
    bounds: { x: -2560, y: -360, width: 2560, height: 1440 },
  };
  const desktop = new WorkScreen({
    getPrimaryDisplay: () => main,
    getAllDisplays: () => [left, main],
  });
  desktop.choose(left.id);
  const first = source("screen:0:0"),
    second = source("screen:2:0");
  devices = [5, 0, 1];
  names = ["main", "inactive", "left"];
  monitor = { rect: [-2560, -360, 0, 1080], name: "left" };
  t.after(() => {
    devices = names = [];
    monitor = null;
  });
  const number = (display) => screenNumber(display.bounds);
  for (const order of [
    [first, second],
    [second, first],
  ])
    assert.equal(desktop.source(order, number), second);
  assert.equal(desktop.source([first], number), null);
  assert.equal(desktop.source([first, second, second], number), null);
  assert.equal(
    desktop.source([source("screen:0:0", "1"), second], number),
    null,
  );
  assert.equal(desktop.source([first, source("screen:2:extra")], number), null);
  // A stale rectangle must never silently select a replacement display.
  monitor.rect = [0, 0, 1920, 1080];
  assert.equal(desktop.source([first, second], number), null);
  monitor.rect = [-2560, -360, 0, 1080];
  devices[2] = 0;
  assert.equal(desktop.source([first, second], number), null);
  devices[2] = 1;
  devices[1] = 1;
  names[1] = "left";
  assert.equal(desktop.source([first, second], number), null);
});
