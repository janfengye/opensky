// The terminal prompt takes focus and can cover the target, and the user may
// move the pointer while answering. So a guarded batch is bound to what was on
// screen when the prompt appeared, and only runs once that is back.
const { gridPoint } = require("../pointer");
const { setTimeout: sleep } = require("node:timers/promises");

const pointer = (a) => a.includes("click") || a === "scroll";
const keyboard = (a) => a === "type" || a === "press";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const changed = () => Error("Paused · The target changed. Ask again.");
const cancelled = (signal) => {
  if (signal?.aborted) throw Error("Cancelled");
};

// About the patch main.js compares around a click, in the 0–1000 grid.
function patch({ x, y }, bounds) {
  const w = Math.min(1000, 240000 / bounds.width),
    h = Math.min(1000, 108000 / bounds.height);
  const start = (v, size) => Math.min(1000 - size, Math.max(0, v - size / 2));
  return { x: start(x, w), y: start(y, h), w, h };
}

// `review` is whether the batch will be approved. With or without a prompt,
// model keys are bound to the focused window, so they need one that can be
// read: even a pointer move can shift focus under focus-follows-mouse.
async function bindTarget(
  steps,
  screen,
  { signal, review = true, approve, patience = 15000, interval = 150 } = {},
) {
  // Every capture can be slow, and a cancelled batch must not take another.
  const read = async (promise) => {
    const value = await promise;
    cancelled(signal);
    return value;
  };
  cancelled(signal);
  const bounds = await read(screen.bounds());
  const at = await read(screen.cursor());
  // Model clicks and scrolls without a position use the latest pointer in the
  // batch, or the cursor as it was before the batch started.
  let positioned = null;
  const bound = steps.map((s) => {
    if (
      s.x != null &&
      s.y != null &&
      (s.action === "move" || pointer(s.action))
    ) {
      positioned = { x: s.x, y: s.y };
      return s;
    }
    if (!review || !pointer(s.action) || s.x != null) return s;
    if (positioned) return { ...s, ...positioned };
    const x = ((at.x - bounds.x) * 1000) / bounds.width,
      y = ((at.y - bounds.y) * 1000) / bounds.height;
    if (!(x >= 0 && y >= 0 && x < 1000 && y < 1000))
      throw Error("Pointer outside the primary display.");
    return { ...s, x, y };
  });
  // A click or open can move focus or change what is on screen, so a later
  // step whose target no longer matches stops the batch there, and the rest
  // is bound and approved again. Before that, any mismatch stops the batch.
  const first = bound.findIndex(
    (s) => s.action.includes("click") || s.action === "open",
  );
  const later = new Set(first < 0 ? [] : bound.slice(first + 1));
  const focus = async () => {
    let id = null;
    try {
      id = (await screen.focus?.()) || null;
    } catch {}
    cancelled(signal);
    return id;
  };
  const typing = bound.some((s) => keyboard(s.action));
  const window = typing ? await focus() : null;
  if (typing && !window)
    throw Error(
      "Paused · Can’t check which window has focus here, so this typing can’t be checked.",
    );
  const patches = new Map(
    bound
      .filter((s) => review && pointer(s.action))
      .map((s) => [s, patch(s, bounds)]),
  );
  const look = (s) => read(screen.crop(patches.get(s), signal));
  const expected = new Map();
  for (const s of patches.keys()) expected.set(s, await look(s));
  const shown = async (s) => same(await look(s), expected.get(s));

  const display = async () => {
    if (!same(await read(screen.bounds()), bounds)) throw changed();
  };
  // Focus and occlusion come back once the user leaves the terminal.
  const restored = async () => {
    if (window && (await focus()) !== window) return false;
    for (const s of patches.keys()) if (!(await shown(s))) return false;
    return true;
  };
  // A hover highlight and a replacement can look alike. The first
  // permission never covers changed pixels. For a single click only, ask
  // the person to inspect the new target while the pointer stays on it.
  const inspect =
    review &&
    approve &&
    bound.length === 1 &&
    bound[0].action === "click" &&
    screen.focus;
  let beforeMove;
  const inspectAgain = async (step) => {
    if (!beforeMove || (await focus()) !== beforeMove) throw changed();
    const point = gridPoint(bounds, step);
    const still = async () => {
      const current = await read(screen.cursor());
      if (current.x !== point.x || current.y !== point.y) throw changed();
      await display();
    };
    await still();
    const now = await look(step);
    await still();
    if ((await focus()) !== beforeMove || !same(await look(step), now))
      throw changed();
    await still();
    if ((await read(approve([step], signal, true))) !== true) throw changed();
    // Answering in the terminal can cover the button. Let the original
    // window return, without moving the mouse or sending an input.
    const deadline = Date.now() + patience;
    for (;;) {
      await still();
      if ((await focus()) === beforeMove) break;
      if (Date.now() >= deadline) throw changed();
      await sleep(interval, undefined, { signal });
    }
    if (!same(await look(step), now) || (await focus()) !== beforeMove)
      throw changed();
    await still();
  };
  const started = new Set();
  const mismatch = (step) => {
    if (!later.has(step) || started.has(step)) return changed();
    return Object.assign(
      Error("Paused · The target changed after a click. Ask again."),
      { retarget: step },
    );
  };
  return {
    steps: bound,
    bounds,
    // Before every input of the approved batch. A thrown error with
    // `retarget` names the first step that needs a new approval.
    async verify(step, method) {
      // After the pointer read, only ask who has the keyboard again.
      // The step has already passed its full check, so never retarget it.
      if (method === "focus") {
        if (!window || (await focus()) !== window) throw changed();
        return;
      }
      await display();
      if (inspect && method === "move" && beforeMove === undefined) {
        beforeMove = await focus();
        if (!(await shown(step))) throw changed();
      }
      const checkPatch = review && (method === "click" || method === "scroll");
      const ok = keyboard(step.action)
        ? (await focus()) === window
        : !checkPatch || (await shown(step));
      if (!ok) {
        if (!inspect || method !== "click" || started.has(step))
          throw mismatch(step);
        await inspectAgain(step);
      }
      // Moving onto a target sends nothing it could receive.
      if (method !== "move") started.add(step);
    },
    async ready({
      patience = 15000,
      interval = 150,
      onWait,
      remote = async () => false,
    }) {
      const deadline = Date.now() + patience;
      // Answering needs the terminal focused. If the typing would go to that
      // same window, it would reach the CLI's own input. If the answering
      // window can't be read, it may be that one. Only somebody who answers on
      // another computer leaves this desktop as it was.
      if (window) {
        const answered = await focus();
        if (!answered)
          throw Error(
            "Paused · Can’t check which window answered the prompt. Nothing was sent.",
          );
        if (answered === window && !(await remote(window)))
          throw Error(
            "Paused · This could type into the terminal running Opensky. Nothing was sent.",
          );
      }
      for (let waited = false; ; waited = true) {
        cancelled(signal);
        await display();
        if (await restored()) return cancelled(signal);
        if (Date.now() >= deadline) throw changed();
        if (!waited) onWait?.();
        await sleep(interval);
      }
    },
  };
}

module.exports = { bindTarget, patch, keyboard };
