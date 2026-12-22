// Two windows of another app, each with a text box. Opensky works in them while
// spoken-window.js checks it. Orders come in a file, and answers go to stdout.
const fs = require("node:fs");
const { app, BrowserWindow } = require("electron");
// Linux puts its own flags first.
const [profile, orders] = process.argv.slice(-2);
app.setPath("userData", profile);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("force-renderer-accessibility");
app.on("window-all-closed", () => {});
const tell = (message) =>
  process.stdout.write("APPS " + JSON.stringify(message) + "\n");

async function open(title, x) {
  const win = new BrowserWindow({
    width: 400,
    height: 300,
    x,
    y: 300,
    title,
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.on("page-title-updated", (event) => event.preventDefault());
  await win.loadURL(
    "data:text/html," +
      encodeURIComponent(
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><textarea autofocus style="width:94%;height:200px"></textarea><br><button>Count</button>`,
      ),
  );
  const run = (code) =>
    win.webContents.executeJavaScript(
      `(() => { const box = document.querySelector("textarea"); ${code} })()`,
    );
  await run(`window.count = 0;
    document.querySelector("button").onclick = (event) =>
      (event.target.textContent = "Counted " + ++window.count);
    box.focus();`);
  return { win, run };
}

app.whenReady().then(async () => {
  const other = await open("Other", 460);
  const editor = await open("Editor", 20);
  editor.win.focus();
  const work = {
    // Something that never stops moving, next to where Opensky works.
    move: () =>
      other.run(
        `clearInterval(window.moving); window.moving = setInterval(() => { document.body.style.background = "hsl(" + ((Date.now() / 9) % 360) + ",80%,60%)"; }, 60);`,
      ),
    still: () =>
      other.run(
        `clearInterval(window.moving); document.body.style.background = "#fff";`,
      ),
    clear: () =>
      Promise.all(
        [other, editor].map((w) =>
          w.run(`box.value = ""; window.count = 0;
            document.querySelector("button").textContent = "Count";`),
        ),
      ),
    read: async () =>
      tell({
        editor: await editor.run("return box.value"),
        other: await other.run("return box.value"),
        count: await editor.run("return window.count"),
      }),
    // Windows shrinks a window that moves to a display with a smaller scale.
    place: async (x, y) => {
      for (let i = 0; i < 2; i++) {
        editor.win.setBounds({ x: +x, y: +y, width: 400, height: 300 });
        await new Promise((done) => setTimeout(done, 100));
      }
    },
    // Where the middle of the button is on the desktop.
    where: async () => {
      const { x, y } = editor.win.getContentBounds();
      const at = await editor.run(
        `const r = document.querySelector("button").getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };`,
      );
      tell({ x: x + at.x, y: y + at.y });
    },
    minimize: () => editor.win.minimize(),
    restore: () => (editor.win.restore(), editor.win.focus()),
    quit: () => app.exit(0),
  };
  // The file stays, because an order written while it's being removed is lost.
  let read = 0;
  setInterval(async () => {
    let lines;
    try {
      lines = fs.readFileSync(orders, "utf8");
    } catch {
      return;
    }
    const from = read;
    read = lines.lastIndexOf("\n") + 1;
    for (const line of lines.slice(from, read).split("\n")) {
      const [order, ...values] = line.split(" ");
      await work[order]?.(...values);
    }
  }, 30);
  tell({ ready: true });
});
