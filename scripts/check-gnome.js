// Run the real app on GNOME Wayland and check that sharing ends when it should.
// GNOME asks for permission once. Keep “Remember This Selection” checked.
// It only draws a label on the screen. It makes no model calls.
const { app, BrowserWindow } = require("electron");
const { execFileSync } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isGnomeWayland } = require("../app/gnome");
const { language, translate } = require("../app/i18n");

const fail = (error) => {
  console.error(error);
  app.exit(1);
};
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
if (!isGnomeWayland(process.env))
  fail(Error("Run this in a GNOME session on Wayland."));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-gnome-"));
app.setPath("userData", dir);
// Without this a new profile opens setup instead of the bar.
fs.writeFileSync(
  path.join(dir, "preferences.json"),
  JSON.stringify({ onboarded: true, autoListen: false }),
);
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
setTimeout(() => fail(Error("GNOME check timed out.")), 120000).unref();
require("../app/codex").Server = class {
  async account() {
    return false;
  }
  close() {}
};

// GNOME shares the screen while one of these sessions exists. Its indicator
// stays for at least 5 seconds, even when sharing was shorter. Remote desktop
// sessions don't count here, because GNOME also keeps unused ones.
const sessions = () =>
  execFileSync("gdbus", [
    "introspect",
    "--session",
    "--dest",
    "org.gnome.Mutter.ScreenCast",
    "--object-path",
    "/org/gnome/Mutter/ScreenCast/Session",
  ])
    .toString()
    .match(/node u\d+/g) || [];
const others = sessions();
const sharing = () => sessions().some((s) => !others.includes(s));
async function until(check, what, limit = 2000) {
  const started = performance.now();
  while (!(await check())) {
    if (performance.now() - started > limit) throw Error("Expected " + what);
    await wait(20);
  }
  return Math.round(performance.now() - started);
}

require("../app/main");
app.whenReady().then(async () => {
  let bar;
  await until(
    () =>
      (bar = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.getURL().endsWith("bar.html") && w.isVisible(),
      )),
    "the command bar",
    10000,
  );
  const run = (code) => bar.webContents.executeJavaScript(code);
  // The last message that ended a request.
  let answer;
  const send = bar.webContents.send.bind(bar.webContents);
  bar.webContents.send = (channel, name, data) => {
    if (name === "end") answer = data.text ?? data.notice.text;
    return send(channel, name, data);
  };
  const command = (text) => {
    answer = undefined;
    return run(`sky.send("command", ${JSON.stringify(text)})`);
  };
  const label = () => command("label Hello");
  const stop = () => run('sky.send("stop")');

  // Numbering needs a local control map, which Wayland doesn't provide.
  const locale = language(
    app.getPreferredSystemLanguages()[0] || app.getLocale(),
  );
  const unavailable = translate(
    locale,
    "This desktop can’t show numbers yet. Say what to click instead.",
  );
  await until(() => run('typeof prefs === "object" && !!prefs'), "settings");
  await command("show numbers");
  await until(() => answer === unavailable, "a local response");
  assert(!sharing(), "Numbering started a screen-sharing session");

  console.log("Choose a display, allow remote interaction and click Share.");
  await run('sky.invoke("permissions", "input")');
  await until(() => !sharing(), "no sharing after the permission check");
  console.log("Permission check passed and sharing ended");

  for (const round of ["first", "fresh"]) {
    await label();
    await until(
      () => answer === "Done",
      "a label in the " + round + " session",
      30000,
    );
    assert(sharing(), "Expected sharing during the " + round + " session");
    await stop();
    const ms = await until(() => !sharing(), "no sharing after Stop");
    console.log("Stop ended the " + round + " session within", ms, "ms");
  }

  // GNOME can approve after the person has already pressed Stop.
  for (let delay = 0; delay <= 240; delay += 20) {
    await label();
    await wait(delay);
    await stop();
    await until(() => !sharing(), "no sharing after an early Stop");
    await wait(300);
    assert(!sharing(), "Sharing came back after Stop at " + delay + " ms");
  }
  console.log("Stop while GNOME was opening stayed stopped");

  // Stopping at the wrong millisecond can use up the saved permission.
  console.log("If GNOME asks again, click Share once more.");
  await label();
  await until(() => answer === "Done", "a working session", 30000);
  await stop();
  await until(() => !sharing(), "no sharing at the end");
  console.log("The next command started a fresh session");
  app.quit();
});
