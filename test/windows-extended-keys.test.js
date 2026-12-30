const { test } = require("node:test");
const assert = require("node:assert/strict");

// Load the Windows driver against a recording user32.dll. Each test file runs
// in its own process, so the platform override stays here.
Object.defineProperty(process, "platform", { value: "win32" });
const sent = [];
const geometry = {
  GetSystemMetrics: (index) => [-2560, -720, 4480, 2160][index - 76],
  ClipCursor: () => 1,
  GetWindowRect: () => 0,
  DwmGetWindowAttribute: () => 1,
  IsWindowVisible: () => 1,
  IsIconic: () => 0,
  GetClassNameW: () => 1,
  GetWindowThreadProcessId: () => 1,
  GetKeyboardLayout: () => "US",
  MapVirtualKeyExW: (key) => codes[key] ?? 0,
  VkKeyScanExW: () => -1,
  GetGUIThreadInfo: () => 0,
  ImmGetDefaultIMEWnd: () => 9n,
  SendMessageTimeoutW: () => 0,
};
const user32 = {
  func: (signature) =>
    /GetCursorPos|MonitorFromRect|GetMonitorInfoW|GetSystemMetrics|ClipCursor|GetWindowRect|DwmGet|IsWindowVisible|IsIconic|GetClassNameW|GetTopWindow|GetWindow\(|GetWindowLongW|GetWindowThreadProcessId|GetKeyboardLayout|MapVirtualKeyExW|VkKeyScanExW|GetGUIThreadInfo|ImmGetDefaultIMEWnd|SendMessageTimeoutW|ShowWindow/.test(
      signature,
    )
      ? (...args) => geometry[signature.match(/\w+(?=\()/)[0]](...args)
      : signature.includes("SendInput")
        ? (count, input) => {
            sent.push(Buffer.from(input));
            return geometry.sent ?? count;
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
const driver = require("../app/native");
const events = () =>
  sent
    .splice(0)
    .map((b) => ({ vk: b.readUInt16LE(8), flags: b.readUInt32LE(12) }));

test("a window can get small without giving the keyboard to the one behind it", () => {
  const asked = [];
  geometry.ShowWindow = (...args) => asked.push(args);
  driver.shrink(5n);
  assert.deepEqual(asked, [[5n, 7]]); // SW_SHOWMINNOACTIVE
});

test("the taskbar and its icons are never a window to go back to, nor one that closed", (t) => {
  let name = "";
  t.mock.method(geometry, "GetClassNameW", (window, out, size) => {
    assert(out.length >= size * 2);
    // Windows cuts off a longer name and leaves room for the end.
    const text = window ? name.slice(0, size - 1) : "";
    out.write(text + "\0", "utf16le");
    return text.length;
  });
  for (const [className, passes] of [
    ["Shell_TrayWnd", true],
    ["Shell_SecondaryTrayWnd", true],
    ["NotifyIconOverflowWindow", true],
    ["TopLevelWindowForOverflowXamlIsland", true],
    ["Notepad", false],
    ["Chrome_WidgetWin_1", false],
    ["Progman", false],
  ]) {
    name = className;
    assert.equal(driver.passing(1n), passes, className);
  }
  assert.equal(driver.passing(null), false);
  for (const [visible, minimized, standing] of [
    [1, 0, true],
    [0, 0, false],
    [1, 1, false],
  ]) {
    t.mock.method(geometry, "IsWindowVisible", () => visible);
    t.mock.method(geometry, "IsIconic", () => minimized);
    assert.equal(driver.standing(1n), standing);
    assert.equal(driver.standing(null), false);
  }
  // Start and Windows Search stay around while nobody can see them.
  t.mock.method(geometry, "IsWindowVisible", () => 1);
  t.mock.method(geometry, "IsIconic", () => 0);
  t.mock.method(geometry, "DwmGetWindowAttribute", (_, kind, out, size) => {
    assert.deepEqual([kind, size], [14, 4]);
    out.writeUInt32LE(2);
    return 0;
  });
  assert.equal(driver.cloaked(1n), true);
  assert.equal(driver.standing(1n), false);
  assert.equal(driver.cloaked(null), false);
});

test("without a window to go back to, it's the one people see on top", (t) => {
  const tool = 0x80,
    noActivate = 0x08000000,
    topmost = 8;
  // From the front to the back.
  const windows = [
    { name: "Shell_TrayWnd", style: topmost },
    { name: "Chrome_WidgetWin_1", pid: process.pid },
    { name: "Overlay", style: topmost | tool },
    { name: "Windows.UI.Core.CoreWindow" },
    { name: "Hidden", visible: 0 },
    { name: "Minimized", minimized: 1 },
    { name: "OtherDesktop", cloaked: 2 },
    { name: "Palette", style: tool },
    { name: "Keyboard", style: noActivate },
    { name: "Notepad" },
    { name: "Explorer" },
    { name: "Progman" },
  ];
  const at = (window) => windows[Number(window) - 1];
  const next = (i) => (windows[i] ? BigInt(i + 1) : null);
  const mock = (name, run) => t.mock.method(geometry, name, run);
  geometry.GetTopWindow =
    geometry.GetWindow =
    geometry.GetWindowLongW =
    geometry.GetWindowThreadProcessId =
      () => 0;
  mock("GetTopWindow", (parent) => (assert.equal(parent, null), next(0)));
  mock("GetWindow", (window, which) => {
    assert.equal(which, 2);
    return next(Number(window));
  });
  mock("GetWindowLongW", (window, index) => {
    assert.equal(index, -20);
    return at(window).style ?? 0;
  });
  mock("GetWindowThreadProcessId", (window, out) => {
    out.writeUInt32LE(at(window).pid ?? 1);
    return 1;
  });
  mock("IsWindowVisible", (window) => at(window).visible ?? 1);
  mock("IsIconic", (window) => at(window).minimized ?? 0);
  mock("DwmGetWindowAttribute", (window, _, out) => {
    out.writeUInt32LE(at(window).cloaked ?? 0);
    return 0;
  });
  mock("GetClassNameW", (window, out) => {
    out.write(at(window).name + "\0", "utf16le");
    return at(window).name.length;
  });
  assert.equal(driver.latest(), 10n);
  // The taskbar and its hidden icons can be in front without the topmost flag.
  for (const name of [
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "NotifyIconOverflowWindow",
    "TopLevelWindowForOverflowXamlIsland",
  ]) {
    windows[0] = { name };
    assert.equal(driver.latest(), 10n, name);
  }
  // No app is left to give the keyboard to.
  windows.splice(9, 2);
  assert.equal(driver.latest(), null);
});

test("Windows input failure hands back control without assuming the app is elevated", (t) => {
  const { trouble } = require("../app/trouble");
  t.after(() => {
    delete geometry.sent;
    sent.length = 0;
  });
  for (const [count, act] of [
    [0, () => driver.press("enter")],
    [1, () => driver.click({ x: 1, y: 1 }, "left", 1)],
  ]) {
    geometry.sent = count;
    assert.throws(act, (error) => {
      const page = trouble(error.message, {
        connection: "chatgpt",
        platform: "win32",
        tr: (text) => text,
      });
      assert.equal(page.title, "Windows blocked this step");
      assert.match(page.text, /Check the result/);
      assert.equal(page.left.act, "dismiss");
      assert.equal(page.right.act, "carry");
      return true;
    });
    assert.equal(sent.splice(0).length, 1);
  }
});

test("a Windows click on a second display needs the borrowed pointer held on the target", (t) => {
  const target = { x: -1280, y: -100 };
  const clips = [];
  let allowed = false;
  t.mock.method(geometry, "ClipCursor", (area) => {
    clips.push(area && [0, 4, 8, 12].map((i) => area.readInt32LE(i)));
    return Number(allowed);
  });
  let actual = { x: 20, y: 40 };
  geometry.GetCursorPos = (point) => {
    point.writeInt32LE(actual.x);
    point.writeInt32LE(actual.y, 4);
    return 1;
  };
  const attempt = () => {
    try {
      driver.pin(target);
      driver.click(target, "left", 1);
    } finally {
      driver.unpin();
    }
  };
  assert.throws(attempt, /target changed/);
  assert.equal(clips.length, 1);
  allowed = true;
  assert.throws(attempt, /target changed/);
  assert.equal(sent.length, 0);
  actual = target;
  attempt();
  assert.deepEqual(clips.slice(-2), [[-1280, -100, -1279, -99], null]);
  assert.equal(sent.length, 1);
  const event = sent.pop();
  assert.equal(
    Math.floor((event.readInt32LE(8) * 4480) / 65536) - 2560,
    target.x,
  );
  assert.equal(
    Math.floor((event.readInt32LE(12) * 2160) / 65536) - 720,
    target.y,
  );
});

test("the monitor and cursor use signed pixel coordinates and reject stale display bounds", () => {
  const estimate = { x: -2561, y: 0, width: 2561, height: 1440 };
  geometry.MonitorFromRect = (rect, fallback) => {
    assert.equal(fallback, 0);
    assert.deepEqual(
      [0, 4, 8, 12].map((i) => rect.readInt32LE(i)),
      [-2561, 0, 0, 1440],
    );
    return 42;
  };
  geometry.GetMonitorInfoW = (id, info) => {
    assert.equal(id, 42);
    assert.equal(info.readUInt32LE(), 40);
    [-2560, 0, 0, 1440].forEach((v, i) => info.writeInt32LE(v, 4 + i * 4));
    return 1;
  };
  geometry.GetCursorPos = (point) => {
    point.writeInt32LE(-17, 0);
    point.writeInt32LE(52, 4);
    return 1;
  };
  assert.deepEqual(driver.cursorPixels(), { x: -17, y: 52 });
  assert.deepEqual(driver.monitorPixels(estimate, 1.5), {
    x: -2560,
    y: 0,
    width: 2560,
    height: 1440,
  });
  geometry.GetMonitorInfoW = (_, info) => {
    info.writeInt32LE(1920, 12);
    info.writeInt32LE(1080, 16);
    return 1;
  };
  assert.throws(() => driver.monitorPixels(estimate, 1.5), /Display changed/);
  geometry.GetMonitorInfoW = () => 0;
  assert.throws(() => driver.monitorPixels(estimate, 1.5), /Display changed/);
  geometry.MonitorFromRect = () => null;
  assert.throws(() => driver.monitorPixels(estimate, 1.5), /Display changed/);
  geometry.GetCursorPos = () => 0;
  assert.throws(() => driver.cursorPixels(), /pointer|target/i);
});

test("a maximized window ends at the edge of its display", (t) => {
  const write = (rect, sides) => {
    sides.forEach((side, i) => rect.writeInt32LE(side, i * 4));
    return 1;
  };
  t.after(() => {
    geometry.GetWindowRect = () => 0;
    geometry.DwmGetWindowAttribute = () => 1;
  });
  // Windows adds an invisible border that reaches the next display.
  geometry.GetWindowRect = (_, rect) => write(rect, [-8, -8, 1928, 1048]);
  geometry.DwmGetWindowAttribute = (_, attribute, rect, size) => {
    assert.deepEqual([attribute, size], [9, 16]);
    write(rect, [0, 0, 1920, 1040]);
    return 0;
  };
  const seen = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(driver.frameOf({}), seen);
  // Without a sensible answer, the outer frame still says which display it is.
  const outer = { x: -8, y: -8, width: 1936, height: 1056 };
  geometry.DwmGetWindowAttribute = () => 0;
  assert.deepEqual(driver.frameOf({}), outer);
  geometry.DwmGetWindowAttribute = () => -2147024809;
  assert.deepEqual(driver.frameOf({}), outer);
  geometry.GetWindowRect = () => 0;
  assert.equal(driver.frameOf({}), null);
});

// What Windows answers for a US keyboard, without the keys that share a code.
const codes = {
  8: 0x0e,
  9: 0x0f,
  13: 0x1c,
  16: 0x2a,
  17: 0x1d,
  33: 0x49,
  37: 0x4b,
  38: 0x48,
  39: 0x4d,
  40: 0x50,
  65: 0x1e,
  75: 0x25,
  91: 0x5b,
};
const take = () =>
  sent.splice(0).map((event) => ({
    key: event.readUInt16LE(8),
    scan: event.readUInt16LE(10),
    flags: event.readUInt32LE(12),
  }));
test("every key event says which key it is, and Unicode keeps its characters", () => {
  for (const [name, key, extended] of [
    ["up", 38, 1],
    ["left", 37, 1],
    ["right", 39, 1],
    ["down", 40, 1],
    ["pageup", 33, 1],
    ["meta", 91, 1],
    ["enter", 13, 0],
    ["tab", 9, 0],
    ["backspace", 8, 0],
    ["k", 75, 0],
  ]) {
    driver.press("shift+" + name);
    const scan = codes[key];
    assert.deepEqual(
      take(),
      [
        { key: 16, scan: 0x2a, flags: 0 },
        { key, scan, flags: extended },
        { key, scan, flags: extended | 2 },
        { key: 16, scan: 0x2a, flags: 2 },
      ],
      name,
    );
    // The character with the same number as this key.
    driver.type(String.fromCharCode(key));
    assert.deepEqual(take(), [
      { key: 0, scan: key, flags: 4 },
      { key: 0, scan: key, flags: 6 },
    ]);
  }
});

test("a key is named by the keyboard of the window in front", (t) => {
  t.mock.method(geometry, "GetWindowThreadProcessId", () => 7);
  t.mock.method(geometry, "GetKeyboardLayout", (thread) =>
    thread === 7 ? "French" : "US",
  );
  // A is where Q is on a US keyboard.
  t.mock.method(geometry, "MapVirtualKeyExW", (key, kind, layout) =>
    kind === 0 && layout === "French" && key === 65 ? 0x10 : codes[key],
  );
  driver.press("ctrl+a");
  assert.deepEqual(
    take().map(({ key, scan }) => [key, scan]),
    [
      [17, 0x1d],
      [65, 0x10],
      [65, 0x10],
      [17, 0x1d],
    ],
  );
});

test("a sign pressed on its own is the one typed, whichever keyboard is in use", (t) => {
  // The key and what to hold with it: 1 is Shift, 2 is Ctrl and 4 is Alt.
  const layouts = {
    US: { "/": 0xbf, "[": 0xdb, "-": 0xbd },
    German: { "/": 0x137, "[": 0x638, "]": 0x639, "=": 0x130, "-": 0xbd },
    French: { "/": 0x1bf, "[": 0x635, "-": 0x36, ".": 0x1be, ",": 0xbc },
    // No [ here. The others need something that isn't Shift, Ctrl or Alt.
    Other: { "/": 0x837, "=": 0x80bb - 0x10000 },
  };
  // In Notepad, the box has a keyboard of its own. Its window still says US.
  const box = 2n;
  let current;
  t.mock.method(geometry, "GetGUIThreadInfo", (thread, out) => {
    out.writeBigUInt64LE(box, 16);
    return 1;
  });
  t.mock.method(geometry, "GetWindowThreadProcessId", (window) =>
    window === box ? 7 : 1,
  );
  t.mock.method(geometry, "GetKeyboardLayout", (thread) =>
    thread === 7 ? current : "US",
  );
  t.mock.method(
    geometry,
    "VkKeyScanExW",
    (character, layout) =>
      layouts[layout][String.fromCharCode(character)] ?? -1,
  );
  t.mock.method(geometry, "MapVirtualKeyExW", (key, kind, layout) =>
    kind === 0 && layout === current ? key ^ 0x55 : 0,
  );
  const [shift, ctrl, alt] = [16, 17, 18];
  for (const [layout, name, ...expected] of [
    ["US", "/", 191],
    ["US", "[", 219],
    ["US", "-", 189],
    ["German", "/", shift, 55],
    ["German", "[", ctrl, alt, 56],
    ["German", "]", ctrl, alt, 57],
    ["German", "=", shift, 48],
    ["German", "-", 189],
    ["French", "/", shift, 191],
    ["French", "[", ctrl, alt, 53],
    ["French", "-", 54],
    ["French", ".", shift, 190],
    ["French", ",", 188],
    // Nothing better is known, so these stay as they were.
    ["Other", "/", 191],
    ["Other", "[", 219],
    ["Other", "=", 187],
    // Apps know a shortcut by its usual key, also where that has another sign.
    ["German", "ctrl+/", ctrl, 191],
    ["German", "shift+/", shift, 191],
    ["French", "ctrl+-", ctrl, 189],
    // Letters, digits and other keys have the same name on every keyboard.
    ["French", "a", 65],
    ["French", "1", 49],
    ["French", "enter", 13],
  ]) {
    current = layout;
    driver.press(name);
    assert.deepEqual(
      take(),
      [
        ...expected.map((key) => ({ key, scan: key ^ 0x55, flags: 0 })),
        ...expected
          .toReversed()
          .map((key) => ({ key, scan: key ^ 0x55, flags: 2 })),
      ],
      `${name} on ${layout}`,
    );
  }
});

test("a line break in typed text reaches a browser, and never presses Return alone", (t) => {
  // A browser drops the character. The box with the keyboard can belong to a
  // browser inside another app's window.
  const front = 1n,
    box = 2n;
  let classes, focused;
  t.mock.method(geometry, "GetClassNameW", (window, out) => {
    const name = window === box ? classes.box : classes.front;
    out.write(name, "utf16le");
    return name.length;
  });
  t.mock.method(geometry, "GetGUIThreadInfo", (thread, out) => {
    assert.equal(thread, 0);
    assert.equal(out.readUInt32LE(0), 72);
    out.writeBigUInt64LE(front, 8);
    out.writeBigUInt64LE(focused ? box : 0n, 16);
    return focused === null ? 0 : 1;
  });
  const shiftReturn = [
    { key: 16, scan: 0x2a, flags: 0 },
    { key: 13, scan: 0x1c, flags: 0 },
    { key: 13, scan: 0x1c, flags: 2 },
    { key: 16, scan: 0x2a, flags: 2 },
  ];
  const character = [
    { key: 0, scan: 10, flags: 4 },
    { key: 0, scan: 10, flags: 6 },
  ];
  for (const [name, inside, focus, expected] of [
    ["Chrome_WidgetWin_1", "Chrome_WidgetWin_1", true, shiftReturn],
    ["MozillaWindowClass", "MozillaWindowClass", true, shiftReturn],
    ["TeamsWebView", "Chrome_WidgetWin_1", true, shiftReturn],
    // Windows doesn't always say which box it is.
    ["Chrome_WidgetWin_1", "", false, shiftReturn],
    ["Chrome_WidgetWin_1", "", null, shiftReturn],
    ["Notepad", "Edit", true, character],
    ["XLMAIN", "EXCEL7", true, character],
    ["Notepad", "", null, character],
  ]) {
    classes = { front: name, box: inside };
    focused = focus;
    driver.type("\n");
    assert.deepEqual(take(), expected, name);
    driver.type("a");
    assert.equal(take().length, 2);
  }
});

test("a Japanese or Taiwanese input method that's on is off for a text, then on again", (t) => {
  // They would take the text for the start of a word, and Enter would only
  // confirm the word.
  let keyboard, on, answers, asked;
  t.mock.method(geometry, "GetKeyboardLayout", () => keyboard);
  t.mock.method(geometry, "ImmGetDefaultIMEWnd", () => (on === null ? 0n : 9n));
  t.mock.method(
    geometry,
    "SendMessageTimeoutW",
    (window, message, what, value, flags, wait, answer) => {
      assert.deepEqual([window, message, flags], [9n, 0x283, 2]);
      assert(wait > 0 && wait <= 100);
      asked.push(what === 5 ? "on?" : value ? "on" : "off");
      if (!answers) return 0;
      if (what === 5) answer.writeUInt32LE(on ? 1 : 0);
      else on = !!value;
      return 1;
    },
  );
  const japanese = 0x04110411;
  for (const [name, layout, state, answering, expected] of [
    ["on", japanese, true, true, ["on?", "off", "on"]],
    ["on, 64-bit", 0xffffffffe0010411n, true, true, ["on?", "off", "on"]],
    ["Taiwan", 0x04040404, true, true, ["on?", "off", "on"]],
    ["off", japanese, false, true, ["on?"]],
    ["none", japanese, null, true, []],
    ["an app that hangs", japanese, true, false, ["on?"]],
    ["Chinese", 0x08040804, true, true, []],
    ["Hong Kong", 0x0c040c04, true, true, []],
    ["Korean", 0x04120412, true, true, []],
    ["English", 0x04090409, true, true, []],
  ]) {
    [keyboard, on, answers, asked] = [layout, state, answering, []];
    const restore = driver.literal();
    if (expected.length === 3) assert.equal(on, false, name);
    restore?.();
    assert.deepEqual(asked, expected, name);
    assert.equal(on, state, name);
  }
});

test("a failed key release still lets every modifier up once", (t) => {
  const keys = [];
  t.mock.method(driver, "key", (code, down) => {
    keys.push([code, down]);
    if (!down && code !== 17) throw Error("Cannot release " + code);
  });
  assert.throws(() => driver.press("ctrl+shift+a"), /Cannot release 65/);
  assert.deepEqual(keys, [
    [17, true],
    [16, true],
    [65, true],
    [65, false],
    [16, false],
    [17, false],
  ]);
});

test("Windows marks navigation keys as extended so Shift survives Num Lock", () => {
  driver.press("shift+home");
  assert.deepEqual(events(), [
    { vk: 16, flags: 0 },
    { vk: 36, flags: 1 },
    { vk: 36, flags: 3 },
    { vk: 16, flags: 2 },
  ]);
  driver.press("ctrl+shift+left");
  assert.deepEqual(events(), [
    { vk: 17, flags: 0 },
    { vk: 16, flags: 0 },
    { vk: 37, flags: 1 },
    { vk: 37, flags: 3 },
    { vk: 16, flags: 2 },
    { vk: 17, flags: 2 },
  ]);
  const navigation = {
    pageup: 33,
    pagedown: 34,
    end: 35,
    home: 36,
    left: 37,
    up: 38,
    right: 39,
    down: 40,
    delete: 46,
  };
  for (const [name, vk] of Object.entries(navigation)) {
    driver.press(name);
    assert.deepEqual(events(), [
      { vk, flags: 1 },
      { vk, flags: 3 },
    ]);
  }
  // Main keyboard keys and typed text keep their existing flags.
  for (const [name, vk] of [
    ["enter", 13],
    ["a", 65],
  ]) {
    driver.press(name);
    assert.deepEqual(events(), [
      { vk, flags: 0 },
      { vk, flags: 2 },
    ]);
  }
  driver.type("!%&'(");
  for (const { vk, flags } of events())
    assert.ok(vk === 0 && (flags === 4 || flags === 6));
});
