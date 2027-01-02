const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

// Load the Windows driver against stand-ins for three Windows libraries. Each
// test file runs in its own process, so the platform override stays here.
Object.defineProperty(process, "platform", { value: "win32" });
const normal = 0x2000,
  administrator = 0x3000;
// Windows by handle: the program each belongs to, and what that may do.
const owners = { 11: 501, 12: 502, 13: 503, 14: 504 };
const levels = {
  [process.pid]: normal,
  501: normal,
  502: administrator,
  // On-screen keyboards and screen readers have a little more than normal.
  503: normal + 0x10,
};
let front, below, moves, sent, wheels, asked, swapped;
const open = new Set();
beforeEach(() => {
  front = 11;
  below = 11;
  moves = 1;
  sent = [];
  wheels = [];
  asked = [];
  swapped = 0;
  open.clear();
});
const calls = {
  GetForegroundWindow: () => front,
  WindowFromPoint(point) {
    asked.push(point);
    return below;
  },
  GetWindowThreadProcessId(window, out) {
    out?.writeUInt32LE(owners[window] ?? 0);
    return owners[window] ? 1 : 0;
  },
  GetSystemMetrics: (index) =>
    index === 23 ? swapped : [-2560, -720, 4480, 2160][index - 76],
  SetCursorPos: () => moves,
  GetCursorPos(out) {
    out.writeInt32LE(-40, 0);
    out.writeInt32LE(70, 4);
    return 1;
  },
  // Windows says that all of it arrived, even where it drops everything.
  SendInput(count, input) {
    sent.push(Buffer.from(input));
    return count;
  },
  mouse_event: (...event) => wheels.push(event),
  OpenProcess(access, inherit, pid) {
    assert.equal(access, 0x1000);
    if (pid === 504) return null;
    open.add("p" + pid);
    return "p" + pid;
  },
  OpenProcessToken(program, access, out) {
    assert.equal(access, 8);
    out[0] = "t" + program.slice(1);
    open.add(out[0]);
    return 1;
  },
  GetTokenInformation(token, kind, out, size, length) {
    assert.equal(kind, 25);
    out.writeUInt32LE(levels[token.slice(1)], 24);
    length.writeUInt32LE(28);
    return 1;
  },
  CloseHandle: (handle) => open.delete(handle),
  GetKeyboardLayout: () => 1,
  MapVirtualKeyExW: () => 30,
  GetAsyncKeyState: () => 0,
  GetClassNameW: () => 0,
  GetGUIThreadInfo: () => 0,
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: {
    load: () => ({
      func(signature) {
        const name = signature.match(/\w+(?=\()/)[0];
        return (...args) => calls[name]?.(...args);
      },
    }),
  },
};
const driver = require("../app/native");
const spot = { x: 100, y: 200 };
const click = () => driver.click(spot, "left", 1);
const blocked = { message: "Windows blocked input to this window." };

test("an app with the same rights gets every kind of input", () => {
  click();
  driver.type("a");
  driver.press("ctrl+a");
  driver.scroll(120);
  assert.equal(sent.length, 1 + 2 + 4);
  assert.equal(wheels.length, 1);
  assert.equal(open.size, 0, "nothing stays open");
});

test("a click checks the app now using a recycled process ID", (t) => {
  const reads = t.mock.method(calls, "GetTokenInformation");
  const pid = 505;
  const start = (window, level) => {
    front = below = window;
    owners[window] = pid;
    levels[pid] = level;
    t.after(() => delete owners[window]);
  };
  t.after(() => delete levels[pid]);

  start(15, administrator);
  assert.throws(click, blocked);
  assert.equal(sent.length, 0);

  // The administrator app closes. A regular app gets its process ID.
  start(16, normal);
  click();
  assert.equal(sent.length, 1);

  // Reuse in the other direction must still stop the click.
  start(17, administrator);
  assert.throws(click, blocked);
  assert.equal(sent.length, 1);
  assert.equal(reads.mock.callCount(), 3, "one lookup per click");
  assert.equal(open.size, 0, "nothing stays open");
});

test("nothing is sent while an app that runs as administrator is in front", () => {
  for (const window of [12, 13]) {
    front = window;
    for (const act of [
      click,
      () => driver.type("a"),
      () => driver.press("ctrl+a"),
      () => driver.press("enter"),
      () => driver.scroll(120),
    ])
      assert.throws(act, blocked);
  }
  assert.deepEqual([sent, wheels], [[], []]);
  assert.equal(open.size, 0, "nothing stays open");
});

test("a click or scroll over such an app isn’t sent either, but typing is", () => {
  below = 12;
  assert.throws(click, blocked);
  assert.throws(() => driver.scroll(120), blocked);
  assert.deepEqual([sent, wheels], [[], []]);
  // Both places, also left of and above the main display.
  assert.deepEqual(
    asked.map((p) => [Number(BigInt.asIntN(32, p)), Number(p >> 32n)]),
    [
      [100, 200],
      [-40, 70],
    ],
  );
  driver.type("a");
  assert.equal(sent.length, 2);
});

test("keys that are down come up again when such an app comes to the front", () => {
  calls.SendInput = ((send) => (count, input) => {
    // Ctrl + Shift + Esc opens Task Manager, which can run as administrator.
    if (input.readUInt16LE(8) === 27) front = 12;
    return send(count, input);
  })(calls.SendInput);
  driver.press("ctrl+shift+escape");
  const events = sent.map((b) => [b.readUInt16LE(8), b.readUInt32LE(12) & 2]);
  assert.deepEqual(
    events.map(([, up]) => up),
    [0, 0, 0, 2, 2, 2],
  );
  assert.throws(() => driver.type("a"), blocked);
});

test("a pointer that Windows won’t move is explained the same way", () => {
  moves = 0;
  assert.throws(() => driver.move(spot), blocked);
  const { trouble } = require("../app/trouble");
  const page = trouble(blocked.message, {
    connection: "custom",
    platform: "win32",
    tr: (text) => text,
  });
  assert.equal(page.title, "Windows blocked this step");
});

test("an app whose rights Windows keeps to itself is used as before", () => {
  front = below = 14;
  click();
  driver.type("a");
  assert.equal(sent.length, 3);
});

// Somebody who uses the mouse with the left hand can swap its buttons. Windows
// then swaps what a program sends too.
test("a click stays a click when the mouse buttons are swapped", () => {
  const flags = (button, count) => {
    sent = [];
    driver.click(spot, button, count);
    const [events] = sent;
    return Array.from({ length: events.length / 40 }, (_, i) =>
      events.readUInt32LE(i * 40 + 20),
    ).slice(1);
  };
  const left = [2, 4],
    right = [8, 16];
  assert.deepEqual(flags("left", 1), left);
  assert.deepEqual(flags("right", 1), right);
  // Somebody can change it at any time.
  swapped = 1;
  assert.deepEqual(flags("left", 1), right);
  assert.deepEqual(flags("left", 2), [...right, ...right]);
  assert.deepEqual(flags("right", 1), left);
});

test("a partial Windows click sends only the missing button release", (t) => {
  const send = t.mock.method(calls, "SendInput");
  // Each click starts with a move, followed by one or two down/up pairs.
  for (const [button, count, swap, accepted, release] of [
    ["left", 1, 0, 0],
    ["left", 1, 0, 1],
    ["left", 1, 0, 2, 4],
    ["right", 1, 0, 2, 16],
    ["right", 1, 1, 2, 4],
    ["left", 2, 1, 2, 16],
    ["left", 2, 0, 3],
    ["left", 2, 0, 4, 4],
  ]) {
    swapped = swap;
    send.mock.resetCalls();
    send.mock.mockImplementationOnce(() => accepted);
    assert.throws(() => driver.click(spot, button, count), blocked);
    assert.equal(send.mock.callCount(), release ? 2 : 1);
    if (release) {
      const up = Buffer.alloc(40);
      up.writeUInt32LE(release, 20);
      assert.deepEqual(send.mock.calls[1].arguments, [1, up, 40]);
    }
  }
});

test("a failed mouse release preserves the blocked warning without retrying", (t) => {
  const send = t.mock.method(calls, "SendInput");
  for (const fail of [
    () => 0,
    () => {
      throw Error("release failed");
    },
  ]) {
    send.mock.resetCalls();
    send.mock.mockImplementation(fail);
    send.mock.mockImplementationOnce(() => 2);
    assert.throws(click, blocked);
    assert.equal(send.mock.callCount(), 2);
  }
});

test("both halves of Opensky's own double click count as one press", (t) => {
  // Windows says once that a button went down since the last look.
  let presses = [];
  t.after(() => (calls.GetAsyncKeyState = () => 0));
  calls.GetAsyncKeyState = (key) => {
    const at = presses.indexOf(key);
    if (at >= 0) presses.splice(at, 1);
    return +(at >= 0);
  };
  let expected = driver.clicks();
  for (const [swap, key] of [
    [0, 1],
    [1, 2],
  ]) {
    swapped = swap;
    presses = [key, key];
    driver.click({ x: 1, y: 1 }, "left", 2);
    assert.equal(driver.clicks(), ++expected);
    // The next one is the person's.
    presses = [key];
    assert.equal(driver.clicks(), ++expected);
  }
  // After a single click, every other press is.
  presses = [2, 2];
  driver.click({ x: 1, y: 1 }, "left", 1);
  assert.equal(driver.clicks(), ++expected);
  assert.equal(driver.clicks(), ++expected);
});

test("the verified Windows Calculator used last can be reused", async (t) => {
  const family = "Microsoft.WindowsCalculator_8wekyb3d8bbwe";
  const before = { ...calls };
  t.after(() => {
    for (const name of Object.keys(calls)) delete calls[name];
    Object.assign(calls, before);
    delete owners[15];
    delete owners[16];
    delete levels[505];
    delete levels[506];
  });
  // 11 and 12 are other apps. 15 is a Store app’s frame, which belongs to a
  // program of Windows. The app itself is 16, inside it.
  owners[15] = 505;
  owners[16] = 506;
  levels[505] = levels[506] = normal;
  for (const [outcome, calculators, result, brought] of [
    ["in front", ["p501"], 11, []],
    ["behind another app", ["p506"], 15, [15]],
    ["two open", ["p501", "p506"], 11, []],
    ["none open", [], null, []],
    ["another Store app in the frame", ["p505"], null, []],
    ["brought forward a moment later", ["p506"], 15, [15]],
    ["refused by Windows", ["p506"], null, [15]],
    ["stopped while it comes forward", ["p506"], /aborted/, [15]],
    ["another app came forward", ["p506"], /target changed/, []],
    ["another app took its place", ["p506"], /target changed/, []],
    ["something else came forward", ["p506"], /target changed/, [15]],
    ["an administrator app", ["p502"], /blocked input/, []],
    ["cancelled", ["p506"], /aborted/, []],
  ]) {
    const windows = [11, 12, 15];
    const selected = [];
    const controller = new AbortController();
    front = 11;
    let seen = 0;
    Object.assign(calls, {
      GetTopWindow: () => windows[0],
      GetWindow: (window) => windows[windows.indexOf(window) + 1],
      IsWindowVisible: () => true,
      IsIconic: () => false,
      GetWindowLongW: () => 0,
      DwmGetWindowAttribute: () => 0,
      GetClassNameW: (window, out) =>
        window === 15 ? out.write("ApplicationFrameWindow", "utf16le") / 2 : 0,
      FindWindowExW(window, after, name) {
        assert.equal(window, 15);
        assert.equal(name, "Windows.UI.Core.CoreWindow");
        return 16;
      },
      GetPackageFamilyName(handle, size, data) {
        if (outcome === "another app came forward") front = 12;
        if (!calculators.includes(handle)) return 15700;
        if (outcome === "another app took its place" && seen++) return 15700;
        size[0] = family.length + 1;
        data.write(family, "utf16le");
        return 0;
      },
      SetForegroundWindow(window) {
        selected.push(window);
        if (outcome === "refused by Windows") return 0;
        if (outcome === "stopped while it comes forward") {
          front = null;
          controller.abort();
          return 1;
        }
        if (outcome === "brought forward a moment later") {
          front = null;
          setTimeout(() => (front = window), 50);
          return 1;
        }
        front = outcome === "something else came forward" ? 12 : window;
        return 1;
      },
    });
    if (outcome === "cancelled") controller.abort();
    const run = () => driver.reuseCalculator(controller.signal);
    if (result instanceof RegExp) await assert.rejects(run, result, outcome);
    else assert.equal(await run(), result, outcome);
    assert.deepEqual(selected, brought, outcome);
    // The only input is an empty event, right before the window comes forward.
    assert.deepEqual(
      sent,
      brought.map(() => Buffer.alloc(40)),
      outcome,
    );
    sent = [];
    assert.equal(open.size, 0);
  }
});
test("only an ordinary text box says where its caret is", () => {
  let name = "RichEditD2DPT",
    answers = 1,
    place = 0x50005;
  let style = 0x50200000;
  const { GetClassNameW, GetGUIThreadInfo } = calls;
  Object.assign(calls, {
    GetGUIThreadInfo(thread, state) {
      state.writeBigUInt64LE(11n, 16);
      return 1;
    },
    GetClassNameW: (window, out) => out.write(name, "utf16le") / 2,
    GetWindowLongW: (window, what) => what === -16 && style,
    SendMessageTimeoutW(window, message, first, second, flags, ms, out) {
      // It asks for the caret only, never for the text.
      assert.deepEqual([window, message, first, second], [11n, 0xb0, 0, 0]);
      assert(ms <= 50);
      out.writeUInt32LE(place);
      return answers;
    },
  });
  try {
    for (name of ["Edit", "RichEditD2DPT", "WindowsForms10.EDIT.app.0.1"])
      assert.equal(driver.caret(), 0x50005, name);
    answers = 0;
    assert.equal(driver.caret(), null);
    answers = 1;
    // Windows doesn't say it this far into a text.
    place = 0xffffffff;
    assert.equal(driver.caret(), undefined);
    place = 1;
    for (style of [0x50000800, 0x50002000])
      assert.equal(driver.caret(), undefined);
    style = 0x50000000;
    assert.equal(driver.caret(), 1);
    for (name of ["Chrome_WidgetWin_1", "Notepad", "Editor", "Credit"])
      assert.equal(driver.caret(), undefined, name);
  } finally {
    Object.assign(calls, { GetClassNameW, GetGUIThreadInfo });
    delete calls.SendMessageTimeoutW;
    delete calls.GetWindowLongW;
  }
  assert.deepEqual(sent, []);
});

test("the next program may come forward without any key or click", () => {
  const permitted = [];
  calls.AllowSetForegroundWindow = (program) => {
    // Windows only listens to the program that the last input came from.
    assert.equal(sent.length, 1);
    permitted.push(program);
    return 1;
  };
  try {
    driver.letForward();
  } finally {
    delete calls.AllowSetForegroundWindow;
  }
  // An empty mouse event neither moves nor presses anything.
  assert.deepEqual(sent, [Buffer.alloc(40)]);
  assert.deepEqual(permitted, [0xffffffff]);
  // An app with more rights in front drops it. Opening still goes on.
  front = 12;
  assert.doesNotThrow(() => driver.letForward());
});
