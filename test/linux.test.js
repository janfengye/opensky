const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { linux, chord } = require("../app/linux");
const hypr = {
  HYPRLAND_INSTANCE_SIGNATURE: "test",
  WAYLAND_DISPLAY: "wayland-1",
};
test("only a native X11 session uses the XRandR screen ID conversion", () => {
  const env = { DISPLAY: ":1", XDG_SESSION_TYPE: "x11" };
  assert.equal(linux(env).x11, true);
  for (const other of [
    { ...env, ...hypr },
    { ...env, WAYLAND_DISPLAY: "wayland-1" },
    { ...env, XDG_SESSION_TYPE: "wayland" },
    {},
  ])
    assert.ok(!linux(other).x11);
});
test("other Wayland desktops, such as Plasma, are known as not supported", () => {
  const plasma = { DISPLAY: ":1", WAYLAND_DISPLAY: "wayland-0" };
  assert.equal(linux(plasma).unsupported, true);
  for (const env of [hypr, { DISPLAY: ":1", XDG_SESSION_TYPE: "x11" }])
    assert.equal(linux(env).unsupported, false);
});
test("X11 reads the actual keyboard focus and rejects ambiguous window IDs", async () => {
  const controller = new AbortController();
  let output = "6291463\n";
  const driver = linux({}, async (file, args, input, signal) => {
    assert.equal(file, "xdotool");
    assert.deepEqual(args, ["getwindowfocus", "-f"]);
    assert.equal(input, undefined);
    assert.equal(signal, controller.signal);
    return Buffer.from(output);
  });
  assert.equal(await driver.keyboardTarget(controller.signal), "6291463");
  for (output of ["", "0", "1", "11\n22", "-42", "4294967296", "unknown"])
    assert.equal(await driver.keyboardTarget(controller.signal), null);
});
test("X11 says where the focused window is", async () => {
  let output =
    "WINDOW=6291463\nX=-1910\nY=24\nWIDTH=800\nHEIGHT=600\nSCREEN=0\n";
  const valid = output;
  let focus = "6291470\n";
  const driver = linux({ DISPLAY: ":0" }, async (file, args) => {
    assert.equal(file, "xdotool");
    if (args.length === 2) {
      assert.deepEqual(args, ["getwindowfocus", "-f"]);
      return Buffer.from(focus);
    }
    // A Java app gives the keys to a dot inside its window. Without -f, xdotool
    // finds the window around it.
    assert.deepEqual(args, ["getwindowfocus", "getwindowgeometry", "--shell"]);
    return Buffer.from(output);
  });
  const frame = { x: -1910, y: 24, width: 800, height: 600 };
  assert.deepEqual(await driver.frame(), frame);
  assert.deepEqual(await driver.windowAt(), { source: "6291463", frame });
  // Not knowing the place isn't the same as knowing there's no window.
  for (output of [
    "",
    "WINDOW=1\nX=0\nY=0\nWIDTH=800\nHEIGHT=600",
    "WINDOW=6291463\nX=0\nY=0\nWIDTH=0\nHEIGHT=600",
    "WINDOW=6291463\nX=0\nWIDTH=800\nHEIGHT=600",
    valid + "X=300\n",
    valid.replace("6291463", "4294967296"),
  ])
    assert.equal(await driver.frame(), null);
  for (focus of ["0", "1"]) assert.equal(await driver.frame(), undefined);
  // Wayland has no place to ask for.
  assert.equal(linux(hypr, assert.fail).frame, undefined);
  const windows = ["10", "11"];
  const changed = linux({ DISPLAY: ":0" }, async (_, args) =>
    args.length === 2 ? windows.shift() : valid,
  );
  assert.equal(await changed.frame(), null);
});
test("Hyprland says which window gets the keys and where it is", async () => {
  const { signal } = new AbortController();
  const window = {
    pid: process.pid + 42,
    address: "0xabc123",
    at: [967, 22],
    size: [931, 1036],
    title: "private",
  };
  const monitor = {
    name: "DP-1",
    x: 0,
    y: 0,
    width: 2880,
    height: 1620,
    scale: 1.5,
    transform: 0,
  };
  let now = window,
    monitors = [monitor];
  const { windowAt } = linux(hypr, async (file, args, input, token) => {
    assert.equal(file, "hyprctl");
    assert.equal(token, signal);
    return JSON.stringify(args[1] === "monitors" ? monitors : now);
  });
  assert.deepEqual(await windowAt(signal), {
    source: `${process.pid + 42}:0xabc123`,
    frame: { x: 967, y: 22, width: 931, height: 1036 },
    bounds: { name: "DP-1", x: 0, y: 0, width: 1920, height: 1080 },
  });
  // Without a clear answer, the whole screen has to look the same.
  for (now of [
    null,
    {},
    { ...window, pid: process.pid },
    { ...window, address: "0x0" },
    { ...window, at: undefined },
    { ...window, at: [967] },
    { ...window, at: ["967", 22] },
    { ...window, size: [0, 1036] },
  ])
    assert.equal(await windowAt(signal), null);
  now = window;
  monitors = [monitor, monitor];
  await assert.rejects(windowAt(signal), /single active output/);
});
test("Hyprland focus recovery only keeps a valid window address and process", async () => {
  const { signal } = new AbortController();
  let output = JSON.stringify({
    address: "0xabc123",
    pid: 123,
    title: "private",
  });
  const driver = linux(hypr, async (file, args, input, token) => {
    assert.equal(file, "hyprctl");
    assert.deepEqual(args, ["-j", "activewindow"]);
    assert.equal(token, signal);
    return Buffer.from(output);
  });
  assert.deepEqual(await driver.activeWindow(signal), {
    address: "0xabc123",
    pid: 123,
  });
  for (output of [
    "private",
    "{}",
    "null",
    '{"address":"0x0","pid":1}',
    '{"address":"0x12","pid":0}',
    '{"address":"0x13 x","pid":11}',
  ])
    assert.equal(await driver.activeWindow(signal), null);
});

test("Hyprland returns the keyboard to one window and leaves the mouse where it was", async () => {
  const calls = [];
  let answer = "ok\n";
  const driver = linux(hypr, async (file, args, input, token) => {
    assert.equal(file, "hyprctl");
    assert.equal(args.length, 2);
    calls.push([args[0], args[1], token]);
    return Buffer.from(answer);
  });
  const { signal } = new AbortController();
  const back = { pid: 1, address: "0xabc123" };
  await driver.release(signal, back);
  const [[command, script, token]] = calls.splice(0);
  assert.equal(command, "eval");
  assert.equal(token, signal);
  // Changing the focus moves the mouse, so it goes back afterwards.
  assert.match(script, /get_cursor_pos[^]+dsp\.focus[^]+cursor\.move/);
  assert.match(script, /focus\(\{ window = "address:0xabc123" \}\)/);

  await driver.steady();
  await driver.quiet(signal);
  const [steady, quiet] = calls.splice(0);
  // Only Opensky's own windows, never one that a browser gave this title.
  for (const [command, script] of [steady, quiet]) {
    assert.equal(command, "eval");
    assert.match(script, /match = \{ title = title, xwayland = true \}/);
    assert.equal(script.match(/match =/g).length, 1);
    const titles = [...script.matchAll(/rule\("[a-z-]+", ("[^"]*")/g)];
    assert.deepEqual(
      titles.map(([, title]) => title),
      ['"^Opensky( Overlay)?$"', '"^Opensky$"', '"^Opensky$"'],
    );
  }
  // They draw their own round edge. The desktop's would be a box around it, and
  // its blur would cover the whole screen while a mark is on it.
  for (const look of ["border_size = 0", "no_shadow = true", "no_blur = true"])
    assert(steady[1].includes(look), look);
  assert.match(quiet[1], /set_enabled\(true\)[^]+set_enabled\(false\)/);
  assert.doesNotMatch(steady[1], /set_enabled/);

  answer = "error: private window title";
  for (const act of ["release", "steady", "quiet"])
    await assert.rejects(
      act === "release" ? driver.release(signal, back) : driver[act](signal),
      /^Error: Hyprland rejected/,
    );
  for (const other of [{ DISPLAY: ":0" }, { WAYLAND_DISPLAY: "wayland-0" }]) {
    const driver = linux(other, assert.fail);
    assert.equal(driver.quiet, undefined);
    assert.equal(driver.steady, undefined);
    await driver.release(signal);
  }
});

test("Hyprland types only into the approved native client and respects Stop during the lookup", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  const native = { pid: process.pid + 42, address: "0x123", xwayland: false };
  let focus = native;
  const calls = [];
  const driver = linux(hypr, async (file, args, input, token) => {
    assert.equal(token, file === "hyprctl" ? signal : undefined);
    if (file === "hyprctl") {
      assert.deepEqual(args, ["-j", "activewindow"]);
      if (focus === "stop") controller.abort();
      return JSON.stringify(focus === "stop" ? native : focus);
    }
    calls.push([file, args, input]);
  });
  focus = { ...native, xwayland: true };
  await assert.rejects(driver.type("hello", signal), /Wayland/);
  focus = native;
  const target = await driver.keyboardTarget(signal);
  assert.ok(target);
  assert.equal(await driver.approvalKeys(signal), false);
  await driver.type("ñ", signal, target);
  focus = { ...native, xwayland: true };
  assert.equal(await driver.approvalKeys(signal), true);
  await assert.rejects(driver.type("hello", signal, target), /Wayland/);
  for (focus of [
    { ...native, xwayland: undefined },
    { ...native, pid: 8 },
    { ...native, pid: process.pid },
    { ...native, address: "0x124" },
    null,
  ])
    await assert.rejects(
      driver.type("private", signal, target),
      /target changed/,
    );
  focus = "stop";
  await assert.rejects(driver.type("late", signal, target), /aborted/);
  assert.deepEqual(calls, [["wtype", ["-"], "ñ"]]);
});

test("map a rotated, fractional-scale Hyprland monitor to logical coordinates", async () => {
  const output = {
    name: "DP-2",
    x: 12,
    y: 34,
    width: 2400,
    height: 1800,
    scale: 1.5,
    transform: 1,
  };
  const driver = linux(hypr, async () => JSON.stringify([output]));
  assert.deepEqual(await driver.monitor(), {
    name: "DP-2",
    x: 12,
    y: 34,
    width: 1200,
    height: 1600,
  });
  await assert.rejects(
    linux(hypr, async () => "[{},{}]").monitor(),
    /single active output/,
  );
  await assert.rejects(
    linux(hypr, async () => "private display details").monitor(),
    /^Error: Cannot read the Wayland session\./,
  );
});
test("Hyprland dispatch accepts integer coordinates only and keeps text on stdin", async () => {
  const calls = [];
  const driver = linux(hypr, async (...args) => {
    if (args[0] === "hyprctl" && args[1][1] === "activewindow")
      return JSON.stringify({
        pid: process.pid + 42,
        address: "0x123",
        xwayland: false,
      });
    calls.push(args);
    return "ok";
  });
  const { signal } = new AbortController();
  await driver.move({ x: -42, y: 55 });
  await driver.type("--help $(id)", signal);
  await driver.press("primary+shift+v");
  await driver.click({}, "left", 2);
  await driver.scroll(-600);
  await assert.rejects(driver.move({ x: "0);", y: 20 }));
  assert.deepEqual(calls, [
    ["hyprctl", ["dispatch", "hl.dsp.cursor.move({ x = -42, y = 55 })"]],
    ["wtype", ["-"], "--help $(id)"],
    [
      "wtype",
      ["-M", "ctrl", "-M", "shift", "-k", "v", "-m", "shift", "-m", "ctrl"],
    ],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "scroll", "-15", "0"]],
    ["wlrctl", ["pointer", "scroll", "-15", "0"]],
    ["wlrctl", ["pointer", "scroll", "-15", "0"]],
    ["wlrctl", ["pointer", "scroll", "-15", "0"]],
    ["wlrctl", ["pointer", "scroll", "-15", "0"]],
    ["wlrctl", ["pointer", "scroll", "-15", "0"]],
  ]);
});
test("Hyprland scroll sends one 15 unit wheel event per step", async () => {
  const calls = [];
  const driver = linux(hypr, async (...args) => {
    calls.push(args);
    return "ok";
  });
  await driver.scroll(600);
  await driver.scroll(-250);
  await driver.scroll(0);
  const events = (distance, count) =>
    Array.from({ length: count }, () => [
      "wlrctl",
      ["pointer", "scroll", String(distance), "0"],
    ]);
  assert.deepEqual(calls, [...events(15, 6), ...events(-15, 3)]);
});
test("X11 uses xdotool, other Wayland compositors never fall through to X11 input", async () => {
  const calls = [];
  const exec = async (...args) => calls.push(args);
  const driver = linux({}, exec);
  const { signal } = new AbortController();
  await driver.press("alt+tab", signal);
  await driver.type("hello", signal);
  await assert.rejects(
    linux({ WAYLAND_DISPLAY: "wayland-0" }, exec).type("no"),
    /Hyprland/,
  );
  assert.deepEqual(calls, [
    ["xdotool", ["key", "--clearmodifiers", "alt+Tab"], undefined, signal],
    [
      "xdotool",
      ["type", "--clearmodifiers", "--delay", "12", "--file", "-"],
      "hello",
    ],
  ]);
  for (const name of ["ctrl+--help", "__proto__", "a+b", "alt+"])
    assert.throws(() => chord(name));
});
test("X11 keeps approval modifiers out of clicks and wheel events", async () => {
  const calls = [];
  const driver = linux({}, async (name, args) => {
    assert.equal(name, "xdotool");
    calls.push(args);
  });
  await driver.click({}, "left", 2);
  await driver.click({}, "right", 1);
  await driver.scroll(-300);
  await driver.scroll(100);
  await driver.scroll(0);
  assert.deepEqual(calls, [
    ["click", "--clearmodifiers", "--repeat", "1", "--delay", "100", "1"],
    ["click", "--clearmodifiers", "--repeat", "1", "--delay", "12", "1"],
    ["click", "--clearmodifiers", "--repeat", "1", "--delay", "12", "3"],
    ["click", "--clearmodifiers", "--repeat", "3", "--delay", "12", "4"],
    ["click", "--clearmodifiers", "--repeat", "1", "--delay", "12", "5"],
  ]);
});
test("X11 lets a click finish but Stop prevents the next one", async () => {
  const controller = new AbortController();
  const calls = [];
  const driver = linux({}, async (file, args, stdin, signal) => {
    // Don't kill the helper between pressing and releasing the button.
    assert.equal(signal, undefined);
    calls.push([file, ...args]);
    controller.abort();
  });
  await assert.rejects(driver.click({}, "left", 2, controller.signal), {
    name: "AbortError",
  });
  await assert.rejects(driver.click({}, "right", 1, controller.signal), {
    name: "AbortError",
  });
  assert.deepEqual(calls, [
    [
      "xdotool",
      "click",
      "--clearmodifiers",
      "--repeat",
      "1",
      "--delay",
      "100",
      "1",
    ],
  ]);
});

test("X11 never starts a cancelled shortcut or retries a failed key", async () => {
  const driver = linux({}, assert.fail);
  await assert.rejects(driver.press("alt+tab", AbortSignal.abort()), /aborted/);
  const calls = [];
  const broken = linux({}, async (_, args) => {
    calls.push(args);
    throw Error("Helper failed");
  });
  await assert.rejects(
    broken.press("enter", new AbortController().signal),
    /Helper failed/,
  );
  assert.deepEqual(calls, [["key", "--clearmodifiers", "Return"]]);
});
test("meta maps to logo for wtype on Hyprland and stays super for xdotool on X11", async () => {
  const hyprCalls = [];
  const hyprDriver = linux(hypr, async (...args) => {
    hyprCalls.push(args);
    return "ok";
  });
  await hyprDriver.press("meta+shift+enter");
  assert.deepEqual(hyprCalls, [
    [
      "wtype",
      [
        "-M",
        "logo",
        "-M",
        "shift",
        "-k",
        "Return",
        "-m",
        "shift",
        "-m",
        "logo",
      ],
    ],
  ]);

  const x11Calls = [];
  const x11Driver = linux({}, async (...args) => x11Calls.push(args));
  await x11Driver.press("meta+d");
  assert.deepEqual(x11Calls, [
    ["xdotool", ["key", "--clearmodifiers", "super+d"], undefined, undefined],
  ]);
});

test("Hyprland gives the keyboard back only to a window the person sees", async () => {
  const at = (id, address, more) => ({
    pid: process.pid + 1,
    address,
    mapped: true,
    workspace: { id },
    focusHistoryID: 1,
    ...more,
  });
  const release = async (clients, { screens, window, signal } = {}) => {
    const sent = [];
    const result = await linux(hypr, async (_, args) => {
      if (args[1] === "clients") return JSON.stringify(clients);
      if (args[1] === "monitors")
        return JSON.stringify(
          screens ?? [
            { activeWorkspace: { id: 2 }, specialWorkspace: { id: 0 } },
          ],
        );
      sent.push(...args[1].matchAll(/address:(\w+)/g).map(([, a]) => a));
      return "ok";
    }).release(signal, window);
    return result === false ? "nobody" : sent.join();
  };
  const own = at(2, "0x1", { pid: process.pid, focusHistoryID: 0 });
  assert.equal(await release([own]), "nobody");
  // Going to a window on another workspace would take the person there.
  assert.equal(await release([own, at(1, "0x2")]), "nobody");
  assert.equal(await release([own, at(1, "0x2"), at(2, "0x3")]), "0x3");
  assert.equal(await release([own, at(1, "0x2", { pinned: true })]), "0x2");
  // The one they used last, not a tab behind it.
  const older = at(2, "0x4", { focusHistoryID: 3 });
  assert.equal(await release([older, own, at(2, "0x5")]), "0x5");
  const tab = at(2, "0x6", { hidden: true });
  assert.equal(await release([older, tab, own]), "0x4");
  // A scratchpad that's open over the workspace.
  const screens = [
    { activeWorkspace: { id: 2 }, specialWorkspace: { id: -98 } },
  ];
  assert.equal(await release([own, at(-98, "0x7")], { screens }), "0x7");
  assert.equal(await release([own, at(-98, "0x7")]), "nobody");
  assert.equal(await release([own], { window: { address: "0x8" } }), "0x8");
  // Hyprland gives a window that never had the keyboard no place in the order.
  const never = at(2, "0x9", { focusHistoryID: -1 });
  assert.equal(await release([never, older, own]), "0x4");
  // Nothing goes on if Hyprland doesn't tell, or answers something else.
  assert.equal(await release([own, at(2, '0x9" })--')]), "nobody");
  for (const clients of [{}, [null]])
    await assert.rejects(release(clients), /Cannot read the Wayland session/);
  await assert.rejects(release({}, { signal: AbortSignal.abort() }), /abort/i);
  await assert.rejects(
    linux(hypr, async () => "too old").release(undefined, { address: "0x8" }),
    /rejected the action/,
  );
});

test("Hyprland rechecks the native target after a slow final guard", async () => {
  const { signal } = new AbortController();
  const native = { pid: process.pid + 32, address: "0x123", xwayland: false };
  let focus = native;
  const sent = [];
  const driver = linux(hypr, async (file, args, text) => {
    if (file === "hyprctl") return JSON.stringify(focus);
    sent.push([file, text]);
  });
  const expected = await driver.keyboardTarget(signal);
  await assert.rejects(
    driver.type("a", signal, expected, async () => {
      focus = { ...native, address: "0x124" };
    }),
    /target changed/,
  );
  await assert.rejects(
    driver.press("enter", signal, expected),
    /target changed/,
  );
  assert.deepEqual(sent, []);
});
// Put harmless stand-ins on an otherwise empty PATH and in empty folders for
// Flatpak, so no real app opens.
async function opened(t, name, installed, env, mode = 0o755) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-apps-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const bin of installed) {
    const file = path.join(dir, bin);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `#!/bin/sh\necho ${bin} >> "${dir}/log"\n`, {
      mode,
    });
  }
  const own = {
    PATH: dir,
    FLATPAK_SYSTEM_DIR: path.join(dir, "system"),
    FLATPAK_USER_DIR: path.join(dir, "user"),
  };
  const before = Object.keys(own).map((key) => [key, process.env[key]]);
  Object.assign(process.env, own);
  try {
    await linux(env).launch(name);
  } finally {
    for (const [key, value] of before)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
  const log = path.join(dir, "log");
  for (let i = 0; i < 100 && !fs.existsSync(log); i++) await delay(20);
  await delay(50);
  return fs.readFileSync(log, "utf8").trim().split("\n");
}
const posix = { skip: process.platform === "win32" };
const x11 = { DISPLAY: ":1", XDG_SESSION_TYPE: "x11" };
test(
  "Linux opens the Chrome or Chromium that is installed, once",
  posix,
  async (t) => {
    for (const [installed, expected] of [
      [["google-chrome-stable", "google-chrome"], "google-chrome-stable"],
      [["google-chrome"], "google-chrome"],
      [["chromium"], "chromium"],
      [["chromium-browser"], "chromium-browser"],
      [["chromium", "google-chrome-stable"], "google-chrome-stable"],
    ])
      for (const env of [x11, hypr])
        assert.deepEqual(await opened(t, "chrome", installed, env), [expected]);
  },
);
test(
  "Linux never opens another app when Chrome is missing or can't start",
  posix,
  async (t) => {
    await assert.rejects(opened(t, "chrome", ["firefox"], x11), {
      message: "Could not open google-chrome-stable. Is it installed?",
    });
    // A program that exists but fails isn't a reason to start a different one.
    await assert.rejects(
      opened(t, "chrome", ["google-chrome-stable"], x11, 0o644),
      { message: "Could not open google-chrome-stable. Is it installed?" },
    );
  },
);
test("Linux opens the settings of the desktop in use", posix, async (t) => {
  const all = [
    "gnome-control-center",
    "systemsettings",
    "cinnamon-settings",
    "xfce4-settings-manager",
    "mate-control-center",
    "omarchy-menu",
  ];
  for (const [desktop, expected] of [
    ["ubuntu:GNOME", "gnome-control-center"],
    ["KDE", "systemsettings"],
    ["X-Cinnamon", "cinnamon-settings"],
    ["XFCE", "xfce4-settings-manager"],
    ["MATE", "mate-control-center"],
    [undefined, "gnome-control-center"],
    ["constructor", "gnome-control-center"],
  ])
    assert.deepEqual(
      await opened(t, "settings", all, {
        ...x11,
        XDG_CURRENT_DESKTOP: desktop,
      }),
      [expected],
    );
  assert.deepEqual(await opened(t, "settings", all, hypr), ["omarchy-menu"]);
});
test(
  "Linux opens the calculator and editor that the desktop comes with",
  posix,
  async (t) => {
    const on = (desktop) => ({ ...x11, XDG_CURRENT_DESKTOP: desktop });
    const all = ["gnome-calculator", "mate-calc", "kcalc"];
    const editors = ["gnome-text-editor", "xed", "mousepad", "pluma", "kwrite"];
    for (const [desktop, calculator, editor] of [
      ["ubuntu:GNOME", "gnome-calculator", "gnome-text-editor"],
      ["KDE", "kcalc", "kwrite"],
      ["X-Cinnamon", "gnome-calculator", "xed"],
      ["XFCE", "gnome-calculator", "mousepad"],
      ["MATE", "mate-calc", "pluma"],
    ]) {
      const env = on(desktop);
      assert.deepEqual(await opened(t, "calculator", all, env), [calculator]);
      for (const name of ["textedit", "notepad"])
        assert.deepEqual(await opened(t, name, editors, env), [editor]);
    }
    // Another one counts too if it's the only one here.
    for (const [desktop, name, only] of [
      ["KDE", "calculator", "gnome-calculator"],
      ["XFCE", "calculator", "galculator"],
      ["GNOME", "calculator", "kcalc"],
      ["GNOME", "textedit", "gedit"],
      ["GNOME", "camera", "cheese"],
      [undefined, "calendar", "korganizer"],
    ])
      assert.deepEqual(await opened(t, name, [only], on(desktop)), [only]);
    // If none is here, the message names the one that people there know. The
    // settings of another desktop never open instead.
    for (const [desktop, name, first] of [
      ["KDE", "calculator", "kcalc"],
      ["GNOME", "calculator", "gnome-calculator"],
      ["KDE", "settings", "systemsettings"],
    ])
      await assert.rejects(
        opened(t, name, ["gnome-control-center"], on(desktop)),
        { message: `Could not open ${first}. Is it installed?` },
      );
  },
);
test(
  "Linux opens an app from Flatpak that isn't on the PATH",
  posix,
  async (t) => {
    for (const dir of ["system", "user"]) {
      const spotify = dir + "/exports/bin/com.spotify.Client";
      for (const name of ["spotify", "music"])
        assert.deepEqual(await opened(t, name, [spotify], x11), [spotify]);
      // One that is on the PATH goes first, and Chrome before Chromium.
      assert.deepEqual(await opened(t, "spotify", [spotify, "spotify"], x11), [
        "spotify",
      ]);
      const chrome = dir + "/exports/bin/com.google.Chrome";
      assert.deepEqual(await opened(t, "chrome", ["chromium", chrome], x11), [
        chrome,
      ]);
      await assert.rejects(opened(t, "slack", [spotify], x11), {
        message: "Could not open slack. Is it installed?",
      });
    }
  },
);

test("Stop lets the current typing helper release its key on X11 and Hyprland", async () => {
  for (const env of [{}, hypr]) {
    const controller = new AbortController();
    let held = false;
    let calls = 0;
    const driver = linux(env, async (file, args, input, signal) => {
      if (file === "hyprctl")
        return JSON.stringify({
          pid: process.pid + 42,
          address: "0x123",
          xwayland: false,
        });
      calls++;
      held = true;
      controller.abort();
      // Killing the helper here prevents the matching key release.
      signal?.throwIfAborted();
      held = false;
    });
    await driver.type("a", controller.signal).catch(() => {});
    assert.equal(held, false);
    await assert.rejects(driver.type("b", controller.signal), {
      name: "AbortError",
    });
    assert.equal(calls, 1);
  }
});

test(
  "Ctrl+C cannot split a typed character in the terminal process group",
  posix,
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "key-group-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(
      path.join(dir, "xdotool"),
      `#!/bin/sh
[ "$1" = type ] || exit 2
[ "$(/bin/ps -o pgid= -p $$)" != "$(/bin/ps -o pgid= -p $PPID)" ] || exit 3
/bin/cat > key
`,
      { mode: 0o700 },
    );
    const modulePath = JSON.stringify(require.resolve("../app/linux"));
    require("node:child_process").execFileSync(
      process.execPath,
      [
        "-e",
        `require(${modulePath}).linux({}, undefined, (text, run) => run(false)).type("a")`,
      ],
      { cwd: dir, env: { PATH: dir } },
    );
    assert.equal(fs.readFileSync(path.join(dir, "key"), "utf8"), "a");
  },
);

test("each Hyprland wheel step checks Stop and takeover", async () => {
  for (const stop of [true, false, "focus"]) {
    const controller = new AbortController();
    let sent = 0;
    const driver = linux(hypr, async (file) => {
      if (file === "hyprctl")
        return JSON.stringify({
          pid: process.pid + 1,
          address: sent && stop === "focus" ? "0x2" : "0x1",
        });
      assert.equal(file, "wlrctl");
      sent++;
      if (stop === true) controller.abort();
    });
    await assert.rejects(
      driver.scroll(600, controller.signal, async () => {
        if (sent && stop === false) throw Error("You took control");
      }),
      stop === "focus"
        ? /target changed/
        : stop
          ? { name: "AbortError" }
          : /took control/,
    );
    assert.equal(sent, 1);
  }
});

test("a focus change during the last pointer check stops even the first wheel step", async () => {
  let current = "0x1";
  let sent = 0;
  const driver = linux(hypr, async (file) => {
    if (file === "hyprctl")
      return JSON.stringify({ pid: process.pid + 1, address: current });
    sent++;
  });
  await assert.rejects(
    driver.scroll(100, new AbortController().signal, async () => {
      current = "0x2";
    }),
    /target changed/,
  );
  assert.equal(sent, 0);
});
