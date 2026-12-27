// A setting can outlive the app. A grant to one native window cannot.
// Never resolve by title, the order of Electron's sources or a screen crop.
const lostWindow =
  "Focus the window, open the bar with your shortcut and type “use this window”.";
const unsupported =
  "One window only allows typing, navigation keys and verified buttons.";
function requireWindow(ok) {
  if (!ok) throw Error(lostWindow);
}
function sameRect(a, b) {
  return (
    a &&
    b &&
    ["x", "y", "width", "height"].every(
      (key) => Number.isFinite(a[key]) && a[key] === b[key],
    )
  );
}
function windowNumber(windows, pid, frame) {
  const matches = windows.filter(
    (w) => w.pid === pid && w.layer === 0 && sameRect(w.frame, frame),
  );
  const id = matches.length === 1 && matches[0].id;
  return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
}

// Recheck the target for every driver call. A single event on macOS
// accepts up to 20 UTF-16 units. X11 types one code point per invocation.
function* scopedText(text, mac) {
  if (!mac) {
    yield* text;
    return;
  }
  // As in macText, a space comes together with the character before it.
  let held = "";
  for (const { segment } of new Intl.Segmenter("und", {
    granularity: "grapheme",
  }).segment(text)) {
    if (segment === " " && held && held.length < 18) {
      held += segment;
      continue;
    }
    if (held) yield [held];
    held = segment;
    if (segment.length <= 20) continue;
    for (const char of segment) yield [char];
    held = "";
  }
  if (held) yield [held];
}
function scopedBatch(steps) {
  for (const step of steps) {
    if (["label", "line", "box", "wait"].includes(step.action)) continue;
    if (
      step.action === "click" &&
      Number.isFinite(step.x) &&
      Number.isFinite(step.y)
    )
      continue;
    if (
      step.action === "type" &&
      typeof step.text === "string" &&
      !/\p{Cc}/u.test(step.text)
    )
      continue;
    if (
      step.action === "press" &&
      /^(?:tab|shift\+tab|left|right|up|down|home|end|pageup|pagedown|enter|escape)$/i.test(
        step.text,
      )
    )
      continue;
    throw Error(unsupported);
  }
}
class WindowOnly {
  constructor(enabled, foreground, sources) {
    this.enabled = enabled;
    this.foreground = foreground;
    this.sources = sources;
    this.clear();
  }
  get active() {
    return this.enabled();
  }
  clear() {
    this.pin = null;
    this.session = Symbol();
  }
  display() {
    requireWindow(this.active && this.pin);
    return this.pin.display;
  }
  async select(intended) {
    this.clear();
    const session = this.session;
    requireWindow(this.active && intended);
    const target = await this.foreground();
    requireWindow(
      session === this.session &&
        this.active &&
        target?.token &&
        /^[1-9]\d{0,19}$/.test(target.id) &&
        target.frame?.width > 0 &&
        target.frame.height > 0 &&
        target.display?.bounds,
    );
    requireWindow(intended === target.token);
    // Publish the grant only after checking the exact source and re-reading
    // the foreground. A pending selection cannot serve a screen request.
    await this.find(target, session);
    requireWindow(session === this.session && this.active);
    this.pin = target;
  }
  async check(target, session) {
    const now = await this.foreground();
    requireWindow(
      session === this.session &&
        this.active &&
        now &&
        target.id === now.id &&
        target.token === now.token &&
        sameRect(target.frame, now.frame) &&
        target.display.id === now.display?.id &&
        target.display.scaleFactor === now.display.scaleFactor &&
        target.display.rotation === now.display.rotation &&
        sameRect(target.display.bounds, now.display.bounds),
    );
  }
  async verify() {
    const pin = this.pin;
    requireWindow(this.active && pin);
    await this.check(pin, this.session);
    requireWindow(pin === this.pin && this.active);
    return pin;
  }
  async find(target, session) {
    const list = await this.sources();
    const matches = list.filter(
      (source) => source.id === "window:" + target.id + ":0",
    );
    requireWindow(matches.length === 1);
    await this.check(target, session);
    return matches[0];
  }
  async source() {
    const session = this.session;
    const pin = await this.verify();
    return this.find(pin, session);
  }
  async read(read) {
    const pin = await this.verify();
    const result = await read();
    requireWindow(pin === this.pin && this.active);
    await this.verify();
    return result;
  }
  async snapshot(found) {
    const pin = await this.verify();
    // macOS uses separate accessibility workers for keys and controls, so
    // their opaque tokens are unrelated. Match the same process and frame,
    // already proved unique by the window server.
    return pin.pid
      ? found?.owner === pin.pid && sameRect(pin.frame, found.frame)
      : found?.window === pin.token;
  }
}
module.exports = {
  WindowOnly,
  scopedBatch,
  scopedText,
  windowNumber,
  lostWindow,
  unsupported,
};
