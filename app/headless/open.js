// Headless replacement for openProgram in main.js. Names are checked against
// fixed tables and nothing goes through a shell.
const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { promisify } = require("node:util");
const { folders, programs } = require("../commands");
const { windowsApps, openWindowsApp } = require("../windows-apps");

const folderNames = {
  desktop: "Desktop",
  downloads: "Downloads",
  documents: "Documents",
  pictures: "Pictures",
  videos: "Videos",
};
const launchers = { darwin: "/usr/bin/open", win32: "explorer.exe" };

// Read the desktop's quoted paths as data. Never source the file in a shell.
function linuxFolder(text, name, home) {
  const key = name === "downloads" ? "DOWNLOAD" : name.toUpperCase();
  for (const line of text.split(/\r?\n/)) {
    const entry =
      /^\s*XDG_([A-Z]+)_DIR\s*=\s*"((?:[^"\\\0]|\\.)*)"\s*(?:#.*)?$/.exec(line);
    if (entry?.[1] !== key) continue;
    const value = entry[2].replace(/\\(["\\$\x60])/g, "$1");
    if (value.startsWith("$HOME/")) return path.join(home, value.slice(6));
    if (value.startsWith("/")) return value;
  }
  return null;
}

// People and OneDrive move these folders, and can leave the old ones behind. So
// ask Windows where they are now. These are its fixed IDs for them.
const windowsFolders = {
  desktop: "B4BFCC3A-DB2C-424C-B029-7FE99A87C641",
  downloads: "374DE290-123F-4565-9164-39C4925E467B",
  documents: "FDD39AD0-238F-46AF-ADB4-6C85480369C7",
  pictures: "33E28130-4E1E-4676-835A-98395C3BC3BB",
  videos: "18989B1D-99B5-455B-841C-AB7C74E4DDFC",
};
function windowsFolder(name, ffi = require("koffi")) {
  // A GUID keeps its first three parts with the lowest byte first.
  const id = Buffer.from(windowsFolders[name].replaceAll("-", ""), "hex");
  id.subarray(0, 4).reverse();
  id.subarray(4, 6).reverse();
  id.subarray(6, 8).reverse();
  const find = ffi
    .load("shell32.dll")
    .func(
      "int32_t SHGetKnownFolderPath(const void *, uint32_t, void *, _Out_ void **)",
    );
  const free = ffi.load("ole32.dll").func("void CoTaskMemFree(void *)");
  const out = [null];
  try {
    return find(id, 0, null, out) ? null : ffi.decode.string16(out[0]);
  } finally {
    free(out[0]);
  }
}

function folderPath(name, platform, home, env, knownFolder) {
  if (platform === "win32") return knownFolder(name);
  const folder =
    platform === "darwin" && name === "videos" ? "Movies" : folderNames[name];
  const fallback = path.join(home, folder);
  if (platform !== "linux") return fallback;
  const config = path.isAbsolute(env.XDG_CONFIG_HOME || "")
    ? env.XDG_CONFIG_HOME
    : path.join(home, ".config");
  const file = path.join(config, "user-dirs.dirs");
  const info = fs.statSync(file, { throwIfNoEntry: false });
  if (!info) return fallback;
  if (!info.isFile()) return null;
  return linuxFolder(fs.readFileSync(file, "utf8"), name, home) ?? fallback;
}

function detach(file, args, run = spawn, options = {}) {
  return new Promise((resolve, reject) => {
    const child = run(file, args, {
      detached: true,
      stdio: "ignore",
      ...options,
    });
    child.once("error", () =>
      reject(Error("Could not open " + path.basename(file) + ".")),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function createOpen({
  platform = process.platform,
  driver,
  home = os.homedir(),
  env = process.env,
  exec = promisify(execFile),
  run = spawn,
  openApp = openWindowsApp,
  knownFolder = windowsFolder,
} = {}) {
  const mac = platform === "darwin";
  const launcher = launchers[platform] || "xdg-open";
  return async function open(name) {
    if (folders.includes(name)) {
      let dir;
      try {
        dir = folderPath(name, platform, home, env, knownFolder);
        if (!dir || !fs.statSync(dir).isDirectory()) dir = null;
      } catch {
        // Don't expose private paths or open a different folder on failure.
        dir = null;
      }
      if (!dir) throw Error("Could not open the " + name + " folder.");
      if (mac) await exec(launcher, [dir]);
      // explorer.exe exits with 1 even on success, so don't wait on it. A comma
      // ends a path without quotes there, and then it opens another folder. Node
      // only adds quotes to a path with a space.
      else if (platform === "win32")
        await detach(launcher, ['"' + dir + '"'], run, {
          windowsVerbatimArguments: true,
        });
      else await detach(launcher, [dir], run);
      return;
    }
    // The same allowlisted launcher as the app, so validate() and open agree.
    if (platform === "win32" && windowsApps.includes(name))
      return openApp(name);
    if (!Object.hasOwn(programs, name)) throw Error("Unsupported app");
    if (platform === "linux") return driver.launch(name);
    const target = programs[name][mac ? 0 : 1];
    if (mac) await exec(launcher, ["-a", target]);
    else if (target.endsWith(".exe")) await detach(target, [], run);
    else await detach(launcher, [target], run);
  };
}

module.exports = { createOpen, linuxFolder, windowsFolder };
