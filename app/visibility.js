const sameWindow = (a, b) => a?.pid === b.pid && a.address === b.address;

// Hyprland can give the bar the keyboard although it was asked to show it
// without. Remember the foreground just before showing it. A blur by itself is
// not proof that the compositor returned the keyboard to that window.
function remap(win, driver) {
  const controller = new AbortController();
  const { signal } = controller;
  const { webContents } = win;
  const { promise, resolve } = Promise.withResolvers();
  // `expected` until the bar gets the keyboard once. Nobody clicked it then.
  const attempt = {
    hidden: true,
    expected: true,
    promise,
    cancel: () => finish(false),
  };
  let target, timer, focused, released, blurred, quiet;
  function finish(result) {
    if (signal.aborted) return;
    controller.abort();
    attempt.expected = false;
    clearTimeout(timer);
    win.off("focus", focus);
    win.off("blur", blur);
    win.off("closed", attempt.cancel);
    webContents.off("before-input-event", input);
    webContents.off("before-mouse-event", input);
    resolve(result);
  }
  function input(_, event) {
    if (event.type === "mouseDown" || event.type === "keyDown") finish(false);
  }
  // A timeout can end the watch, never approve a pending release. The next step
  // waits for it.
  function watch(ms) {
    clearTimeout(timer);
    timer = setTimeout(
      () => finish(!focused && !win.isDestroyed() && !win.isFocused()),
      ms,
    );
  }
  function blur() {
    blurred = true;
    if (released) finish(target);
  }
  async function focus() {
    if (focused || !target || target.pid === process.pid) return finish(false);
    focused = true;
    attempt.expected = false;
    watch(250);
    try {
      let active, before;
      // Moving the mouse can bring their window back first. An answer from
      // before that is out of date.
      do {
        before = blurred;
        active = await driver.activeWindow(signal);
        if (signal.aborted) return;
        if (win.isDestroyed()) return finish(false);
      } while (blurred !== before);
      if (!sameWindow(active, target)) {
        if (blurred || !win.isFocused() || active?.pid !== process.pid)
          return finish(false);
        await driver.release(signal, target);
      }
      released = true;
      if (blurred) finish(target);
    } catch {
      finish(false);
    }
  }
  function reveal(previous) {
    if (signal.aborted || win.isDestroyed()) return finish(false);
    target = previous;
    attempt.hidden = false;
    watch(quiet ? 80 : 250);
    win.on("focus", focus);
    win.on("blur", blur);
    webContents.on("before-input-event", input);
    webContents.on("before-mouse-event", input);
    win.showInactive();
    if (!focused && win.isFocused()) focus();
  }
  // Don't hide Stop behind a slow helper.
  win.once("closed", attempt.cancel);
  timer = setTimeout(() => reveal(null), 100);
  Promise.all([
    driver.activeWindow(signal).catch(() => null),
    driver.quiet?.(signal).then(
      () => (quiet = true),
      () => {},
    ),
  ]).then(([previous]) => {
    if (attempt.hidden) reveal(previous);
  });
  return attempt;
}

// macOS can keep a window in its pictures long after it hid, until something is
// drawn again. An empty window over the screen is enough, even for a moment.
class Redraw {
  constructor(win, cover) {
    Object.assign(this, { win, cover });
  }
  soon(ms) {
    setTimeout(() => {
      // Whatever it shows was drawn after that window hid, or is on its way.
      if (this.win.isDestroyed() || this.win.isVisible()) return;
      this.cover();
      this.win.showInactive();
      this.timer = setTimeout(() => {
        if (!this.win.isDestroyed()) this.win.hide();
      }, 20);
    }, ms);
  }
  // Something else needs the window now.
  leave() {
    clearTimeout(this.timer);
  }
}

// Only restore a window we parked ourselves. User-initiated hides take priority.
class Visibility {
  // `leaving` hears about it right before the bar hides, and whether the bar
  // has been there long enough to be in the latest picture.
  constructor(win, driver, leaving = () => {}) {
    this.win = win;
    if (driver?.hypr) this.hypr = driver;
    this.leaving = leaving;
    this.shown = this.left = -Infinity;
  }
  hide() {
    if (this.win.isVisible()) {
      this.left = performance.now();
      this.leaving(this.left - this.shown > 150);
    }
    this.win.hide();
  }
  show() {
    this.shown = performance.now();
    this.win.showInactive();
  }
  cancelFocus() {
    if (this.handoff?.hidden) this.parked = true;
    this.handoff?.cancel();
    this.handoff = null;
  }
  reveal() {
    if (!this.hypr) return this.show();
    this.cancelFocus();
    this.handoff = remap(this.win, this.hypr);
  }
  async returned(signal, expected) {
    const attempt = this.handoff;
    const result = attempt ? await attempt.promise : true;
    if (!result || attempt !== this.handoff || signal.aborted) return false;
    const target = expected ?? result;
    if (target !== true) {
      if (result !== true && !sameWindow(result, target)) return false;
      const current = await this.hypr.activeWindow(signal).catch(() => null);
      if (!sameWindow(current, target)) return false;
    }
    if (
      attempt !== this.handoff ||
      signal.aborted ||
      this.win.isDestroyed() ||
      this.win.isFocused()
    )
      return false;
    this.handoff = null;
    return target;
  }
  // Automatic listening can hand focus back before the first paint on Windows.
  showOnReady(activate, listening, platform = process.platform) {
    if (platform !== "win32" || !listening) return activate();
    if (!this.parked && !this.win.isDestroyed() && !this.win.isVisible())
      this.win.showInactive();
  }
  park(point) {
    if (this.handoff?.hidden) this.cancelFocus();
    if (this.win.isDestroyed() || !this.win.isVisible() || this.win.isFocused())
      return false;
    if (point) {
      const b = this.win.getBounds();
      if (
        point.x < b.x ||
        point.y < b.y ||
        point.x >= b.x + b.width ||
        point.y >= b.y + b.height
      )
        return false;
    }
    this.parked = true;
    this.hide();
    return true;
  }
  // Temporarily reveal a bar we hid for capture. Hide it again before
  // rechecking the target, unless the user has taken focus. On Hyprland it
  // takes a moment and would land on the question, which has its own Stop.
  review(visible) {
    if (!this.parked || this.win.isDestroyed()) return;
    if (visible) {
      if (!this.hypr) this.show();
    } else if (this.handoff?.hidden) this.cancelFocus();
    else if (!this.win.isFocused()) this.hide();
  }
  restore(recover = true) {
    if (!this.parked) return;
    this.parked = false;
    if (!this.win.isDestroyed() && !this.win.isVisible())
      recover ? this.reveal() : this.show();
  }
}

// The part of a display that a window covers, from 0 to 1.
function coverage(window, { bounds }) {
  const part = (start, size, from, length) => {
    const low = Math.max(0, (start - from) / length),
      high = Math.min(1, (start + size - from) / length);
    return high > low ? [low, high - low] : null;
  };
  const across = part(window.x, window.width, bounds.x, bounds.width),
    down = part(window.y, window.height, bounds.y, bounds.height);
  return across && down && [across[0], down[0], across[1], down[1]];
}

// On every desktop and over full-screen apps. By default this also turns a Mac
// app into one without a Dock icon, each time. Opensky's windows are panels,
// which macOS shows over full-screen apps either way.
function everywhere(win) {
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
}

// Above other windows. Windows puts the usual level right behind the taskbar,
// which a full-screen window pushes down, and Opensky would go down with it.
function onTop(win, platform = process.platform) {
  win.setAlwaysOnTop(true, platform === "win32" ? "pop-up-menu" : "floating");
}

function watchActiveWindow(win, onActive, intervalMs = 200) {
  const timer = setInterval(() => {
    if (win.isDestroyed()) {
      clearInterval(timer);
      return;
    }
    if (!win.isFocused()) onActive();
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

// Give the keyboard back to the window people came from. On Windows, only the
// app in front may do that, and blur() puts whatever is next in front, even the
// taskbar. Windows can leave the bar focused after both steps, and Opensky would
// take that for a takeover.
function letGo(win, target, focus, platform = process.platform) {
  if (!target || !focus?.(target)) {
    win.blur();
    if (target) focus?.(target);
  }
  if (platform !== "win32" || !win.isVisible() || !win.isFocused())
    return false;
  win.hide();
  win.showInactive();
  if (target) focus?.(target);
  return true;
}

// Windows can refuse to give the bar the keyboard, such as while Start is open.
// Electron says it has it all the same. Nobody can type in it then, so it's no
// takeover. Without any window in front, it's too early to say.
function trueFocus(win, active) {
  const handle = win.getNativeWindowHandle().readBigUInt64LE();
  const says = win.isFocused.bind(win);
  win.isFocused = () => {
    if (!says()) return false;
    const front = active();
    return !front || front === handle;
  };
}

// A window can be painted, and shown, before its scripts run. What the app says
// until then waits here, or it would be lost.
function mail(page) {
  let waiting = [];
  page.once("did-finish-load", () => {
    const early = waiting;
    waiting = null;
    for (const message of early) page.send(...message);
  });
  return (...message) =>
    waiting ? void waiting.push(message) : page.send(...message);
}
module.exports = {
  Redraw,
  Visibility,
  coverage,
  everywhere,
  letGo,
  mail,
  onTop,
  trueFocus,
  watchActiveWindow,
};
