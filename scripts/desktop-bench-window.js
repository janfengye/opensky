// Keep all events inside this disposable document. This runner has no
// desktop, screen-capture or provider integration.
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");
const { patchMatches } = require("../app/controls/review");
const fixture = require("./desktop-bench-fixture");
const { report } = require("./desktop-bench");
const { reportTask } = require("./report-task");
const { inventoryTask } = require("./inventory-task");

app.setPath("userData", process.argv[2]);
app.dock?.hide();
app.commandLine.appendSwitch("force-device-scale-factor", "1");

// Check pixels around a player control without clicking anything. The helper
// sees the same button throughout, even when a video frame changes behind it.
async function checkPlayer(contents) {
  const paint = (code) =>
    contents.executeJavaScript(
      code +
        "; new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())))",
    );
  const read = async () => (await contents.capturePage()).toDataURL();
  // On a busy computer, Chromium can still return the picture from before.
  const show = async (code) => {
    const last = await read();
    await paint(code);
    const end = performance.now() + 5000;
    while ((await read()) === last)
      assert(performance.now() < end, "The picture never changed");
  };
  await show(`
    document.body.innerHTML = '<div id="movie" style="position:absolute;inset:0 0 70%;background:black"></div>' +
      '<button style="position:absolute;left:45%;top:48%;width:10%;height:4%">Pause</button>';
    globalThis.movie = document.getElementById("movie")
  `);
  const frame = await read();
  const step = { action: "click", x: 500, y: 500 };
  const guard = new Guard({
    read,
    patchMatches,
    access: { close() {}, run: async (method) => method === "matches" },
  });
  const before = () => ({
    frame,
    target: { control: { id: "pause" } },
    watch: () => guard.signal.throwIfAborted(),
  });
  await show('movie.style.background = "gray"');
  await guard.recheck(before(), step);
  await show('movie.style.bottom = "0"');
  await assert.rejects(guard.recheck(before(), step), /The target changed/);
  await show('movie.style.bottom = "70%"');
  await guard.recheck(before(), step);
  console.log(
    "Player motion outside the button passed. Motion behind it paused.",
  );
}

async function main() {
  const win = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 1000,
    height: 1000,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  try {
    const html = `<!doctype html><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
      <title>Opensky desktop benchmark</title><body></body>`;
    await win.loadURL("data:text/html," + encodeURIComponent(html));
    const run = (source) => win.webContents.executeJavaScript(source);
    await report(async (name) => {
      await run(
        "globalThis.sample = (" +
          fixture.toString() +
          ")(" +
          JSON.stringify(name) +
          ", document); void 0",
      );
      return {
        snapshot: () => run("sample.snapshot()"),
        frame: () => run("sample.frame()"),
        duringApproval: () => run("sample.duringApproval()"),
        result: () => run("sample.result()"),
        click: (x, y) => run("sample.click(..." + JSON.stringify([x, y]) + ")"),
      };
    });
    await reportTask(win.webContents, process.argv[2], process.argv[3]);
    await inventoryTask(win.webContents);
    await checkPlayer(win.webContents);
  } finally {
    win.destroy();
  }
}

app
  .whenReady()
  .then(main)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error.message);
      app.exit(1);
    },
  );
