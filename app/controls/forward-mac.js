// In a Mac window that isn't in use, the first click only brings it forward. The
// app never hears of it, so a person clicks once more. Opensky never clicks
// twice. It brings the window forward first instead, as that click would have.
const { topAt } = require("./window-mac");
const { frontApp } = require("./front");
const changed = "Paused · The target changed. Ask again.";
// Palettes and other small helpers take the first click as it is.
const ordinary = new Set(["AXStandardWindow", "AXDialog"]);

let library;
function accessibility() {
  const ffi = require("koffi");
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const text = lib.func(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const known = new Map();
  return {
    create: lib.func("void *AXUIElementCreateApplication(int)"),
    limit: lib.func("int AXUIElementSetMessagingTimeout(void *, float)"),
    hit: lib.func(
      "int AXUIElementCopyElementAtPosition(void *, float, float, _Out_ void **)",
    ),
    copy: lib.func(
      "int AXUIElementCopyAttributeValue(void *, void *, _Out_ void **)",
    ),
    set: lib.func("int AXUIElementSetAttributeValue(void *, void *, void *)"),
    perform: lib.func("int AXUIElementPerformAction(void *, void *)"),
    equal: lib.func("bool CFEqual(void *, void *)"),
    release: lib.func("void CFRelease(void *)"),
    yes: ffi.decode(lib.symbol("kCFBooleanTrue", "void *"), "void *"),
    // A few fixed names, so they are kept.
    key(name) {
      if (!known.has(name)) known.set(name, text(null, name, 0x08000100));
      return known.get(name);
    },
  };
}
// The ordinary window of this app at a point, or null if it has none there or
// doesn't say. Close it afterwards.
function open(pid, { x, y }, front = frontApp) {
  const ax = (library ??= accessibility());
  const owned = [];
  const own = (ref) => (ref && owned.push(ref), ref);
  const close = () => owned.splice(0).forEach((ref) => ax.release(ref));
  const get = (call, element, ...args) => {
    const out = [null];
    return call(element, ...args, out) ? null : own(out[0]);
  };
  const app = own(ax.create(pid));
  if (!app) return null;
  // An app that is busy can't hold up the request for long.
  ax.limit(app, 0.25);
  const element = get(ax.hit, app, x, y);
  const window = element && get(ax.copy, element, ax.key("AXWindow"));
  const kind = window && get(ax.copy, window, ax.key("AXSubrole"));
  if (![...ordinary].some((name) => kind && ax.equal(kind, ax.key(name)))) {
    close();
    return null;
  }
  return {
    close,
    inUse() {
      if (front()?.pid !== pid) return false;
      const focused = get(ax.copy, app, ax.key("AXFocusedWindow"));
      return !!focused && !!ax.equal(focused, window);
    },
    raise() {
      ax.perform(window, ax.key("AXRaise"));
      ax.set(window, ax.key("AXMain"), ax.yes);
      if (front()?.pid !== pid) ax.set(app, ax.key("AXFrontmost"), ax.yes);
    },
  };
}
// Resolves to whether something came forward. The caller then checks again that
// the place still looks the same.
async function bringForward(
  point,
  { signal, delay, under = topAt, at = open, own = process.pid },
) {
  const top = under(point, own);
  const window = top && at(top.pid, point);
  if (!window) return false;
  try {
    if (window.inUse()) return false;
    window.raise();
    for (let i = 0; i < 20 && !window.inUse(); i++) {
      await delay(25);
      signal.throwIfAborted();
    }
    // The app hears about it a moment later than everyone else.
    await delay(60);
    signal.throwIfAborted();
    // Something else can come up with it, such as a question of that app.
    if (under(point, own)?.id !== top.id) throw Error(changed);
    return true;
  } finally {
    window.close();
  }
}
module.exports = { bringForward };
