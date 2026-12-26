// Opensky shows its own pointer and leaves the person's mouse alone. macOS and
// Windows have one real pointer and send a click to whatever is under it. So
// Opensky borrows it for a few hundredths of a second and puts it back where
// the hand would have left it.
const { setTimeout: wait } = require("node:timers/promises");

// On Windows, Chrome and apps built like it can count a scroll twice when the
// pointer got there less than about 45 milliseconds before.
const wheelRest = 100;

class Pointer {
  constructor({ driver, cursor, toScreen = (p) => p, delay = wait }) {
    Object.assign(this, { driver, cursor, toScreen, delay });
  }
  // Never click in the middle of somebody's drag.
  async free(check) {
    for (let i = 0; i < 100; i++) {
      await check();
      if (!this.driver.pressing?.()) return;
      await this.delay(50);
    }
    throw Error("Paused · You took control");
  }
  // `act` sends the input. It runs at most once, right after the last check.
  // `rest` is how long the pointer stays there first.
  async borrow(target, check, act, rest = 15) {
    await this.free(check);
    const home = this.cursor();
    const place = this.toScreen(target);
    // If a drag starts during the loan, let go immediately. Waiting for a
    // release here would keep the person's pointer pinned on Windows.
    const ready = async () => {
      await check();
      if (this.driver.pressing?.()) throw Error("Paused · You took control");
    };
    await this.driver.move(place);
    try {
      // Windows can keep it there, whatever the hand does.
      this.driver.pin?.(place);
      // Apps need a moment to notice what is under the pointer.
      await this.delay(rest);
      await ready();
      // A hand on the mouse may have moved it meanwhile. Moving again is safe.
      // The click itself says where it belongs.
      const now = this.cursor();
      if (now.x !== target.x || now.y !== target.y) {
        await this.driver.move(place);
        await ready();
      }
      await act(place);
      await this.delay(30);
    } finally {
      this.driver.unpin?.();
      const now = this.cursor();
      const hand = { x: now.x - target.x, y: now.y - target.y };
      // No hand gets that far in this time, or exactly back to where it
      // started. The position wasn't up to date.
      if (
        Math.hypot(hand.x, hand.y) > 200 ||
        (now.x === home.x && now.y === home.y)
      )
        hand.x = hand.y = 0;
      try {
        await this.driver.move(
          this.toScreen({
            x: Math.round(home.x + hand.x),
            y: Math.round(home.y + hand.y),
          }),
        );
      } catch {
        // Windows moves it for nobody while an app that runs as administrator
        // is in front, and the click can have opened one. The step still worked.
      }
    }
  }
}

// Opensky checks that nothing changed at a target before it clicks, and its own
// pointer is right there. macOS and Windows 11 leave it out of pictures of the
// screen. Windows 10 can't do that for a see-through window, so it fades there
// until the picture is taken.
class Unseen {
  constructor({ win, needed, showing, delay = wait }) {
    Object.assign(this, { win, needed, showing, delay, reading: 0 });
  }
  async read(picture) {
    if (!this.needed || !this.showing() || this.win.isDestroyed())
      return picture();
    if (!this.reading++) this.win.setOpacity(0);
    try {
      // A shared screen sends 24 pictures a second. Wait for a fresh one.
      await this.delay(120);
      return await picture();
    } finally {
      if (!--this.reading && !this.win.isDestroyed()) this.win.setOpacity(1);
    }
  }
}

// Use the driver's coordinate space. Grid 1000 is the last pixel of this
// display, even when a different display starts immediately beside it.
function gridPoint(bounds, { x, y }) {
  const offset = (value, extent) =>
    Math.min(extent - 1, Math.round((value * extent) / 1000));
  return {
    x: bounds.x + offset(x, bounds.width),
    y: bounds.y + offset(y, bounds.height),
  };
}

module.exports = { Pointer, Unseen, gridPoint, wheelRest };
