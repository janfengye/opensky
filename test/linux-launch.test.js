const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { isGnomeWayland, relaunchX11 } = require("../app/gnome");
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
