// Public window-server metadata only. No window titles, icons or thumbnails.
// A focused accessibility window without a unique match is unusable.
const { windowNumber } = require("../window-only");
let read;
function createReader() {
  const ffi = require("koffi");
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const list = lib.func("void *CGWindowListCopyWindowInfo(uint32_t, uint32_t)");
  const count = lib.func("long CFArrayGetCount(void *)");
  const at = lib.func("void *CFArrayGetValueAtIndex(void *, long)");
  const get = lib.func("void *CFDictionaryGetValue(void *, void *)");
  const number = lib.func("bool CFNumberGetValue(void *, int, void *)");
  const rect = lib.func(
    "bool CGRectMakeWithDictionaryRepresentation(void *, void *)",
  );
  const text = lib.func(
    "void *CFStringCreateWithCString(void *, const char *, uint32_t)",
  );
  const release = lib.func("void CFRelease(void *)");
  const key = (name) => text(null, "kCGWindow" + name, 0x08000100);
  const owner = key("OwnerPID"),
    layer = key("Layer"),
    bounds = key("Bounds"),
    id = key("Number");
  const buffer = Buffer.alloc(32);
  function integer(info, k) {
    const value = get(info, k);
    return value && number(value, 3, buffer) ? buffer.readInt32LE(0) : null;
  }
  // From front to back, for the apps that `wanted` accepts. Ordinary windows are
  // on layer 0. Menus, panels and the Dock are on others.
  return (wanted, everyLayer = false) => {
    const windows = list(1 | 16, 0); // Onscreen only, excluding desktop elements
    if (!windows) return null;
    try {
      const candidates = [];
      const length = count(windows);
      for (let i = 0; i < length; i++) {
        const info = at(windows, i);
        const pid = integer(info, owner),
          level = integer(info, layer);
        if (!wanted(pid) || (level !== 0 && !everyLayer)) continue;
        const box = get(info, bounds);
        if (!box || !rect(box, buffer)) return null;
        const [x, y, width, height] = [0, 8, 16, 24].map((offset) =>
          buffer.readDoubleLE(offset),
        );
        candidates.push({
          pid,
          layer: level,
          frame: { x, y, width, height },
          id: integer(info, id),
        });
      }
      return candidates;
    } finally {
      release(windows);
    }
  };
}
const find = (...args) => (read ??= createReader())(...args);
const windows = (pid) => find((owner) => owner === pid);
module.exports = (pid, frame) => {
  const found = windows(pid);
  return found && windowNumber(found, pid, frame);
};
// The windows of an app that are in view, front to back.
module.exports.windows = windows;
// The app with the window on top, other than this one.
module.exports.topApp = (own) => {
  try {
    return find((owner) => owner !== own)?.[0]?.pid ?? null;
  } catch {
    return null;
  }
};
// The ordinary window that would get a click at a point. Null if there's none, or
// if it's a menu, the Dock or this app. macOS answers it, because windows that let
// clicks through can cover a whole screen. The Dock always has one.
let hit;
function createHit() {
  const ffi = require("koffi");
  ffi.load("/System/Library/Frameworks/AppKit.framework/AppKit");
  const objc = ffi.load("/usr/lib/libobjc.A.dylib");
  const graphics = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const pair = { x: "double", y: "double" };
  const point = ffi.struct(pair);
  const rect = ffi.struct({ ...pair, width: "double", height: "double" });
  const at = objc.func("objc_msgSend", "long", [
    "void *",
    "void *",
    point,
    "long",
  ]);
  const main = graphics.func("uint32_t CGMainDisplayID()");
  const bounds = graphics.func("CGDisplayBounds", rect, ["uint32_t"]);
  const type = objc.func("void *objc_getClass(const char *)")("NSWindow");
  const name = objc.func("void *sel_registerName(const char *)")(
    "windowNumberAtPoint:belowWindowWithWindowNumber:",
  );
  // AppKit counts up from the bottom of the main display.
  return ({ x, y }) => at(type, name, { x, y: bounds(main()).height - y }, 0);
}
module.exports.topAt = (point, own) => {
  try {
    const id = (hit ??= createHit())(point);
    return find((owner) => owner !== own)?.find((w) => w.id === id) ?? null;
  } catch {
    return null;
  }
};
// Whether a point is on the desktop, the Dock (layer 20), the menu bar (24) or its
// icons (25). False if that's unclear.
module.exports.bareAt = (point) => {
  try {
    const id = (hit ??= createHit())(point);
    const windows = find(() => true, true);
    if (!windows) return false;
    const layer = windows.find((w) => w.id === id)?.layer;
    return layer === undefined || layer < 0 || [20, 24, 25].includes(layer);
  } catch {
    return false;
  }
};
// The app whose window would get a click at each of these points, also if it's
// this one. Null where there's none.
module.exports.ownersAt = (points) => {
  const ids = points.map((hit ??= createHit()));
  const windows = find(() => true, true);
  if (!windows) throw Error("Unknown windows");
  const owners = new Map(windows.map(({ id, pid }) => [id, pid]));
  return ids.map((id) => owners.get(id) ?? null);
};
