const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Login, LOGIN_FLAG } = require("../app/login");

// Each test makes its own folders. Remove them all when the file is done.
const folders = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-login-"));
  folders.push(dir);
  return dir;
};
after(() => {
  for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true });
});
const desktop = (xdg) => path.join(xdg, "autostart", "opensky.desktop");

// Read an Exec line the way a session does: unescape the desktop entry string
// first, then split and unquote the arguments, then resolve field codes.
const execValue = (xdg) =>
  fs
    .readFileSync(desktop(xdg), "utf8")
    .split("\n")
    .find((line) => line.startsWith("Exec="))
    .slice("Exec=".length);
const execArgs = (value) => {
  const text = value.replace(/\\(.)/g, (_, c) => ({ s: " " })[c] ?? c);
  const out = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      current += text[++i];
      continue;
    }
    if (c === '"') {
      quoted = !quoted;
      continue;
    }
    if (c === " " && !quoted) {
      out.push(current);
      current = "";
      continue;
    }
    current += c;
  }
  if (current) out.push(current);
  return out.map((arg) => arg.replaceAll("%%", "%"));
};

test("Linux writes an XDG autostart entry for the AppImage and removes it", () => {
  const xdg = temp();
  const appimage = "/home/u/Apps/Opensky-0.6.3-linux-x64.AppImage";
  const login = new Login({
    platform: "linux",
    env: { XDG_CONFIG_HOME: xdg, APPIMAGE: appimage },
  });
  assert.equal(login.available(), true);
  assert.equal(login.enabled(), false);
  login.set(true);
  assert.equal(login.enabled(), true);
  const text = fs.readFileSync(desktop(xdg), "utf8");
  assert.match(text, /^\[Desktop Entry\]\n/);
  assert.match(text, /^Type=Application$/m);
  assert.match(text, /^Name=Opensky$/m);
  assert.match(text, new RegExp(`^Exec="${appimage}" ${LOGIN_FLAG}$`, "m"));
  assert.match(text, /^Terminal=false$/m);
  assert.match(text, /^X-GNOME-Autostart-enabled=true$/m);
  assert.match(text, /^X-Opensky-Managed=true$/m);
  login.set(false);
  assert.equal(login.enabled(), false);
  assert.equal(fs.existsSync(desktop(xdg)), false);
  login.set(false);
});

// The updater saves an AppImage under the new version's name and removes the old
// file.
test("Linux still starts at login after an update renamed the AppImage", () => {
  const xdg = temp();
  const apps = path.join(temp(), "My $10 apps 100%");
  fs.mkdirSync(apps);
  const file = (version) => path.join(apps, `Opensky-${version}.AppImage`);
  const login = (APPIMAGE, isPackaged = true) =>
    new Login({
      app: { isPackaged },
      platform: "linux",
      env: { XDG_CONFIG_HOME: xdg, APPIMAGE },
    });
  const starts = () => execArgs(execValue(xdg));
  fs.writeFileSync(file("0.9.10"), "");
  login(file("0.9.10")).set(true);
  // Something they added themselves stays.
  fs.appendFileSync(desktop(xdg), "X-GNOME-Autostart-Delay=10\n");
  const old = fs.readFileSync(desktop(xdg), "utf8");

  // Both copies are there. The one they chose keeps starting.
  fs.writeFileSync(file("0.9.11"), "");
  login(file("0.9.11")).repair();
  assert.equal(fs.readFileSync(desktop(xdg), "utf8"), old);

  fs.rmSync(file("0.9.10"));
  // A copy run from the source code doesn't take over.
  login(file("0.9.11"), false).repair();
  assert.equal(fs.readFileSync(desktop(xdg), "utf8"), old);
  login(file("0.9.11")).repair();
  assert.deepEqual(starts(), [file("0.9.11"), LOGIN_FLAG]);
  assert.match(
    fs.readFileSync(desktop(xdg), "utf8"),
    /^X-GNOME-Autostart-Delay=10$/m,
  );
  assert.equal(login(file("0.9.11")).enabled(), true);

  // An update that installs while the old copy quits already knows the name.
  fs.renameSync(file("0.9.11"), file("0.9.12"));
  login(file("0.9.11")).repair(file("0.9.12"));
  assert.deepEqual(starts(), [file("0.9.12"), LOGIN_FLAG]);
});
test("Linux leaves an entry that's off, changed or someone else's alone", (t) => {
  const xdg = temp();
  const login = new Login({
    app: { isPackaged: true },
    platform: "linux",
    env: { XDG_CONFIG_HOME: xdg, APPIMAGE: "/gone/Opensky-0.9.11.AppImage" },
  });
  // Nobody turned it on.
  login.repair();
  assert.equal(fs.existsSync(desktop(xdg)), false);
  login.set(true);
  const own = fs
    .readFileSync(desktop(xdg), "utf8")
    .replace(/0\.9\.11/, "0.9.10");
  for (const text of [
    own.replace("enabled=true", "enabled=false"),
    own.replace("X-Opensky-Managed=true\n", ""),
    own.replace("Exec=", "Exec=env LANG=C "),
    own.replace(LOGIN_FLAG, LOGIN_FLAG + " --verbose"),
    own.replace(/^Exec=.*\n/m, ""),
  ]) {
    assert.notEqual(text, own);
    fs.writeFileSync(desktop(xdg), text);
    login.repair();
    assert.equal(fs.readFileSync(desktop(xdg), "utf8"), text);
  }
  fs.writeFileSync(desktop(xdg), own);
  login.repair();
  assert.deepEqual(execArgs(execValue(xdg)), [
    "/gone/Opensky-0.9.11.AppImage",
    LOGIN_FLAG,
  ]);
  // A broken path must not stop Opensky from opening.
  fs.rmSync(path.dirname(desktop(xdg)), { recursive: true });
  fs.writeFileSync(path.dirname(desktop(xdg)), "");
  login.repair();
});

test("Linux resolves unpackaged Electron, quoting and default XDG home", () => {
  const home = temp();
  const login = new Login({
    platform: "linux",
    env: { HOME: home },
    execPath: "/opt/My Electron/electron",
    defaultApp: true,
    argv: ["electron", "/home/u/My Repo/scripts/start.js"],
  });
  login.set(true);
  const xdg = path.join(home, ".config");
  assert.deepEqual(execArgs(execValue(xdg)), [
    "/opt/My Electron/electron",
    "/home/u/My Repo/scripts/start.js",
    LOGIN_FLAG,
  ]);
  for (const path of ['/tmp/a"b', "/tmp/a\\b", "/tmp/a$b", "/tmp/a`b"]) {
    const other = new Login({
      platform: "linux",
      env: { XDG_CONFIG_HOME: temp() },
      execPath: path,
    });
    other.set(true);
    assert.deepEqual(
      execArgs(execValue(other.env.XDG_CONFIG_HOME)),
      [path, LOGIN_FLAG],
      path,
    );
  }
  // A literal backslash and dollar sign each carry their argument escape plus
  // the desktop entry level, so the file holds two of each.
  const slash = new Login({
    platform: "linux",
    env: { XDG_CONFIG_HOME: temp() },
    execPath: "/tmp/a\\b",
  });
  slash.set(true);
  assert.ok(
    fs
      .readFileSync(desktop(slash.env.XDG_CONFIG_HOME), "utf8")
      .includes(String.raw`Exec="/tmp/a\\\\b"`),
  );
  const dollar = new Login({
    platform: "linux",
    env: { XDG_CONFIG_HOME: temp() },
    execPath: "/tmp/a$b",
  });
  dollar.set(true);
  assert.ok(
    fs
      .readFileSync(desktop(dollar.env.XDG_CONFIG_HOME), "utf8")
      .includes(String.raw`Exec="/tmp/a\\$b"`),
  );
  const percent = new Login({
    platform: "linux",
    env: { XDG_CONFIG_HOME: temp() },
    execPath: "/tmp/a%sb",
  });
  percent.set(true);
  assert.deepEqual(execArgs(execValue(percent.env.XDG_CONFIG_HOME)), [
    "/tmp/a%sb",
    LOGIN_FLAG,
  ]);
  for (const bad of ["/tmp/a\nb", "/tmp/a\0b", "/tmp/a\tb"])
    assert.throws(() => {
      new Login({
        platform: "linux",
        env: { XDG_CONFIG_HOME: temp() },
        execPath: bad,
      }).set(true);
    });
});

test("an entry Opensky did not create is preserved and never claimed", () => {
  const xdg = temp();
  const file = desktop(xdg);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const mine = [
    "[Desktop Entry]",
    "Type=Application",
    "Name=Opensky",
    "Exec=/opt/custom/opensky --my-own-flag",
    "Hidden=true",
    "",
  ].join("\n");
  fs.writeFileSync(file, mine);
  const login = new Login({ platform: "linux", env: { XDG_CONFIG_HOME: xdg } });
  // A disabled entry with a custom Exec is not Opensky's, so it stays off.
  assert.equal(login.enabled(), false);
  assert.throws(() => login.set(true), /did not create/);
  login.set(false);
  assert.equal(fs.readFileSync(file, "utf8"), mine);
  assert.equal(login.enabled(), false);
});

test("a symlinked autostart entry is left alone", (t) => {
  // Windows only lets an elevated process create a symlink, so the Linux
  // behavior is covered on the macOS and Linux runners instead.
  if (process.platform === "win32") return t.skip("needs symlink rights");
  const xdg = temp();
  const file = desktop(xdg);
  const target = path.join(xdg, "real.desktop");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(target, "[Desktop Entry]\nType=Application\n");
  fs.symlinkSync(target, file);
  const login = new Login({ platform: "linux", env: { XDG_CONFIG_HOME: xdg } });
  assert.equal(login.enabled(), false);
  assert.throws(() => login.set(true), /did not create/);
  login.set(false);
  assert.equal(fs.lstatSync(file).isSymbolicLink(), true);
  assert.equal(fs.existsSync(target), true);
});

test("a broken autostart path reports an error and stays untouched", (t) => {
  const xdg = temp();
  const wrong = path.join(xdg, "autostart");
  const login = new Login({ platform: "linux", env: { XDG_CONFIG_HOME: xdg } });
  if (process.platform === "win32") {
    // Windows maps both ERROR_DIRECTORY and ERROR_PATH_NOT_FOUND to ENOENT,
    // which entry() reads as "no entry". A denied read is deterministic.
    const original = fs.lstatSync;
    t.mock.method(fs, "lstatSync", (file, ...args) => {
      if (file === login.file)
        throw Object.assign(Error("denied"), { code: "EACCES" });
      return original(file, ...args);
    });
    assert.equal(fs.lstatSync(xdg).isDirectory(), true);
  } else {
    // Keep the real fixture: a regular file where a folder belongs.
    fs.writeFileSync(wrong, "not a folder");
  }
  const status = login.status();
  assert.equal(status.available, true);
  assert.equal(status.enabled, false);
  assert.match(status.error, /autostart/);
  // The strict writes still fail, and never replace what is in the way.
  assert.throws(() => login.set(true));
  assert.throws(() => login.set(false));
  if (process.platform === "win32")
    assert.equal(fs.existsSync(login.file), false);
  else assert.equal(fs.readFileSync(wrong, "utf8"), "not a folder");
});

test("a disabled Opensky entry reports off and turning it off removes it", () => {
  const xdg = temp();
  const login = new Login({ platform: "linux", env: { XDG_CONFIG_HOME: xdg } });
  for (const line of ["Hidden=true", "X-GNOME-Autostart-enabled=false"]) {
    login.set(true);
    const entry = fs
      .readFileSync(desktop(xdg), "utf8")
      .replace("X-GNOME-Autostart-enabled=true", line);
    fs.writeFileSync(desktop(xdg), entry);
    assert.equal(login.enabled(), false, line);
    // Turning it on again rewrites a live entry Opensky owns.
    login.set(true);
    assert.equal(login.enabled(), true, line);
    fs.writeFileSync(desktop(xdg), entry);
    login.set(false);
    assert.equal(fs.existsSync(desktop(xdg)), false, line);
  }
});

test("Windows reports an entry disabled in Task Manager as off", () => {
  const app = fakeApp({ openAtLogin: true });
  app.getLoginItemSettings = () => ({
    openAtLogin: true,
    executableWillLaunchAtLogin: false,
  });
  const login = new Login({
    platform: "win32",
    app,
    execPath: "C:\\Opensky.exe",
  });
  assert.equal(login.enabled(), false);
});

function fakeApp(initial = { openAtLogin: false }) {
  const state = { ...initial };
  const calls = [];
  return {
    isPackaged: true,
    calls,
    state,
    setLoginItemSettings(options) {
      calls.push(["set", options]);
      state.openAtLogin = options.openAtLogin;
    },
    getLoginItemSettings(options) {
      calls.push(["get", options]);
      return { openAtLogin: state.openAtLogin, wasOpenedAtLogin: state.opened };
    },
  };
}

test("Windows login items use the packaged executable and --login at get and set", () => {
  const app = fakeApp();
  const execPath = "C:\\Program Files\\Opensky\\Opensky.exe";
  const login = new Login({
    platform: "win32",
    app,
    execPath,
    argv: [execPath],
  });
  assert.equal(login.available(), true);
  assert.equal(login.enabled(), false);
  login.set(true);
  assert.deepEqual(app.calls.filter(([name]) => name === "set")[0], [
    "set",
    { openAtLogin: true, path: execPath, args: [LOGIN_FLAG] },
  ]);
  assert.ok(
    app.calls.some(
      ([name, opts]) =>
        name === "get" && opts.path === execPath && opts.args[0] === LOGIN_FLAG,
    ),
  );
  assert.equal(login.enabled(), true);
  login.set(false);
  assert.deepEqual(app.calls.filter(([name]) => name === "set").at(-1), [
    "set",
    { openAtLogin: false, path: execPath, args: [LOGIN_FLAG] },
  ]);
  assert.equal(login.enabled(), false);
  assert.equal(login.launchedAtLogin(), false);
  assert.equal(
    new Login({
      platform: "win32",
      app,
      execPath,
      argv: [execPath, LOGIN_FLAG],
    }).launchedAtLogin(),
    true,
  );
});

test("Unpackaged macOS and Windows report unavailable and reject set", () => {
  for (const platform of ["darwin", "win32"]) {
    const app = { ...fakeApp(), isPackaged: false };
    const login = new Login({ platform, app, execPath: "/electron" });
    assert.equal(login.available(), false);
    assert.equal(login.enabled(), false);
    assert.throws(() => login.set(true), /installed app/);
    assert.equal(app.calls.length, 0);
  }
});

test("macOS uses Electron mainAppService login item and does not rely on a flag", () => {
  const app = fakeApp();
  const login = new Login({
    platform: "darwin",
    app,
    argv: ["/Applications/Opensky.app"],
  });
  assert.equal(login.available(), true);
  login.set(true);
  assert.deepEqual(app.calls.filter(([name]) => name === "set")[0], [
    "set",
    { openAtLogin: true },
  ]);
  assert.equal(login.enabled(), true);
  login.set(false);
  assert.deepEqual(app.calls.filter(([name]) => name === "set").at(-1), [
    "set",
    { openAtLogin: false },
  ]);
  assert.equal(login.enabled(), false);
  app.state.opened = true;
  assert.equal(login.launchedAtLogin(), true);
});

test("set rejects non-boolean input and unavailable platforms", () => {
  const login = new Login({
    platform: "linux",
    env: { XDG_CONFIG_HOME: temp() },
  });
  assert.throws(() => login.set("yes"), /true or false/);
  assert.throws(() => login.set(1), /true or false/);
  assert.throws(
    () =>
      new Login({
        platform: "freebsd",
        app: fakeApp(),
        env: { XDG_CONFIG_HOME: temp() },
      }).set(true),
    /installed app/,
  );
});

test("set verifies the OS accepted the change", () => {
  const app = fakeApp();
  app.setLoginItemSettings = () => {};
  app.getLoginItemSettings = () => ({ openAtLogin: false });
  const login = new Login({ platform: "darwin", app });
  assert.throws(() => login.set(true), /could not enable/i);
});
