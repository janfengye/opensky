// Bind once. No shell or helper process on the input path.
const { setTimeout: pause } = require("node:timers/promises");
const ffi = require("koffi");
const {
  windowsKeys,
  windowsKeyboard,
  windowsTyping,
  windowsClick,
  countPresses,
  countStrokes,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("./input-guard");
const { normalizeShortcut } = require("./commands");
const { macKeys } = require("./mac-keys");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("SkyPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  // The first distance has a place of its own. Apple silicon reads it from
  // somewhere else than the optional ones after it.
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, int32_t, ...)",
  );
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  const held = lib.func("bool CGEventSourceButtonState(int, uint32_t)");
  const counter = lib.func(
    "uint32_t CGEventSourceCounterForEventType(int, uint32_t)",
  );
  const emit = (e, place = 0) => {
    post(place, e);
    release(e);
  };
  return {
    typing: () => idle(1, 10) < 0.032,
    pressing: () => [0, 1, 2].some((button) => held(1, button)),
    // How often a mouse button has gone down. Only the difference means something.
    clicks: () => [1, 3, 25].reduce((sum, type) => sum + counter(1, type), 0),
    // The same for keys. What Opensky types isn't in here.
    strokes: () => counter(1, 10),
    // Whether only the desktop, the Dock or the menu bar is there.
    bare: (p) => require("./controls/window-mac").bareAt(p),
    move: (p) => emit(mouse(null, 5, p, 0)),
    click(p, button, count) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2]) {
          const e = mouse(null, type, p, +right);
          field(e, 1, i);
          emit(e);
        }
    },
    scroll: (dy) => emit(wheel(null, 0, 1, -dy)),
    // Where the last key of a shortcut is on this Mac's keyboard, and whether a
    // digit needs Shift there.
    ...macKeys(ffi),
    key(code, down, mask) {
      const e = keyboard(null, code, down);
      flags(e, mask);
      emit(e);
    },
    // Takes the key events that macText prepares. They enter after the hardware
    // (1), or `typing` above would take them for the person's own keys.
    type(events) {
      for (const text of events) {
        for (const down of [true, false]) {
          const e = keyboard(null, 0, down);
          flags(e, 0);
          unicode(e, text.length, Buffer.from(text, "utf16le"));
          emit(e, 1);
        }
      }
    },
  };
}
const blocked = "Windows blocked input to this window.";
function windows() {
  const lib = ffi.load("user32.dll");
  const move = lib.func("int SetCursorPos(int, int)");
  const getCursor = lib.func("int GetCursorPos(void *)");
  const monitor = lib.func("void *MonitorFromRect(const void *, uint32_t)");
  const info = lib.func("int GetMonitorInfoW(void *, void *)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const focus = lib.func("int SetForegroundWindow(void *)");
  const permit = lib.func("int AllowSetForegroundWindow(uint32_t)");
  const highest = lib.func("void *GetTopWindow(void *)");
  const below = lib.func("void *GetWindow(void *, uint32_t)");
  const long = lib.func("int32_t GetWindowLongW(void *, int)");
  const owner = lib.func("uint32_t GetWindowThreadProcessId(void *, void *)");
  const keyboardWindow = lib.func("int GetGUIThreadInfo(uint32_t, void *)");
  const layout = lib.func("void *GetKeyboardLayout(uint32_t)");
  // The same as a number, whose lowest part is the language.
  const language = lib.func("uintptr_t GetKeyboardLayout(uint32_t)");
  const scanCode = lib.func(
    "uint32_t MapVirtualKeyExW(uint32_t, uint32_t, void *)",
  );
  const keyFor = lib.func("int16_t VkKeyScanExW(uint16_t, void *)");
  const visible = lib.func("int IsWindowVisible(void *)");
  const minimized = lib.func("int IsIconic(void *)");
  const show = lib.func("int ShowWindow(void *, int)");
  const classOf = lib.func("int GetClassNameW(void *, void *, int)");
  const keyboard = windowsKeyboard(lib.func("int16_t GetAsyncKeyState(int)"));
  const held = countPresses(keyboard);
  const strokes = countStrokes(held);
  const metric = lib.func("int GetSystemMetrics(int)");
  // POINT is passed by value, as one number.
  const under = lib.func("void *WindowFromPoint(int64_t)");
  const ancestor = lib.func("void *GetAncestor(void *, uint32_t)");
  const system = ffi.load("kernel32.dll");
  const opened = system.func("void *OpenProcess(uint32_t, int, uint32_t)");
  const close = system.func("int CloseHandle(void *)");
  const security = ffi.load("advapi32.dll");
  const tokenOf = security.func(
    "int OpenProcessToken(void *, uint32_t, _Out_ void **)",
  );
  const tokenInfo = security.func(
    "int GetTokenInformation(void *, int, void *, uint32_t, void *)",
  );
  // How much Windows allows a program (its integrity level), or null.
  const rights = (pid) => {
    const program = opened(0x1000 /* QUERY_LIMITED_INFORMATION */, 0, pid);
    if (!program) return null;
    const token = [null];
    try {
      if (!tokenOf(program, 8 /* QUERY */, token)) return null;
      const label = Buffer.alloc(96),
        size = Buffer.alloc(4);
      if (!tokenInfo(token[0], 25 /* IntegrityLevel */, label, 96, size))
        return null;
      // The level is the last number of the answer.
      const end = size.readUInt32LE();
      return end >= 12 && end <= 96 ? label.readUInt32LE(end - 4) : null;
    } finally {
      if (token[0]) close(token[0]);
      close(program);
    }
  };
  const windowAt = ({ x, y }) =>
    under(
      BigInt.asIntN(64, (BigInt(y) << 32n) | BigInt.asUintN(32, BigInt(x))),
    );
  const own = rights(process.pid);
  // Windows drops input for an app with more rights, such as one that runs as
  // administrator, and still reports it as sent. While that app is in front,
  // this goes for every other window too.
  const mayUse = (...windows) => {
    // The foreground and target can belong to the same app. Check it once
    // here, but Windows can reuse its process ID before the next input.
    let checked;
    for (const window of windows) {
      const id = Buffer.alloc(4);
      if (own == null || !window || !owner(window, id)) continue;
      const pid = id.readUInt32LE();
      if (pid === checked) continue;
      if (rights(pid) > own) throw Error(blocked);
      checked = pid;
    }
  };
  const clip = lib.func("int ClipCursor(const void *)");
  const outer = lib.func("int GetWindowRect(void *, void *)");
  const attribute = ffi
    .load("dwmapi.dll")
    .func("int DwmGetWindowAttribute(void *, uint32_t, void *, uint32_t)");
  // Start and Search never close. Windows only stops drawing them.
  const cloaked = (window) => {
    const value = Buffer.alloc(4);
    return (
      !!window &&
      !attribute(window, 14 /* CLOAKED */, value, 4) &&
      value.readUInt32LE() > 0
    );
  };
  // Somebody can still go back to this window.
  const standing = (window) =>
    !!window && !!visible(window) && !minimized(window) && !cloaked(window);
  let pinned = false;
  const affinity = lib.func(
    "int GetWindowDisplayAffinity(void *, _Out_ uint32_t *)",
  );
  const place = lib.func(
    "int SetWindowPos(void *, void *, int, int, int, int, uint32_t)",
  );
  const device = lib.func(
    "int EnumDisplayDevicesW(const void *, uint32_t, void *, uint32_t)",
  );
  const className = (window) => {
    const name = Buffer.alloc(128);
    return name.toString("utf16le", 0, classOf(window, name, 64) * 2);
  };
  // The taskbar can have the keyboard while it moves between apps. Hidden
  // icons open in a separate window that belongs to the taskbar too.
  const taskbar = (name) =>
    /^(?:Shell_(?:Secondary)?TrayWnd|NotifyIconOverflowWindow|TopLevelWindowForOverflowXamlIsland)$/.test(
      name,
    );
  const rectangle = (buffer, at = 0) => {
    const [left, top, right, bottom] = [0, 4, 8, 12].map((n) =>
      buffer.readInt32LE(at + n),
    );
    return { x: left, y: top, width: right - left, height: bottom - top };
  };
  function monitorInfo({ x, y, width, height }, extended = false) {
    const rect = Buffer.alloc(16);
    [x, y, x + width, y + height].forEach((n, i) =>
      rect.writeInt32LE(n, 4 * i),
    );
    const handle = monitor(rect, 0); // No nearest-monitor fallback.
    const data = Buffer.alloc(extended ? 104 : 40); // MONITORINFOEXW or MONITORINFO
    data.writeUInt32LE(data.length);
    if (handle && info(handle, data)) return data;
  }
  // The box with the keyboard, if the app has a window for it.
  const focused = () => {
    const state = Buffer.alloc(72); // GUITHREADINFO
    state.writeUInt32LE(state.length);
    return keyboardWindow(0, state) && state.readBigUInt64LE(16);
  };
  // Is it a web page that gets the text? It can be inside another app's window.
  const inBrowser = () =>
    /^(?:Chrome_|Mozilla)/.test(className(focused() || active()));
  const inputMethod = ffi
    .load("imm32.dll")
    .func("void *ImmGetDefaultIMEWnd(void *)");
  const message = lib.func(
    "intptr_t SendMessageTimeoutW(void *, uint32_t, uintptr_t, intptr_t, uint32_t, uint32_t, void *)",
  );
  // Page Up through the arrows and Delete share scan codes with the keypad.
  // Without the extended flag, Num Lock makes Windows release Shift around them.
  // The Windows key has only an extended code.
  const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 46, 91]);
  // The keyboard of the box that gets the key. In Notepad, its window can still
  // have another one.
  const typedOn = () => layout(owner(focused() || active(), null));
  // Web apps, games and remote desktops tell keys apart by their scan code. It
  // depends on the keyboard.
  const scan = (code) => scanCode(code, 0, typedOn()) & 0xff;
  function key(code, down, unicode = false) {
    // A key that is down has to come up again, whatever is in front by then.
    if (down) mayUse(active());
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1);
    b.writeUInt16LE(unicode ? 0 : code, 8);
    b.writeUInt16LE(unicode ? code : scan(code), 10);
    b.writeUInt32LE(
      (unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2),
      12,
    );
    if (!send(1, b, 40)) throw Error(blocked);
  }
  // Windows lets a program bring a window forward if the last input came
  // from it. An empty mouse event neither moves nor presses anything.
  const claim = () => send(1, Buffer.alloc(40), 40);
  // Window titles are untrusted. Only the installed Calculator package
  // counts, never a window named Calculator or a similarly named program.
  let family, inside;
  function calculator(window) {
    if (!standing(window) || long(window, -20) & (0x80 | 0x08000000)) return;
    // Windows puts a Store app into a frame that belongs to another program.
    const frame = className(window) === "ApplicationFrameWindow";
    inside ??= lib.func(
      "void *FindWindowExW(void *, void *, const char16_t *, void *)",
    );
    const app = frame
      ? inside(window, null, "Windows.UI.Core.CoreWindow", null)
      : window;
    const id = Buffer.alloc(4);
    if (!app || !owner(app, id)) return;
    const pid = id.readUInt32LE();
    if (!pid || pid === process.pid) return;
    const program = opened(0x1000, 0, pid);
    if (!program) return;
    try {
      family ??= system.func(
        "int GetPackageFamilyName(void *, _Inout_ uint32_t *, void *)",
      );
      const length = [128];
      const data = Buffer.alloc(256);
      if (
        family(program, length, data) === 0 &&
        data.toString("utf16le", 0, (length[0] - 1) * 2) ===
          "Microsoft.WindowsCalculator_8wekyb3d8bbwe"
      )
        return pid;
    } finally {
      close(program);
    }
  }
  return {
    active,
    focus,
    // Right after a click or a key in another window, Windows keeps a program
    // that Opensky starts behind it. The next one may come forward, until the
    // person clicks or types again.
    letForward() {
      claim();
      permit(0xffffffff /* any program */);
    },
    async reuseCalculator(signal) {
      const changed = "Paused · The target changed. Ask again.";
      signal.throwIfAborted();
      const start = active();
      // With several open, the one on top is the one used last. Bound the walk
      // even while another app rearranges its windows.
      let candidate = highest(null),
        pid;
      for (let i = 0; candidate && i < 1000; i++) {
        pid = calculator(candidate);
        if (pid) break;
        candidate = below(candidate, 2);
      }
      signal.throwIfAborted();
      if (active() !== start) throw Error(changed);
      if (!pid) return null;
      mayUse(start, candidate);
      signal.throwIfAborted();
      if (calculator(candidate) !== pid || active() !== start)
        throw Error(changed);
      if (start !== candidate) {
        claim();
        focus(candidate);
        // It can take Windows a moment.
        for (let i = 0; i < 15 && active() !== candidate; i++)
          await pause(20, undefined, { signal });
        // It can still refuse. Then open one as usual.
        if (active() === start) return null;
      }
      if (active() !== candidate || calculator(candidate) !== pid)
        throw Error(changed);
      return candidate;
    },
    passing: (window) => taskbar(className(window)),
    // Whether only the desktop or the taskbar is there.
    bare(p) {
      const window = windowAt(p);
      return (
        !window ||
        /^(?:Progman|WorkerW|Shell_(?:Secondary)?TrayWnd)$/.test(
          className(ancestor(window, 2 /* ROOT */)),
        )
      );
    },
    standing,
    cloaked,
    // Minimizes a window without giving the keyboard to the one behind it.
    shrink: (window) => show(window, 7 /* SHOWMINNOACTIVE */),
    // The app window people see on top, which is the one they used last. Null
    // without one. The taskbar, Start and floating tools don't count.
    latest() {
      let window = highest(null);
      for (let i = 0; window && i < 1000; i++, window = below(window, 2)) {
        if (!standing(window)) continue;
        // Topmost, tool window, or one that never takes the keyboard.
        if (long(window, -20) & (8 | 0x80 | 0x08000000)) continue;
        const name = className(window);
        if (
          taskbar(name) ||
          /^(?:Progman|WorkerW|Windows\.UI\.Core\.CoreWindow)$/.test(name)
        )
          continue;
        const pid = Buffer.alloc(4);
        owner(window, pid);
        if (pid.readUInt32LE() !== process.pid) return window;
      }
      return null;
    },
    // The empty desktop. It covers every display.
    desktop: (window) =>
      !!window && /^(?:Progman|WorkerW)$/.test(className(window)),
    // Where a window is, in pixels. Null for the taskbar and the desktop, which
    // say nothing about the display somebody is using.
    frameOf(window) {
      if (
        !window ||
        /^(?:Progman|WorkerW|Shell_(?:Secondary)?TrayWnd)$/.test(
          className(window),
        )
      )
        return null;
      // The border you grab to resize is invisible, and it reaches onto the
      // next display when a window is maximized. Prefer the visible frame.
      for (const read of [
        (rect) => attribute(window, 9 /* EXTENDED_FRAME_BOUNDS */, rect, 16),
        (rect) => !outer(window, rect),
      ]) {
        const rect = Buffer.alloc(16);
        if (read(rect)) continue;
        const frame = rectangle(rect);
        if (frame.width > 0 && frame.height > 0) return frame;
      }
      return null;
    },
    typing: () => windowsTyping(held),
    beginInput: keyboard.begin,
    keyStuck: keyboard.stuck,
    pressing: () => [1, 2, 4].some((button) => held(button) < 0),
    clicks: () => held.clicks(),
    strokes,
    enterHeld: () => held(13) < 0,
    heldKeys: () => [...windowsKeys(held)],
    cursorPixels() {
      const p = Buffer.alloc(8);
      if (!getCursor(p)) throw Error("Paused · The target changed. Ask again.");
      return { x: p.readInt32LE(0), y: p.readInt32LE(4) };
    },
    // Electron rounds the size to whole DIPs. Use that estimate only to
    // identify the monitor, never to calculate an input coordinate.
    monitorPixels(estimate, scale = 1) {
      const data = monitorInfo(estimate);
      if (data) {
        const actual = rectangle(data, 4);
        if (
          actual.width > 0 &&
          actual.height > 0 &&
          Object.keys(actual).every(
            (k) => Math.abs(actual[k] - estimate[k]) <= Math.ceil(scale),
          )
        )
          return actual;
      }
      throw Error("Display changed. Ask again.");
    },
    // The number Windows gives the main display, or null if that's unclear.
    // Chromium numbers the screens it captures in the same order.
    primaryScreen() {
      const main = [];
      for (let i = 0; i < 64; i++) {
        const info = Buffer.alloc(840); // DISPLAY_DEVICEW
        info.writeUInt32LE(info.length);
        if (!device(null, i, info, 0)) break;
        // Switched on (1) and main (4).
        if ((info.readUInt32LE(324) & 5) === 5) main.push(i);
      }
      return main.length === 1 ? main[0] : null;
    },
    // Without DirectX, WebRTC identifies captures by their Windows
    // enumeration index. Match the selected monitor by its native name and
    // recheck the physical rectangle before accepting that index.
    screenNumber(bounds) {
      const data = monitorInfo(bounds, true);
      if (!data) return null;
      const { x, y, width, height } = bounds;
      if (
        [x, y, x + width, y + height].some(
          (n, i) => data.readInt32LE(4 + 4 * i) !== n,
        )
      )
        return null;
      const nameAt = (buf, at) =>
        buf.toString("utf16le", at, at + 64).split("\0")[0];
      const name = nameAt(data, 40);
      if (!name) return null;
      let found = null;
      for (let i = 0; i < 64; i++) {
        const output = Buffer.alloc(840);
        output.writeUInt32LE(output.length);
        if (!device(null, i, output, 0)) return found;
        if (!(output.readUInt32LE(324) & 1) || nameAt(output, 4) !== name)
          continue;
        if (found !== null) return null;
        found = i;
      }
      return null;
    },
    // Did Windows agree to leave this window out of pictures of the screen?
    leftOut(handle) {
      const value = [0];
      return (
        !!affinity(ffi.decode(handle, "void *"), value) && value[0] === 0x11
      );
    },
    // Exactly this many pixels. Without SWP_NOSENDCHANGING (0x400), Windows
    // applies its smallest size. It moves (2), raises (4) and activates (16)
    // nothing.
    resize: (handle, width, height) =>
      place(ffi.decode(handle, "void *"), null, 0, 0, width, height, 0x416),
    waitForApprovalRelease: (options) => waitForApprovalRelease(held, options),
    waitForEnterRelease: (options) => waitForEnterRelease(held, options),
    move: (p) => {
      if (!move(p.x, p.y)) throw Error(blocked);
    },
    // Keep the pointer on one spot for a moment. A click goes wherever it is
    // when the app gets to it, and a hand on the mouse would move that.
    pin({ x, y }) {
      const area = Buffer.alloc(16);
      [x, y, x + 1, y + 1].forEach((v, i) => area.writeInt32LE(v, i * 4));
      if (!clip(area)) throw Error("Paused · The target changed. Ask again.");
      pinned = true;
    },
    unpin() {
      if (pinned) clip(null);
      pinned = false;
    },
    // The click also carries its own position.
    click(p, button, count) {
      // With swapped mouse buttons, Windows also swaps what a program sends.
      const swapped = !!metric(23 /* SWAPBUTTON */);
      const flag = (button === "right") !== swapped ? 8 : 2;
      const area = [76, 77, 78, 79].map((index) => metric(index));
      const events = windowsClick(p, area, flag, count);
      mayUse(active(), windowAt(p));
      // Confirm the actual borrowed pixel after the final asynchronous check.
      // A local command at the person's own pointer never borrows it.
      if (pinned) {
        const at = this.cursorPixels();
        if (at.x !== p.x || at.y !== p.y)
          throw Error("Paused · The target changed. Ask again.");
      }
      const size = events.length / 40;
      const accepted = send(size, events, 40);
      if (accepted !== size) {
        // A move followed by down/up pairs stops on a press at 2 or 4.
        // Try just its release before the pointer goes back.
        if (accepted > 0 && accepted < size && accepted % 2 === 0) {
          const at = accepted * 40;
          try {
            send(1, events.subarray(at, at + 40), 40);
          } catch {}
        }
        throw Error(blocked);
      }
      // Windows reports the button itself, whichever way they are swapped.
      if (count > 1) held.twice(flag === 8 ? 2 : 1);
    },
    scroll(dy) {
      mayUse(active(), windowAt(this.cursorPixels()));
      mouse(2048, 0, 0, -dy >>> 0, 0);
    },
    key: (code, down) => key(code, down),
    // The usual key for / has # on a German keyboard, where / is Shift + 7. With
    // Ctrl or another key held, keep the usual one. Many apps go by its code.
    find(sign, usual, chord) {
      if (chord.length > 1 || !/^[=,./[\]-]$/.test(sign)) return;
      const found = keyFor(sign.charCodeAt(), typedOn());
      const held = found >> 8;
      // No key has it, or it needs something other than Shift, Ctrl and Alt.
      if (held < 0 || held > 7) return;
      return {
        place: found & 0xff,
        shift: !!(held & 1),
        ctrl: !!(held & 2),
        alt: !!(held & 4),
      };
    },
    // The input methods for Japanese and for Chinese in Taiwan take their own
    // characters for the start of a word, also from another program. Enter would
    // then only confirm the word and send nothing. Switch one that's on off for
    // the text, and return how to switch it on again. Others leave it alone.
    literal() {
      const window = focused() || active();
      const keyboard = BigInt(language(owner(window, null)));
      if (![0x411n, 0x404n].includes(keyboard & 0xffffn)) return;
      const ime = inputMethod(window);
      const ask = (what, value) => {
        const answer = Buffer.alloc(8);
        // WM_IME_CONTROL. Don't wait for an app that hangs.
        message(ime, 0x283, what, value, 2, 100, answer);
        return answer.readUInt32LE();
      };
      if (!ime || !ask(5 /* GETOPENSTATUS */, 0)) return;
      ask(6 /* SETOPENSTATUS */, 0);
      return () => ask(6, 1);
    },
    // Where the next character goes in an ordinary text box. Undefined in any
    // other, or too far into a text for Windows to say. Null while the app is
    // busy. This never reads the text.
    caret() {
      const window = focused();
      if (!window || !/(?:^|\.)(?:edit\b|richedit)/i.test(className(window)))
        return;
      // A box that is read-only or only takes numbers can ignore a character.
      if (long(window, -16) & 0x2800) return;
      const answer = Buffer.alloc(8);
      // EM_GETSEL. Don't wait long for an app that hangs.
      if (!message(window, 0xb0, 0, 0, 2, 50, answer)) return null;
      const place = answer.readUInt32LE();
      return place === 0xffffffff ? undefined : place;
    },
    type(value) {
      for (let i = 0; i < value.length; i++)
        // Browsers and apps built like one ignore this character. Return alone
        // could send a message before the rest of it is there.
        if (value[i] === "\n" && inBrowser()) driver.press("shift+enter");
        else
          for (const down of [true, false])
            key(value.charCodeAt(i), down, true);
    },
  };
}
const driver = mac ? quartz() : windows();
driver.press = (value) => {
  const chord = normalizeShortcut(value).split("+");
  const modifiers = {
    primary: 1 << 20,
    meta: 1 << 20,
    shift: 1 << 17,
    ctrl: 1 << 18,
    alt: 1 << 19,
  };
  if (
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifiers, k)),
    )
  )
    throw Error("Unsupported shortcut");
  const last = chord.at(-1);
  const found = driver.find?.(last, keys[last][0], chord);
  for (const k of ["ctrl", "alt", "shift"])
    if (found?.[k] && !chord.includes(k)) chord.splice(-1, 0, k);
  const code = (k) =>
    found && k === last ? found.place : keys[k][mac ? 0 : 1];
  let mask = 0;
  const held = [];
  let releaseError;
  try {
    for (const k of chord) {
      const flags = mask | (modifiers[k] || 0);
      driver.key(code(k), true, flags);
      mask = flags;
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifiers[k] || 0);
      try {
        driver.key(code(k), false, mask);
      } catch (error) {
        // Attempt every remaining release without masking a failed press.
        releaseError ??= error;
      }
    }
  }
  if (releaseError) throw releaseError;
};
module.exports = driver;
