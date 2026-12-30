const { spoken } = require("./commands");
function desktopCommand(input) {
  const line = spoken(input).trim();
  if (line === "use this window") return "window";
  if (line === "check my computer") return "check";
  if (/^(?:use this window|check my computer)\b/.test(line)) return "invalid";
}

// Probe errors, window identities, coordinates and image bytes never cross IPC.
// Check cancellation between probes, including when an OS call fails.
async function computerCheck({
  platform = process.platform,
  permissions,
  restricted,
  capture,
  display,
  focus,
  pointer,
  voice,
  speech,
  names,
  signal,
}) {
  const rows = [];
  async function probe(read) {
    signal?.throwIfAborted();
    let result;
    try {
      result = await read();
    } catch {}
    signal?.throwIfAborted();
    return result;
  }
  function add(name, ok, yes, no) {
    rows.push({ name, ok: !!ok, detail: ok ? yes : no });
  }
  const available = (value) => value === "ready" || value === "test";
  const screen =
    !restricted && available(permissions.screen) && (await probe(capture));
  add(
    "Screen capture",
    screen,
    "The test picture was discarded.",
    restricted
      ? "One window only is on. Screen test skipped."
      : platform === "win32"
        ? "Opensky couldn’t see the screen. Check screen capture in Windows Settings."
        : platform === "linux" && available(permissions.screen)
          ? "Opensky couldn’t see the screen."
          : "Turn on screen access and reopen Opensky.",
  );
  if (restricted) rows[0].skipped = true;
  const monitor = await probe(display);
  const { x, y, width, height } = monitor?.bounds || {};
  const scale = monitor?.scaleFactor;
  const valid =
    [x, y, width, height, scale].every(Number.isFinite) &&
    width > 0 &&
    height > 0 &&
    scale > 0;
  add(
    "Display",
    valid,
    width + " × " + height + " · " + Math.round(scale * 100) + "%",
    "Check your display selection in More.",
  );
  add(
    "Keyboard focus",
    available(permissions.input) && (await probe(focus)),
    "The active window was identified.",
    !focus && available(permissions.input)
      ? "This desktop can’t report keyboard focus."
      : "Check input access and focus a window.",
  );
  if (!focus && available(permissions.input)) rows.at(-1).skipped = true;
  const point = await probe(pointer);
  add(
    "Pointer",
    valid &&
      point &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      point.x >= x &&
      point.x < x + width &&
      point.y >= y &&
      point.y < y + height,
    "Position checked without clicking.",
    "Move the pointer onto the selected display.",
  );
  // Everything else works without them, so this explains what doesn't.
  if (names)
    add(
      "Button names",
      await probe(names),
      "Opensky can number buttons.",
      "Install at-spi2-core, python3-dbus and python3-xlib.",
    );
  if (voice === "off") add("Voice", true, "Voice is off.");
  else if (!available(permissions.mic))
    add("Voice", false, null, "Check microphone access.");
  else if (voice === "remote")
    add("Voice", true, "Online voice was not tested.");
  else
    add(
      "Voice",
      await probe(speech),
      "Local speech is ready.",
      "Check local speech setup.",
    );
  if (voice === "off" || (voice === "remote" && available(permissions.mic)))
    rows.at(-1).skipped = true;
  return rows;
}
module.exports = { computerCheck, desktopCommand };
