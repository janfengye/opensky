// Names the app that will receive a key or click. Opensky uses this to tell a
// search field from a terminal or a chat. It stays on this computer.
const { setTimeout: wait } = require("node:timers/promises");
let read;
function mac() {
  const ffi = require("koffi");
  ffi.load("/System/Library/Frameworks/AppKit.framework/AppKit");
  const lib = ffi.load("/usr/lib/libobjc.A.dylib");
  const find = lib.func("void *objc_getClass(const char *)");
  const name = lib.func("void *sel_registerName(const char *)");
  const send = lib.func("objc_msgSend", "void *", ["void *", "void *"]);
  const text = lib.func("objc_msgSend", "const char *", ["void *", "void *"]);
  const number = lib.func("objc_msgSend", "int", ["void *", "void *"]);
  const pid = name("processIdentifier");
  const bundle = name("bundleURL");
  const workspace = send(find("NSWorkspace"), name("sharedWorkspace"));
  const string = (object, key) => {
    const value = object && send(object, name(key));
    return (value && text(value, name("UTF8String"))) || "";
  };
  return () => {
    const app = send(workspace, name("frontmostApplication"));
    if (!app) return null;
    return {
      // A program that was started without an app around it has none.
      id: string(app, "bundleIdentifier"),
      name: string(app, "localizedName"),
      // The name on disk, which is the same in every language.
      file: string(send(app, bundle), "lastPathComponent"),
      pid: number(app, pid),
    };
  };
}
function windows() {
  const ffi = require("koffi");
  const user = ffi.load("user32.dll");
  const kernel = ffi.load("kernel32.dll");
  const active = user.func("void *GetForegroundWindow()");
  const owner = user.func(
    "uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)",
  );
  const open = kernel.func("void *OpenProcess(uint32_t, int, uint32_t)");
  const close = kernel.func("int CloseHandle(void *)");
  const image = kernel.func(
    "int QueryFullProcessImageNameW(void *, uint32_t, void *, _Inout_ uint32_t *)",
  );
  return () => {
    const pid = [0];
    const window = active();
    if (!window || !owner(window, pid) || !pid[0]) return null;
    const process = open(0x1000, 0, pid[0]);
    if (!process) return null;
    try {
      const path = Buffer.alloc(2048);
      const size = [1024];
      if (!image(process, 0, path, size)) return null;
      const id = path
        .toString("utf16le", 0, size[0] * 2)
        .split("\\")
        .at(-1);
      return id ? { id, name: id.replace(/\.exe$/i, "") } : null;
    } finally {
      close(process);
    }
  };
}
// Which Mac window gets the keys. People can now move and click while Opensky
// works, so typing has to stop when another window takes over. The answer only
// says whether it's still the same one. It holds no title.
function macWindow() {
  const ffi = require("koffi");
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const create = lib.func("void *AXUIElementCreateApplication(int)");
  const copy = lib.func(
    "int AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)",
  );
  const limit = lib.func("int AXUIElementSetMessagingTimeout(void *, float)");
  const equal = lib.func("bool CFEqual(void *, void *)");
  const release = lib.func("void CFRelease(void *)");
  const text = lib.func(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const key = text(null, "AXFocusedWindow", 0x08000100);
  let known = null,
    number = 0;
  return (pid) => {
    const app = create(pid);
    if (!app) return 0;
    try {
      limit(app, 0.25);
      const out = [null];
      if (copy(app, key, out) || !out[0]) return 0;
      if (known && equal(known, out[0])) release(out[0]);
      else {
        if (known) release(known);
        known = out[0];
        number++;
      }
      return number;
    } finally {
      release(app);
    }
  };
}
let window;
// Null when nothing is in front. An app that won't name its window still
// counts as one target.
function frontWindow() {
  const app = frontApp("darwin");
  if (!app?.pid) return null;
  window ??= macWindow();
  return app.pid + ":" + window(app.pid);
}
// An app that is busy, often just after a click, can fail to name its window for
// a moment. That doesn't mean another window took over, so ask again briefly.
// This only reads. `expected` is the answer the caller compares with.
async function settledWindow(read, expected, delay) {
  let now = read();
  for (let i = 0; i < 6 && now?.endsWith(":0") && now !== expected; i++) {
    await delay(50);
    now = read();
  }
  return now;
}
// Null means unknown. The caller asks first in that case.
function frontApp(platform = process.platform) {
  try {
    read ??=
      platform === "darwin"
        ? mac()
        : platform === "win32"
          ? windows()
          : () => null;
    return read();
  } catch {
    return null;
  }
}
// macOS brings Opensky forward when somebody clicks in one of its windows, even
// in one that can't take the keyboard, and when it starts. It stays there after
// the bar lets go of the keyboard, so typed text would go nowhere. Give the keys
// back to the app the person was in. Opensky still checks where they would go
// before it does anything.
//
// macOS only lets the app in front pass that on. After two quick clicks it can
// take Opensky for another one, so `insist` asks the way a screen reader does.
function bringForward(pid, insist) {
  const ffi = require("koffi");
  if (insist) return insistForward(ffi, pid);
  const lib = ffi.load("/usr/lib/libobjc.A.dylib");
  const find = lib.func("void *objc_getClass(const char *)");
  const name = lib.func("void *sel_registerName(const char *)");
  const get = lib.func("objc_msgSend", "void *", ["void *", "void *", "int"]);
  const activate = lib.func("objc_msgSend", "bool", [
    "void *",
    "void *",
    "uint64_t",
  ]);
  const app = get(
    find("NSRunningApplication"),
    name("runningApplicationWithProcessIdentifier:"),
    pid,
  );
  return !!app && activate(app, name("activateWithOptions:"), 0);
}
function insistForward(ffi, pid) {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const create = lib.func("void *AXUIElementCreateApplication(int)");
  const limit = lib.func("int AXUIElementSetMessagingTimeout(void *, float)");
  const set = lib.func(
    "int AXUIElementSetAttributeValue(void *, void *, void *)",
  );
  const release = lib.func("void CFRelease(void *)");
  const text = lib.func(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const yes = ffi.decode(lib.symbol("kCFBooleanTrue", "void *"), "void *");
  const app = create(pid);
  if (!app) return false;
  const key = text(null, "AXFrontmost", 0x08000100);
  try {
    limit(app, 0.25);
    return set(app, key, yes) === 0;
  } finally {
    release(key);
    release(app);
  }
}
class LastApp {
  // `top` finds the app whose window is on top. It's asked only if the last app
  // is unknown, as right after a start, or gone.
  constructor({
    read = frontApp,
    top = () => null,
    activate = bringForward,
    own = process.pid,
    delay = wait,
  } = {}) {
    Object.assign(this, { read, top, activate, own, delay });
    this.look();
  }
  get forward() {
    return this.read()?.pid === this.own;
  }
  look() {
    const app = this.read();
    if (app?.pid && app.pid !== this.own) this.pid = app.pid;
  }
  // Resolves to whether another app has been in front for a while. macOS can
  // bring Opensky forward a moment after the click, so look `quiet` times.
  async restore(signal, quiet) {
    for (let i = 0, calm = 0, asked = 0; i < 40 && !signal.aborted; i++) {
      calm = this.forward ? 0 : calm + 1;
      if (calm >= quiet) return true;
      const insist = !calm && asked++ > 2;
      if (!calm && !(this.pid && this.activate(this.pid, insist))) {
        this.pid = this.top();
        if (!this.pid) return false;
        this.activate(this.pid, insist);
      }
      await this.delay(20);
    }
    return false;
  }
}
// The same for a question. Whatever is in front while it's open counts.
function keepFront(options) {
  const last = new LastApp(options);
  const timer = setInterval(() => last.look(), 100);
  const stop = () => clearInterval(timer);
  return {
    stop,
    async restore(signal) {
      stop();
      await last.restore(signal, 8);
    },
  };
}
module.exports = {
  keepFront,
  LastApp,
  frontApp,
  frontWindow,
  settledWindow,
};
