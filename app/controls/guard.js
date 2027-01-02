const { setTimeout: wait } = require("node:timers/promises");
const { isDeepStrictEqual } = require("node:util");
const {
  controlMap,
  hints,
  hit,
  center,
  pressable,
  pointTarget,
  findLabel,
} = require("./map");
const {
  mutates,
  nextLook,
  referenceStep,
  usesReference,
} = require("../commands");
const { unsupported } = require("../window-only");
const { cost, needsNumber } = require("./cost");

const uncertain =
  "No visible change. Inspect the next image. Do not repeat this input or assume it worked.";
const uncertainClick =
  "No visible change near the click. Inspect the new image for effects elsewhere. Do not repeat the click or assume it worked.";
// Its window can be there all the same. An AI that hears that nothing changed
// opens another one.
const notInFront =
  "The app is not in front yet. It may still be starting, or be behind another window. Do not open it again. Look for its window or its icon in the new image.";
const nearby =
  "The window changed, but not near the click. Check in the new image whether the click did that before you decide what comes next.";
const elsewhere =
  "Something else may have the keyboard now. Inspect the new image before continuing.";
const changed =
  "The screen changed. Check the result in the new image before continuing.";
const safeKey =
  /^(?:tab|shift\+tab|escape|left|right|up|down|home|end|pageup|pagedown|primary\+[lfta=\-1-9]|ctrl\+(?:shift\+)?tab)$/i;

// A model cannot grant itself permission with a "confirmed" flag or a reply.
// Unknown targets get the same review as explicitly sensitive ones.
function centerButton(step, item) {
  return (
    step.action === "click" &&
    pressable(item) &&
    Math.abs(step.x - item.x) <= 1 &&
    Math.abs(step.y - item.y) <= 1
  );
}
// Only a plain click has a predictable effect on these controls. A selected
// radio button or tab stays selected. A toggle or submenu changes direction.
function expectedState(step, control) {
  if (step.action !== "click" || typeof control?.state !== "boolean")
    return null;
  if (["radio", "tab"].includes(control.role)) return true;
  if (["checkbox", "switch", "menuitem"].includes(control.role))
    return !control.state;
  return null;
}
function needsReview(step) {
  // A control's name comes from the active app and cannot establish intent.
  if (step.action.includes("click")) return true;
  if (step.action === "press") return !safeKey.test(step.text);
  return ["record", "copy_region", "type"].includes(step.action);
}
function upToNextLook(steps) {
  const end = nextLook(steps);
  if (end === steps.length) return { steps };
  return {
    steps: steps.slice(0, end),
    note: `Step ${end + 1} and later were not sent. A click needs a picture from after the last change. Inspect the new image and decide about the rest again.`,
  };
}
function signature({ action, x, y, dy, text }, item) {
  if (action.includes("click")) {
    if (!item) {
      return Number.isFinite(x) && Number.isFinite(y)
        ? { action, x, y }
        : JSON.stringify([action]);
    }
    return JSON.stringify([action, item.target.window, item.target.control.id]);
  }
  if (action === "scroll") return JSON.stringify([action, dy]);
  return JSON.stringify([action, text]);
}
function repeats(attempt, retry) {
  if (!retry || typeof retry !== "object" || typeof attempt !== "object")
    return attempt === retry;
  return (
    attempt.action === retry.action &&
    Math.abs(attempt.x - retry.x) < 5 &&
    Math.abs(attempt.y - retry.y) < 5
  );
}
const asClick = ({ x, y }) => ({ action: "click", x, y });
const stale = () => {
  throw Error("Paused · The target changed. Ask again.");
};
// The same window or control, but its picture changed before anything was sent.
// `area` is what had to look the same for keys, and `lively` means that the place
// never stands still. With `pressed`, only a key of theirs was in the way. See
// lookAgain.
const redrawn = (step, area = null, lively = false, pressed = false) => {
  const error = Error("Paused · The target changed. Ask again.");
  throw Object.assign(error, { redrawn: { step, area, lively, pressed } });
};
const needsFocus =
  "Paused · Click the window on the shared screen, then carry on.";

// An answer this late may be about a control that wasn't chosen yet when the
// picture was taken.
const late = 400;
const everything = { x: 0, y: 0, w: 1000, h: 1000 };
// Where a control or window is, in thousandths of the screen like a step.
const place = (box, bounds) =>
  box && {
    x: ((box.x - bounds.x) * 1000) / bounds.width,
    y: ((box.y - bounds.y) * 1000) / bounds.height,
    w: (box.width * 1000) / bounds.width,
    h: (box.height * 1000) / bounds.height,
  };
// Less than a thousandth is rounding.
const still = (a, b) =>
  !!a && !!b && ["x", "y", "w", "h"].every((k) => Math.abs(a[k] - b[k]) < 1);
// The part of `a` that can be seen inside `b`.
function overlap(a, b) {
  if (!a || !b) return null;
  const x = Math.max(a.x, b.x, 0),
    y = Math.max(a.y, b.y, 0);
  const w = Math.min(a.x + a.w, b.x + b.w, 1000) - x,
    h = Math.min(a.y + a.h, b.y + b.h, 1000) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
// An app on X11 can answer one time and not the next. X numbers its window.
const sameWindow = (a, b) =>
  ["window", "source"].some((k) => !!a[k] && a[k] === b[k]);
// An editor can name only the spot at its cursor instead of the whole box.
const tiny = (area) => !!area && (area.w < 10 || area.h < 6);
// What has to look the same before keys are sent: the control that gets them.
// Without one, its whole window. Null means the whole screen, which is also
// the answer when the system couldn't say. False means keys would now go
// somewhere else, so nothing may be sent.
function keyArea(seen, now, touched = false) {
  if (!seen || !now) return null;
  if (!sameWindow(seen, now)) return false;
  if (seen.field && now.field) {
    if (seen.field.id !== now.field.id || !still(seen.field, now.field))
      return false;
    const frame = seen.frame ?? everything;
    const area = overlap(seen.field, frame);
    // A browser can name the whole page for a moment, whichever box has the
    // keys. That says too little, so its window counts. So it does after the
    // person did something: the same box can now belong to another chat.
    // So does the spot at a cursor.
    if (
      !touched &&
      !tiny(area) &&
      (!area || area.w * area.h <= (frame.w * frame.h) / 2)
    )
      return { ...area, field: true };
  }
  if (!seen.frame || !now.frame) return null;
  return still(seen.frame, now.frame) && overlap(seen.frame, everything);
}
const contains = (box, { x, y }) =>
  x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
const within = (box) =>
  box.x >= 0 && box.y >= 0 && box.x + box.w <= 1000 && box.y + box.h <= 1000;
const mostly = (area, whole) =>
  !!area && 2 * area.w * area.h > whole.w * whole.h;
// Where the keys go in a window, or null if only the window tells. A page is
// longer than its window, and a text box can be scrolled out of view.
function keysAt(box, window) {
  const x = Math.max(box.x, window.x),
    y = Math.max(box.y, window.y);
  const w = Math.min(box.x + box.w, window.x + window.w) - x,
    h = Math.min(box.y + box.h, window.y + window.h) - y;
  const seen = w > 0 && h > 0 ? { x, y, w, h } : null;
  return mostly(seen, window) ? null : seen;
}
// Whether keys clearly go to another window or control than before.
const left = (from, to) =>
  !!from &&
  !!to &&
  (!sameWindow(from, to) ||
    (!!from.field && !!to.field && from.field.id !== to.field.id));
// A spreadsheet edits a cell in a box of its own, right on top of the cell.
const elsewhereNow = (from, to) =>
  left(from, to) && (!sameWindow(from, to) || !overlap(from.field, to.field));
// This many scrolls in a row can change what's there without a clear direction.
const mostUnclear = 5;
const keys = (step) => step.action === "type" || step.action === "press";
const kindOf = ({ action, text }) =>
  action === "press" ? "press " + String(text).trim().toLowerCase() : action;
// The AI on this computer can only send one step at a time.
const clickFirst = (step, oneStep) =>
  step.action === "press"
    ? "Which window has the keyboard is not known now, even if one looks active. Use a visible button instead of the keys, or click the box they are for first" +
      (oneStep ? ". Press them after that." : ", in the same call.")
    : "Which box has the keyboard is not known now, even if one looks selected. Click the box where the text belongs first" +
      (oneStep ? ". Type after that." : ", in the same call as the text.");

class Guard {
  constructor({
    access,
    scope,
    bounds,
    read,
    approve,
    patchMatches,
    leftText = (old, now, area) =>
      !patchMatches(old, now, { action: "type" }, area),
    smallChange = () => false,
    movement,
    scrollChanged,
    showLabel,
    delay = wait,
    reviewMode = () => "all",
    front = () => null,
    clicks = () => null,
    strokes = () => null,
    inFront = () => null,
    multiple = () => false,
    oneStep = () => false,
    area = bounds,
    // The longest side of the screen in the picture, in the units of its apps.
    longest = () => undefined,
    windowFrame,
    windowAt,
    anyFrame,
    untouched = () => false,
    pressed = () => false,
    // How late a picture of the screen can be, in milliseconds.
    lag = 0,
    // Which part of the screen Opensky's own bar covered until a moment ago.
    barWas = () => null,
    // Where the pointer was when Opensky last looked, if the person shares it.
    mouse = () => null,
  }) {
    Object.assign(this, {
      access,
      scope,
      bounds,
      read,
      approve,
      patchMatches,
      leftText,
      smallChange,
      movement,
      scrollChanged,
      showLabel,
      delay,
      reviewMode,
      front,
      clicks,
      strokes,
      inFront,
      multiple,
      oneStep,
      area,
      longest,
      windowFrame,
      windowAt,
      anyFrame,
      untouched,
      pressed,
      lag,
      barWas,
      mouse,
    });
    this.reset();
  }
  asks(step, item, kind) {
    // A numbered selection is chosen locally from a badge, so it always gets
    // the preview and one-time approval promised in SECURITY.md.
    if (item?.number != null) return true;
    const mode = this.reviewMode();
    if (mode === "never") return false;
    // Ask when a mistake would pay, send, delete, move or record something.
    if (mode === "matters") return !!kind;
    return true;
  }
  reset(keepAccess = false, options) {
    this.controller?.abort();
    this.controller = new AbortController();
    this.capture = null;
    // A numbered selection spans two commands and needs the original AX references.
    if (!keepAccess) this.access.close(options);
    this.observation = this.retry = this.cached = this.attempt = null;
    this.retryPoint = null;
    this.stalled = [];
    this.blocked = false;
    this.reason = null;
    this.hovered = this.aimed = this.newest = this.newestHands = null;
    this.sights = new Map();
    this.unverified = false;
    this.unverifiedClick = false;
    this.unverifiedLaunch = false;
    // How to tell from a later picture that the last step worked after all.
    this.awaited = null;
    // A checkbox that didn't change: whether the app still shows it as it was.
    this.asWas = null;
    this.lost = this.unseen = this.strayed = false;
    this.skipped = this.unplaced = this.answered = this.unfinished = false;
    this.looks = this.unclear = 0;
    this.unmeasured = false;
    // Where Opensky's own click put the cursor, while nothing can have moved it.
    this.placed = null;
    // The text or key that still has to get through before that counts again.
    this.held = null;
    // Words typed for one request must never appear in a question about another.
    this.typed = null;
    this.typedBefore = false;
    this.backgroundWindow = this.backgroundAnchor = null;
    this.concurrent = false;
  }
  get signal() {
    return this.controller.signal;
  }
  // Remember what Opensky typed and in which window, so “Send” can show the
  // exact words. A window that can't be identified leaves them out. So does
  // typing twice, because the last words may be only part of the message.
  wrote(text) {
    const app = this.front();
    const again = this.typedBefore;
    this.typedBefore = true;
    this.typed = null;
    if (!app || again) return;
    if (!this.observation?.map) this.map().catch(() => {});
    this.typed = {
      app: app.id,
      window: this.looked,
      text,
      at: performance.now(),
    };
  }
  // Look again right before the question. The person may have moved to another
  // window of the same app since the last screen was read.
  async written(app, item) {
    const last = this.typed;
    if (!last || !app || last.app !== app.id) return "";
    if (performance.now() - last.at >= 3e5) return "";
    return (await this.inWindow(await last.window, item)) ? last.text : "";
  }
  async inWindow(window, item) {
    if (!window) return false;
    if (item) {
      if (item.target.window !== window) return false;
      const same = await this.access.run("matches", item.target);
      // The helper on Windows was too slow to say. It names windows the same
      // way when it tells where the keys go.
      if (same === "late") return (await this.focused())?.window === window;
      return same === true;
    }
    await this.map();
    return (await this.looked) === window;
  }
  // The work goes on, on another screen. What was seen on the old one says
  // nothing about it. A takeover, or a step that may not have worked, still counts.
  moved() {
    this.observation = this.cached = this.newest = this.capture = null;
    this.hovered = this.aimed = this.placed = null;
    this.backgroundWindow = this.backgroundAnchor = null;
    this.sights.clear();
    this.typed = this.looked = null;
  }
  // How often the person has clicked and pressed a key, when that was counted
  // and where a shared pointer was. Null if nobody counts.
  hands() {
    const at = performance.now();
    return {
      at,
      clicks: this.clicks() ?? null,
      strokes: this.strokes() ?? null,
      mouse: this.mouse(),
    };
  }
  // A local name search must be able to rule out a second match. Only the
  // kind of search, never the requested words, goes to the desktop helper.
  map({ at = this.backgroundAnchor, named = false } = {}) {
    const bounds = this.bounds();
    const { signal } = this;
    const snapshot = (async () => {
      if (!bounds) return null;
      if (!at && this.multiple()) {
        const away = await this.otherScreen();
        if (signal.aborted || away == null) return null;
        if (away)
          at = {
            x: Math.floor(bounds.x + bounds.width / 2),
            y: Math.floor(bounds.y + bounds.height / 2),
          };
      }
      if (this.scope?.active) {
        if (at) return null;
        await this.scope.verify();
        signal.throwIfAborted();
      }
      const found = await this.access.run("snapshot", { at, named });
      if (
        signal.aborted ||
        (this.scope?.active && !(await this.scope.snapshot(found)))
      )
        return null;
      if (signal.aborted) return null;
      if (at && found?.window) {
        this.backgroundWindow ??= found.window;
        if (this.backgroundWindow !== found.window) return null;
        this.backgroundAnchor = at;
      }
      return found;
    })();
    this.looked = snapshot.then(
      (s) => s?.window || "",
      () => "",
    );
    return snapshot.then((s) => {
      const items = bounds ? controlMap(s, bounds, named) : [];
      if (at) for (const item of items) item.target.at = at;
      return items;
    });
  }
  // Where the window in use is, if `frame` doesn't say it yet. A Mac names it.
  async inUse(frame) {
    const area = this.area();
    const known = (frame) => (area && frame ? place(frame, area) : null);
    return (
      known(frame) ??
      (await this.focused())?.frame ??
      known(await this.anyFrame?.())
    );
  }
  // Whether the window with the keyboard is on another screen. True only if none
  // of it is on the shared one. Null if that isn't clear, and then nothing may
  // be sent. Windows and X11 can say at once where the window is. The place of
  // the box with the keys matters only for a window across two screens.
  async otherScreen() {
    const area = this.area();
    const known =
      this.windowFrame && area && place(await this.windowFrame(), area);
    if (known && (!overlap(known, everything) || within(known)))
      return !within(known);
    const { frame, field } = (await this.focused()) ?? {};
    const window =
      known ||
      frame ||
      (this.anyFrame && area && place(await this.anyFrame(), area));
    if (!window) return null;
    const shown = overlap(window, everything);
    if (!shown && !overlap(field, everything)) return true;
    const box = field && keysAt(field, window);
    if (box && !within(box)) return null;
    // As on a single screen, a little of a window can be out of view.
    return mostly(shown, window) ? false : null;
  }
  // When the person types in another window, the only safe click is a native
  // press on a visible button outside that window. Never retarget a known
  // control. A second window can be visible beside the one with the keyboard.
  async backgroundButton(step, item, observation) {
    const { signal } = this;
    if (!observation || step.action !== "click" || step.x == null) stale();
    const { frame } = (await this.focused()) ?? {};
    signal.throwIfAborted();
    if (
      !frame ||
      (step.x >= frame.x &&
        step.x < frame.x + frame.w &&
        step.y >= frame.y &&
        step.y < frame.y + frame.h)
    )
      stale();
    if (!item && !this.backgroundWindow) {
      const bounds = this.bounds();
      if (!bounds) stale();
      const at = {
        x: Math.floor(bounds.x + (step.x * bounds.width) / 1000),
        y: Math.floor(bounds.y + (step.y * bounds.height) / 1000),
      };
      const controls = await this.map({ at });
      signal.throwIfAborted();
      item = hit(controls, step.x, step.y);
    }
    if (!centerButton(step, item)) throw Error(needsFocus);
    const { control, window } = item.target;
    this.backgroundWindow ??= window;
    if (this.backgroundWindow !== window) stale();
    item.target.at ??= {
      x: Math.floor(control.x + control.width / 2),
      y: Math.floor(control.y + control.height / 2),
    };
    this.backgroundAnchor = item.target.at;
    return item;
  }
  // Who would get a key now. Only an opaque ID and a place, never a name or text.
  async focused() {
    const bounds = this.access.focus && this.bounds();
    const hands = this.hands();
    const at =
      (bounds && (await this.access.focus())) ?? (await this.windowAt?.());
    // Hyprland measures a window on its own display. With a scale on X11, the
    // places of controls mean nothing, but a window is still known in pixels.
    const screen = at && (at.bounds ?? bounds ?? this.area());
    if (!screen) return null;
    const { window, source, field } = at;
    return {
      window,
      source,
      ...hands,
      frame: place(at.frame, screen),
      field: field && { id: field.id, ...place(field, screen) },
    };
  }
  // The same, for a picture that was just taken.
  async focusedIn(hands = this.hands()) {
    const { signal } = this;
    const asked = performance.now();
    const ask = () => this.focused().catch(() => null);
    let at = await ask();
    // Windows ends its reader on Stop, so a new one can still be starting.
    const starting = !at && this.access.warm?.(signal);
    if (starting && (await starting)) at = await ask();
    // A browser can name only its window the first time somebody asks. Another
    // window by then says nothing about this picture.
    for (let i = 0; i < 2 && at?.window && !at.field; i++) {
      await this.delay(80);
      if (signal.aborted) return null;
      const again = await ask();
      // What the person did since the first answer still counts.
      if (again?.window === at.window)
        at = { ...again, clicks: at.clicks, strokes: at.strokes };
    }
    if (signal.aborted) return null;
    if (!at || performance.now() - asked <= late) return at;
    // It still counts if the person did nothing meanwhile.
    const now = this.hands();
    if (
      ["clicks", "strokes"].some((k) => now[k] == null || now[k] !== hands[k])
    ) {
      // Nor does anyone know which window it was.
      if (starting) return null;
      at.field = null;
    }
    return at;
  }
  // Call this with each picture as soon as it's taken for a request. A model can
  // act on it seconds later, and by then somebody may have chosen another box.
  // Without an answer from that moment, the whole screen has to look the same.
  // `hands` is how often the person had clicked and pressed a key just before.
  saw(frame, hands) {
    const { sights } = this;
    if (frame) {
      this.newest = frame;
      this.newestHands = hands ?? null;
    }
    if (!frame || !this.access.focus || sights.has(frame)) return;
    const focus = this.focusedIn(hands).then((at) => {
      if (!at && sights.get(frame) === focus) sights.delete(frame);
      if (at) Object.assign(at, hands);
      return at;
    });
    sights.set(frame, focus);
    if (sights.size > 3) sights.delete(sights.keys().next().value);
  }
  // Bind the review to the exact control shown, even when several have
  // the same name. Never replace it with a new snapshot at this position.
  async select(item) {
    this.capture = null;
    const { signal } = this;
    if ((await this.access.run("matches", item.target)) !== true) stale();
    signal.throwIfAborted();
    const frame = await this.read();
    signal.throwIfAborted();
    if (!frame || hit([item], item.x, item.y) !== item) stale();
    this.observation = { frame, map: [item], exact: true };
  }
  async point(text, language) {
    const target = pointTarget(text, language);
    if (!target) return false;
    const { signal } = this;
    const item = findLabel(await this.map({ named: true }), target);
    if (
      !item ||
      signal.aborted ||
      (await this.access.run("matches", item.target)) !== true ||
      signal.aborted
    )
      return false;
    // The Windows hit test uses the center pixel, before rounding to the
    // public grid. A label needs only this location, never the control.
    const { x, y, width, height } = item.target.control;
    this.showLabel(
      {
        action: "label",
        text: target.label,
        x: item.x,
        y: item.y,
      },
      { x: Math.floor(x + width / 2), y: Math.floor(y + height / 2) },
    );
    return true;
  }
  // Start a read only for a command, never for idle live video. Without
  // permission to share labels, model inference starts without waiting for it.
  async observe(frame, share = false, { named = false } = {}) {
    this.capture = null;
    if (!frame) {
      this.observation = null;
      this.access.close();
      return "";
    }
    this.hovered = null;
    // The AI sees what became of its last steps, so it can tell how it went.
    if (frame === this.newest) {
      this.strayed = this.skipped = false;
      // It still has to hear about a step that changed nothing.
      if (this.lost) {
        this.lost = false;
        this.unverified = this.unseen;
        this.unverifiedClick &&= this.unseen;
      }
      this.notice(frame);
    }
    const current = (this.observation = {
      frame,
      map: this.map({ named }),
      focus: this.sights.get(frame) ?? null,
      hands: frame === this.newest ? this.newestHands : null,
      app: this.front()?.id,
    });
    const capture = (this.capture = { observation: current, used: false });
    if (share !== true) {
      // An unshared map is speculative. Keep a rejection for its consumer
      // without letting a cancelled, unused lookup escape the session.
      current.map.catch(() => {});
      return "";
    }
    const controls = await current.map;
    if (
      this.observation !== current ||
      capture !== this.capture ||
      capture.used
    )
      return "";
    capture.refs = new Map();
    return hints(controls, capture.refs, { buttonsOnly: this.scope?.active });
  }
  // The connector keeps this closure locally alongside the pending model
  // response. Two identical images are still two separate observations.
  bind(frame, dispatch) {
    const { capture, signal } = this;
    if (!frame || capture?.observation.frame !== frame) stale();
    const check = () => {
      signal.throwIfAborted();
      if (this.capture !== capture) stale();
    };
    const target = (request, refs) => {
      const item = refs?.get(request.ref);
      if (!item) stale();
      const step = { action: "click", effect: request.effect, ...center(item) };
      return { item, step };
    };
    // Whether the call ended before anything in it was sent.
    const unsent = () => !!capture.unsent;
    const run = async (steps, region) => {
      check();
      if (capture.used || capture.observation !== this.observation) stale();
      capture.used = true;
      const { refs } = capture;
      capture.refs = null;
      const request = referenceStep(steps);
      if (request) {
        if (region) stale();
        const { item, step } = target(request, refs);
        if ((await this.access.run("matches", item.target)) !== true) stale();
        check();
        if (capture.observation !== this.observation) stale();
        // Use the regular click path for review, takeover and postconditions.
        // Carry the exact chosen control privately, outside the action data.
        capture.goal = { step, item };
        try {
          return await dispatch([step], check);
        } finally {
          capture.goal = null;
        }
      }
      const { steps: now, note } = upToNextLook(steps);
      const result = await dispatch(now, check, region);
      return note ? [result, note].filter(Boolean).join(" ") : result;
    };
    // The same click has a different ref on every image. Compare its point
    // locally for providers that suppress repeats, but dispatch the ref.
    run.forComparison = (steps) => {
      const request = referenceStep(steps);
      if (!request) return steps;
      check();
      if (capture.used || capture.observation !== this.observation) stale();
      return [target(request, capture.refs).step];
    };
    run.unsent = unsent;
    return run;
  }
  // An app can react after the time it was given. Its result still counts then.
  // It takes more than a picture if the app itself said that it didn't work.
  notice(frame, asked = !this.asWas) {
    const seen = asked && !this.lost && this.awaited?.(frame);
    if (!seen || (seen === "elsewhere" && this.unverified)) return;
    this.awaited = this.reason = this.asWas = null;
    this.unverified = this.unverifiedClick = this.unseen = false;
    this.unmeasured = false;
    // After a click or a key, something else can have changed meanwhile. Only
    // text or a scroll that is there for sure lets the AI do the same again.
    if (seen === "certain") {
      this.retry = null;
      this.stalled = [];
      this.unclear = 0;
    }
  }
  // Whether to ask the person if the last step worked. The AI saw what a scroll
  // changed before it finished, so its answer can stand.
  get doubtful() {
    const unclear = this.unmeasured && !this.lost;
    return (this.unverified && !unclear) || this.unverifiedClick;
  }
  // Whether nothing shows yet for the last step.
  get uncertain() {
    return !!this.awaited && !this.lost;
  }
  // The AI can finish before an app reacts. Give it one more second before
  // saying that nobody can tell. This sends nothing.
  async late() {
    const { observation, signal } = this;
    const until = performance.now() + 1000;
    let last = null;
    while (this.uncertain) {
      const frame = await this.read();
      if (signal.aborted || observation !== this.observation) return;
      let seen = frame ? this.awaited(frame) : null;
      if (seen && this.asWas) {
        if (await this.asWas()) seen = null;
        if (signal.aborted || observation !== this.observation) return;
      }
      // The bar can still be fading out of one picture. A result stays.
      if (seen === "certain" || (seen && last)) this.notice(frame, true);
      last = seen;
      if (performance.now() >= until + (seen ? 200 : 0)) return;
      if (this.uncertain) await this.delay(seen ? 120 : 200);
    }
  }
  takeFrame() {
    const cached = this.cached;
    this.cached = null;
    if (!cached || performance.now() - cached.at >= 180) return null;
    return cached;
  }
  async before(
    step,
    check,
    { requireReview = false, background = false, putBack } = {},
  ) {
    const { signal, observation, capture } = this;
    this.cached = null;
    // What an earlier step knew about the person's clicks is out of date.
    this.aimed = null;
    signal.throwIfAborted();
    if (usesReference(step)) stale();
    if (
      (this.skipped || (this.unverified && !observation?.map)) &&
      mutates(step)
    )
      throw Error("Paused · Waiting for a new screen.");
    // The person clicked after Opensky's last input, and nobody has looked at
    // where the keys would go now.
    if (this.strayed && keys(step))
      throw Error("Paused · Waiting for a new screen.");
    this.answered = false;
    // The click that should have chosen where they go wasn't sent, or nobody
    // knows who has the keyboard and the screen changed.
    if (this.unplaced && keys(step) && needsReview(step)) redrawn(step);
    const click = step.action.includes("click");
    const items =
      click && step.x != null && observation
        ? await (observation.map ??= this.map())
        : [];
    let item = hit(items, step.x, step.y);
    signal.throwIfAborted();
    const goal = capture?.goal;
    if (
      goal &&
      (capture !== this.capture || goal.step !== step || goal.item !== item)
    )
      stale();
    if (
      click &&
      this.scope?.active &&
      (!centerButton(step, item) || background)
    )
      throw Error(unsupported);
    if (background) {
      // No global pointer fallback, even if the helper times out. A person
      // may have switched apps since the picture, so bind that same button
      // to its original window and hit-test it again without raising it.
      item = await this.backgroundButton(step, item, observation);
      signal.throwIfAborted();
    } else if (item?.target.at) stale();
    if (mutates(step)) {
      this.attempt = signature(step, item);
      // A redraw can also replace the control at the same point.
      if (
        this.retryPoint &&
        (repeats(this.attempt, this.retry) ||
          repeats(signature(step), this.retryPoint))
      )
        stale();
      // Changing a scroll amount, alternating two buttons or asking for
      // a different reference must not replay an unconfirmed input.
      const stalled = this.stalled.some(
        ({ attempt, point, action, direction }) =>
          (action === "type" && step.action === "type") ||
          (action === "scroll" &&
            step.action === "scroll" &&
            direction === Math.sign(step.dy)) ||
          repeats(this.attempt, attempt) ||
          (point && repeats(signature(step), point)),
      );
      if (
        repeats(this.attempt, this.retry) ||
        stalled ||
        this.stalled.length >= 3
      ) {
        this.blocked = true;
        throw Error("Paused · That action had no visible effect.");
      }
    }
    const review = needsReview(step, item);
    if (step.action === "move" && step.x != null && observation) {
      const now = await this.read();
      signal.throwIfAborted();
      return {
        hover: this.patchMatches(observation.frame, now, asClick(step)),
      };
    }
    const recheck = requireReview && observation?.recheckConditions;
    if (!click && !review) {
      // Even a scroll can follow a condition that changed during resolution.
      if (recheck) await recheck();
      signal.throwIfAborted();
      return {};
    }
    await check();
    const frame =
      (click && this.hoverFrame(step)) ||
      (observation?.frame ?? (await this.read()));
    signal.throwIfAborted();
    if (!frame) stale();
    this.aimed = null;
    const seen = keys(step)
      ? await (observation ? observation.focus : this.focusedIn())
      : null;
    signal.throwIfAborted();
    if (!observation && !this.observation)
      this.observation = { frame, map: null, focus: seen };
    // A saved sequence can outlive the connection for which someone
    // reduced model prompts. Always review its sensitive steps.
    const app = review && !background ? this.front() : null;
    const near = (other) => item && Math.abs(other.y - item.y) < 300;
    const around = items.filter(near).map(({ name }) => name);
    const kind = review ? cost(step, { item, around, app }) : null;
    // Clicking Allow, or pressing its shortcut, is the person's doing too, but
    // it changes nothing else. A long text takes a few presses.
    let allowed;
    if (review && (requireReview || this.asks(step, item, kind))) {
      const typed = this.typed;
      const words = await this.written(app, item);
      signal.throwIfAborted();
      const proposal = {
        step,
        item,
        frame,
        signal,
        kind,
        app,
        words,
        strict: needsNumber(step, kind),
      };
      const answer = await this.approve(proposal);
      if (!answer) throw Error("Action cancelled");
      allowed = answer;
      this.answered = true;
      signal.throwIfAborted();
      await this.delay(85);
      signal.throwIfAborted();
      await check(true);
      // The question was about this app. Never answer it in another one.
      if (app && this.front()?.id !== app.id) stale();
      // It also quoted words from one window, so the key must go to that one.
      if (words && !(await this.inWindow(await typed.window, item))) stale();
      signal.throwIfAborted();
    }
    const before = { frame, target: item?.target };
    // Someone chose or allowed exactly this one, so no other one will do.
    before.exact = !!(goal || allowed || background || observation?.exact);
    before.unique = item?.unique;
    before.place = {
      check,
      box: item && { x: item.left, y: item.top, w: item.w, h: item.h },
      ordinary: kind === null,
      background,
    };
    if (!allowed && !background && item && step.action === "click")
      before.watch = this.watchClick(check);
    // A target must still look as it did in the proposal after confirmation.
    // This also protects unlabelled controls and apps with no accessibility API.
    // The bar and the question can still be in the first picture after it closed,
    // so look again for a moment. A change that stays still stops the step.
    let quiet,
      late = 0,
      waited = false,
      home = click && !this.hoverFrame(step) && observation?.hands?.mouse;
    for (let looks = allowed ? 4 : 1; ;) {
      const now = await this.read();
      signal.throwIfAborted();
      let area = null;
      if (seen) {
        let at = await this.focused();
        // An app that is busy can fail to answer for a moment. Only reading.
        for (let i = 0; i < 2 && !at; i++) {
          await this.delay(50);
          signal.throwIfAborted();
          at = await this.focused();
        }
        signal.throwIfAborted();
        // Where nobody counts, such as on Linux, it may have happened.
        const did = (what) =>
          at?.[what] == null ||
          seen[what] == null ||
          at[what] - seen[what] > (allowed?.[what] ?? 0);
        const touched = did("clicks") || did("strokes");
        area = keyArea(seen, at, touched);
        if (area === false) stale();
        // They can go on to another box that looks the same. If the app doesn't
        // name it, X11 can still tell that they pressed something after Opensky.
        const { placed } = this;
        const unnamed = !(seen.field && at?.field);
        if (placed && !allowed && unnamed && (await this.pressed(placed.at)))
          redrawn(step, area, true, true);
        signal.throwIfAborted();
        // X11 doesn't count, but it can tell that nobody did anything. Then the
        // box itself is enough, as it is where clicks are counted.
        if (
          area &&
          !area.field &&
          at.clicks == null &&
          seen.field &&
          !this.patchMatches(frame, now, step, area) &&
          // Once somebody did something, that stays so.
          quiet !== false
        ) {
          quiet = await this.quietSince(seen.at);
          if (quiet === null && late++ < 3) {
            await check();
            continue;
          }
          if (quiet) area = keyArea(seen, at);
        }
        this.aimed = at;
      }
      const same =
        this.patchMatches(frame, now, step, area) ||
        (await this.lively(before, step, now, area));
      if (same) break;
      if (same === null) looks = 1;
      // A shared pointer can be in that picture, right beside the button, with
      // something lit up under it. Then the person took it to Allow.
      if (home && (await putBack?.(home))) looks = 4;
      home = null;
      if (looks === 1 && !waited && this.underBar(step, area)) {
        waited = true;
        looks = 4;
      }
      if (!--looks) {
        if (await this.painted(before, step)) break;
        if (!(await this.watchPlace(before, step, area)))
          redrawn(step, area, !!before.place?.movement);
        // Everything above counts again after that. Something can pass right
        // over the place, such as snow, so look a few times.
        looks = 4;
        continue;
      }
      await this.delay(100);
      signal.throwIfAborted();
      await check();
    }
    if (recheck) {
      await recheck();
      signal.throwIfAborted();
    }
    // An activation can itself change focus. Watch the original window up to
    // the helper's last check before sending, not while waiting for the reply.
    const verify = () => (before.verify ?? check)();
    await verify();
    // A referenced control must still answer after review. Only controls
    // without a native press use a pointer, with one last identity check
    // after any cursor movement. Pixels alone are never enough here.
    if (goal) {
      const confirm = async () => {
        if ((await this.access.run("matches", item.target)) !== true) stale();
        await verify();
        signal.throwIfAborted();
      };
      if (centerButton(step, item)) await confirm();
      else
        before.confirm = async (place) => {
          const { x, y, width, height } = item.target.control;
          if (!(
            place?.x >= x &&
            place.x < x + width &&
            place.y >= y &&
            place.y < y + height
          ))
            stale();
          await verify();
          await confirm();
        };
    }
    if (!item) {
      // A matching patch is insufficient when a different window has
      // identical pixels. Keep the original window for the final hit check.
      const focus = click && (await observation?.focus);
      signal.throwIfAborted();
      return focus ? { ...before, focus } : before;
    }
    if (centerButton(step, item)) {
      // Native activation can await a slow app. Preserve takeover while it runs.
      let paused,
        polling = false,
        finished = false;
      const poll = setInterval(async () => {
        if (polling || finished) return;
        polling = true;
        try {
          await check();
        } catch (error) {
          if (!finished && !signal.aborted && !paused) {
            paused = error;
            this.access.close();
          }
        } finally {
          polling = false;
        }
      }, 35);
      let ok;
      const hands = this.hands();
      const press = (target) =>
        this.access.run("press", { ...target, check: verify });
      try {
        ok = await press(item.target);
        if (ok === "changed" && !paused) {
          const again = await this.sameControl(before, step);
          if (again) ok = await press(again);
        }
      } finally {
        finished = true;
        clearInterval(poll);
      }
      if (paused) throw paused;
      signal.throwIfAborted();
      // It went away before anything was sent.
      if (ok === "changed") background ? stale() : redrawn(step);
      // Only a foreground button can fall back to the real pointer, and
      // only if the helper confirms it didn't send anything.
      if (goal && (ok === "unsent" || ok === "pointer")) stale();
      if (background && (ok === "unsent" || ok === "pointer"))
        throw Error(needsFocus);
      // A Windows button without InvokePattern was positively identified.
      // Require the same control again at the final pointer check. A slow
      // helper and a matching picture alone cannot substitute for that answer.
      if (ok === "pointer") {
        const watch = before.watch ?? this.watchClick(check);
        if (!watch) stale();
        return { ...before, verify: watch };
      }
      if (ok === "unsent" && before.verify) stale();
      if (ok === "unsent") return { ...before, unanswered: true };
      // Never send a second click. If the app was asked but hasn't answered, the
      // screen tells whether it worked, as after a click with the pointer.
      if (ok !== true && ok !== "sent")
        throw Error(
          "Paused · Couldn’t confirm this button. No second click was sent.",
        );
      return { pressed: true, hands };
    }
    return before;
  }
  // A page can put the same button there anew, such as after a reload or when a
  // list is brought up to date. The old one is gone then, and nothing was sent.
  // It has to be in the same window and place with the same name and state, and
  // look the same. In a list with the same button in every row, a new row can
  // have moved another one there. What tells the rows apart can be far from it,
  // so the whole row has to look the same too. And nothing else may have had
  // that name, before or after.
  async sameControl(before, step) {
    if (before.exact || !before.unique) return null;
    const again = hit(await this.map(), step.x, step.y);
    this.signal.throwIfAborted();
    const { window, control } = again?.target ?? {};
    const { target, frame } = before;
    if (
      !again?.unique ||
      window !== target.window ||
      !isDeepStrictEqual({ ...control, id: 0 }, { ...target.control, id: 0 })
    )
      return null;
    const now = await this.read();
    this.signal.throwIfAborted();
    const row = { x: 0, y: again.top, w: 1000, h: again.h };
    if (![null, row].every((area) => this.patchMatches(frame, now, step, area)))
      return null;
    this.attempt = signature(step, again);
    return (before.target = again.target);
  }
  // Only Windows can identify the foreground window synchronously and count
  // both kinds of input. Movement of the person's own pointer is harmless.
  watchClick(check) {
    const window = this.inFront();
    if (!window) return;
    const { signal, observation } = this;
    const { clicks, strokes } = this.hands();
    if (clicks == null || strokes == null) return;
    return async () => {
      signal.throwIfAborted();
      await check();
      signal.throwIfAborted();
      if (
        this.observation !== observation ||
        this.inFront() !== window ||
        this.clicks() !== clicks ||
        this.strokes() !== strokes
      )
        stale();
    };
  }
  // Opensky's own bar hides before each step, but it can still be in the pictures
  // for a moment, on a busy Mac for a quarter of a second. Whether that can be why
  // this place looks different.
  underBar(step, area) {
    const [x, y, w, h] = (this.barWas() ?? []).map((part) => part * 1000);
    if (x === undefined) return false;
    const click = !keys(step) && { x: step.x - 170, y: step.y - 120 };
    const looked = click ? { ...click, w: 340, h: 240 } : area;
    return !!overlap({ x, y, w, h }, looked ?? everything);
  }
  // An icon can briefly redraw while a typed or spoken request is pending.
  // Take at most one extra look across both pre-click checks. Never change the
  // reference picture or accept a late answer about the original control.
  async painted(before, step) {
    const { watch, target, frame } = before;
    if (!watch || before.verify) return false;
    before.verify = watch;
    await watch();
    await this.delay(100 + this.lag);
    await watch();
    if ((await this.access.run("matches", target)) !== true) stale();
    await watch();
    const now = await this.read();
    await watch();
    return this.patchMatches(frame, now, step);
  }
  // A game, a video or a lively page never stands still, so its picture can't
  // stay the same. Watch the place for a moment to tell that from a change, such
  // as a notification. Only once for each step, and nothing is sent meanwhile.
  async watchPlace(before, step, area) {
    const { place } = before;
    if (!this.movement || !place || place.movement !== undefined) return false;
    place.movement = null;
    const { signal } = this;
    let compare;
    if (!keys(step)) compare = this.movement(step, null, place.box);
    else if (area?.field) compare = this.movement(step, area, area);
    else {
      // A whole window says too little about where the keys go. If Opensky just
      // clicked in it, they go there, as long as nobody did anything since.
      const at = this.placed;
      if (!area || !at || !contains(area, at)) return false;
      place.clicked = at;
      compare = this.movement(asClick(at), null, null);
    }
    let found;
    for (let i = 0; found === undefined; i++) {
      if (i) await this.delay(100);
      signal.throwIfAborted();
      await (before.verify ?? place.check)();
      const frame = await this.read();
      signal.throwIfAborted();
      found = compare(frame);
    }
    place.movement = found;
    return !!place.movement;
  }
  // Whether the step can go ahead on such a place. The control or the box has to
  // look the same, or what's right at the pointer if the app names neither. If a
  // mistake would cost something, so does all around it that stands still.
  // A button that glows never looks the same. Then the app has to confirm that
  // it's still this one, and only an ordinary click may follow. Null means that
  // looking again can't help.
  async lively(before, step, now, area) {
    const { frame, target, place } = before;
    const { movement, ordinary, background, clicked } = place ?? {};
    if (!movement || (keys(step) && !(clicked ? area : area?.field)))
      return false;
    if (!ordinary && !movement.rest(frame, now)) return false;
    const known = keys(step) ? !clicked : target && step.action === "click";
    if (
      !movement.spot(frame, now) &&
      !(movement.itself && ordinary && known && !background)
    )
      return false;
    if (clicked) {
      const quiet = await this.quietSince(clicked.at);
      return quiet === null ? false : quiet || null;
    }
    if (!target) return true;
    const same = await this.access.run("matches", target);
    this.signal.throwIfAborted();
    return same === true || null;
  }
  // Whether nobody did anything since then. X11 can need up to a second to tell,
  // and the last picture is old by then. Null means to look again and ask again.
  async quietSince(since) {
    const from = performance.now();
    const quiet = await this.untouched(since);
    this.signal.throwIfAborted();
    return !!quiet && (performance.now() - from < 50 || null);
  }
  // Something else was drawn while the AI was thinking, such as a notification
  // or the rest of a page. The step wasn't sent, so the AI can decide again from
  // a new picture, with every check from the start. That's not a second try of
  // an input. Wait until the place is calm, because a video never is. Null means
  // that the request pauses, as it does for any other reason. `ran` has the
  // steps of this call that came before.
  async lookAgain(error, ran = []) {
    const { signal, capture, observation } = this;
    const { step, area, lively, pressed } = error?.redrawn ?? {};
    if (
      !step ||
      !observation ||
      this.looks >= 2 ||
      // Someone allowed exactly what they saw.
      this.answered ||
      capture?.goal ||
      this.scope?.active
    )
      return null;
    signal.throwIfAborted();
    const seen = await observation.focus;
    // After a key of theirs, the AI has to click the box again. That's fine as
    // long as they are still in that window and haven't moved the mouse either.
    const stayed = async () => {
      if (!pressed) return this.stayed(step, seen, observation);
      const now = await this.focused();
      if (!seen || !now || !sameWindow(seen, now)) return false;
      return this.pressed(this.placed.at);
    };
    // The first answer can take a while on X11. That's no time for the screen.
    if (!(await stayed())) return null;
    signal.throwIfAborted();
    const until = performance.now() + 1200;
    // Nothing moved if only the click is missing, and a game never gets calm.
    let calm = lively || (this.unplaced && keys(step));
    let frame = !calm && (await this.read());
    for (let i = 0; !calm; i++) {
      if (i > 10 || performance.now() >= until) return null;
      await this.delay(100);
      signal.throwIfAborted();
      const last = frame;
      frame = await this.read();
      signal.throwIfAborted();
      if (!(await stayed())) return null;
      calm = this.patchMatches(last, frame, step, area);
    }
    // Once more, because they can do something at any time.
    if (!(await stayed())) return null;
    signal.throwIfAborted();
    this.looks++;
    if (keys(step)) this.held = kindOf(step);
    this.skipped = this.unfinished = true;
    this.unplaced ||=
      pressed || step.action.includes("click") || (keys(step) && !area);
    // Then the AI has to click the box again, also if it was selected already and
    // that click showed nothing. A button that the app names is remembered by its
    // name, and stays refused.
    if (keys(step) && this.unplaced) {
      const unnamed = (attempt) => !!attempt && typeof attempt === "object";
      if (unnamed(this.retry)) this.retry = null;
      this.stalled = this.stalled.filter(({ attempt }) => !unnamed(attempt));
    }
    // Only a picture from after this counts.
    this.newest = this.cached = null;
    // The AI may answer with the same call. That's no repeat if nothing in it
    // ran, or only the click that it needs again.
    if (capture)
      capture.unsent = ran.every(
        (s) => !mutates(s) || (this.unplaced && s.action.includes("click")),
      );
    const count = ran.length;
    return [
      count && `Only the first ${count > 1 ? count + " steps" : "step"} ran.`,
      "The screen changed before the next step, so it was not sent. Remaining actions were skipped. Inspect the new image and decide again.",
      this.unplaced && clickFirst(step, this.oneStep()),
      count &&
        `${this.unplaced ? "Apart from that click, do" : "Do"} not repeat a step that ran.`,
    ]
      .filter(Boolean)
      .join(" ");
  }
  // Whether the person is still where they were when that picture was taken, as
  // far as the system says. They may click elsewhere in the same window while
  // Opensky clicks, but text could follow them into another chat.
  async stayed(step, seen, { hands, app }) {
    // An app that is busy can fail to name its window for that picture.
    if (!seen)
      return this.front()?.id === app && this.idle(hands, this.hands());
    const now = await this.focused();
    if (!now) return this.untouched(hands?.at ?? -Infinity);
    if (!sameWindow(seen, now)) return false;
    if (!keys(step)) return true;
    if (keyArea(seen, now) === false) return false;
    return this.idle({ ...seen, at: hands?.at }, now);
  }
  // Whether nobody clicked or pressed a key from one count to the next. Where
  // nobody counts, the system may still tell.
  idle(from, to) {
    if ([from, to].some((at) => at?.clicks == null || at.strokes == null))
      return this.untouched(from?.at ?? -Infinity);
    return from.clicks === to.clicks && from.strokes === to.strokes;
  }
  // Typing takes a while, and by clicking the person can choose another box, or
  // another chat in the same one. Call this before each part of the text. A page
  // that moves on by itself, such as to the next box of a code, is fine.
  stays() {
    const seen = this.aimed?.clicks ?? this.clicks();
    return () => {
      if (seen != null && this.clicks() !== seen)
        throw Error("Paused · You took control");
    };
  }
  // Opensky just brought the window at this place forward. That can uncover more
  // of it, so an ordinary click compares only what's right at the pointer. If
  // that changed as well, the AI can look again: this window is in use now.
  async cameForward(before, step) {
    const focus = await this.focused();
    this.signal.throwIfAborted();
    if (this.observation) this.observation.focus = focus;
    let area = null;
    if (before.place?.ordinary && step.x != null) {
      const { width, height } = this.bounds();
      const w = (40 * 1000) / width,
        h = (24 * 1000) / height;
      area = { x: step.x - w / 2, y: step.y - h / 2, w, h };
    }
    const now = { ...before, focus: null };
    await this.recheck(now, step, area);
    before.target = now.target;
  }
  async recheck(before, step, area) {
    const { frame, unanswered } = before;
    let { target } = before;
    const { signal } = this;
    if (before.verify) await before.verify();
    const matches = async () => {
      const answer = await this.access.run("matches", target);
      signal.throwIfAborted();
      return answer;
    };
    let same = target && (unanswered ? "late" : await matches());
    if (target && same !== "late" && same !== true) {
      target = await this.sameControl(before, step);
      same = target && (await matches());
      if (same !== true) before.exact ? stale() : redrawn(step);
    }
    if (same === "late") {
      // Pixels alone can't confirm a control after a redraw or tell whether
      // a toggle changed while the person was considering the click.
      if (
        before.confirm ||
        before.verify ||
        typeof target.control.state === "boolean"
      )
        stale();
      // The helper on Windows was too slow to say, which happens on a slow
      // computer. Then the picture decides, as it does for a control without a
      // name, and the button's window must still be the one with the keyboard.
      const at = await this.focused();
      signal.throwIfAborted();
      if (at?.window !== target.window) stale();
    }
    const now = await this.read();
    signal.throwIfAborted();
    if (
      !this.patchMatches(frame, now, step, area) &&
      !(await this.lively(before, step, now))
    ) {
      if (same === "late") stale();
      if (!(await this.painted(before, step))) {
        await this.watchPlace(before, step);
        let fine = false;
        for (let i = 0; i < 4 && before.place?.movement; i++) {
          if (i) await this.delay(100);
          signal.throwIfAborted();
          await (before.verify ?? before.place.check)();
          const again = await this.read();
          signal.throwIfAborted();
          fine = await this.lively(before, step, again);
          if (fine !== false) break;
        }
        if (!fine) redrawn(step, null, !!before.place?.movement);
      }
    }
    if (before.focus) {
      const current = await this.focused();
      signal.throwIfAborted();
      if (
        !current ||
        !sameWindow(current, before.focus) ||
        ((current.frame || before.focus.frame) &&
          !still(current.frame, before.focus.frame))
      )
        stale();
    }
    if (before.verify) await before.verify();
  }
  // A button can light up under the pointer that Opensky itself put there. The
  // spot looked the same right before, so its new look is what a click there
  // compares with. Everywhere else the earlier picture still counts.
  async hover(step, { hover } = {}) {
    if (!hover) return;
    const { signal } = this;
    let frame;
    for (let i = 0; i < 4; i++) {
      const last = frame;
      frame = await this.read();
      signal.throwIfAborted();
      if (last && this.patchMatches(last, frame, asClick(step))) break;
      await this.delay(100);
      signal.throwIfAborted();
    }
    this.hovered = { x: step.x, y: step.y, frame };
  }
  hoverFrame({ x, y }) {
    const at = this.hovered;
    return at && Math.abs(at.x - x) < 5 && Math.abs(at.y - y) < 5
      ? at.frame
      : null;
  }
  // `arrived` means the pointer was on the target when the click went out. Then
  // an unchanged picture doesn't stop what follows, such as typing into the box
  // that was clicked. The same click still can't be sent again, unless the rest
  // of its window shows an effect.
  // `handed` means the app itself was asked to press the button. That's as good
  // for the last step, but what follows needs to see a result.
  // `more` is the step that comes next, if there is one.
  // `hand` tells how often the person had clicked and pressed a key when Opensky
  // sent its input, how many of each that input added, whether keys follow,
  // which window was in front, if the system says so right away, and whether the
  // app was there.
  // `still` tells whether nobody touched the shared mouse or the keyboard since,
  // where nobody counts. False means that they moved the mouse, "used" that they
  // pressed something, and null that nobody can tell.
  async after(
    step,
    more,
    {
      arrived = false,
      handed = false,
      settle = false,
      hand,
      target,
      checkTakeover,
      still,
    } = {},
  ) {
    if (!mutates(step)) return "";
    this.newest = null;
    this.unfinished = false;
    const done = hand?.at ?? performance.now();
    const { placed } = this;
    this.placed = null;
    // They choose where the next keys go.
    if (step.action.includes("click") || step.action === "open")
      this.unplaced = false;
    // Any other input can send the words or open another conversation.
    if (!["type", "scroll"].includes(step.action)) this.typed = null;
    const { signal, observation } = this;
    const earlier = this.hoverFrame(step) || observation?.frame;
    this.hovered = null;
    if (!observation) return "";
    let hands;
    const next = async () => {
      if (checkTakeover) await checkTakeover();
      signal.throwIfAborted();
      hands = this.hands();
      const frame = await this.read();
      signal.throwIfAborted();
      if (checkTakeover) {
        await checkTakeover();
        signal.throwIfAborted();
      }
      if (!frame) throw Error("No current screen. Paused.");
      return frame;
    };
    const local =
      step.action.includes("click") &&
      Number.isFinite(step.x) &&
      Number.isFinite(step.y);
    // It can light up under the mouse, which says nothing about what it did.
    const button = { ...step, longest: this.longest() };
    const scrolling =
      step.action === "scroll" && this.scrollChanged && hand?.scroll;
    let field = step.action === "type" && this.aimed?.field;
    if (field) {
      const frame = this.aimed.frame || everything;
      field = overlap(field, frame);
      // The text goes on from there, so look for it in the whole window.
      if (tiny(field)) field = overlap(frame, everything);
    }
    // Null if much changed where it scrolled, but nobody can tell how far.
    let scrolled = false;
    const unchanged = (frame) => {
      scrolled =
        !!scrolling &&
        frame !== earlier &&
        this.scrollChanged(earlier, frame, {
          ...scrolling,
          mouse: scrolling.mouse?.(),
          dy: step.dy,
        });
      return (
        frame === earlier ||
        (local && this.patchMatches(earlier, frame, step)) ||
        (scrolling && !scrolled) ||
        (field && !this.leftText(earlier, frame, field, step.text))
      );
    };
    let frame = await next();
    let same = unchanged(frame);
    // If pictures are late, the first one can still be from before.
    for (let looks = this.lag ? 2 : 1; same && looks--;) {
      await this.delay(120);
      frame = await next();
      same = unchanged(frame);
    }
    const atFirst = same;
    // A click can fade something in, such as the ring around a text box. An app
    // that opens draws itself bit by bit, and a text box completes a word. Let it
    // finish, or the next step takes it for a change made by someone else. The
    // wait is bounded, because a video never stops.
    const opening = step.action === "open";
    const following = more?.action ? more : null;
    // Only the control that gets the next keys matters to them.
    const narrow = following ? keys(following) : step.action === "type";
    // When an edit or scroll is still moving, let it settle before
    // deciding whether the content actually stayed changed.
    const compared = following
      ? needsReview(following)
      : step.action !== "scroll";
    // With nothing left to do, the AI looks next.
    const looking =
      !more && (step.action === "press" || step.action.includes("click"));
    // A selected tab can sit still above the previous document for several
    // frames. Use the full bounded wait before sharing the new document.
    const switchingTab =
      looking &&
      step.action === "click" &&
      target?.control?.role === "tab" &&
      target.control.state === false;
    const turned = () => !this.patchMatches(earlier, frame, { action: "wait" });
    // Keys can take a moment to show, such as the first shortcut after an app
    // starts. Giving up too early would drop the steps that come after them.
    // Where nobody counts the person's clicks, a late change could be theirs.
    const late =
      same &&
      !!following &&
      ["press", "type"].includes(step.action) &&
      !field &&
      hand?.clicks != null;
    let at = null,
      previous = null,
      waiting = false,
      quiet = 0;
    if (
      settle &&
      (looking ||
        scrolling ||
        field ||
        (local ? arrived || !same : opening || late || (!same && compared)))
    ) {
      const before = opening ? await observation.focus : null;
      // An app can take seconds to open the first time. What follows is for it,
      // so wait for the requested app even if an unrelated window appears first.
      const behind = () =>
        hand?.window
          ? [null, hand.window].includes(this.inFront() ?? null)
          : !!before && !!at && sameWindow(before, at);
      const patience = following && !hand?.there ? 3000 : 0;
      // Its window can be in front before anything is drawn in it. Only that
      // part of the screen tells. A clock elsewhere can change any time.
      const blank = () => {
        const area = overlap(at?.frame, everything);
        if (at?.frame && !area) return same;
        return this.patchMatches(earlier, frame, { action: "wait" }, area);
      };
      const [rounds, limit] = opening
        ? [patience ? 45 : 10, 2000]
        : local
          ? [6, 1200]
          : looking
            ? [5, 1000]
            : late
              ? [7, 900]
              : [4, 800];
      const until = performance.now() + limit;
      signal.throwIfAborted();
      at = await this.focused();
      let moved = looking && turned();
      for (let i = 0; i < rounds; i++) {
        // Until something shows, a slow computer gets more time in each round.
        // An answer that nothing happened makes an AI click again.
        const nothing = looking ? !moved : same || waiting;
        await this.delay(nothing ? 100 + this.lag : 100);
        signal.throwIfAborted();
        const last = (previous = frame),
          from = at;
        [frame, at] = await Promise.all([next(), this.focused()]);
        signal.throwIfAborted();
        // A pane can bounce back at the end of a document. A field can
        // reject a value after briefly displaying it. Check the final view.
        if (scrolling || field) {
          if (frame !== last) same = unchanged(frame);
        } else same &&= unchanged(frame);
        // A button that lit up under the pointer and went dark again isn't it.
        moved = looking && turned();
        waiting =
          opening && ((!hand?.there && behind()) || hand?.atApp?.() === false);
        const early = opening && patience > 0 && (waiting || blank());
        const area = keyArea(from, at);
        const calm =
          area !== false &&
          !from === !at &&
          (frame === last ||
            (this.patchMatches(
              last,
              frame,
              { action: "wait" },
              narrow ? area : null,
            ) &&
              (!local || this.patchMatches(last, frame, step))));
        quiet = calm ? quiet + 1 : 0;
        const done = looking
          ? moved || i > 2
          : !early && ((!same && !waiting) || i > (opening || late ? 4 : 1));
        // A button can light up long before what it does shows. If pictures are
        // late, that needs more time than a change anywhere else.
        const lit = () =>
          this.lag > 0 &&
          local &&
          moved &&
          quiet < 4 &&
          this.patchMatches(earlier, frame, { action: "wait" }, null, button);
        if (
          !switchingTab &&
          done &&
          quiet >= (opening || looking ? 2 : 1) &&
          !lit()
        )
          break;
        if (performance.now() >= until + (early ? patience : 0)) break;
      }
    }
    signal.throwIfAborted();
    const hidden = opening && hand?.atApp?.() === false;
    if (hidden) same = true;
    const captured = performance.now();
    const expected = expectedState(step, target?.control);
    let unconfirmed = false;
    if (expected != null) {
      // Reuse the original window, control identity and hit test. Ask once,
      // after settling, without sending input or sharing the result.
      signal.throwIfAborted();
      const matches = await this.access.run("matches", {
        ...target,
        control: { ...target.control, state: expected },
      });
      signal.throwIfAborted();
      unconfirmed = matches !== true;
    }
    const landed = local && (arrived || (handed && !more)) && expected == null;
    let sent = same && landed;
    // Linux doesn't count the person's clicks. They may have chosen another chat
    // or window meanwhile, and the text must not follow them there. If they can
    // have used a key for that, the whole window has to look as it did. What
    // changed late can be theirs too, or only the mouse pointer on X11.
    let used = false,
      disturbed = false,
      alone = hand?.clicks != null;
    if (still && landed && (same || hand?.keys)) {
      const from = await observation.focus;
      const quiet = await still();
      signal.throwIfAborted();
      used = quiet === "used";
      alone ||= quiet === true;
      const window = keyArea(from, at, true);
      const theirs =
        (!!from && !!at && !sameWindow(from, at)) ||
        (quiet === null
          ? window === false ||
            !this.patchMatches(earlier, frame, { action: "wait" }, window)
          : quiet !== true);
      if (atFirst && theirs) {
        same = true;
        sent = false;
        disturbed = true;
      }
    }
    // The app took a press without the mouse. Where nobody counts, the time
    // since the last input can still tell that nobody did anything meanwhile.
    if (!alone && handed && sent && !more && step.effect === "none") {
      alone = (await this.untouched(done)) === true;
      signal.throwIfAborted();
    }
    // The next keys go where this click was, or where the last one was if this
    // only typed there. A shortcut, a scroll or another window can change that.
    const clicks = ["click", "double_click"].includes(step.action);
    const spot = clicks
      ? local && arrived && step
      : step.action === "type" && placed;
    const window = spot && at && (await observation.focus);
    signal.throwIfAborted();
    if (window && sameWindow(window, at))
      this.placed = { x: spot.x, y: spot.y, at: done };
    // What follows would go to the wrong place if the old window still has the
    // keys after opening an app, or another box after typing. Look again first.
    // So would they after the person clicked something meanwhile.
    // Keys can also come in another call that the AI made without looking. Only
    // a click says again where they go.
    const again = this.strayed && !step.action.includes("click");
    const did = (what) =>
      hand?.[what] != null && this[what]() - hand[what] > (hand.own[what] ?? 0);
    this.strayed = again || did("clicks") || did("strokes") || used;
    // A page that goes on to another box by itself took the text, as for each
    // digit of a code.
    const box = at?.field?.id;
    if (field && box && !this.strayed && sameWindow(this.aimed, at))
      same &&= frame === earlier || box === this.aimed.field.id;
    const clicked = this.strayed && !!hand?.keys;
    const lost =
      !!more &&
      (clicked ||
        waiting ||
        (step.action === "type" && elsewhereNow(this.aimed, at)));
    this.lost = lost;
    // The keys that were meant to follow are still missing.
    this.unfinished = lost && clicked;
    // They pressed a key right after the click, and stayed in that window.
    const from = this.unfinished && landed && (await observation.focus);
    signal.throwIfAborted();
    const pressed =
      step.action === "click" &&
      !did("clicks") &&
      !!from &&
      !!at &&
      sameWindow(from, at);
    if (pressed) this.unplaced = !at.field;
    // The AI can need that click again to get back into the box, so it's no
    // failed one. But a button can do something twice.
    const anew = pressed && !target && this.looks < 2;
    if (anew) {
      this.looks++;
      this.held = kindOf(hand.keys);
      // No other input can come before a click in the same call.
      if (this.capture) this.capture.unsent = true;
    }
    // The arrow of a calendar turns the page far below it. If nothing else can
    // be the reason, that's what the click did, so the AI can click it again.
    // A video never comes to rest, and a clock is mostly in another window.
    // One digit in a display is enough, unless something small keeps moving.
    const whole = overlap(at?.frame, everything);
    const spared = handed ? null : button;
    const shows = () =>
      !this.patchMatches(earlier, frame, { action: "wait" }, whole) ||
      (this.smallChange(earlier, frame, whole, spared) &&
        !this.smallChange(previous, frame, whole, spared));
    const beside =
      sent &&
      !more &&
      quiet > 1 &&
      step.effect === "none" &&
      alone &&
      !this.strayed &&
      !!whole &&
      sameWindow((await observation.focus) ?? {}, at) &&
      shows();
    signal.throwIfAborted();
    this.unseen = (same && !sent) || unconfirmed;
    this.unverified = this.unseen || lost;
    // Reaching a point lets typing follow. By itself it doesn't confirm
    // a final click when even the rest of the screen stayed the same.
    this.unverifiedClick =
      (this.unverified && local) ||
      (sent && !more && !beside && (frame === earlier || !turned()));
    // Unless what they did can be the reason for it.
    const now = this.hands();
    this.awaited =
      (this.unseen || this.unverifiedClick) && !disturbed && !this.strayed
        ? (later) => {
            if (opening && hand?.atApp?.() === false) return null;
            // Their own click or key since then can be the reason, even
            // for text in the same field or a page that moved.
            const { clicks, strokes } = this.hands();
            if (clicks !== now.clicks || strokes !== now.strokes) return null;
            if (scrolling || field) return unchanged(later) ? null : "certain";
            if (local && !unchanged(later)) return "here";
            if (this.patchMatches(earlier, later, { action: "wait" }))
              return null;
            return local ? "elsewhere" : "here";
          }
        : null;
    // A focus ring around a checkbox isn't its tick. But one that got its tick
    // late, or that left the list with its finished task, did react. Without an
    // answer, nobody can tell.
    this.asWas = unconfirmed
      ? async () => (await this.access.run("matches", target)) !== false
      : null;
    // A long scroll can leave nothing to compare. The AI sees where it went, so
    // it may go on, but not forever.
    const unmeasured = same && scrolled === null;
    this.unclear = unmeasured ? this.unclear + 1 : same ? this.unclear : 0;
    this.unmeasured = unmeasured && this.unclear <= mostUnclear;
    this.retry =
      (same && !anew && !beside && !this.unmeasured) || unconfirmed
        ? this.attempt
        : null;
    this.retryPoint = unconfirmed ? signature(step) : null;
    if (this.unverified || this.unverifiedClick) {
      this.reason = unconfirmed ? "state" : local ? "click" : step.action;
      if (
        this.attempt &&
        !anew &&
        !this.unmeasured &&
        this.stalled.length < 3
      ) {
        // Store no extra typed text. A failed typing action is enough to
        // require the person to check the field before any more typing.
        this.stalled.push({
          attempt: step.action === "type" ? null : this.attempt,
          point: local ? signature(step) : null,
          action: step.action,
          direction: Math.sign(step.dy || 0),
        });
      }
    } else {
      this.reason = null;
      this.stalled = [];
      // The click before a text that isn't sent works each time, and so can
      // another key. That must not let the AI try the same thing forever.
      if (!this.held || this.held === kindOf(step)) {
        this.looks = 0;
        this.held = null;
      }
    }
    this.cached = { frame, hands, at: captured };
    // Another complete call can arrive in this same model response.
    // Keep its baseline, but never reuse the previous control identities.
    const app = this.front()?.id;
    this.observation = { frame, map: null, focus: at, hands, app };
    // What was seen before this input no longer counts.
    this.sights.clear();
    if (at) this.sights.set(frame, Promise.resolve(at));
    if (lost && (clicked || !same))
      return (
        elsewhere +
        " Remaining actions were skipped." +
        (pressed && this.unplaced
          ? " " + clickFirst(hand.keys, this.oneStep())
          : "")
      );
    if (unconfirmed)
      return (
        "The app did not confirm the expected change. Do not repeat the click or assume it worked." +
        (more ? " Remaining actions were skipped." : "")
      );
    if (this.unverified && scrolling)
      return (
        (this.unmeasured
          ? "The content there changed, but Opensky could not verify how far it scrolled. Look where it is now before you decide whether to scroll again."
          : "Could not verify scrolling in the requested direction. Check the pane or its boundary. Do not repeat this input.") +
        (more ? " Remaining actions were skipped." : "")
      );
    if (sent) return beside ? nearby : uncertainClick;
    return this.unverified
      ? (hidden ? notInFront : local ? uncertainClick : uncertain) +
          (more ? " Remaining actions were skipped." : "")
      : changed;
  }
}
module.exports = { Guard, needsReview, mutates, needsFocus, upToNextLook };
