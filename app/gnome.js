// GNOME Wayland only lets an app see the screen or send input through the
// desktop portal. One helper holds that session, so the person approves once.
const { spawn: start, execFileSync } = require("node:child_process");
const path = require("node:path");

const SILENT = 90000;
const ENDED = "GNOME screen sharing ended.";
const symbols = {
  enter: 0xff0d,
  tab: 0xff09,
  backspace: 0xff08,
  space: 0x20,
  escape: 0xff1b,
  delete: 0xffff,
  home: 0xff50,
  end: 0xff57,
  left: 0xff51,
  up: 0xff52,
  right: 0xff53,
  down: 0xff54,
  pageup: 0xff55,
  pagedown: 0xff56,
  ctrl: 0xffe3,
  primary: 0xffe3,
  shift: 0xffe1,
  alt: 0xffe9,
  meta: 0xffeb,
};

function isGnomeWayland(env) {
  return Boolean(
    env.WAYLAND_DISPLAY &&
    !env.HYPRLAND_INSTANCE_SIGNATURE &&
    (env.XDG_CURRENT_DESKTOP || "").split(":").includes("GNOME"),
  );
}

// GNOME and Hyprland both position Opensky's windows through XWayland.
function usesX11Overlay(env, platform = process.platform) {
  return (
    platform === "linux" &&
    Boolean(env.HYPRLAND_INSTANCE_SIGNATURE || isGnomeWayland(env))
  );
}

function needsX11Relaunch(env, argv, platform = process.platform) {
  return (
    usesX11Overlay(env, platform) &&
    !argv.includes("--stop") &&
    !argv.some((arg) => arg.startsWith("--ozone-platform="))
  );
}

// How big one unit of a window is on Hyprland, in the pixels of X11. Chromium
// goes by GDK_SCALE, which is for GTK apps: Omarchy sets it to 2 on every
// display, and it can't say 1.6. Hyprland knows. It leaves X11 windows as they
// are with `force_zero_scaling`, and otherwise enlarges them itself.
function hyprlandScale(env, exec = execFileSync) {
  const { PATH, XDG_RUNTIME_DIR, HYPRLAND_INSTANCE_SIGNATURE } = env;
  if (!HYPRLAND_INSTANCE_SIGNATURE) return null;
  const ask = (...args) =>
    JSON.parse(
      exec("hyprctl", ["-j", ...args], {
        encoding: "utf8",
        timeout: 1000,
        stdio: ["ignore", "pipe", "ignore"],
        env: { PATH, XDG_RUNTIME_DIR, HYPRLAND_INSTANCE_SIGNATURE },
      }),
    );
  try {
    const { bool, int } = ask("getoption", "xwayland:force_zero_scaling");
    const unscaled = bool ?? int;
    if (unscaled === undefined) return null;
    if (!unscaled) return 1;
    // All windows share one scale, so displays that differ can't all be right.
    const [scale, ...others] = new Set(
      ask("monitors").map((monitor) => monitor.scale),
    );
    return !others.length &&
      Number.isFinite(scale) &&
      scale >= 0.5 &&
      scale <= 4
      ? scale
      : null;
  } catch {
    return null;
  }
}

function relaunchX11(
  app,
  {
    argv = process.argv,
    env = process.env,
    execPath = process.execPath,
    spawn = start,
  } = {},
) {
  const args = [...argv.slice(1), "--ozone-platform=x11"];
  if (
    !app.isPackaged ||
    !path.posix.isAbsolute(env.APPIMAGE || "") ||
    env.APPDIR !== path.posix.dirname(execPath)
  ) {
    app.relaunch({ execPath, args });
    app.exit();
    return;
  }
  // Electron's relaunch helper lives inside the temporary mount. Start
  // the outer AppImage before exiting, while that mount is still available.
  let child;
  try {
    child = spawn(env.APPIMAGE, args, { detached: true, stdio: "ignore", env });
  } catch {
    app.exit(1);
    return;
  }
  child.once("error", () => app.exit(1));
  child.once("spawn", () => {
    child.unref();
    app.exit();
  });
}

// Match the portal's logical monitor rectangle. Electron can expose only one
// screen even if the user selected another in the system dialog.
// With larger text, Electron divides the rectangle by the text scale and rounds
// it outward. Its scale factor is the text scale times the whole number GNOME
// draws X11 windows at. Compare with what it would report, give or take one.
function portalDisplay(displays, selected) {
  if (!selected || selected.positioned === false) return null;
  const { x, y, width, height } = selected;
  if (![x, y, width, height].every(Number.isFinite)) return null;
  const matches = displays.filter(({ bounds, scaleFactor }) => {
    const near = (left, top, right, bottom, by) =>
      Math.abs(bounds.x - left) <= by &&
      Math.abs(bounds.y - top) <= by &&
      Math.abs(bounds.width - (right - left)) <= by &&
      Math.abs(bounds.height - (bottom - top)) <= by;
    if (near(x, y, x + width, y + height, 0)) return true;
    return [1, 2, 3, 4].some((drawn) => {
      const text = scaleFactor / drawn;
      return (
        text > 0.5 &&
        text <= 3 &&
        text !== 1 &&
        near(
          Math.floor(x / text),
          Math.floor(y / text),
          Math.ceil((x + width) / text),
          Math.ceil((y + height) / text),
          1,
        )
      );
    });
  });
  return matches.length === 1 ? matches[0] : null;
}
// Where the portal's pointer is in Electron's units.
function portalPoint(point, selected, display) {
  if (!point || !selected || !display) return null;
  const { bounds } = display;
  return {
    x: bounds.x + ((point.x - selected.x) * bounds.width) / selected.width,
    y: bounds.y + ((point.y - selected.y) * bounds.height) / selected.height,
  };
}

function portalSource(sources, displays, selected) {
  const display = portalDisplay(displays, selected);
  if (!display || !Number.isSafeInteger(display.id) || display.id < 0)
    return null;
  const matches = sources.filter((s) => s.display_id === String(display.id));
  return matches.length === 1 ? matches[0] : null;
}

class Portal {
  constructor({ spawn = start, silent = SILENT } = {}) {
    this.spawn = spawn;
    this.silent = silent;
    this.requests = new Map();
    this.id = 0;
    this.touched = false;
    // Only open() turns this on. After Stop, a late reply or pointer check
    // must not start sharing again.
    this.allowed = false;
    // Replaced by the app so a later launch can skip the GNOME dialog.
    this.token = { load: () => null, save: () => {}, clear: () => {} };
    this.skipRestore = false;
    // Called if sharing ends without Opensky asking for it.
    this.ended = () => {};
  }
  open() {
    this.allowed = true;
    return this.resume();
  }
  resume() {
    if (!this.allowed) return Promise.reject(Error(ENDED));
    if (this.opening) return this.opening;
    const opening = (this.opening = this.connect().catch((e) => {
      // Stop and a new command can come first. Leave that session alone.
      if (this.opening === opening) this.close();
      throw e;
    }));
    return opening;
  }
  async connect() {
    const turn = (this.turn = {});
    const current = () => this.turn === turn;
    // GNOME replaces the saved permission each time. Let a stopped session
    // hand back the new one before asking again.
    await this.gone;
    if (!current()) throw Error(ENDED);
    // Use the system libraries and desktop session. Provider keys and the
    // AppImage's library overrides have no place in the Python helper.
    const env = { PATH: "/usr/bin:/bin" };
    for (const [name, value] of Object.entries(process.env)) {
      if (
        /^(HOME|USER|LANG|LANGUAGE|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|DBUS_SESSION_BUS_ADDRESS|XDG_\w+|LC_\w+|PIPEWIRE_REMOTE)$/.test(
          name,
        )
      )
        env[name] = value;
    }
    const file = path
      .join(__dirname, "gnome-portal.py")
      .replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
    const child = (this.child = this.spawn(
      "/usr/bin/python3",
      ["-I", "-B", file],
      { env, stdio: ["pipe", "pipe", "pipe"] },
    ));
    this.gone = new Promise((resolve) => {
      child.once("close", resolve);
      child.once("error", resolve);
    });
    let connected, restoring;
    const ready = new Promise((resolve) => (connected = resolve));
    let problem = "",
      data = Buffer.alloc(0),
      chunks = [],
      size = 0,
      header,
      failure;
    const ended = (message) => {
      if (!current()) return;
      // The reason usually arrives together with the disconnect.
      message = failure ||= message;
      this.close(message);
      this.ended(message);
    };
    child.stderr.on("data", (text) => {
      problem = (problem + text).slice(-2000);
    });
    // A broken pipe can leave the helper running without a way to answer.
    for (const stream of [child.stdin, child.stdout, child.stderr])
      stream.on("error", () => ended(ENDED));
    child.on("error", () =>
      ended("Install python3 to control GNOME on Wayland."),
    );
    child.on("close", () =>
      ended(
        /No module named|Namespace .* not available/.test(problem)
          ? "Install python3-gi to control GNOME on Wayland."
          : ENDED,
      ),
    );
    child.stdout.on("data", (chunk) => {
      // Frames are several megabytes. Join them once, when they are complete.
      chunks.push(chunk);
      size += chunk.length;
      for (;;) {
        if (header) {
          if (size < header.bytes) return;
          data = Buffer.concat(chunks);
          const image = data.subarray(0, header.bytes);
          chunks = [data.subarray(header.bytes)];
          size -= header.bytes;
          this.settle(header, image);
          header = null;
        } else {
          data = Buffer.concat(chunks);
          const end = data.indexOf(10);
          if (end < 0) {
            chunks = [data];
            return;
          }
          let message;
          try {
            message = JSON.parse(data.subarray(0, end));
          } catch {
            return ended("Invalid GNOME desktop response.");
          }
          if (!message || typeof message !== "object" || Array.isArray(message))
            return ended("Invalid GNOME desktop response.");
          chunks = [data.subarray(end + 1)];
          size = chunks[0].length;
          if ("bytes" in message) {
            const { width, height, bytes } = message;
            if (
              ![width, height, bytes].every(Number.isSafeInteger) ||
              width < 1 ||
              height < 1 ||
              bytes !== width * height * 4 ||
              bytes > 256 * 1024 * 1024
            )
              return ended("Invalid GNOME screen frame.");
            header = message;
          } else if (message.event === "ready") connected();
          else if (message.event === "incomplete") {
            // A late response belongs only to the choice this helper used.
            try {
              if (restoring && this.token.load() === restoring)
                this.token.clear();
            } catch {
              // Read-only settings must not trap the next request in a loop.
              this.skipRestore = true;
            }
          } else if (message.event === "token") {
            try {
              this.token.save(message.token);
              this.skipRestore = false;
            } catch {
              // Sharing can continue. GNOME will ask again next time.
            }
          } else if (message.event === "closed") ended(ENDED);
          else {
            if (current() && !this.bounds) failure = message.error;
            this.settle(message);
          }
        }
      }
    });
    // Until now the helper hasn't contacted GNOME, so Stop can just kill it.
    await Promise.race([ready, this.gone]);
    if (!current()) throw Error(failure || ENDED);
    this.contacted = true;
    restoring = this.skipRestore ? null : this.token.load();
    const { monitor } = await this.send("start", { token: restoring });
    restoring = null;
    if (!current()) throw Error(ENDED);
    this.bounds = monitor;
    this.rest();
  }
  // Stop sharing when Opensky has nothing to do. A voice session that is still
  // listening can resume with its next request.
  rest() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.disconnect(ENDED), this.silent);
    this.timer.unref?.();
  }
  settle(message, image) {
    const request = this.requests.get(message.id);
    if (!request) return;
    this.requests.delete(message.id);
    if (message.error === "Unknown keyboard layout")
      request.reject(
        Error("Paused · GNOME couldn’t confirm your keyboard layout."),
      );
    else if (message.error) request.reject(Error(message.error));
    else request.resolve(image ? { ...message, image } : message);
  }
  send(op, values) {
    return new Promise((resolve, reject) => {
      if (!this.child) throw Error(ENDED);
      const id = ++this.id;
      this.requests.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ ...values, id, op }) + "\n");
    });
  }
  async call(op, values) {
    const opening = this.resume();
    await opening;
    if (!this.allowed || opening !== this.opening) throw Error(ENDED);
    this.rest();
    return this.send(op, values);
  }
  close(message = ENDED) {
    this.allowed = false;
    this.disconnect(message);
  }
  disconnect(message) {
    clearTimeout(this.timer);
    const child = this.child;
    const contacted = this.contacted;
    this.child = this.opening = this.bounds = this.turn = null;
    this.touched = this.contacted = false;
    if (child && contacted) {
      // The helper closes the session and exits. Don't wait for a stuck one.
      child.stdin.end();
      const kill = setTimeout(() => child.kill("SIGKILL"), 3000);
      kill.unref?.();
      child.once("close", () => clearTimeout(kill));
    } else child?.kill();
    for (const request of this.requests.values())
      request.reject(Error(message));
    this.requests.clear();
  }
}

function gnome(options) {
  const portal = new Portal(options);
  return {
    gnome: true,
    // GNOME can forget skipTaskbar when a window hides. Keep both windows
    // out of the taskbar, but only the bar needs to be movable.
    windowTypes: { bar: "utility", overlay: "toolbar" },
    portal,
    // Updated by cursor(), which Opensky reads right before this.
    typing: () => portal.touched,
    open: () => portal.open(),
    ready: () => Boolean(portal.bounds),
    close: () => portal.close(),
    // Ignore the key or click that started the command.
    async release() {
      portal.touched = false;
      await portal.call("settle");
    },
    reviewed: () => portal.call("settle", { reviewed: true }),
    async cursor() {
      const { x, y, active } = await portal.call("pointer");
      portal.touched = active;
      return { x, y };
    },
    async monitor() {
      await portal.resume();
      return portal.bounds;
    },
    // Opensky hides its bar right after this. The next picture waits until the
    // bar has left it. Never start sharing for this.
    leaving(area) {
      if (portal.bounds) portal.send("leaving", { area }).catch(() => {});
    },
    // Raw BGRA pixels. There is no image to compress or decode on the way.
    screenshot: () => portal.call("frame"),
    async move({ x, y }) {
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y))
        throw Error("Invalid pointer coordinates.");
      await portal.call("move", { x, y });
    },
    click: ({ x, y }, button, count) =>
      portal.call("click", {
        x,
        y,
        button: button === "right" ? "right" : "left",
        count,
      }),
    async scroll(dy) {
      if (!dy) return;
      const steps = Math.sign(dy) * Math.max(1, Math.round(Math.abs(dy) / 100));
      await portal.call("scroll", { steps });
    },
    press: (names) =>
      portal.call("press", {
        // The helper finds letters on the active keyboard layout.
        keys: names.map((name) => symbols[name] ?? name),
      }),
    // GNOME can only press keys that the active layout has.
    typable: async (text) => (await portal.call("typable", { text })).typable,
    type: (text) => portal.call("type", { text }),
    paste: () => portal.call("paste"),
  };
}
module.exports = {
  gnome,
  isGnomeWayland,
  usesX11Overlay,
  needsX11Relaunch,
  hyprlandScale,
  portalDisplay,
  portalPoint,
  portalSource,
  Portal,
  relaunchX11,
};
