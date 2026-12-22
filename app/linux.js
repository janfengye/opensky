// Linux input is deliberately unprivileged. Never interpolate a prompt into a shell.
const { execFile, spawn } = require("node:child_process");
const { homedir } = require("node:os");
const { gnome, isGnomeWayland } = require("./gnome");
const { normalizeShortcut } = require("./commands");
const { waylandCommands, scrollSteps } = require("./wayland");

function run(file, args, stdin, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        encoding: "buffer",
        timeout: 6000,
        maxBuffer: 48 * 1024 * 1024,
        signal,
      },
      (error, out) => {
        // execFile reports an abort before the helper exits. Its key events
        // must finish before the caller can safely release a partial chord.
        if (signal?.aborted && error?.code === "ABORT_ERR")
          return child.once("close", () => reject(signal.reason));
        if (signal?.aborted) return reject(signal.reason);
        if (error)
          return reject(
            Error(
              error.code === "ENOENT"
                ? "Install " + file + " to use this command."
                : file + " failed. Check your desktop session and permissions.",
            ),
          );
        resolve(out);
      },
    );
    // The clipboard owner outlives wl-copy and inherits its stderr pipe.
    if (file === "wl-copy") child.stderr.destroy();
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
}
const symbols = {
  enter: "Return",
  tab: "Tab",
  backspace: "BackSpace",
  space: "space",
  escape: "Escape",
  delete: "Delete",
  home: "Home",
  end: "End",
  left: "Left",
  up: "Up",
  down: "Down",
  right: "Right",
  pageup: "Prior",
  pagedown: "Next",
  "-": "minus",
  "=": "equal",
  ",": "comma",
  ".": "period",
  "/": "slash",
  "[": "bracketleft",
  "]": "bracketright",
};
const modifiers = {
  ctrl: "ctrl",
  primary: "ctrl",
  alt: "alt",
  shift: "shift",
  meta: "super",
};
function chord(value) {
  const parts = normalizeShortcut(value)
    .split("+")
    .map((s) => s.trim());
  const key = parts.pop();
  if (
    parts.length > 4 ||
    parts.some((k) => !Object.hasOwn(modifiers, k)) ||
    (!/^[a-z0-9]$/.test(key) && !Object.hasOwn(symbols, key))
  )
    throw Error("Unsupported shortcut");
  return { mods: parts.map((k) => modifiers[k]), key: symbols[key] || key };
}
const apps = {
  files: ["xdg-open", homedir()],
  browser: ["xdg-open", "https://www.google.com"],
  mail: ["xdg-email"],
  calculator: ["gnome-calculator"],
  calendar: ["gnome-calendar"],
  notes: ["obsidian"],
  chrome: ["chromium"],
  music: ["spotify"],
  spotify: ["spotify"],
  slack: ["slack"],
  camera: ["snapshot"],
  settings: ["omarchy-menu"],
  textedit: ["gnome-text-editor"],
  notepad: ["gnome-text-editor"],
};
const gnomeApps = { ...apps, settings: ["gnome-control-center"] };
function launch(name, list = apps) {
  if (!Object.hasOwn(list, name)) throw Error("Unknown Linux application");
  const [bin, ...args] = list[name];
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: "ignore", detached: true });
    child.once("error", () =>
      reject(Error("Could not open " + bin + ". Is it installed?")),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
function linux(env = process.env, exec = run) {
  if (isGnomeWayland(env)) {
    const driver = gnome();
    return {
      ...driver,
      launch: (name) => launch(name, gnomeApps),
      async press(value) {
        const names = normalizeShortcut(value).split("+");
        chord(names.join("+"));
        await driver.press(names);
      },
    };
  }
  const hypr = Boolean(env.HYPRLAND_INSTANCE_SIGNATURE);
  const x11 = Boolean(
    env.DISPLAY &&
    !hypr &&
    !env.WAYLAND_DISPLAY &&
    (!env.XDG_SESSION_TYPE || env.XDG_SESSION_TYPE === "x11"),
  );
  function supported() {
    if (!hypr && env.WAYLAND_DISPLAY)
      throw Error("Input requires GNOME, Hyprland or an X11 session.");
  }
  async function dispatch(expr, ...options) {
    const output = await exec("hyprctl", ["dispatch", expr], ...options);
    if (output.toString().trim() !== "ok")
      throw Error("Hyprland rejected the action. Check your Hyprland version.");
  }
  async function hyprWindow(signal) {
    const data = await exec(
      "hyprctl",
      ["-j", "activewindow"],
      undefined,
      signal,
    );
    signal?.throwIfAborted();
    let window;
    try {
      window = JSON.parse(data);
    } catch {
      // A parse error may include the title of a private document.
      return null;
    }
    const { pid, address, xwayland } = window ?? {};
    return Number.isSafeInteger(pid) &&
      pid > 0 &&
      typeof address === "string" &&
      /^0x[1-9a-f][0-9a-f]{0,15}$/i.test(address)
      ? { pid, address, xwayland }
      : null;
  }
  function target(window) {
    return window && window.pid !== process.pid
      ? window.pid + ":" + window.address
      : null;
  }
  async function x11Focus(signal) {
    // Ask X for the actual input focus. A window manager's active window
    // can lag behind it, and the focused child may have no WM_CLASS.
    const id = (
      await exec("xdotool", ["getwindowfocus", "-f"], undefined, signal)
    )
      .toString()
      .trim();
    // X11 reserves None (0) and PointerRoot (1) for non-window focus.
    return /^[1-9]\d{0,9}$/.test(id) &&
      Number(id) > 1 &&
      Number(id) <= 0xffffffff
      ? id
      : null;
  }
  // Which window that is and where. X11 has one coordinate space for all
  // displays. Undefined if no window has the keyboard, and null if it's unclear.
  async function windowAt(signal) {
    const focused = await x11Focus(signal);
    if (!focused) return;
    // The keys can go to a tiny window inside the one people see, as in Java
    // apps. Without -f, xdotool looks for the outer one.
    const found = (
      await exec(
        "xdotool",
        ["getwindowfocus", "getwindowgeometry", "--shell"],
        undefined,
        signal,
      )
    )
      .toString()
      .split(/\r?\n/);
    const [window, x, y, width, height] = [
      "WINDOW",
      "X",
      "Y",
      "WIDTH",
      "HEIGHT",
    ].map((name) => {
      const fields = found.filter((line) => line.startsWith(name + "="));
      if (fields.length !== 1) return NaN;
      const value = fields[0].slice(name.length + 1);
      return /^-?\d{1,10}$/.test(value) ? Number(value) : NaN;
    });
    if (focused !== (await x11Focus(signal))) return null;
    return window > 1 &&
      window <= 0xffffffff &&
      [x, y].every(Number.isInteger) &&
      width > 0 &&
      height > 0
      ? { source: String(window), frame: { x, y, width, height } }
      : null;
  }
  return {
    hypr,
    x11,
    wayland: waylandCommands(env, exec),
    launch,
    typing: () => false,
    keyboardTarget: hypr
      ? async (signal) => target(await hyprWindow(signal))
      : env.WAYLAND_DISPLAY
        ? undefined
        : x11Focus,
    ...(x11 && {
      windowAt,
      frame: async (signal) => {
        const at = await windowAt(signal);
        return at && at.frame;
      },
    }),
    // Electron's X11 shortcut can't reach a native Wayland client.
    approvalKeys: hypr
      ? async (signal) => (await hyprWindow(signal))?.xwayland === true
      : undefined,
    async activeWindow(signal) {
      if (!hypr) return null;
      const window = await hyprWindow(signal);
      return window && { pid: window.pid, address: window.address };
    },
    async release(signal) {
      if (hypr)
        await dispatch("hl.dsp.focus({ last = true })", undefined, signal);
    },
    async cursor() {
      const { x, y } = JSON.parse(await exec("hyprctl", ["-j", "cursorpos"]));
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw Error("Cannot read the Hyprland pointer.");
      return { x, y };
    },
    async monitor(signal) {
      const data = await exec("hyprctl", ["-j", "monitors"], undefined, signal);
      let monitors;
      try {
        monitors = JSON.parse(data);
      } catch {
        throw Error("Cannot read the Wayland session.");
      }
      if (
        !Array.isArray(monitors) ||
        monitors.length !== 1 ||
        !monitors[0]?.name
      )
        throw Error(
          "Hyprland control currently requires a single active output.",
        );
      const { x, y, width, height, scale, transform, name } = monitors[0];
      const rotated = transform % 2 === 1;
      return {
        name,
        x,
        y,
        width: Math.round((rotated ? height : width) / scale),
        height: Math.round((rotated ? width : height) / scale),
      };
    },
    async screenshot(output, signal) {
      return exec(
        "grim",
        ["-o", output, "-t", "png", "-l", "1", "-"],
        undefined,
        signal,
      );
    },
    async move({ x, y }) {
      supported();
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y))
        throw Error("Invalid pointer coordinates.");
      if (hypr)
        return dispatch("hl.dsp.cursor.move({ x = " + x + ", y = " + y + " })");
      await exec("xdotool", ["mousemove", String(x), String(y)]);
    },
    async click(_, button, count) {
      supported();
      // Ctrl and Shift may still be down after keyboard approval. Let xdotool
      // clear them for each input, including wheel events and plain text.
      if (hypr) {
        for (let i = 0; i < count; i++)
          await exec("wlrctl", ["pointer", "click", button]);
      } else
        await exec("xdotool", [
          "click",
          "--clearmodifiers",
          "--repeat",
          String(count),
          button === "right" ? "3" : "1",
        ]);
    },
    async scroll(dy) {
      supported();
      if (!dy) return;
      const steps = scrollSteps(dy);
      if (hypr) await exec("wlrctl", ["pointer", "scroll", String(steps), "0"]);
      else
        await exec("xdotool", [
          "click",
          "--clearmodifiers",
          "--repeat",
          String(Math.abs(steps)),
          "--delay",
          "12",
          dy > 0 ? "5" : "4",
        ]);
    },
    async press(value, signal, expected) {
      supported();
      signal?.throwIfAborted();
      const { mods, key } = chord(value);
      if (hypr) {
        if (expected && target(await hyprWindow(signal)) !== expected)
          throw Error("Paused · The target changed. Ask again.");
        signal?.throwIfAborted();
        const wtypeMods = mods.map((m) => (m === "super" ? "logo" : m));
        await exec("wtype", [
          ...wtypeMods.flatMap((m) => ["-M", m]),
          "-k",
          key,
          ...wtypeMods.reverse().flatMap((m) => ["-m", m]),
        ]);
        return;
      }
      try {
        await exec(
          "xdotool",
          ["key", "--clearmodifiers", [...mods, key].join("+")],
          undefined,
          signal,
        );
      } catch (error) {
        // Stop can land between key down and key up. Only release keys in
        // this shortcut, in reverse order, without the cancelled signal.
        if (signal?.aborted)
          await exec("xdotool", ["keyup", key, ...mods.reverse()]);
        throw error;
      }
    },
    async type(text, signal, expected, check) {
      supported();
      signal?.throwIfAborted();
      if (hypr) {
        // A guard can wait on a different helper. Ask the compositor who
        // owns the keyboard after that wait, just before sending the text.
        if (check) await check();
        signal?.throwIfAborted();
        const window = await hyprWindow(signal);
        const current = target(window);
        if (
          !current ||
          (expected && expected !== current) ||
          typeof window.xwayland !== "boolean"
        )
          throw Error("Paused · The target changed. Ask again.");
        // wtype's temporary keyboard layout can produce unrelated characters
        // in XWayland. Never redirect the text to another display or clipboard.
        if (window.xwayland)
          throw Error("Paused · Open the app in Wayland mode to type.");
        signal?.throwIfAborted();
        await exec("wtype", ["-"], text, signal);
      } else {
        // xdotool temporarily maps characters outside the keyboard layout.
        // Give the receiving app time to read the key before it is unmapped.
        await exec(
          "xdotool",
          ["type", "--clearmodifiers", "--delay", "12", "--file", "-"],
          text,
          signal,
        );
      }
    },
  };
}
module.exports = { linux, chord };
