const test = require("node:test");
const assert = require("node:assert/strict");
const { computerCheck, desktopCommand } = require("../app/diagnostics");
const sample = {
  permissions: { input: "ready", screen: "test", mic: "ready" },
  capture: async () => true,
  display: () => ({
    bounds: { x: -800, y: 20, width: 800, height: 500 },
    scaleFactor: 1.5,
  }),
  focus: () => "private app",
  pointer: () => ({ x: -100, y: 75 }),
  voice: "local",
  speech: async () => true,
};

test("computer checks return only fixed labels and display measurements", async () => {
  const rows = await computerCheck(sample);
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => r.ok));
  assert.equal(rows[1].detail, "800 × 500 · 150%");
  assert.doesNotMatch(JSON.stringify(rows), /private|-100|75/);
});
test("the check says which packages are missing where buttons could be numbered", async () => {
  for (const [names, ok, detail] of [
    [async () => true, true, "Opensky can number buttons."],
    [
      async () => false,
      false,
      "Install at-spi2-core, python3-dbus and python3-xlib.",
    ],
  ]) {
    const rows = await computerCheck({ ...sample, names });
    const row = rows.find((r) => r.name === "Button names");
    assert.deepEqual(row, { name: "Button names", ok, detail });
    assert.equal(rows.at(-1).name, "Voice");
  }
});
test("a failed probe cannot mask another result or leak a raw error", async () => {
  const fail = () => {
    throw Error("private");
  };
  const rows = await computerCheck({
    ...sample,
    capture: fail,
    focus: fail,
    pointer: () => ({ x: 0, y: 21 }),
    speech: fail,
  });
  assert.deepEqual(
    rows.map((r) => r.ok),
    [false, true, false, false, false],
  );
  assert.doesNotMatch(JSON.stringify(rows), /private/);
});
test("Linux capture failures do not report a missing permission when the check ran", async () => {
  for (const capture of [
    () => false,
    () => {
      throw new Error("private capture error");
    },
  ]) {
    const [screen, display] = await computerCheck({
      ...sample,
      platform: "linux",
      capture,
    });
    assert.deepEqual(screen, {
      name: "Screen capture",
      ok: false,
      detail: "Opensky couldn’t see the screen.",
    });
    assert.equal(display.ok, true);
  }
});
test("macOS capture failures still point to screen access", async () => {
  const [screen] = await computerCheck({
    ...sample,
    platform: "darwin",
    capture: () => false,
  });
  assert.equal(screen.ok, false);
  assert.equal(screen.detail, "Turn on screen access and reopen Opensky.");
});
test("Windows capture failures point to the Windows screen capture settings", async () => {
  const [screen] = await computerCheck({
    ...sample,
    platform: "win32",
    capture: () => false,
  });
  assert.equal(screen.ok, false);
  assert.match(screen.detail, /screen capture in Windows Settings/);
});
test("no screen or speech probes when restricted, disabled, or using remote voice", async () => {
  let probes = 0;
  const count = () => {
    probes++;
    return true;
  };
  for (const voice of ["off", "remote", "local"]) {
    const rows = await computerCheck({
      ...sample,
      permissions: { mic: "allow", screen: "allow", input: "allow" },
      voice,
      focus: count,
      capture: count,
      speech: count,
    });
    assert.equal(rows[0].ok, false);
    assert.equal(rows[2].ok, false);
  }
  const rows = await computerCheck({
    ...sample,
    restricted: true,
    capture: count,
    speech: count,
    voice: "remote",
  });
  assert.match(rows[0].detail, /window/i);
  assert.equal(probes, 0);
});
test("cancelling a computer check stops the remaining probes", async () => {
  const controller = new AbortController();
  await assert.rejects(
    computerCheck({
      ...sample,
      signal: controller.signal,
      capture: () => controller.abort(),
      speech: assert.fail,
    }),
    { name: "AbortError" },
  );
});
test("only complete computer commands select a window or open Access", () => {
  assert.equal(
    desktopCommand("Hey Open Sky, please use this window!"),
    "window",
  );
  assert.equal(desktopCommand("check my computer"), "check");
  for (const end of [", please", " please.", ", please!", "。"]) {
    assert.equal(desktopCommand("Use this window" + end), "window", end);
    assert.equal(desktopCommand("check my computer" + end), "check", end);
  }
  assert.equal(desktopCommand("use this window, please wait"), "invalid");
  assert.equal(desktopCommand("use this window first"), "invalid");
  assert.equal(desktopCommand("type use this window"), undefined);
});
test("a compositor without a focus API shows a skipped check, not a false success", async () => {
  const report = await computerCheck({ ...sample, focus: undefined });
  assert.equal(report[2].ok, false);
  assert.equal(report[2].skipped, true);
  assert.equal(report[3].ok, true);
});
