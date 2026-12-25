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

// Pages that never stand still, as in games and advertisements. The text box is
// smaller, because Opensky compares the whole window for a very large one.
const waves =
  "body { background: repeating-linear-gradient(60deg, #036 0 14px, #6cf 14px 28px); background-size: 200px 200px; animation: waves 3s linear infinite } @keyframes waves { to { background-position: 400px 200px } } textarea { height: 130px !important }";
const lively = {
  waves,
  // The page shows through.
  glass: waves + "textarea, button { background: #fff9 }",
  // The button lights up and dims.
  glow: "button { animation: glow .9s ease-in-out infinite alternate } @keyframes glow { from { background: #fc6; box-shadow: 0 0 0 #f60 } to { background: #f60; box-shadow: 0 0 26px #f60 } }",
};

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
        `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><textarea autofocus style="width:94%;height:200px"></textarea><br><button>Count</button><canvas width="90" height="40" aria-hidden="true" style="position:absolute;right:20px;bottom:12px"></canvas>`,
      ),
  );
  const run = (code) =>
    win.webContents.executeJavaScript(
      `(() => { const box = document.querySelector("textarea"); ${code} })()`,
    );
  await run(`window.count = 0;
    document.querySelector("button").onclick = (event) =>
      (event.target.textContent = "Counted " + ++window.count);
    // A picture of a button, as in an app that shows another device's screen.
    const canvas = document.querySelector("canvas");
    window.paint = () => {
      const to = canvas.getContext("2d");
      to.fillStyle = window.count % 2 ? "#063" : "#036";
      to.fillRect(0, 0, 90, 40);
      to.fillStyle = "#fff";
      to.font = "24px sans-serif";
      to.fillText(window.count, 38, 29);
    };
    canvas.onclick = () => (window.count++, paint());
    paint();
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
    // One change that stays.
    tint: () =>
      editor.run(
        `window.tinted = !window.tinted;
        for (const el of [box, document.querySelector("button")])
          el.style.background = window.tinted ? "#fc6" : "#6cf";`,
      ),
    animate: (kind) =>
      editor.run(`document.getElementById("lively")?.remove();
        const css = ${JSON.stringify(lively[kind] ?? "")};
        if (css) {
          const style = document.createElement("style");
          style.id = "lively";
          style.textContent = css;
          document.head.append(style);
        }`),
    // Code editors and web terminals draw the text themselves. Their text box is
    // as small as the cursor and moves along with it.
    cursor: () =>
      editor.run(`box.style = "position:absolute;left:12px;top:12px;width:2px;" +
          "height:18px;padding:0;border:0;opacity:0;overflow:hidden;resize:none";
        const text = document.createElement("pre");
        text.style = "margin:4px;height:200px;font:15px monospace";
        document.body.prepend(text);
        const draw = () => {
          text.textContent = box.value;
          const end = document.createRange();
          end.selectNodeContents(text);
          const { right } = end.getBoundingClientRect();
          box.style.left = (box.value ? right : 12) + "px";
        };
        box.oninput = window.draw = draw;
        document.onmousedown = (event) => {
          if (event.target.localName === "button") return;
          event.preventDefault();
          box.focus();
        };`),
    clear: () =>
      Promise.all(
        [other, editor].map((w) =>
          w.run(`box.value = ""; window.count = 0; window.draw?.(); paint();
            document.querySelector("button").textContent = "Count";`),
        ),
      ),
    read: async () =>
      tell({
        editor: await editor.run("return box.value"),
        other: await other.run("return box.value"),
        count: await editor.run("return window.count"),
      }),
    // Tells about the next click in the text box, once it's there.
    clicked: async () => {
      await editor.run(
        `return new Promise((done) =>
          box.addEventListener("mousedown", () => done(), { once: true }))`,
      );
      tell({ clicked: true });
    },
    // Windows shrinks a window that moves to a display with a smaller scale.
    place: async (x, y) => {
      for (let i = 0; i < 2; i++) {
        editor.win.setBounds({ x: +x, y: +y, width: 400, height: 300 });
        await new Promise((done) => setTimeout(done, 100));
      }
    },
    // Where the middle of the button is on the desktop, or of its picture.
    where: async (what = "button") => {
      const { x, y } = editor.win.getContentBounds();
      const at = await editor.run(
        `const r = document.querySelector("${what}").getBoundingClientRect();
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
