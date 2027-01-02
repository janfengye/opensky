// The desktop reviews guarded steps in its own window. Headless, the only
// channel the model and a pipe can't answer is the controlling terminal, so
// approval is read from /dev/tty and never from stdin. Each prompt shows a new
// code, so keys typed before it appeared, including by the model, don't count.
const fs = require("node:fs");
const tty = require("node:tty");
const { randomInt } = require("node:crypto");
const { createInterface } = require("node:readline");

function openTerminal(file = "/dev/tty") {
  let fd;
  try {
    fd = fs.openSync(file, "r+");
  } catch {
    return null;
  }
  if (!tty.isatty(fd)) {
    fs.closeSync(fd);
    return null;
  }
  return {
    input: new tty.ReadStream(fd),
    write: (text) => fs.writeSync(fd, text),
  };
}

// Escape control and format characters so model text can't move the cursor,
// clear a line or reorder what the terminal shows. Newlines and tabs stay.
const escapeCodeUnit = (u) =>
  "\\u" + u.charCodeAt(0).toString(16).padStart(4, "0");
const printable = (text) =>
  String(text).replace(/(?![\n\t])\p{C}/gu, (c) =>
    c.length === 1
      ? escapeCodeUnit(c)
      : escapeCodeUnit(c[0]) + escapeCodeUnit(c[1]),
  );
// Match the desktop approval's hidden characters. Keep the quoted text
// reversible, including a literal backslash followed by an escape.
const quote = (text) =>
  printable(JSON.stringify(text)).replace(
    /[\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0]/gu,
    escapeCodeUnit,
  );
const pointer = (a) => a === "move" || a.includes("click") || a === "scroll";

// Only the fields the runner uses for this action, already validated.
function describe({ action, x, y, dy, text }) {
  return [
    action.replaceAll("_", " "),
    pointer(action) && x != null && `at ${x / 10}% across, ${y / 10}% down`,
    action === "scroll" && `by ${dy}`,
    ["type", "press", "open", "label"].includes(action) && quote(text),
  ]
    .filter(Boolean)
    .join(" ");
}

// As long as the app waits. No answer means no.
const wait = 24000;

// Null if nobody answered in time.
function answer(lines, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const asked = Date.now();
    const timer = setTimeout(() => finish(resolve, null), wait);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      lines.removeListener("line", onLine);
      lines.removeListener("close", onClose);
    };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(value);
    };
    // After the computer slept, an answer can come before the timer runs.
    const onLine = (line) =>
      finish(resolve, Date.now() - asked < wait ? line : null);
    const onClose = () => finish(resolve, "");
    const abort = () => finish(reject, Error("Cancelled"));
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    lines.once("line", onLine);
    lines.once("close", onClose);
  });
}

function terminalApprover({
  open = openTerminal,
  code = () => String(randomInt(1000, 10000)),
} = {}) {
  return async function approve(steps, signal, changed = false) {
    // A cancelled batch must not show its prompt over the next request's.
    if (signal?.aborted) throw Error("Cancelled");
    const terminal = open();
    if (!terminal)
      throw Error(
        "Paused · Clicks and typing need approval in a terminal. Nothing was sent.",
      );
    const expected = code();
    const lines = createInterface({ input: terminal.input, terminal: false });
    try {
      terminal.write(
        (changed
          ? "\nThe target changed. Check the button under the pointer before allowing this click.\n"
          : "\nOpensky wants to:\n") +
          steps.map((s) => "  " + describe(s) + "\n").join("") +
          `Type ${expected} and press Enter to allow, anything else to refuse: `,
      );
      const reply = await answer(lines, signal);
      if (reply === null)
        throw Error("Action cancelled. Nobody answered within 24 seconds.");
      if (reply.trim() !== expected) throw Error("Action cancelled");
      if (changed) return true;
    } finally {
      lines.close();
      terminal.input.destroy();
    }
  };
}

module.exports = { terminalApprover, openTerminal, describe, printable };
