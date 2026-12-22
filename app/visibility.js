// XWayland can focus a bar that Hyprland was asked to show without focus.
// Remember the foreground just before showing it. A blur by itself is not
// proof that the compositor returned the keyboard to that window.
function remap(win, driver) {
  const controller = new AbortController();
  const { signal } = controller;
  const { webContents } = win;
  const { promise, resolve } = Promise.withResolvers();
  const attempt = { hidden: true, promise, cancel: () => finish(false) };
  let target, timer, focused, started, released, blurred;
  function finish(result) {
    if (signal.aborted) return;
    controller.abort();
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
  function blur() {
    if (!started) return finish(false);
    blurred = true;
    if (released) finish(target);
  }
  async function focus() {
    if (focused || !target || target.pid === process.pid) return finish(false);
    focused = true;
    try {
      const active = await driver.activeWindow(signal);
      if (signal.aborted) return;
      if (win.isDestroyed() || !win.isFocused() || active?.pid !== process.pid)
        return finish(false);
      started = true;
      await driver.release(signal);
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
    clearTimeout(timer);
    // A timeout can end the watch, never approve a pending release.
    timer = setTimeout(
      () => finish(!focused && !win.isDestroyed() && !win.isFocused()),
      250,
    );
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
  driver
    .activeWindow(signal)
    .catch(() => null)
    .then((previous) => {
      if (attempt.hidden) reveal(previous);
    });
  return attempt;
}

// Only restore a window we parked ourselves. User-initiated hides take priority.
class Visibility {
  constructor(win, driver) {
    this.win = win;
    if (driver?.hypr) this.hypr = driver;
  }
  cancelFocus() {
    if (this.handoff?.hidden) this.parked = true;
    this.handoff?.cancel();
    this.handoff = null;
  }
  reveal() {
    if (!this.hypr) return this.win.showInactive();
    this.cancelFocus();
    this.handoff = remap(this.win, this.hypr);
  }
  async returned(signal, expected) {
    const attempt = this.handoff;
    const result = attempt ? await attempt.promise : true;
    if (!result || attempt !== this.handoff || signal.aborted) return false;
    const target = expected ?? result;
    if (target !== true) {
      const same = (window) =>
        window?.pid === target.pid && window.address === target.address;
      if (result !== true && !same(result)) return false;
      const current = await this.hypr.activeWindow(signal).catch(() => null);
      if (!same(current)) return false;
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
    this.win.hide();
    return true;
  }
  // Temporarily reveal a bar we hid for capture. Hide it again before
  // rechecking the target, unless the user has taken focus.
  review(visible) {
    if (!this.parked || this.win.isDestroyed()) return;
    if (visible) this.reveal();
    else if (this.handoff?.hidden) this.cancelFocus();
    else if (!this.win.isFocused()) this.win.hide();
  }
  restore(recover = true) {
    if (!this.parked) return;
    this.parked = false;
    if (!this.win.isDestroyed() && !this.win.isVisible())
      recover ? this.reveal() : this.win.showInactive();
  }
}

// The pointer lives in a display-sized window. Keep it out of Mac AX hit
// tests until the last scan finishes, respecting any intervening clear.
class MarkVisibility {
  constructor(window) {
    this.window = window;
    this.reading = 0;
    this.deferred = false;
  }
  show() {
    if (this.reading) this.deferred = true;
    else this.window().showInactive();
  }
  hide() {
    this.deferred = false;
    this.window().hide();
  }
  async behind(read) {
    this.reading++;
    try {
      const win = this.window();
      if (win && !win.isDestroyed() && win.isVisible()) {
        this.deferred = true;
        win.hide();
      }
      return await read();
    } finally {
      this.reading--;
      if (!this.reading && this.deferred) {
        this.deferred = false;
        const win = this.window();
        if (win && !win.isDestroyed()) win.showInactive();
      }
    }
  }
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

// Give the keyboard back to the window people came from. Windows can leave the
// bar focused after both steps, and Opensky would take that for a takeover.
function letGo(win, target, focus, platform = process.platform) {
  win.blur();
  if (target) focus?.(target);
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
  Visibility,
  MarkVisibility,
  everywhere,
  letGo,
  mail,
  onTop,
  trueFocus,
  watchActiveWindow,
};
