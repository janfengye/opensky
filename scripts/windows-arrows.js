// This process gets its own disposable profile from run-window.js.
const { checkRunner, exercise } = require("./windows-arrow-fixture");
checkRunner(process);
const { app, BrowserWindow, screen } = require("electron");
const { firstWheel } = require("./windows-wheel-fixture");

app.setPath("userData", process.argv[2]);
app.commandLine.appendSwitch("disable-background-networking");
app.on("window-all-closed", () => {});
const timer = setTimeout(() => app.exit(1), 20000);

async function verify() {
  const driver = require("../app/native");
  const ffi = require("koffi");
  const user = ffi.load("user32.dll");
  const send = user.func("uint32_t SendInput(uint32_t, const void *, int)");
  const at = user.func("WindowFromPoint", "void *", [
    ffi.struct({ x: "int32_t", y: "int32_t" }),
  ]);
  const ancestor = user.func("void *GetAncestor(void *, uint32_t)");
  const win = new BrowserWindow({
    width: 320,
    height: 160,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  try {
    const page = win.webContents;
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", (event) => event.preventDefault());
    const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>Arrow check</title>`;
    await win.loadURL("data:text/html," + encodeURIComponent(html));
    // Keep the fixture local and never log an unrelated key.
    await page.executeJavaScript(`
      window.arrows = [];
      for (const type of ["keydown", "keyup"]) {
        addEventListener(type, e => {
          e.preventDefault();
          const expected = ["ArrowLeft","ArrowUp","ArrowRight","ArrowDown"][e.keyCode - 37];
          if (!e.isTrusted || e.repeat || e.metaKey || e.altKey || e.shiftKey || e.ctrlKey ||
              !expected || e.key !== expected) return window.arrows.push(["unexpected"]);
          window.arrows.push([type, expected, e.code === expected ? expected : e.code ? "other" : ""]);
        });
      }
    `);
    win.show();
    win.focus();
    page.focus();
    await exercise(win, driver, send, console.log);
    const elapsed = await firstWheel({
      win,
      driver,
      toPixels: (p) => screen.dipToScreenPoint(p),
      rootAt(p) {
        const child = at(p);
        return child && ancestor(child, 2 /* GA_ROOT */);
      },
    });
    console.log(
      "One native wheel moved the local Chromium document. Verified in",
      elapsed,
      "ms",
    );
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

app
  .whenReady()
  .then(verify)
  .then(
    () => {
      clearTimeout(timer);
      app.exit(0);
    },
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
