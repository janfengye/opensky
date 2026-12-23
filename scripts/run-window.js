// Chromium can hold files open on Windows until the whole process exits.
// Own the temporary profile in Node so cleanup happens after Electron exits.
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { spawnSync } = require("node:child_process");
const { usesX11Overlay } = require("../app/gnome");
const name = process.argv[2];
if (name === "windows-arrows" || name === "windows-readback")
  require("./windows-arrow-fixture").checkRunner(process);
else if (name === "x11-capture")
  require("./x11-capture").checkXvfb(process.env);
else if (
  !["desktop-bench-window", "browser-smoke", "check-scroll-pictures"].includes(
    name,
  )
)
  throw Error("Unknown window test.");
const profile = mkdtempSync(join(tmpdir(), "opensky-window-test-"));
try {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const flags = usesX11Overlay(env, process.platform)
    ? ["--ozone-platform=x11"]
    : [];
  const args = [...flags, join(__dirname, name + ".js"), profile];
  if (name === "desktop-bench-window" && process.argv[3])
    args.push(resolve(process.argv[3]));
  const result = spawnSync(require("electron"), args, {
    env,
    stdio: "inherit",
    // The scroll check compares over a thousand pictures.
    timeout:
      name === "check-scroll-pictures"
        ? 240000
        : name === "desktop-bench-window" && process.argv[3]
          ? 120000
          : 75000,
    killSignal: "SIGKILL",
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(profile, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 150,
  });
}
