// Linux input is deliberately unprivileged. Never interpolate a prompt into a shell.
const { execFile, spawn } = require("node:child_process");
const { homedir } = require("node:os");
const { join } = require("node:path");
const { gnome, isGnomeWayland } = require("./gnome");
const { normalizeShortcut } = require("./commands");
const { plainKeys } = require("./input-method");
const { waylandCommands, scrollSteps, scrollDeltas } = require("./wayland");
const { keyTaker } = require("./x11-focus");
const { spareKeys } = require("./x11-keys");
const { x11Bare } = require("./x11-pointer");

// A terminal sends Ctrl+C to the whole group. Give the helper for the
// current character its own group and wait for key-up before returning.
function character(file, args, text) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      detached: true,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 6000,
    });
    const failed = () =>
      reject(
        Error(file + " failed. Check your desktop session and permissions."),
      );
    child.on("error", (error) =>
      error.code === "ENOENT"
        ? reject(Error("Install " + file + " to use this command."))
        : failed(),
    );
    let broken = false;
    child.stdin.on("error", () => {
      broken = true;
    });
    child.on("close", (code) => (code === 0 && !broken ? resolve() : failed()));
    child.stdin.end(text);
  });
}

function run(file, args, stdin, signal) {
  signal?.throwIfAborted();
  if (
    (file === "wtype" && args[0] === "-") ||
    (file === "xdotool" && args[0] === "type")
  )
    return character(file, args, stdin);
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
// An app from Flatpak starts by its ID, from a folder that usually isn't on the
// PATH. One is for everybody on this computer, the other for this person.
const flatpak = (id) => ({ id });
const flatpakFolders = ({
  FLATPAK_SYSTEM_DIR: system = "/var/lib/flatpak",
  XDG_DATA_HOME: data = join(homedir(), ".local/share"),
  FLATPAK_USER_DIR: user = join(data, "flatpak"),
}) => [system, user];
// An app can have several names, in this order. Its package decides which one.
const textEditors = [
  ["gnome-text-editor"],
  ["gedit"],
  ["xed"],
  ["mousepad"],
  ["pluma"],
  ["kwrite"],
  ["kate"],
  flatpak("org.gnome.TextEditor"),
  flatpak("org.kde.kwrite"),
];
const apps = {
  files: [["xdg-open", homedir()]],
  browser: [["xdg-open", "https://www.google.com"]],
  mail: [["xdg-email"]],
  calculator: [
    ["gnome-calculator"],
    ["mate-calc"],
    ["galculator"],
    ["kcalc"],
    flatpak("org.gnome.Calculator"),
    flatpak("org.kde.kcalc"),
  ],
  calendar: [["gnome-calendar"], ["korganizer"], flatpak("org.gnome.Calendar")],
  notes: [["obsidian"], flatpak("md.obsidian.Obsidian")],
  chrome: [
    ["google-chrome-stable"],
    ["google-chrome"],
    flatpak("com.google.Chrome"),
    ["chromium-browser"],
    ["chromium"],
    flatpak("org.chromium.Chromium"),
  ],
  music: [["spotify"], flatpak("com.spotify.Client")],
  spotify: [["spotify"], flatpak("com.spotify.Client")],
  slack: [["slack"], flatpak("com.slack.Slack")],
  discord: [["discord"], flatpak("com.discordapp.Discord")],
  camera: [["snapshot"], ["cheese"], ["kamoso"], flatpak("org.gnome.Snapshot")],
  settings: [["omarchy-menu"]],
  textedit: textEditors,
  notepad: textEditors,
};
const gnomeApps = { ...apps, settings: [["gnome-control-center"]] };
// What a desktop comes with goes before the same kind of app from another one.
const desktops = {
  KDE: {
    settings: "systemsettings",
    calculator: "kcalc",
    calendar: "korganizer",
    camera: "kamoso",
    textedit: "kwrite",
    notepad: "kwrite",
  },
  "X-Cinnamon": {
    settings: "cinnamon-settings",
    textedit: "xed",
    notepad: "xed",
  },
  XFCE: {
    settings: "xfce4-settings-manager",
    textedit: "mousepad",
    notepad: "mousepad",
  },
  MATE: {
    settings: "mate-control-center",
    calculator: "mate-calc",
    textedit: "pluma",
    notepad: "pluma",
  },
};
// omarchy-menu only exists on Omarchy. Other desktops have their own settings.
function desktopApps(env) {
  if (env.HYPRLAND_INSTANCE_SIGNATURE) return apps;
  const desktop = (env.XDG_CURRENT_DESKTOP || "")
    .split(":")
    .find((name) => Object.hasOwn(desktops, name));
  if (!desktop) return gnomeApps;
  const list = { ...apps };
  for (const [name, own] of Object.entries(desktops[desktop]))
    // The settings of another desktop don't change this one.
    list[name] = name === "settings" ? [[own]] : [[own], ...apps[name]];
  return list;
}
function start([bin, ...args]) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: "ignore", detached: true });
    child.once("error", (cause) =>
      reject(Error("Could not open " + bin + ". Is it installed?", { cause })),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
async function launch(name, list = apps) {
  if (!Object.hasOwn(list, name)) throw Error("Unknown Linux application");
  const choices = list[name].flatMap((choice) =>
    choice.id
      ? flatpakFolders(process.env).map((dir) => [
          join(dir, "exports/bin", choice.id),
        ])
      : [choice],
  );
  let missing;
  for (const choice of choices)
    try {
      return await start(choice);
    } catch (error) {
      // Only a missing program leads to the next name. Never start a second
      // one after a program that exists has failed.
      if (error.cause?.code !== "ENOENT") throw error;
      missing ??= error;
    }
  // Name the one that people here know.
  throw missing;
}
// Hyprland gives every new window the keyboard, fades windows out and lets the
// mouse pick the one that gets the keys. The bar comes back during a request,
// so it would take the keys, end up in the next picture and pause the request
// when the mouse passes over it. It also draws a box around every window and
// blurs what's behind it, over the whole screen for the one with the marks.
// These rules cover Opensky's own windows only.
// They live in the running compositor, never in a file, and a reload drops them.
const barRules = `
if not opensky_quiet then
  local function rule(name, title, effects)
    effects.name = name
    effects.match = { title = title, xwayland = true }
    return hl.window_rule(effects)
  end
  rule("opensky-look", "^Opensky( Overlay)?$", {
    border_size = 0,
    no_shadow = true,
    no_blur = true,
  })
  rule("opensky-steady", "^Opensky$", {
    no_anim = true,
    no_follow_mouse = true,
    focus_on_activate = true,
    no_initial_focus = false,
  })
  opensky_quiet = rule("opensky-quiet", "^Opensky$", { enabled = false, no_initial_focus = true })
end`;
// The bar still gets the keyboard when somebody opens it, so this ends by itself.
const quietBar = `${barRules}
opensky_quiet:set_enabled(true)
hl.timer(function() opensky_quiet:set_enabled(false) end, { timeout = 400, type = "oneshot" })`;
// Changing the focus moves the pointer to the middle of the window. Put it back
// if it was over that window. Elsewhere, it would take the keyboard along.
const giveBack = (address) => `
local at = hl.get_cursor_pos()
hl.dispatch(hl.dsp.focus({ window = "address:${address}" }))
local now = hl.get_active_window()
if at and now and at.x >= now.at.x and at.y >= now.at.y
  and at.x < now.at.x + now.size.x and at.y < now.at.y + now.size.y then
  hl.dispatch(hl.dsp.cursor.move({ x = at.x, y = at.y }))
end`;

function linux(env = process.env, exec = run, keys = spareKeys({ env })) {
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
  // KDE Plasma, COSMIC and others on Wayland.
  const unsupported = !hypr && Boolean(env.WAYLAND_DISPLAY);
  function supported() {
    if (unsupported)
      throw Error("Input requires GNOME, Hyprland or an X11 session.");
  }
  async function dispatch(expr, ...options) {
    const output = await exec("hyprctl", ["dispatch", expr], ...options);
    if (output.toString().trim() !== "ok")
      throw Error("Hyprland rejected the action. Check your Hyprland version.");
  }
  // Runs in one go, so nothing can come in between. Never put text in it that
  // came from a window or a model.
  async function script(lua, signal) {
    const output = await exec("hyprctl", ["eval", lua], undefined, signal);
    if (output.toString().trim() !== "ok")
      throw Error("Hyprland rejected the action. Check your Hyprland version.");
  }
  const known = (address) =>
    typeof address === "string" && /^0x[1-9a-f][0-9a-f]{0,15}$/i.test(address);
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
    const [x, y, width, height] = [window?.at, window?.size].flat();
    return Number.isSafeInteger(pid) && pid > 0 && known(address)
      ? { pid, address, xwayland, frame: { x, y, width, height } }
      : null;
  }
  // The window that had the keyboard before Opensky's. One on another workspace
  // doesn't count, because Hyprland would take the person there.
  async function windowBefore(signal) {
    const read = async (what) =>
      JSON.parse(await exec("hyprctl", ["-j", what], undefined, signal));
    let windows, shown;
    try {
      const [clients, monitors] = await Promise.all([
        read("clients"),
        read("monitors"),
      ]);
      shown = new Set(
        monitors.flatMap(({ activeWorkspace, specialWorkspace }) =>
          [activeWorkspace?.id, specialWorkspace?.id].filter(Boolean),
        ),
      );
      windows = clients.filter(
        ({ pid, address, mapped, hidden, pinned, workspace }) =>
          pid !== process.pid &&
          mapped !== false &&
          !hidden &&
          (pinned || shown.has(workspace?.id)) &&
          known(address),
      );
    } catch {
      signal?.throwIfAborted();
      throw Error("Cannot read the Wayland session.");
    }
    // The latest one has the lowest number. Without one, it never had the keys.
    const age = ({ focusHistoryID: id }) => (id >= 0 ? id : Number.MAX_VALUE);
    return windows.sort((a, b) => age(a) - age(b))[0];
  }
  function target(window) {
    return window && window.pid !== process.pid
      ? window.pid + ":" + window.address
      : null;
  }
  async function hyprMonitor(signal) {
    const data = await exec("hyprctl", ["-j", "monitors"], undefined, signal);
    let monitors;
    try {
      monitors = JSON.parse(data);
    } catch {
      throw Error("Cannot read the Wayland session.");
    }
    if (!Array.isArray(monitors) || monitors.length !== 1 || !monitors[0]?.name)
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
  }
  // Which window has the keyboard and where. Hyprland measures it on its own
  // display, and Electron can count in other units there.
  async function hyprWindowAt(signal) {
    const [window, bounds] = await Promise.all([
      hyprWindow(signal),
      hyprMonitor(signal),
    ]);
    const source = target(window);
    const { x, y, width, height } = window?.frame ?? {};
    return source && [x, y].every(Number.isInteger) && width > 0 && height > 0
      ? { source, frame: window.frame, bounds }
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
    unsupported,
    wayland: waylandCommands(env, exec),
    launch: (name) => launch(name, desktopApps(env)),
    typing: () => false,
    keyboardTarget: hypr
      ? async (signal) => target(await hyprWindow(signal))
      : env.WAYLAND_DISPLAY
        ? undefined
        : x11Focus,
    ...(hypr && { windowAt: hyprWindowAt }),
    ...(x11 && {
      windowAt,
      bare: x11Bare({ env }),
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
    // Without a window, the one before Opensky's gets the keyboard. A window
    // comes from activeWindow, which checks its address. Resolves to false if
    // the person sees no other window that could take it.
    async release(signal, window) {
      if (!hypr) return;
      window ??= await windowBefore(signal);
      if (!window) return false;
      await script(giveBack(window.address), signal);
    },
    ...(hypr && {
      takeKeys: keyTaker({ env }),
      steady: () => script(barRules),
      quiet: (signal) => script(quietBar, signal),
    }),
    async cursor() {
      const { x, y } = JSON.parse(await exec("hyprctl", ["-j", "cursorpos"]));
      if (!Number.isFinite(x) || !Number.isFinite(y))
        throw Error("Cannot read the Hyprland pointer.");
      return { x, y };
    },
    monitor: hyprMonitor,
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
    async click(_, button, count, signal) {
      supported();
      // Ctrl and Shift may still be down after keyboard approval. Let xdotool
      // clear them for each input, including wheel events and plain text.
      // Let each press and release finish, but Stop can cancel the next one.
      for (let i = 0; i < count; i++) {
        signal?.throwIfAborted();
        if (hypr) await exec("wlrctl", ["pointer", "click", button]);
        else
          // Leave the usual gap between clicks. A long wait after the last
          // one would make a key pressed afterwards look like a takeover.
          await exec("xdotool", [
            "click",
            "--clearmodifiers",
            "--repeat",
            "1",
            "--delay",
            i + 1 < count ? "100" : "12",
            button === "right" ? "3" : "1",
          ]);
      }
    },
    async scroll(dy, signal, check) {
      supported();
      if (!dy) return;
      const steps = scrollSteps(dy);
      if (hypr) {
        signal?.throwIfAborted();
        const focus = check && target(await hyprWindow(signal));
        for (const distance of scrollDeltas(dy)) {
          signal?.throwIfAborted();
          if (check) {
            await check();
            signal?.throwIfAborted();
            if (!focus || target(await hyprWindow(signal)) !== focus)
              throw Error("Paused · The target changed. Ask again.");
            signal?.throwIfAborted();
          }
          await exec("wlrctl", ["pointer", "scroll", String(distance), "0"]);
        }
      } else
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
    // Characters that aren't on the keyboard get their keys in one go.
    ...(x11 && { letters: (text) => keys(text) }),
    ...((x11 || hypr) && { literal: () => plainKeys(exec) }),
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
        // Ending wtype or xdotool between key down and key up leaves the key
        // down. Let this character finish. Stop is checked before the next.
        await exec("wtype", ["-"], text);
      } else {
        await keys(text, async (waited) => {
          if (waited) await check?.();
          signal?.throwIfAborted();
          await exec(
            "xdotool",
            ["type", "--clearmodifiers", "--delay", "12", "--file", "-"],
            text,
          );
        });
      }
    },
  };
}
module.exports = { linux, chord };
