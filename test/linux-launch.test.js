const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const {
  hyprlandScale,
  isGnomeWayland,
  needsX11Relaunch,
  relaunchX11,
} = require("../app/gnome");
const {
  launchEnvironment,
  checkOwner,
} = require("../scripts/check-linux-launch");

function launchFixture() {
  const calls = [];
  const child = new EventEmitter();
  child.unref = () => calls.push("unref");
  const app = {
    isPackaged: true,
    relaunch: (options) => calls.push(options),
    exit: (code = 0) => calls.push(["exit", code]),
  };
  const options = {
    env: {
      APPDIR: "/tmp/.mount_test",
      APPIMAGE: "/home/user/Apps here/Opensky.AppImage",
    },
    execPath: "/tmp/.mount_test/opensky",
    argv: [
      "/tmp/.mount_test/opensky",
      "--user-data-dir=/tmp/test profile",
      "--settings",
    ],
    spawn(file, args, options) {
      calls.push({ file, args, options });
      return child;
    },
  };
  return { app, child, calls, options };
}

test("the mounted AppImage hands off to the outer file before exiting", () => {
  const { app, child, calls, options } = launchFixture();
  relaunchX11(app, options);
  assert.deepEqual(calls, [
    {
      file: options.env.APPIMAGE,
      args: [
        "--user-data-dir=/tmp/test profile",
        "--settings",
        "--ozone-platform=x11",
      ],
      options: { detached: true, stdio: "ignore", env: options.env },
    },
  ]);
  child.emit("spawn");
  assert.deepEqual(calls.slice(1), ["unref", ["exit", 0]]);
});

test("a failed AppImage start exits with failure without another launch", () => {
  for (const sync of [true, false]) {
    const { app, child, calls, options } = launchFixture();
    if (sync)
      options.spawn = () => {
        throw Error("Failed launch");
      };
    relaunchX11(app, options);
    if (!sync) child.emit("error", Error("Failed launch"));
    assert.deepEqual(calls.slice(sync ? 0 : 1), [["exit", 1]]);
  }
});

test("a regular Linux installation never follows a stray AppImage path", () => {
  for (const variant of ["archive", "source", "relative", "other mount"]) {
    const { app, calls, options } = launchFixture();
    if (variant === "archive") options.env = {};
    if (variant === "source") app.isPackaged = false;
    if (variant === "relative") options.env.APPIMAGE = "other";
    if (variant === "other mount") options.env.APPDIR = "/tmp/.mount_other";
    relaunchX11(app, options);
    assert.deepEqual(calls, [
      {
        execPath: options.execPath,
        args: [...options.argv.slice(1), "--ozone-platform=x11"],
      },
      ["exit", 0],
    ]);
  }
});

test("release launches use a disposable X11 profile without inherited credentials", () => {
  const source = {
    DISPLAY: ":99",
    XAUTHORITY: "/tmp/Xauthority",
    HYPRLAND_INSTANCE_SIGNATURE: "other",
    WAYLAND_DISPLAY: "wayland",
    GITHUB_TOKEN: "synthetic",
    APPIMAGE_EXTRACT_AND_RUN: "1",
  };
  for (const mode of ["x11", "relaunch"]) {
    const env = launchEnvironment(source, "/tmp/launch test", mode);
    assert.equal(isGnomeWayland(env), mode === "relaunch");
    assert.equal(env.XDG_SESSION_TYPE, "x11");
    assert.equal(env.HOME, "/tmp/launch test");
    assert.equal(env.GITHUB_TOKEN, undefined);
    assert.equal(env.APPIMAGE_EXTRACT_AND_RUN, undefined);
  }
});

test("only the expected archive or a FUSE-mounted AppImage can pass startup", () => {
  const profile = "--user-data-dir=/tmp/test profile";
  const archive = "/tmp/app dir/opensky";
  const image = "/tmp/app dir/Opensky.AppImage";
  const mounted = "/tmp/.mount_test/opensky";
  const flag = "--ozone-platform=x11";
  const check = (extra) =>
    checkOwner({
      target: image,
      exe: mounted,
      type: "fuse.Opensky",
      args: [mounted, profile, flag],
      profile,
      mode: "relaunch",
      pid: 12,
      original: 11,
      ownsLock: true,
      ...extra,
    });
  check({});
  check({ args: [[mounted, profile, flag].join(" "), ""] });
  assert.throws(() => check({ ownsLock: false }), /profile/);
  assert.throws(
    () => check({ args: [mounted, profile + "-other", flag] }),
    /profile/,
  );
  assert.throws(
    () => check({ args: [[mounted, profile, flag, flag].join(" ")] }),
    /relaunch/,
  );
  check({
    target: archive,
    exe: archive,
    type: "ext4",
    mode: "x11",
    pid: 11,
    args: [archive, profile],
  });
  assert.throws(() => check({ type: "ext4" }), /mount/);
  assert.throws(() => check({ target: archive }), /archive/);
  assert.throws(() => check({ args: [mounted, flag] }), /profile/);
  assert.throws(() => check({ args: [mounted, profile] }), /relaunch/);
  assert.throws(
    () => check({ args: [mounted, profile, flag, flag] }),
    /relaunch/,
  );
  assert.throws(() => check({ pid: 11 }), /relaunch/);
});

const gnome = { WAYLAND_DISPLAY: "test-only", XDG_CURRENT_DESKTOP: "GNOME" };
const hyprland = {
  WAYLAND_DISPLAY: "test-only",
  HYPRLAND_INSTANCE_SIGNATURE: "test-only",
};
const nativeWayland = {
  WAYLAND_DISPLAY: "test-only",
  XDG_CURRENT_DESKTOP: "niri",
  OPENSKY_WAYLAND_LOCAL: "1",
};

// Capture the actual launchers' Electron arguments, not a compositor or GPU.
function sourceArgs(script, env, platform = "linux") {
  const calls = [];
  const modules = {
    "node:child_process": {
      spawn(file, args) {
        calls.push([file, [...args]]);
        return { on() {} };
      },
      spawnSync(file, args) {
        calls.push([file, [...args]]);
        return { status: 0 };
      },
    },
    "node:fs": {
      mkdtempSync: () => "/tmp/test-profile",
      rmSync() {},
    },
    "node:os": { tmpdir: () => "/tmp" },
    "node:path": require("node:path"),
    "../app/gnome": require("../app/gnome"),
    // It has to be there before the app starts.
    "./windows-helper": { build: () => assert.equal(calls.length, 0) },
    electron: "/fake/electron",
  };
  const directory = join(__dirname, "../scripts");
  runInNewContext(readFileSync(join(directory, script), "utf8"), {
    __dirname: directory,
    process: {
      env,
      platform,
      argv: ["node", script, script === "start.js" ? "." : "browser-smoke"],
    },
    require(id) {
      assert(Object.hasOwn(modules, id), id);
      return modules[id];
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/fake/electron");
  return calls[0][1];
}

test("source and window-test launchers select X11 before Electron on Hyprland and GNOME", () => {
  const flag = "--ozone-platform=x11";
  for (const script of ["start.js", "run-window.js"]) {
    for (const env of [gnome, hyprland]) {
      const args = sourceArgs(script, env);
      assert.equal(args[0], flag, script);
      assert.equal(args.filter((arg) => arg === flag).length, 1);
    }
    for (const env of [{ DISPLAY: ":99" }, nativeWayland])
      assert(!sourceArgs(script, env).includes(flag));
    for (const platform of ["darwin", "win32"])
      assert(!sourceArgs(script, hyprland, platform).includes(flag));
  }
});

test("an unflagged packaged Hyprland or GNOME launch relaunches once, never for Stop", () => {
  for (const env of [hyprland, gnome]) {
    const argv = ["/usr/bin/opensky", "--settings"];
    assert(needsX11Relaunch(env, argv, "linux"));
    assert(!needsX11Relaunch(env, [...argv, "--ozone-platform=x11"], "linux"));
    assert(
      !needsX11Relaunch(env, [...argv, "--ozone-platform=wayland"], "linux"),
    );
    assert(!needsX11Relaunch(env, [...argv, "--stop"], "linux"));
    assert(!needsX11Relaunch(env, argv, "darwin"));
  }
  assert(!needsX11Relaunch({ DISPLAY: ":99" }, [], "linux"));
  assert(!needsX11Relaunch(nativeWayland, [], "linux"));
});

test("windows on Hyprland get the display’s own scale, whatever GDK_SCALE says", () => {
  // What Hyprland 0.57 answers. Omarchy sets GDK_SCALE=2 on every display.
  const option = (on) =>
    JSON.stringify({ option: "xwayland:force_zero_scaling", bool: on });
  const displays = (...scales) =>
    JSON.stringify(scales.map((scale) => ({ scale })));
  const env = {
    ...hyprland,
    PATH: "/usr/bin",
    GDK_SCALE: "2",
    OPENAI_API_KEY: "synthetic",
  };
  const ask = (unscaled, monitors) =>
    hyprlandScale(env, (file, [json, command, name], options) => {
      assert.equal(file, "hyprctl");
      assert.equal(json, "-j");
      assert(options.timeout <= 1000);
      assert.equal(options.env.PATH, "/usr/bin");
      assert.equal(options.env.OPENAI_API_KEY, undefined);
      if (command === "monitors") return monitors;
      assert.deepEqual(
        [command, name],
        ["getoption", "xwayland:force_zero_scaling"],
      );
      return unscaled;
    });
  for (const scale of [1, 1.6, 2])
    assert.equal(ask(option(true), displays(scale)), scale);
  // Older versions say 1 and 0.
  assert.equal(ask('{"int":1}', displays(2)), 2);
  assert.equal(ask('{"int":0}', displays(2)), 1);
  // Otherwise Hyprland enlarges the windows itself.
  assert.equal(ask(option(false), displays(2)), 1);
  assert.equal(ask(option(false), displays(2, 1)), 1);
  // With one scale for two displays, one of them is wrong.
  assert.equal(ask(option(true), displays(1, 1)), 1);
  assert.equal(ask(option(true), displays(2, 1)), null);
  // Anything else leaves it to Chromium, as before.
  for (const [unscaled, monitors] of [
    ["no such option", displays(2)],
    [option(true), "[]"],
    [option(true), "{}"],
    [option(true), displays("2")],
    [option(true), displays(0)],
    [option(true), displays(40)],
    ["{}", displays(2)],
  ])
    assert.equal(ask(unscaled, monitors), null, monitors + unscaled);
  assert.equal(
    hyprlandScale(env, () => {
      throw Error("ENOENT");
    }),
    null,
  );
  for (const other of [gnome, nativeWayland, { DISPLAY: ":0" }])
    assert.equal(hyprlandScale(other, assert.fail), null);
});

test("the main process relaunches before initializing providers on both compositors", () => {
  const main = readFileSync(join(__dirname, "../app/main.js"), "utf8");
  for (const env of [hyprland, gnome]) {
    const calls = [];
    const app = {};
    runInNewContext("(function () {\n" + main + "\n})()", {
      process: {
        platform: "linux",
        env,
        argv: ["/usr/bin/opensky", "--settings"],
      },
      require(id) {
        if (id === "electron") return { app };
        if (id === "./linux")
          return {
            linux: () => ({ hypr: env === hyprland, gnome: env === gnome }),
          };
        if (id === "./gnome")
          return {
            needsX11Relaunch,
            relaunchX11(actual) {
              assert.equal(actual, app);
              calls.push("relaunch");
            },
          };
        assert.fail("Unexpected initialization before relaunch: " + id);
      },
    });
    assert.deepEqual(calls, ["relaunch"]);
  }
});
