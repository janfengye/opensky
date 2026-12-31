// Only request/response vision connections can return a close-up as their
// next (and only) image. The executor never accepts a zoom action.
const {
  validate,
  modelTool,
  modelSteps,
  InvalidPlan,
  InvalidCloseup,
} = require("./commands");

const zoomInstructions =
  ' If a small target is unclear, inspect it first. Use zoom alone in steps, for example [{"action":"zoom","x":400,"y":300,"w":200,"h":150,"effect":"none"}]. Give the top left and size as whole numbers on the 0–1000 full screen. Keep w and h between 10 and 500 and the rectangle inside the screen. This only reads the screen. At most three close-ups per request.';
const detailPrompt =
  "Close-up only. Use 0 to 1000 across this image, starting at its top left. Ignore earlier coordinates. Answer, give ONE action at a point in this image, or wait to return to the full screen. Never guess.";
const firstPrompt =
  "Only the first close-up was taken. Send one zoom at a time. ";
const fullPrompt = "Full screen again. Use full-screen coordinates.";
const outdatedPrompt =
  "That part of the screen changed in the meantime, so there is no close-up. This is the full screen now. Decide again from it without the same close-up. Use full-screen coordinates.";
const wrongCloseup = {
  shape:
    "A zoom comes alone in steps, with effect none and whole numbers for x, y, w and h. Keep w and h between 10 and 500, and x + w and y + h at most 1000. To enlarge something in the app itself, use the app's own button or shortcut.",
  nested:
    "This already is a close-up. Act at one point in it, or wait to return to the full screen.",
  step: "This is a close-up. Send one move, click, double_click, right_click, label, box or line at a point in it, or one wait to return to the full screen. Anything else needs the full screen.",
  used: "There are no close-ups left for this request. Decide from the full screen.",
};
const desktopTool = (client, closeups = true) =>
  modelTool(
    client,
    closeups && typeof client.zoom === "function" ? zoomInstructions : "",
  );

function validRegion(region) {
  const { x, y, w, h } = region ?? {};
  return (
    [x, y, w, h].every(Number.isInteger) &&
    x >= 0 &&
    y >= 0 &&
    w >= 10 &&
    h >= 10 &&
    w <= 500 &&
    h <= 500 &&
    x + w <= 1000 &&
    y + h <= 1000
  );
}

const inline = (image) =>
  typeof image === "string" &&
  (image.length - image.indexOf(",") - 1) % 4 === 0 &&
  /^data:image\/(?:jpeg|png);base64,[a-zA-Z0-9+/]+={0,2}$/.test(image);

// Both crop edges round inwards, each by less than one pixel. Test them
// separately, since their combined rounding error can approach two pixels.
const epsilon = 1e-8;
function matchesCrop(box, region, bounds) {
  if (!region) return false;
  return [
    ["x", "w", bounds?.width],
    ["y", "h", bounds?.height],
  ].every(([start, size, length]) => {
    if (bounds && (!Number.isSafeInteger(length) || length <= 0)) return false;
    const edge = region[start];
    const span = region[size];
    if (!Number.isFinite(edge) || !Number.isFinite(span) || span <= 0)
      return false;
    const tolerance = length === undefined ? 2 : 1000 / length;
    const leading = edge - box[start];
    const trailing = box[start] + box[size] - (edge + span);
    return [leading, trailing].every(
      (delta) => delta >= -epsilon && delta < tolerance + epsilon,
    );
  });
}

// Fractional coordinates are intentional. Round once, in the desktop driver.
// A crop's right and bottom edges are exclusive. Never let a point fall just
// outside the area that was sent, including on a scaled display.
function inside(value, start, size, length) {
  // The input driver rounds to a logical pixel. Check that pixel too,
  // especially on a high-DPI monitor where the crop can be subpixel.
  if (length === undefined) return value < start + size;
  if (!Number.isSafeInteger(length) || length <= 0) return false;
  const pixel = Math.round((value * length) / 1000);
  return (
    pixel >= (start * length) / 1000 - epsilon &&
    pixel < ((start + size) * length) / 1000 - epsilon
  );
}
function translate(step, crop, bounds) {
  if (step.action === "wait") return step;
  const { x, y, w, h } = crop;
  const mark = ["box", "line"].includes(step.action);
  if (
    !mark &&
    !["move", "click", "double_click", "right_click", "label"].includes(
      step.action,
    )
  )
    throw new InvalidCloseup(wrongCloseup.step);
  if (![step.x, step.y].every(Number.isFinite)) throw Error("Invalid position");
  const point = {
    ...step,
    x: x + (step.x * w) / 1000,
    y: y + (step.y * h) / 1000,
  };
  if (mark) {
    point.w = Math.min((step.w * w) / 1000, 1000 - point.x);
    point.h = Math.min((step.h * h) / 1000, 1000 - point.y);
  } else if (
    !inside(point.x, x, w, bounds?.width) ||
    !inside(point.y, y, h, bounds?.height)
  ) {
    throw Error("Invalid position");
  }
  return point;
}

// In a picture of the whole screen, a small model finds the right window but often
// the button next to the one it wants. This is the part around that point. On a big
// screen, which shrinks to fit into the picture, it's in full size again.
const longest = 1440,
  part = { w: 360, h: 270 };
function around({ width, height }, { x, y }) {
  const shrunk = Math.max(1, Math.max(width, height) / longest);
  const span = (at, size, length) => {
    const long = Math.min(
      500,
      // Not more than fits into a close-up at its full size.
      Math.round((Math.min(size * shrunk, longest) * 1000) / length),
    );
    return [
      Math.round(Math.min(1000 - long, Math.max(0, at - long / 2))),
      long,
    ];
  };
  const [left, w] = span(x, part.w, width);
  const [top, h] = span(y, part.h, height);
  return { x: left, y: top, w, h };
}

class View {
  #client;
  #source;
  #run;
  #bounds;
  #last;
  #several;
  #leaving;
  #own;

  constructor(client) {
    this.#client = client;
    this.count = 0;
    // Whether this request goes on without close-ups.
    this.left = false;
  }

  async read(current, box) {
    const client = this.#client;
    // Drop the previous one-use binding before requesting any new image.
    const bound = this.#run;
    this.#run = null;
    this.#bounds = null;
    const source = this.#source;
    this.#source = null;
    if (!current()) return;
    let frame, image, region, shot, outdated;
    if (box) {
      if (!inline(source)) throw Error("Missing screen image.");
      try {
        shot = await client.zoom(box, source, bound);
      } catch (error) {
        // Nothing was sent. A page that moves on while the AI thinks is no
        // reason to end the request, but it never gets an outdated close-up.
        if (!error?.outdated) throw error;
        outdated = true;
        box = undefined;
      }
      if (!current()) return;
    }
    if (box) {
      if (
        !inline(shot?.image) ||
        !inline(shot.frame) ||
        shot.image === shot.frame ||
        shot.image === source
      )
        throw Error("Missing screen image.");
      ({ frame, image, region } = shot);
      this.#bounds = shot.bounds;
      if (!matchesCrop(box, region, this.#bounds))
        throw Error("Invalid region");
    } else {
      image = frame = await client.frame();
      if (!current()) return;
      if ((client.bind && !frame) || (client.zoom && !inline(frame)))
        throw Error("Missing screen image.");
    }
    const hint = client.observe && (await client.observe(frame, !box));
    if (!current()) return;
    this.#run = client.bind ? client.bind(frame) : (steps) => client.act(steps);
    if (typeof this.#run !== "function")
      throw Error("Paused · The target changed. Ask again.");
    if (!box && client.zoom) this.#source = frame;
    // It never hears about a part that Opensky chose itself.
    const own = this.#own;
    this.#own = own && !!box;
    const whole = [
      this.region && !own && fullPrompt,
      this.#leaving && wrongCloseup.used,
    ].filter(Boolean);
    // Said once. Later pictures show what the AI did.
    this.#leaving = false;
    const prompt = box
      ? (this.#several ? firstPrompt : "") + detailPrompt
      : outdated && !own
        ? outdatedPrompt
        : whole.join(" ");
    this.region = region;
    // Full-screen control hints belong only with full-screen pictures.
    return { image, prompt, hint: box ? "" : hint };
  }

  // Enlarges a part that Opensky chose itself. It doesn't use up the close-ups
  // that the AI can ask for.
  aim(box) {
    this.#own = !this.region && !!this.#source && !!box && validRegion(box);
    return this.#own ? box : undefined;
  }

  get canZoom() {
    return !this.region && !this.left && this.count < 3;
  }

  resolve(batch) {
    if (Array.isArray(batch) && batch.some((s) => s?.action === "zoom")) {
      const step = batch[0];
      if (this.region) throw new InvalidCloseup(wrongCloseup.nested);
      if (!this.canZoom) throw new InvalidCloseup(wrongCloseup.used);
      // It only reads the screen, so the first of several can go ahead.
      this.#several = batch.length > 1;
      if (
        batch.some((s) => s?.action !== "zoom") ||
        !this.#source ||
        step.effect !== "none" ||
        Object.keys(step).some(
          (k) => !["action", "x", "y", "w", "h", "effect"].includes(k),
        ) ||
        !validRegion(step)
      )
        throw new InvalidCloseup(wrongCloseup.shape);
      this.count++;
      const { x, y, w, h } = step;
      return { box: { x, y, w, h } };
    }
    const checked = modelSteps(
      batch,
      this.#client,
      this.region ? null : this.#run,
    );
    if (!this.region) return { steps: checked };
    if (checked.length !== 1) throw new InvalidCloseup(wrongCloseup.step);
    return {
      steps: validate([translate(checked[0], this.region, this.#bounds)]),
    };
  }

  // A small model can make the same mistake with a close-up again after it was told.
  // Nothing ran, so instead of ending there, the request goes on with the whole
  // screen and without close-ups.
  leave(error) {
    const closeup =
      error instanceof InvalidCloseup ||
      (this.region && error instanceof InvalidPlan);
    if (this.left || !closeup) return false;
    return (this.left = this.#leaving = true);
  }

  forComparison(steps) {
    return this.#run?.forComparison?.(steps) ?? steps;
  }

  // Whether those steps may come again, because they weren't sent. See lookAgain
  // in guard.js.
  get unsent() {
    return !!this.#last?.unsent?.();
  }

  act(steps) {
    const run = this.#run;
    this.#run = this.#source = null;
    if (typeof run !== "function")
      throw Error("Paused · The target changed. Ask again.");
    this.#last = run;
    return run(steps);
  }
}

module.exports = { View, around, desktopTool, validRegion, zoomInstructions };
