const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");

// The CI step supplies the source repository only for trusted pull requests
// and pushes to main. Refuse before starting Electron and again in its child.
function checkRunner({ platform, arch, env }) {
  const repo = "saadkamal/opensky";
  assert(
    platform === "win32" &&
      arch === "x64" &&
      env.GITHUB_ACTIONS === "true" &&
      env.RUNNER_ENVIRONMENT === "github-hosted" &&
      env.RUNNER_OS === "Windows" &&
      env.GITHUB_REPOSITORY === repo &&
      env.OPENSKY_ARROW_SOURCE === repo &&
      ((env.GITHUB_EVENT_NAME === "push" &&
        env.GITHUB_REF === "refs/heads/main") ||
        (env.GITHUB_EVENT_NAME === "pull_request" &&
          env.GITHUB_BASE_REF === "main")),
    "Native input requires a trusted GitHub-hosted Windows job.",
  );
}

// One fixed control pair reproduces 0.9.7's extended Up with zero wScan.
// Like driver.press, release a successful press immediately, without a wait.
function legacyUp(send) {
  const b = Buffer.alloc(40);
  b.writeUInt32LE(1);
  b.writeUInt16LE(38, 8);
  b.writeUInt32LE(1, 12);
  assert.equal(send(1, b, 40), 1);
  b.writeUInt32LE(3, 12);
  assert.equal(send(1, b, 40), 1);
}

async function exercise(win, driver, send, report) {
  const handle = win.getNativeWindowHandle().readBigUInt64LE();
  const read = () =>
    win.webContents.executeJavaScript("document.hasFocus() && window.arrows");
  const focused = () =>
    !win.isDestroyed() &&
    win.isVisible() &&
    win.isFocused() &&
    handle !== 0n &&
    driver.active() === handle;
  let lost = false;
  win.once("blur", () => {
    lost = true;
  });
  // Give the new window time to take focus once. Never take it back.
  for (let i = 0; i < 100 && !lost; i++) {
    if (focused() && (await read())) break;
    await wait(20);
  }
  const names = ["Up", "Up", "Left", "Right", "Down"];
  for (const [index, name] of names.entries()) {
    const before = await read();
    assert(
      before && !lost && !driver.typing() && !driver.pressing() && focused(),
      "The arrow fixture no longer has the keyboard.",
    );
    assert.equal(before.length, index * 2);
    if (!index) legacyUp(send);
    else driver.press(name.toLowerCase());

    // Wait only for the events. Never repeat input on a timeout.
    let entries;
    for (let i = 0; i < 100; i++) {
      entries = await read();
      assert(entries && !lost && focused(), "The arrow fixture lost focus.");
      if (entries.length >= before.length + 2) break;
      await wait(20);
    }
    const pair = entries.slice(before.length);
    assert.equal(pair.length, 2);
    for (const [i, type] of ["keydown", "keyup"].entries()) {
      const [event, key, code] = pair[i];
      assert.equal(event, type);
      assert.equal(key, "Arrow" + name);
      if (index) assert.equal(code, key);
    }
    // Some Windows or Chromium versions may fill in a missing scan code.
    report?.(
      index ? "Current" : "Zero-scan control",
      "Arrow" + name,
      "keydown / keyup",
      pair.map((entry) => entry[2] || "(empty)").join(" / "),
    );
  }
}

module.exports = { checkRunner, exercise };
