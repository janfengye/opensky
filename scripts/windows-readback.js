// Hosted Windows CI only. Keep all input and page images in this disposable
// Electron process. No command bar, model, approval, clipboard or desktop capture.
const { checkRunner } = require("./windows-arrow-fixture");
checkRunner(process);
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { app, BrowserWindow, screen } = require("electron");
const { typeInField } = require("./windows-typing-fixture");
const { Guard } = require("../app/controls/guard");
const { foreground } = require("../app/input-guard");
const { patchMatches } = require("../app/controls/review");
const { letGo } = require("../app/visibility");

app.setPath("userData", process.argv[2]);
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("force-renderer-accessibility");
app.on("window-all-closed", () => {});
setTimeout(() => app.exit(1), 55000).unref();

function observer() {
  const env = { ELECTRON_RUN_AS_NODE: "1" };
  for (const name of [
    "SystemRoot",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramData",
    "ProgramFiles",
    "GITHUB_ACTIONS",
    "RUNNER_ENVIRONMENT",
    "RUNNER_OS",
    "GITHUB_REPOSITORY",
    "OPENSKY_ARROW_SOURCE",
    "GITHUB_EVENT_NAME",
    "GITHUB_REF",
    "GITHUB_BASE_REF",
  ])
    if (process.env[name]) env[name] = process.env[name];
  const peer = fork(require.resolve("./windows-focus-peer"), [], {
    env,
    execArgv: [],
    windowsHide: true,
  });
  const done = once(peer, "exit");
  done.catch(() => {});
  return {
    async warm() {
      const answer = once(peer, "message", {
        signal: AbortSignal.timeout(10000),
      });
      peer.send("warm");
      assert.equal((await answer)[0].ready, true);
    },
    async focus() {
      const answer = once(peer, "message", {
        signal: AbortSignal.timeout(5000),
      });
      peer.send("focus");
      return (await answer)[0].focus;
    },
    close() {
      if (peer.connected) peer.disconnect();
    },
    async closed() {
      assert.equal((await done)[0], 0);
    },
  };
}

async function until(check, reason, limit = 3000) {
  const end = performance.now() + limit;
  do {
    if (await check()) return;
    await wait(50);
  } while (performance.now() < end);
  throw Error(reason);
}

function windowForTest() {
  const win = new BrowserWindow({
    show: false,
    width: 550,
    height: 400,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  return win;
}

const url = (body) =>
  "data:text/html," +
  encodeURIComponent(
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>Local typing check</title>${body}`,
  );
const handle = (win) => win.getNativeWindowHandle().readBigUInt64LE();

async function verify() {
  const driver = require("../app/native");
  const editor = windowForTest();
  const other = windowForTest();
  const page = editor.webContents;
  const run = (script) => page.executeJavaScript(script);
  const target = handle(editor);
  let blurred = false;
  editor.on("blur", () => {
    blurred = true;
  });
  const focused = () =>
    !blurred &&
    !editor.isDestroyed() &&
    editor.isVisible() &&
    editor.isFocused() &&
    page.isFocused() &&
    driver.active() === target;
  const display = screen.getPrimaryDisplay();
  const bounds = driver.monitorPixels(
    screen.dipToScreenRect(null, display.bounds),
    display.scaleFactor,
  );
  let peer;
  const guard = new Guard({
    access: {
      focus: () => peer.focus(),
      close: () => peer?.close(),
    },
    bounds: () => bounds,
    clicks: driver.clicks,
    strokes: driver.strokes,
    inFront: driver.active,
    read: async () => {
      assert(focused(), "The editor lost focus before the visual check.");
      const image = await page.capturePage();
      assert(focused(), "The editor lost focus during the visual check.");
      assert(!image.isEmpty());
      return image.toDataURL();
    },
    patchMatches,
  });
  async function switchWindow() {
    other.show();
    other.focus();
    other.webContents.focus();
    await until(
      () =>
        blurred &&
        other.isFocused() &&
        other.webContents.isFocused() &&
        !editor.isFocused() &&
        driver.active() === handle(other),
      "The second window never received focus.",
    );
    assert(await other.webContents.executeJavaScript("document.hasFocus()"));
  }
  async function restore() {
    assert(other.isFocused() && driver.active() === handle(other));
    blurred = false;
    letGo(other, target, driver.focus);
    // Windows can report the destination before Electron reports the blur.
    const window = await foreground(
      () => {
        const active = driver.active();
        return active === target && other.isFocused() ? null : active;
      },
      () => assert(!blurred && !driver.typing() && !driver.pressing()),
      wait,
      { expected: target, passing: driver.passing },
    );
    assert(
      window === target && !other.isFocused(),
      "Windows did not return focus.",
    );
    await until(focused, "Chromium did not return focus.");
    // Keep the second window behind the editor. Hiding it here can cause
    // another native activation after we have just verified the handoff.
    assert(await run("paint().then(() => document.hasFocus())"));
    assert(focused() && !other.isFocused(), "The handoff did not persist.");
  }
  try {
    await editor.loadURL(
      url(`
      <button id="button">Test this control</button>
      <p><textarea id="editor" rows="6" spellcheck="false"></textarea></p>
      <p><input id="address" type="url" autocomplete="off"></p>
      <output id="motion"></output>`),
    );
    await other.loadURL(url("<textarea autofocus></textarea>"));
    await run(`
      document.querySelector("#address").oninput = () =>
        document.querySelector("#motion").textContent = "One suggestion";
      window.paint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      void 0;
    `);
    editor.show();
    editor.focus();
    page.focus();
    await until(focused, "The editor did not acquire the keyboard.");
    assert(await run("paint().then(() => document.hasFocus())"));
    assert(focused());
    await switchWindow();
    await restore();
    console.log("Windows returned the keyboard to the local editor.");

    // The first screen check after the reader starts must work without a
    // second command. Only inspect the foreground fixture on this runner.
    peer = observer();
    await peer.warm();
    assert(focused());
    assert.equal(await guard.otherScreen(), false);
    assert(focused());
    console.log(
      "The first Windows focus check found the editor on the shared screen.",
    );

    // Exercise the visual guard alone. No click is proposed or sent.
    const point = await run(`(() => {
      const b = document.querySelector("#button").getBoundingClientRect();
      return { action: "click", x: Math.round(1000*(b.left + b.width/2)/innerWidth),
        y: Math.round(1000*(b.top + b.height/2)/innerHeight) };
    })()`);
    const before = { frame: await guard.read() };
    await run(
      'document.querySelector("#motion").textContent = "Outside the target"; paint()',
    );
    await guard.recheck(before, point);
    await run('document.querySelector("#button").remove(); paint()');
    await assert.rejects(guard.recheck(before, point), /The target changed/);
    console.log(
      "Unrelated page motion passed and removing the button stopped the check.",
    );

    let previous;
    for (const mode of ["editor", "address", "switch", "stop"]) {
      const field = mode === "address" ? "address" : "editor";
      await run(
        `window.box = document.getElementById("${field}"); box.value = ""; box.focus(); paint()`,
      );
      const checkField = () =>
        run("document.hasFocus() && document.activeElement === box");
      await until(
        async () => {
          assert(focused() && (await checkField()));
          const at = await guard.focusedIn();
          return at?.field && (mode === "stop" || at.field.id !== previous);
        },
        "Windows did not identify the requested field.",
        20000,
      );
      previous = await typeInField({
        guard,
        driver,
        target,
        mode,
        checkField,
        focused,
        switchWindow,
        checkText: (expected) =>
          until(
            () => run(`box.value === ${JSON.stringify(expected)}`),
            "Unexpected editor contents.",
          ),
      });
      assert(
        await other.webContents.executeJavaScript(
          'document.querySelector("textarea").value === ""',
        ),
      );
      console.log("Windows editor readback passed", mode);
      if (mode === "switch") await restore();
    }
  } finally {
    guard.reset();
    for (const win of [other, editor]) if (!win.isDestroyed()) win.destroy();
    await peer?.closed();
  }
}

app
  .whenReady()
  .then(verify)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error);
      app.exit(1);
    },
  );
