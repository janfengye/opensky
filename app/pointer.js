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
      try {
        const now = this.cursor();
        const hand = { x: now.x - target.x, y: now.y - target.y };
        // No hand gets that far in this time, or exactly back to where it
        // started. The position wasn't up to date.
        if (
          Math.hypot(hand.x, hand.y) > 200 ||
          (now.x === home.x && now.y === home.y)
        )
          hand.x = hand.y = 0;
        await this.driver.move(
          this.toScreen({
            x: Math.round(home.x + hand.x),
            y: Math.round(home.y + hand.y),
          }),
        );
      } catch {
        // Windows can refuse to read or move the pointer after a click.
        // Keep the result of the input, including any error it reported.
      }
    }
  }
}

// How late the shared screen can be on Windows. It sends up to 24 pictures a
// second, and what changed was in them 25 to 113 milliseconds later when
// measured.
const pictureLag = 120;

// Opensky checks that nothing changed at a target before it clicks, and its own
// pointer is right there. macOS and Windows 11 leave it out of pictures of the
// screen. Windows 10 can't do that for a see-through window, so it fades there
// until the picture is taken.
class Unseen {
  // Windows refuses while the window is hidden, even if it agrees as soon as it
  // shows. So `leftOut` asks for every picture, which takes no time.
  constructor({ win, leftOut, showing, delay = wait }) {
    Object.assign(this, { win, leftOut, showing, delay, reading: 0 });
  }
  async read(picture) {
    if (this.win.isDestroyed() || !this.showing()) return picture();
    if (this.leftOut()) {
      await this.settled;
      return picture();
    }
    this.reading++;
    clearTimeout(this.timer);
    if (!this.gone) {
      this.win.setOpacity(0);
      this.gone = this.delay(pictureLag);
    }
    try {
      await this.gone;
      return await picture();
    } finally {
      // The next picture often follows soon. It stays away until then, or each
      // of them would wait again.
      if (!--this.reading) this.timer = setTimeout(() => this.show(), 300);
    }
  }
  // From now on, Windows leaves out what was in its pictures before, such as a
  // label. The latest one can still have it.
  leave() {
    this.settled = this.delay(pictureLag);
  }
  // Right away, such as when it starts to move. Never in a picture.
  show() {
    if (this.reading || !this.gone) return;
    clearTimeout(this.timer);
    this.gone = null;
    if (!this.win.isDestroyed()) this.win.setOpacity(1);
  }
}

// Use the driver's coordinate space. Grid 1000 is the last pixel of this
// display, even when a different display starts immediately beside it. A place
// belongs to the pixel that it's in. Rounded up, the last half pixel of
// Maximize would be on Close. The tiny amount makes up for how numbers are
// stored, so a pixel's own place always leads back to it.
function gridPoint(bounds, { x, y }) {
  const offset = (value, extent) =>
    Math.min(extent - 1, Math.floor((value * extent) / 1000 + 1e-6));
  return {
    x: bounds.x + offset(x, bounds.width),
    y: bounds.y + offset(y, bounds.height),
  };
}

module.exports = { Pointer, Unseen, gridPoint, pictureLag, wheelRest };
