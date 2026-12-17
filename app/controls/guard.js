const { setTimeout: wait } = require("node:timers/promises");
const { controlMap, hints, hit, pointTarget, findLabel } = require("./map");
const { cost, needsHand } = require("./cost");

const uncertain =
  "No visible change. Inspect the next image. Do not repeat this input or assume it worked.";
const uncertainClick =
  "No visible change near the click. Inspect the new image for effects elsewhere. Do not repeat the click or assume it worked.";
const changed =
  "The screen changed. Check the result in the new image before continuing.";
const safeKey =
  /^(?:tab|shift\+tab|escape|left|right|up|down|home|end|pageup|pagedown|primary\+[lfta=\-1-9]|ctrl\+(?:shift\+)?tab)$/i;

// A model cannot grant itself permission with a "confirmed" flag or a reply.
// Unknown targets get the same review as explicitly sensitive ones.
function centerButton(step, item) {
  return (
    step.action === "click" &&
    item?.role === "button" &&
    Math.abs(step.x - item.x) <= 1 &&
    Math.abs(step.y - item.y) <= 1
  );
}
function needsReview(step) {
  // A control's name comes from the active app and cannot establish intent.
  if (step.action.includes("click")) return true;
  if (step.action === "press") return !safeKey.test(step.text);
  return ["record", "copy_region", "type"].includes(step.action);
}
const mutates = (s) =>
  s.action.includes("click") ||
  ["type", "press", "scroll", "open"].includes(s.action);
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
const stale = () => {
  throw Error("Paused · The target changed. Ask again.");
};

class Guard {
  constructor({
    access,
    bounds,
    read,
    approve,
    patchMatches,
    showLabel,
    delay = wait,
    reviewMode = () => "all",
    front = () => null,
  }) {
    Object.assign(this, {
      access,
      bounds,
      read,
      approve,
      patchMatches,
      showLabel,
      delay,
      reviewMode,
      front,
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
  reset(keepAccess = false) {
    this.controller?.abort();
    this.controller = new AbortController();
    // A numbered selection spans two commands and needs the original AX references.
    if (!keepAccess) this.access.close();
    this.observation = this.retry = this.cached = this.attempt = null;
    this.unverified = false;
    this.unverifiedClick = false;
    // Words typed for one request must never appear in a question about another.
    this.typed = null;
    this.typedBefore = false;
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
    if (item)
      return (
        item.target.window === window &&
        !!(await this.access.run("matches", item.target))
      );
    await this.map();
    return (await this.looked) === window;
  }
  map() {
    const bounds = this.bounds();
    const snapshot = bounds
      ? this.access.run("snapshot")
      : Promise.resolve(null);
    this.looked = snapshot.then(
      (s) => s?.window || "",
      () => "",
    );
    return snapshot.then((s) => (bounds ? controlMap(s, bounds) : []));
  }
  // Bind the review to the exact control shown, even when several have
  // the same name. Never replace it with a new snapshot at this position.
  async select(item) {
    const { signal } = this;
    if (!(await this.access.run("matches", item.target))) stale();
    signal.throwIfAborted();
    const frame = await this.read();
    signal.throwIfAborted();
    if (!frame || hit([item], item.x, item.y) !== item) stale();
    this.observation = { frame, map: [item] };
  }
  async point(text, language) {
    const target = pointTarget(text, language);
    if (!target) return false;
    const { signal } = this;
    const item = findLabel(await this.map(), target);
    if (
      !item ||
      signal.aborted ||
      !(await this.access.run("matches", item.target)) ||
      signal.aborted
    )
      return false;
    this.showLabel({
      action: "label",
      text: target.label,
      x: item.x,
      y: item.y,
    });
    return true;
  }
  // Start a read only for a command, never for idle live video. Without
  // permission to share labels, model inference starts without waiting for it.
  async observe(frame, share = false) {
    if (!frame) {
      this.observation = null;
      this.access.close();
      return "";
    }
    const current = (this.observation = { frame, map: this.map() });
    if (!share) return "";
    const controls = await current.map;
    return this.observation === current ? hints(controls) : "";
  }
  takeFrame() {
    const cached = this.cached;
    this.cached = null;
    return cached && performance.now() - cached.at < 180 ? cached.frame : null;
  }
  async before(step, check, { requireReview = false } = {}) {
    const { signal, observation } = this;
    this.cached = null;
    signal.throwIfAborted();
    if (this.unverified && !observation?.map && mutates(step))
      throw Error("Paused · Waiting for a new screen.");
    const click = step.action.includes("click");
    const item =
      click && step.x != null && observation
        ? hit(await (observation.map ??= this.map()), step.x, step.y)
        : null;
    signal.throwIfAborted();
    if (mutates(step)) {
      this.attempt = signature(step, item);
      if (repeats(this.attempt, this.retry))
        throw Error("Paused · That action had no visible effect.");
    }
    const review = needsReview(step, item);
    if (!click && !review) return {};
    await check();
    const frame = observation?.frame ?? (await this.read());
    signal.throwIfAborted();
    if (!frame) stale();
    if (!observation && !this.observation)
      this.observation = { frame, map: null };
    // A saved sequence can outlive the connection for which someone
    // reduced model prompts. Always review its sensitive steps.
    const app = review ? this.front() : null;
    const kind = review ? cost(step, { item, app }) : null;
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
        hand: needsHand(step, kind, item),
      };
      if (!(await this.approve(proposal))) throw Error("Action cancelled");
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
    // A target must still look as it did in the proposal after confirmation.
    // This also protects unlabelled controls and apps with no accessibility API.
    {
      const now = await this.read();
      signal.throwIfAborted();
      if (!this.patchMatches(frame, now, step)) stale();
    }
    await check();
    if (!item) return { frame };
    if (centerButton(step, item)) {
      // Native activation can await a slow app. Preserve takeover while it runs.
      let paused;
      const poll = setInterval(
        () =>
          Promise.resolve()
            .then(() => check())
            .catch((error) => {
              if (!signal.aborted && !paused) {
                paused = error;
                this.access.close();
              }
            }),
        35,
      );
      let ok;
      try {
        ok = await this.access.run("press", { ...item.target, check });
      } finally {
        clearInterval(poll);
      }
      if (paused) throw paused;
      signal.throwIfAborted();
      // A timed-out activation may have succeeded. Never send a second click.
      if (!ok)
        throw Error(
          "Paused · Couldn’t confirm this button. No second click was sent.",
        );
      return { pressed: true };
    }
    return { frame, target: item.target };
  }
  async recheck({ target, frame }, step) {
    const { signal } = this;
    if (target && !(await this.access.run("matches", target))) stale();
    signal.throwIfAborted();
    const now = await this.read();
    signal.throwIfAborted();
    if (!this.patchMatches(frame, now, step)) stale();
  }
  // `arrived` means the pointer was on the target when the click went out. Then
  // an unchanged picture doesn't stop what follows, such as typing into the box
  // that was clicked. The same click still can't be sent again.
  async after(step, more, { arrived = false, settle = false } = {}) {
    if (!mutates(step)) return "";
    // Any other input can send the words or open another conversation.
    if (!["type", "scroll"].includes(step.action)) this.typed = null;
    const { signal, observation } = this;
    if (!observation) return "";
    const next = async () => {
      signal.throwIfAborted();
      const frame = await this.read();
      signal.throwIfAborted();
      if (!frame) throw Error("No current screen. Paused.");
      return frame;
    };
    const local =
      step.action.includes("click") &&
      Number.isFinite(step.x) &&
      Number.isFinite(step.y);
    const unchanged = (frame) =>
      frame === observation.frame ||
      (local && this.patchMatches(observation.frame, frame, step));
    let frame = await next();
    let same = unchanged(frame);
    if (same) {
      await this.delay(120);
      frame = await next();
      same = unchanged(frame);
    }
    // A click can fade something in, such as the ring around a text box. Let it
    // finish, or the next step takes it for a change made by someone else.
    if (settle && local && (arrived || !same))
      for (let i = 0; i < 6; i++) {
        await this.delay(100);
        const last = frame;
        frame = await next();
        same &&= unchanged(frame);
        const still =
          frame === last || this.patchMatches(last, frame, { action: "wait" });
        if (still && (!same || i > 1)) break;
      }
    const sent = same && local && arrived;
    this.unverified = same && !sent;
    this.unverifiedClick = this.unverified && local;
    this.retry = same ? this.attempt : null;
    this.cached = { frame, at: performance.now() };
    // Another complete call can arrive in this same model response.
    // Keep its baseline, but never reuse the previous control identities.
    this.observation = { frame, map: null };
    if (sent) return uncertainClick;
    return this.unverified
      ? (local ? uncertainClick : uncertain) +
          (more ? " Remaining actions were skipped." : "")
      : changed;
  }
}
module.exports = { Guard, needsReview, mutates };
