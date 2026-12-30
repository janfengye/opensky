const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

// Shortcuts are stored the way Electron writes them, such as “Control+Space”.
const modifiers = ["Command", "Control", "Alt", "Shift", "Super"];
const named = ["Space", "Enter", "Tab", "Up", "Down", "Left", "Right"];
function parse(value, platform = process.platform) {
  if (typeof value !== "string") return null;
  const keys = value.split("+");
  const key = keys.pop();
  const functionKey = /^F(?:[1-9]|1\d|2[0-4])$/.test(key);
  if (
    !keys.length ||
    keys.some((k, i) => !modifiers.includes(k) || keys.indexOf(k) !== i) ||
    !(named.includes(key) || /^[A-Z0-9]$/.test(key) || functionKey)
  )
    return null;
  // Shift alone would catch ordinary typing. Windows keeps its own key.
  if (keys.every((k) => k === "Shift") && !functionKey) return null;
  if (keys.includes(platform === "darwin" ? "Super" : "Command")) return null;
  if (platform === "win32" && keys.includes("Super")) return null;
  return { keys, key };
}
// The words printed on the person's own keyboard.
function labels(value, platform = process.platform) {
  const parsed = parse(value, platform);
  if (!parsed) return [];
  const mac = platform === "darwin";
  const names = mac
    ? { Command: "⌘", Control: "⌃", Alt: "⌥", Shift: "⇧" }
    : { Control: "Ctrl" };
  return [...parsed.keys, parsed.key].map((k) => names[k] || k);
}

// macOS accepts a shortcut that the system already uses, then never delivers
// it. Read the system's own list, so we don't promise keys that do nothing.
const flags = {
  Shift: 1 << 17,
  Control: 1 << 18,
  Alt: 1 << 19,
  Command: 1 << 20,
};
const codes = {
  Space: 49,
  Tab: 48,
  Enter: 36,
  Left: 123,
  Right: 124,
  Down: 125,
  Up: 126,
};
const owners = { 60: "input", 61: "input", 64: "Spotlight", 65: "Finder" };
const standard = {
  64: { code: 49, flags: flags.Command },
  65: { code: 49, flags: flags.Command | flags.Alt },
};
async function systemShortcuts(run = promisify(execFile)) {
  const list = new Map(Object.entries(standard));
  try {
    const { stdout } = await run(
      "/bin/sh",
      [
        "-c",
        "/usr/bin/defaults export com.apple.symbolichotkeys - | /usr/bin/plutil -convert json -o - -",
      ],
      { timeout: 2000 },
    );
    const saved = JSON.parse(stdout).AppleSymbolicHotKeys || {};
    for (const [id, entry] of Object.entries(saved)) {
      const [, code, mask] = entry?.value?.parameters || [];
      if (!entry?.enabled) list.delete(id);
      else if (Number.isInteger(code) && Number.isInteger(mask))
        list.set(id, { code, flags: mask });
    }
  } catch {
    // Without the list, assume the keys Apple ships.
  }
  return list;
}
async function conflict(value, platform = process.platform, run) {
  if (platform !== "darwin") return null;
  const parsed = parse(value, platform);
  const code = codes[parsed?.key];
  if (code === undefined) return null;
  const mask = parsed.keys.reduce((sum, k) => sum | flags[k], 0);
  const all = flags.Shift | flags.Control | flags.Alt | flags.Command;
  for (const [id, entry] of await systemShortcuts(run))
    if (entry.code === code && (entry.flags & all) === mask)
      return owners[id] || "system";
  return null;
}

const standards = ["Control+Space", "Alt+Space", "Control+Alt+Space"];
// Holds the one shortcut that opens Opensky from any app.
class Hotkey {
  constructor(globalShortcut, toggle, { platform, run, needsShift } = {}) {
    Object.assign(this, { globalShortcut, toggle, platform, run, needsShift });
    this.platform ??= process.platform;
    this.current = null;
    this.paused = false;
  }
  register(value) {
    try {
      return this.globalShortcut.register(value, () => this.toggle());
    } catch {
      return false;
    }
  }
  async start(saved) {
    const wanted = parse(saved, this.platform) ? [saved] : [];
    for (const value of [...new Set([...wanted, ...standards])]) {
      const owner =
        value !== saved && (await conflict(value, this.platform, this.run));
      // Settings may already have saved a shortcut while macOS was checking.
      if (this.current) return this.current;
      if (owner) continue;
      if (this.register(value)) {
        this.current = value;
        if (this.paused) this.globalShortcut.unregister(value);
        // Say so when the keys they picked stopped being available.
        this.lost = !!wanted.length && value !== saved;
        return value;
      }
    }
    return null;
  }
  // While someone presses new keys, the old ones must not hide the window.
  pause() {
    this.paused = true;
    if (this.current) this.globalShortcut.unregister(this.current);
  }
  resume() {
    this.paused = false;
    if (!this.current || this.globalShortcut.isRegistered(this.current)) return;
    if (!this.register(this.current)) {
      // Another app may have claimed these keys while we were recording.
      this.current = null;
      this.lost = true;
    }
  }
  async change(value, save) {
    const parsed = parse(value, this.platform);
    // On a French Mac, a digit needs Shift. A shortcut with one is accepted there
    // but never arrives.
    if (!parsed || (/^\d$/.test(parsed.key) && this.needsShift?.(parsed.key))) {
      this.resume();
      return { error: "unsuitable" };
    }
    const owner = await conflict(value, this.platform, this.run);
    // Restore the old keys first. Keep them until both registration and the
    // synchronous settings write have succeeded.
    const same = value === this.current;
    this.resume();
    if (owner || (same ? !this.current : !this.register(value)))
      return { error: "taken", owner };
    try {
      save?.(value);
    } catch {
      if (!same) this.globalShortcut.unregister(value);
      return { error: "unsaved" };
    }
    if (!same && this.current) this.globalShortcut.unregister(this.current);
    this.current = value;
    this.lost = false;
    return { value };
  }
}
module.exports = { Hotkey, parse, labels, conflict };
