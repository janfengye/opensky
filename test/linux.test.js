const { test } = require("node:test");
const assert = require("node:assert/strict");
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
  assert.equal(linux(hypr, assert.fail).windowAt, undefined);
  const windows = ["10", "11"];
  const changed = linux({ DISPLAY: ":0" }, async (_, args) =>
    args.length === 2 ? windows.shift() : valid,
  );
  assert.equal(await changed.frame(), null);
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

test("Hyprland types only into the approved native client and respects Stop during the lookup", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  const native = { pid: process.pid + 42, address: "0x123", xwayland: false };
  let focus = native;
  const calls = [];
  const driver = linux(hypr, async (file, args, input, token) => {
    assert.equal(token, signal);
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
    ["wtype", ["-"], "--help $(id)", signal],
    [
      "wtype",
      ["-M", "ctrl", "-M", "shift", "-k", "v", "-m", "shift", "-m", "ctrl"],
    ],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "click", "left"]],
    ["wlrctl", ["pointer", "scroll", "-6", "0"]],
  ]);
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
      signal,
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
    ["click", "--clearmodifiers", "--repeat", "2", "1"],
    ["click", "--clearmodifiers", "--repeat", "1", "3"],
    ["click", "--clearmodifiers", "--repeat", "3", "--delay", "12", "4"],
    ["click", "--clearmodifiers", "--repeat", "1", "--delay", "12", "5"],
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
