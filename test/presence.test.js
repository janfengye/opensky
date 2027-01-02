const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { compileFunction } = require("node:vm");
const { Presence, entries, beside } = loadMenu({}, process.platform);

const tr = (text) => text;
const ids = (state) =>
  entries({
    tr,
    keys: ["Ctrl", "Space"],
    updates: true,
    settings: true,
    listening: false,
    ...state,
  })
    .filter((item) => !item.line)
    .map((item) => item.id);

test("the menu offers what makes sense now, and always a way out", () => {
  assert.deepEqual(ids(), ["show", "listen", "settings", "updates", "quit"]);
  // Stop comes first while something happens, and once.
  assert.deepEqual(ids({ busy: true }), [
    "stop",
    "show",
    "settings",
    "updates",
    "quit",
  ]);
  assert.deepEqual(ids({ listening: true }).slice(0, 2), ["show", "stop"]);
  // Without voice there's nothing to start. A fix leads.
  assert.deepEqual(
    ids({ listening: undefined, fix: { id: "mic", label: "Turn on" } }),
    ["mic", "show", "settings", "updates", "quit"],
  );
  assert.deepEqual(
    ids({ listening: undefined, updates: false, settings: false }),
    ["show", "quit"],
  );
});

test("the menu page can only pick something it was offered", () => {
  const chosen = [];
  const menu = {
    state: () => ({ tr, keys: [] }),
    choose: (id) => chosen.push(id),
  };
  for (const id of ["listen", "stop", "constructor", "quit"])
    Presence.prototype.pick.call(menu, id);
  assert.deepEqual(chosen, ["quit"]);
});

test("the menu opens next to its icon and stays on that screen", () => {
  const size = { width: 250, height: 300 };
  const screen = (x, workY, workHeight) => () => ({
    bounds: { x, y: 0, width: 1440, height: 900 },
    workArea: { x, y: workY, width: 1440, height: workHeight },
  });
  // Under the menu bar on a Mac, also in the corner of a second display.
  assert.deepEqual(
    beside({ x: 700, y: 0, width: 30, height: 24 }, size, screen(0, 25, 875)),
    { x: 590, y: 30, ...size },
  );
  assert.equal(
    beside(
      { x: 2850, y: 0, width: 30, height: 24 },
      size,
      screen(1440, 25, 875),
    ).x,
    2880 - 250 - 10,
  );
  // Above the taskbar on Windows.
  const above = beside(
    { x: 1300, y: 860, width: 24, height: 40 },
    size,
    screen(0, 0, 852),
  );
  assert(above.y + size.height <= 852 - 10);
});
function loadMenu(electron, platform) {
  const file = require.resolve("../app/presence");
  const load = createRequire(file);
  const module = { exports: {} };
  compileFunction(
    readFileSync(file, "utf8"),
    ["require", "module", "process", "__dirname"],
    { filename: file },
  )(
    (name) => (name === "electron" ? electron : load(name)),
    module,
    { platform, execPath: "Opensky.exe" },
    path.dirname(file),
  );
  return module.exports;
}
function loadPresence(electron, platform) {
  const screen = { getCursorScreenPoint: () => ({ x: 0, y: 0 }) };
  return loadMenu({ screen, ...electron }, platform).Presence;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("the tray replaces a destroyed popup and ignores its late load", () => {
  const WindowsPresence = loadPresence(
    { app: new EventEmitter(), ipcMain: new EventEmitter() },
    "win32",
  );
  const presence = new WindowsPresence({
    state: () => ({ tr, keys: [], busy: true }),
  });
  const menus = [];
  const sent = [];
  presence.createMenu = () => {
    const menu = {
      isDestroyed: () => menu.destroyed,
      isVisible() {
        if (menu.destroyed) throw Error("Object has been destroyed");
        return menu.visible;
      },
      hide: () => (menu.visible = false),
      webContents: Object.assign(new EventEmitter(), {
        isLoading: () => menus.length === 1,
        send: (channel, data) => sent.push([menu, channel, data.items[0].id]),
      }),
    };
    presence.menu = menu;
    menus.push(menu);
  };
  presence.popup();
  menus[0].destroyed = true;
  presence.popup();
  menus[0].webContents.emit("did-finish-load");
  assert.equal(menus.length, 2);
  assert.deepEqual(sent, [[menus[1], "menu:items", "stop"]]);
  menus[1].visible = true;
  presence.popup();
  assert.equal(menus[1].visible, false);
  assert.equal(menus.length, 2);
});

function trayMenu() {
  const sent = [];
  const fallback = [];
  const WindowsPresence = loadPresence(
    {
      app: new EventEmitter(),
      ipcMain: new EventEmitter(),
      Menu: { buildFromTemplate: (items) => items },
      BrowserWindow: class extends EventEmitter {
        webContents = Object.assign(new EventEmitter(), {
          setWindowOpenHandler() {},
          isLoading: () => !this.loaded,
          send: (_, data) => sent.push([this, data.items[0].id]),
        });
        setAlwaysOnTop() {}
        setVisibleOnAllWorkspaces() {}
        load = Promise.withResolvers();
        loadFile() {
          return this.load.promise;
        }
        finish() {
          this.loaded = true;
          this.load.resolve();
          this.webContents.emit("did-finish-load");
        }
        fail() {
          this.webContents.emit("did-fail-load");
          this.load.reject(Error("Missing menu"));
        }
        isDestroyed = () => !!this.destroyed;
        isVisible = () => !!this.visible;
        hide() {
          this.visible = false;
          this.emit("hide");
        }
        destroy() {
          if (this.destroyed) return;
          this.destroyed = true;
          this.emit("closed");
        }
      },
    },
    "win32",
  );
  const presence = new WindowsPresence({
    state: () => ({ tr, keys: [], busy: presence.busy }),
  });
  presence.tray = { popUpContextMenu: (items) => fallback.push(items) };
  presence.popup();
  return { presence, first: presence.menu, sent, fallback };
}

test("a tray menu whose renderer exited is replaced on the next click", () => {
  const { presence, first, sent } = trayMenu();
  first.finish();
  // The window can outlive its renderer, even while still visible.
  first.visible = true;
  first.webContents.emit("render-process-gone", {}, { reason: "crashed" });
  presence.busy = true;
  presence.popup();
  assert.equal(first.isDestroyed(), true);
  assert.notEqual(presence.menu, first);
  presence.menu.finish();
  assert.deepEqual(sent, [
    [first, "show"],
    [presence.menu, "stop"],
  ]);
});

test("a closed tray menu cannot suppress a fresh click", (t) => {
  t.mock.method(Date, "now", () => 1000);
  const { presence, first, sent } = trayMenu();
  first.finish();
  first.visible = true;
  presence.popup();
  presence.popup();
  assert.equal(sent.length, 1);
  first.destroy();
  presence.popup();
  assert.ok(presence.menu);
  assert.notEqual(presence.menu, first);
});

test("a failed tray menu load falls back only for the current window", async () => {
  const { presence, first, fallback } = trayMenu();
  first.destroy();
  presence.popup();
  const second = presence.menu;
  assert.ok(second);
  first.fail();
  await assert.rejects(first.load.promise, /Missing menu/);
  assert.equal(presence.menu, second);
  assert.deepEqual(fallback, []);
  second.fail();
  await assert.rejects(second.load.promise, /Missing menu/);
  assert.equal(second.isDestroyed(), true);
  assert.equal(fallback.length, 1);
  presence.popup();
  assert.ok(presence.menu);
  assert.notEqual(presence.menu, second);
});

test("the menu of a hidden Windows icon opens where it was clicked", () => {
  const ipcMain = new EventEmitter();
  const places = [];
  let pointer = { x: 1320, y: 780 };
  const menu = {
    isDestroyed: () => false,
    isVisible: () => false,
    setBounds: (place) => places.push(place),
    show() {},
    focus() {},
    webContents: { isLoading: () => false, send() {} },
  };
  const area = { x: 0, y: 0, width: 1440, height: 852 };
  const WindowsPresence = loadPresence(
    {
      app: new EventEmitter(),
      ipcMain,
      screen: {
        getCursorScreenPoint: () => pointer,
        getDisplayNearestPoint: () => ({
          bounds: { ...area, height: 900 },
          workArea: area,
        }),
      },
    },
    "win32",
  );
  const presence = new WindowsPresence({ state: () => ({ tr, keys: [] }) });
  presence.createMenu = () => (presence.menu = menu);
  let icon = { x: 0, y: 0, width: 0, height: 0 };
  presence.tray = { getBounds: () => icon };
  const open = () => {
    presence.popup();
    // The mouse can move on before the menu knows its height.
    pointer = { x: 20, y: 20 };
    ipcMain.emit("menu:size", { sender: menu.webContents }, 300);
    return places.at(-1);
  };
  assert.deepEqual(open(), { x: 1180, y: 470, width: 250, height: 300 });
  // An icon in the taskbar says where it is.
  icon = { x: 700, y: 860, width: 24, height: 40 };
  assert.equal(open().x, 587);
});

test("a click on the icon does what “Ask Opensky” does", async () => {
  for (const platform of ["win32", "linux"]) {
    const trays = [];
    const windows = [];
    const chosen = [];
    const TrayPresence = loadPresence(
      {
        app: new EventEmitter(),
        ipcMain: new EventEmitter(),
        Menu: { buildFromTemplate: (items) => items },
        nativeImage: { createFromPath: () => ({ resize() {} }) },
        Tray: class extends EventEmitter {
          constructor() {
            super();
            trays.push(this);
          }
          setToolTip() {}
          setContextMenu() {}
        },
        BrowserWindow: class extends EventEmitter {
          constructor() {
            super();
            windows.push(this);
          }
          setOpacity() {}
          minimize() {}
          setSkipTaskbar() {}
          isDestroyed = () => false;
          getNativeWindowHandle = () => Buffer.alloc(8);
        },
      },
      platform,
    );
    const presence = new TrayPresence({
      state: () => ({ tr, keys: [] }),
      choose: (id) => chosen.push(id),
      tr,
      shrink() {},
    });
    presence.createTray();
    trays[0].emit("click");
    assert.deepEqual(chosen, ["show"], platform);
    if (platform !== "win32") continue;
    // The button in the taskbar is a minimized window.
    presence.taskbar(true);
    windows[0].emit("restore");
    await tick();
    assert.deepEqual(chosen, ["show", "show"]);
  }
});

test("a Mac started as an accessory gets the full app icon and a working Dock menu", async () => {
  const app = new EventEmitter();
  let policy = "accessory",
    icon,
    menu;
  app.setActivationPolicy = (value) => (policy = value);
  app.dock = {
    isVisible: () => policy === "regular",
    setIcon: (image) => (icon = image),
    setMenu: (items) => (menu = items),
    hide: () => (policy = "accessory"),
    show: async () => {},
  };
  const MacPresence = loadPresence(
    {
      app,
      ipcMain: new EventEmitter(),
      Menu: { buildFromTemplate: (items) => items },
      nativeImage: {
        createFromPath: (file) => ({
          file,
          resize: () => ({}),
          isEmpty: () => false,
        }),
      },
      Tray: class extends EventEmitter {
        setToolTip() {}
        destroy() {}
      },
    },
    "darwin",
  );
  const chosen = [];
  const presence = new MacPresence({
    state: () => ({ tr, keys: [] }),
    choose: (id) => chosen.push(id),
    tr,
  });
  await presence.apply("both");
  assert.equal(app.dock.isVisible(), true);
  assert.equal(path.basename(icon.file), "icon.png");
  assert.ok(presence.tray);
  menu[0].click();
  assert.deepEqual(chosen, ["show"]);
  await presence.apply("bar");
  assert.equal(app.dock.isVisible(), false);
  icon = undefined;
  await presence.apply("dock");
  assert.equal(app.dock.isVisible(), true);
  assert.equal(path.basename(icon.file), "icon.png");
  assert.ok(!presence.tray);
  app.isPackaged = true;
  icon = undefined;
  for (const mode of ["both", "bar", "dock"]) {
    await presence.apply(mode);
    assert.equal(icon, undefined, "macOS sizes the bundled icon");
    assert.equal(app.dock.isVisible(), mode !== "bar");
  }
  // A failed Dock-only transition must leave a way to reach the app.
  await presence.apply("bar");
  app.setActivationPolicy = () => {
    throw Error("Unavailable");
  };
  app.dock.show = async () => {
    throw Error("Unavailable");
  };
  await presence.apply("dock");
  assert.ok(presence.tray);
  const opening = Promise.withResolvers();
  app.dock.show = async () => {
    await opening.promise;
    policy = "regular";
  };
  const pending = presence.apply("dock");
  await presence.apply("bar");
  opening.resolve();
  await pending;
  assert.equal(app.dock.isVisible(), false);
  assert.ok(presence.tray);
});

test("the hidden window behind the Windows taskbar button isn't one that Alt+Tab goes to", () => {
  const calls = [];
  const electron = {
    app: new EventEmitter(),
    ipcMain: new EventEmitter(),
    BrowserWindow: class extends EventEmitter {
      constructor({ focusable }) {
        super();
        calls.push(["focusable", focusable]);
      }
      setOpacity() {}
      minimize() {
        calls.push(["minimize"]);
      }
      setSkipTaskbar(skip) {
        calls.push(["skip", skip]);
      }
    },
  };
  const WindowsPresence = loadPresence(electron, "win32");
  new WindowsPresence({ state: () => ({}), choose() {}, tr }).taskbar(true);
  // Windows leaves out a window that can't be focused, also in the taskbar.
  // Only there it comes back.
  assert.deepEqual(calls, [
    ["focusable", false],
    ["minimize"],
    ["skip", false],
  ]);
});

test("a click on the Windows taskbar button gives the keyboard to the bar", async () => {
  const calls = [];
  let button;
  const electron = {
    app: new EventEmitter(),
    ipcMain: new EventEmitter(),
    BrowserWindow: class extends EventEmitter {
      constructor() {
        super();
        button = this;
      }
      setOpacity() {}
      minimize() {
        calls.push("minimize");
      }
      setSkipTaskbar() {}
      isDestroyed = () => !!this.gone;
      getNativeWindowHandle = () => Buffer.from([7, 0, 0, 0, 0, 0, 0, 0]);
    },
  };
  const WindowsPresence = loadPresence(electron, "win32");
  const presence = new WindowsPresence({
    state: () => ({}),
    choose: (id) => calls.push(id),
    tr,
    shrink: (window) => calls.push(window),
  });
  assert.equal(presence.holds(7n), false);
  presence.taskbar(true);
  assert.equal(presence.holds(7n), true);
  assert.equal(presence.holds(8n), false);
  assert.equal(presence.holds(null), false);
  calls.length = 0;
  // Windows gives this window the keyboard right after it says so.
  button.emit("restore");
  assert.deepEqual(calls, []);
  // Minimizing it as usual gives the keyboard to the window behind it.
  await tick();
  assert.deepEqual(calls, [7n, "show"]);
  // Settings can take the button away meanwhile.
  button.emit("restore");
  button.gone = true;
  await tick();
  assert.deepEqual(calls, [7n, "show"]);
  assert.equal(presence.holds(7n), false);
});

test("the hidden window behind the Windows taskbar button lets Opensky quit", () => {
  const app = new EventEmitter();
  const windows = [];
  const electron = {
    app,
    ipcMain: new EventEmitter(),
    BrowserWindow: class extends EventEmitter {
      constructor() {
        super();
        windows.push(this);
      }
      setOpacity() {}
      minimize() {}
      setSkipTaskbar() {}
      isDestroyed = () => false;
    },
  };
  const WindowsPresence = loadPresence(electron, "win32");
  const chosen = [];
  new WindowsPresence({
    state: () => ({}),
    choose: (id) => chosen.push(id),
    tr,
  }).taskbar(true);
  const close = () => {
    let stayed = false;
    windows[0].emit("close", { preventDefault: () => (stayed = true) });
    return stayed;
  };
  // “Close window” in the taskbar means Quit.
  assert.equal(close(), true);
  assert.deepEqual(chosen, ["quit"]);
  // Quitting closes every window, and this one must not refuse.
  app.emit("before-quit");
  assert.equal(close(), false);
  assert.deepEqual(chosen, ["quit"]);
});
