const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  Tray,
} = require("electron");
const path = require("node:path");
const { everywhere } = require("./visibility");

const mac = process.platform === "darwin";
const win = process.platform === "win32";
const width = 250;

// The entries that make sense right now, in the order people look for them:
// what needs fixing, Stop, then everything else.
function entries({
  tr,
  busy,
  listening,
  fix,
  keys,
  updates,
  updateReady,
  settings,
}) {
  const list = [];
  if (fix) list.push({ ...fix, fix: true });
  if (busy) list.push({ id: "stop", label: tr("Stop") });
  list.push({
    id: "show",
    label: tr("Ask Opensky"),
    hint: keys.join(mac ? " " : " + "),
  });
  if (!busy && listening !== undefined)
    list.push(
      listening
        ? { id: "stop", label: tr("Stop listening") }
        : { id: "listen", label: tr("Start listening") },
    );
  list.push({ line: true });
  if (settings)
    list.push({
      id: "settings",
      label: tr("Settings…"),
      hint: mac ? "⌘ ," : "",
    });
  if (updates)
    list.push({
      id: "updates",
      label: tr(updateReady ? "Restart to update" : "Check for updates"),
    });
  if (!list.at(-1).line) list.push({ line: true });
  list.push({ id: "quit", label: tr("Quit Opensky"), hint: mac ? "⌘ Q" : "" });
  return list;
}

const handle = (win) => win.getNativeWindowHandle().readBigUInt64LE();
// Where Opensky lives: the menu bar or tray, the Dock or taskbar, or both.
class Presence {
  constructor({ state, choose, tr, shrink }) {
    Object.assign(this, { state, choose, tr, shrink });
    this.tip = "Opensky";
    ipcMain.on("menu:size", (event, height) => {
      if (event.sender !== this.menu?.webContents) return;
      if (Number.isFinite(height)) this.place(Math.ceil(height));
    });
    // Quitting closes every window. One that refuses would keep Opensky running
    // where nobody can see it, and no update could be installed.
    app.on("before-quit", () => (this.quitting = true));
    ipcMain.on("menu:choose", (event, id) => {
      if (event.sender !== this.menu?.webContents) return;
      this.menu.hide();
      if (typeof id === "string" && id) this.pick(id);
    });
  }
  pick(id) {
    // Only what the menu offered. A page can't ask for anything else.
    if (entries(this.state()).some((item) => item.id === id)) this.choose(id);
  }
  // A click on the icon does the same as “Ask Opensky” in the menu.
  open() {
    this.choose("show");
  }
  // Is it the hidden window behind the button in the Windows taskbar? Nobody
  // can go back to that one.
  holds(window) {
    return (
      !!window &&
      !!this.anchor &&
      !this.anchor.isDestroyed() &&
      handle(this.anchor) === window
    );
  }
  template() {
    return entries(this.state()).map((item) =>
      item.line
        ? { type: "separator" }
        : { label: item.label, click: () => this.pick(item.id) },
    );
  }
  async apply(where) {
    this.choice = where;
    let bar = !mac && !win ? true : where !== "dock";
    const dock = where !== "bar";
    if (mac && dock) {
      // A login start or an earlier menu-only choice can leave a panel app
      // running as an accessory. Promote it without activating its windows.
      try {
        app.setActivationPolicy("regular");
      } catch {}
      try {
        if (!app.dock.isVisible()) await app.dock.show();
      } catch {}
      if (this.quitting) return;
      if (this.choice !== where) {
        if (this.choice === "bar") app.dock.hide();
        return;
      }
      // macOS gives the bundle's icon its normal margins. An override fills
      // the whole tile. Only a source launch needs to replace Electron's icon.
      if (!app.isPackaged)
        try {
          const icon = nativeImage.createFromPath(
            path.join(__dirname, "../assets/icon.png"),
          );
          if (!icon.isEmpty()) app.dock.setIcon(icon);
        } catch {
          // Leave Finder's bundled icon and a working menu if setting it failed.
          bar = true;
        }
      if (!app.dock.isVisible()) bar = true;
    }
    if (bar && !this.tray) this.createTray();
    if (!bar && this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
    if (mac && !dock) app.dock.hide();
    if (win) {
      this.taskbar(dock);
      this.tasks();
    }
    this.refresh();
  }
  createTray() {
    const image = nativeImage
      .createFromPath(path.join(__dirname, "../assets/tray.png"))
      .resize({ width: 18, height: 18 });
    this.tray = new Tray(image);
    this.tray.setToolTip(this.tip);
    if (!mac && !win) {
      this.tray.setContextMenu(Menu.buildFromTemplate(this.template()));
      this.tray.on("click", () => this.open());
      return;
    }
    // Mac opens the menu with either button. On Windows a click is the bar.
    this.tray.on("click", () => (mac ? this.popup() : this.open()));
    this.tray.on("right-click", () => this.popup());
  }
  // Windows shows a button for a window, so keep an empty minimized one. Alt+Tab
  // must never go to it instead of the window people used before.
  taskbar(on) {
    if (!on) {
      this.anchor?.destroy();
      this.anchor = null;
      return;
    }
    if (this.anchor && !this.anchor.isDestroyed()) return;
    const anchor = (this.anchor = new BrowserWindow({
      width: 1,
      height: 1,
      frame: false,
      transparent: true,
      resizable: true,
      show: false,
      // Windows leaves such a window out of Alt+Tab and out of the taskbar.
      focusable: false,
      title: "Opensky",
      icon: path.join(__dirname, "../assets/icon.png"),
      webPreferences: { sandbox: true, contextIsolation: true },
    }));
    anchor.setOpacity(0);
    anchor.minimize();
    anchor.setSkipTaskbar(false);
    // A click on the button brings this window to the front. It has to be small
    // again for the next one, but minimizing gives the keyboard to the window
    // behind it, even after the bar took it. So it only gets small. First,
    // Windows finishes what it’s doing with it.
    const back = () => {
      if (anchor.isDestroyed()) return;
      this.shrink(handle(anchor));
      this.open();
    };
    anchor.on("restore", () => setTimeout(back, 0));
    anchor.on("close", (event) => {
      if (this.quitting) return;
      event.preventDefault();
      this.choose("quit");
    });
  }
  setToolTip(text) {
    this.tip = text;
    this.tray?.setToolTip(text);
    this.refresh();
  }
  // Menus drawn by the system can't change while they're open.
  refresh() {
    if (mac) app.dock?.setMenu(Menu.buildFromTemplate(this.template()));
    else if (!win && this.tray)
      this.tray.setContextMenu(Menu.buildFromTemplate(this.template()));
  }
  // The right-click menu of Opensky's button in the Windows taskbar.
  tasks() {
    const task = (id, title) => ({
      program: process.execPath,
      arguments: (app.isPackaged ? "" : `"${app.getAppPath()}" `) + "--" + id,
      title,
      description: title,
      iconPath: process.execPath,
      iconIndex: 0,
    });
    app.setUserTasks([
      task("show", this.tr("Ask Opensky")),
      task("settings", this.tr("Settings…")),
      task("stop", this.tr("Stop")),
    ]);
  }
  popup() {
    if (this.menu?.isDestroyed()) this.menu = null;
    if (this.menu?.isVisible()) return this.menu.hide();
    // A click on the icon can also hide this menu. A replacement still opens.
    if (this.menu && Date.now() - (this.hidden || 0) < 250) return;
    // Windows closes the panel with the hidden icons before the menu is ready.
    // Then it no longer says where the icon is, but the click was there.
    this.clicked = win ? screen.getCursorScreenPoint() : null;
    if (!this.menu) this.createMenu();
    const menu = this.menu;
    const show = () => {
      if (menu !== this.menu || menu.isDestroyed()) return;
      const state = this.state();
      menu.webContents.send("menu:items", {
        platform: process.platform,
        state: state.text,
        kind: state.kind,
        items: entries(state),
      });
    };
    if (menu.webContents.isLoading())
      menu.webContents.once("did-finish-load", show);
    else show();
  }
  createMenu() {
    const menu = (this.menu = new BrowserWindow({
      width,
      height: 10,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      hasShadow: mac,
      show: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      ...(mac ? { type: "panel" } : {}),
      webPreferences: {
        preload: path.join(__dirname, "menu-preload.js"),
        sandbox: true,
        contextIsolation: true,
      },
    }));
    menu.setAlwaysOnTop(true, "pop-up-menu");
    everywhere(menu);
    menu.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    menu.webContents.on("will-navigate", (event) => event.preventDefault());
    menu.on("blur", () => menu.hide());
    menu.on("hide", () => (this.hidden = Date.now()));
    menu.on("closed", () => {
      if (this.menu === menu) this.menu = null;
    });
    // The window can survive its renderer. Retire it so the next click
    // builds a fresh menu, even if the old load has yet to finish.
    const discard = () => {
      if (this.menu !== menu || menu.isDestroyed()) return false;
      menu.destroy();
      return true;
    };
    menu.webContents.once("render-process-gone", discard);
    menu.loadFile(path.join(__dirname, "menu.html")).catch(() => {
      // Only the current window can fall back to the system menu.
      if (discard())
        this.tray?.popUpContextMenu(Menu.buildFromTemplate(this.template()));
    });
  }
  place(height) {
    if (!this.menu || !this.tray) return;
    let icon = this.tray.getBounds();
    if (this.clicked && !(icon.width > 0 && icon.height > 0))
      icon = { ...this.clicked, width: 0, height: 0 };
    const place = beside(icon, { width, height }, (point) =>
      screen.getDisplayNearestPoint(point),
    );
    this.menu.setBounds(place);
    // Between displays with another scale, Windows sizes it for the old one.
    if (win) this.menu.setBounds(place);
    this.menu.show();
    this.menu.focus();
  }
}
// Next to its icon, and 10 inside the screen on every side.
function beside(icon, size, displayAt) {
  const middle = {
    x: Math.round(icon.x + icon.width / 2),
    y: Math.round(icon.y + icon.height / 2),
  };
  const { bounds, workArea } = displayAt(middle);
  const top = middle.y < bounds.y + bounds.height / 2;
  const x = Math.max(
    workArea.x + 10,
    Math.min(
      middle.x - Math.round(size.width / 2),
      workArea.x + workArea.width - size.width - 10,
    ),
  );
  const y = top
    ? Math.max(workArea.y + 5, icon.y + icon.height + 5)
    : Math.min(
        workArea.y + workArea.height - size.height - 10,
        icon.y - size.height - 10,
      );
  return { x, y, ...size };
}
module.exports = { Presence, entries, beside };
