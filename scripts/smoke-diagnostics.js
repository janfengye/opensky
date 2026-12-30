// Drive the real settings renderer and IPC. The test supplies its own image,
// keyboard target and pointer. No desktop or microphone is opened.
const assert = require("node:assert/strict");
const { ipcMain, screen } = require("electron");
module.exports = async function testChecks({
  bar,
  driver,
  open,
  row,
  run,
  check,
  access,
  sample,
}) {
  const old = {
    send: bar.webContents.send,
    screen: access.screen,
    input: access.input,
    pointer: screen.getCursorScreenPoint,
    keyboard: driver.keyboardTarget,
    active: driver.active,
    voice: await run("prefs.voice"),
  };
  let reads = 0,
    releases = 0;
  // An X11 desktop also checks the packages that button names need.
  const rows = process.platform === "linux" ? 6 : 5;
  try {
    await run('sky.invoke("set","voice",false)');
    screen.getCursorScreenPoint = () => ({ x: 50, y: 50 });
    driver.keyboardTarget = async () => "test";
    driver.active = () => null;
    access.input = false;
    access.screen = "granted";
    bar.webContents.send = function (channel, event, data) {
      if (channel === "ui" && event === "media") {
        assert.equal(data.kind, "frame");
        assert.equal(data.windowOnly, false);
        ipcMain.emit(
          "result",
          { sender: bar.webContents, senderFrame: bar.webContents.mainFrame },
          data.id,
          ++reads === 1 ? sample : "bad",
        );
        return;
      }
      if (channel === "ui" && event === "release") releases++;
      return old.send.apply(this, arguments);
    };
    await open("access");
    const inspect = async (label) => {
      await run(row(label) + ".click()");
      await check(
        `page==="checks" && !checking && $("settings").querySelectorAll(".ln").length===${rows}`,
      );
      assert(await run("panel.scrollWidth<=panel.clientWidth"));
    };
    await inspect("Check my computer");
    assert(await run("checkResults[0].ok && checkResults.at(-1).skipped"));
    await inspect("Check again");
    assert(await run("!checkResults[0].ok && checkResults[1].ok"));
    assert.equal(reads, 2);
    assert.equal(releases, 2);
    await run('$("settings").querySelector(".head button").click()');
    await check('page === "access"');
    await open("more");
    await run(row("One window only") + ".click()");
    await check("prefs.oneWindow === true");
    await open("access");
    await inspect("Check my computer");
    assert(await run("checkResults[0].skipped"));
    assert.equal(reads, 2);
    await open("more");
    await run(row("One window only") + ".click()");
    await check("prefs.oneWindow === false");
  } finally {
    bar.webContents.send = old.send;
    access.screen = old.screen;
    access.input = old.input;
    screen.getCursorScreenPoint = old.pointer;
    driver.keyboardTarget = old.keyboard;
    driver.active = old.active;
    await run('sky.invoke("set","voice",' + old.voice + ")");
    await run("closeSettings()");
  }
  console.log(
    "Computer check, failed capture, cleanup and one-window restriction passed",
  );
};
