// Run one verified release or trusted build on Xvfb. No screen capture or input.
const { execFileSync, spawn, spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, readlinkSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");

function launchEnvironment({ DISPLAY, XAUTHORITY }, home, mode) {
  return {
    PATH: "/usr/bin:/bin",
    HOME: home,
    LANG: "C.UTF-8",
    DISPLAY,
    XAUTHORITY,
    XDG_RUNTIME_DIR: home,
    XDG_SESSION_TYPE: "x11",
    // Exercise the GNOME relaunch branch without a real compositor or portal.
    ...(mode === "relaunch"
      ? { XDG_CURRENT_DESKTOP: "GNOME", WAYLAND_DISPLAY: "test-only" }
      : {}),
  };
}

// Linux can expose the replacement's command line as a single process title.
// Check the exact switch boundaries and the browser's own profile lock.
function hasProfile(args, profile) {
  return args.some((s) => (" " + s + " ").includes(" " + profile + " "));
}

function checkOwner({
  target,
  exe,
  type,
  args,
  profile,
  mode,
  pid,
  original,
  ownsLock,
}) {
  if (!ownsLock || !hasProfile(args, profile))
    throw Error("Wrong profile on the Opensky window");
  if (target.endsWith(".AppImage")) {
    if (!exe.endsWith("/opensky") || !/^fuse(\.|$)/.test(type))
      throw Error("The AppImage window is not running from a FUSE mount");
  } else if (target !== exe) throw Error("Wrong archive executable");
  const ozone = args
    .flatMap((s) => s.split(" "))
    .filter((s) => s.startsWith("--ozone-platform="));
  if (
    mode === "relaunch" &&
    (pid === original ||
      ozone.length !== 1 ||
      ozone[0] !== "--ozone-platform=x11")
  )
    throw Error("Expected one X11 relaunch into a new process");
}

async function run(target, mode) {
  const { GITHUB_REPOSITORY, RUNNER_ENVIRONMENT, DISPLAY, XAUTHORITY } =
    process.env;
  const {
    GITHUB_EVENT_NAME,
    GITHUB_REF,
    GITHUB_BASE_REF,
    OPENSKY_LINUX_SOURCE,
  } = process.env;
  const build =
    OPENSKY_LINUX_SOURCE === GITHUB_REPOSITORY &&
    ((GITHUB_EVENT_NAME === "pull_request" && GITHUB_BASE_REF === "main") ||
      (GITHUB_EVENT_NAME === "push" && GITHUB_REF === "refs/heads/main"));
  if (
    process.platform !== "linux" ||
    process.getuid() === 0 ||
    process.env.GITHUB_ACTIONS !== "true" ||
    (!build && !["workflow_dispatch", "release"].includes(GITHUB_EVENT_NAME)) ||
    GITHUB_REPOSITORY !== "saadkamal/opensky" ||
    RUNNER_ENVIRONMENT !== "github-hosted" ||
    !/^:\d+$/.test(DISPLAY) ||
    !XAUTHORITY ||
    !["x11", "relaunch"].includes(mode)
  )
    throw Error(
      "Use the official hosted Linux verification job on an isolated Xvfb display",
    );

  const home = mkdtempSync(join(process.env.RUNNER_TEMP, "Opensky test "));
  const directory = join(home, "profile");
  const profile = "--user-data-dir=" + directory;
  const env = launchEnvironment(process.env, home, mode);
  const opts = {
    env,
    stdio: ["ignore", "pipe", "ignore"],
    encoding: "utf8",
    timeout: 5000,
  };
  const argsFor = (pid) =>
    readFileSync("/proc/" + pid + "/cmdline", "utf8").split("\0");
  function ownsProfile(pid) {
    try {
      return (
        readlinkSync(join(directory, "SingletonLock")).endsWith("-" + pid) &&
        hasProfile(argsFor(pid), profile)
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      return false;
    }
  }
  function windowOwner() {
    const windows = spawnSync(
      "xdotool",
      ["search", "--onlyvisible", "--name", "^Opensky$"],
      opts,
    );
    if (windows.status === 1) return;
    if (windows.status !== 0) throw Error("Could not query Xvfb");
    const ids = windows.stdout.trim().split(/\s+/);
    if (ids.length !== 1) throw Error("Expected one visible Opensky window");
    const pid = Number(execFileSync("xdotool", ["getwindowpid", ids[0]], opts));
    if (!Number.isSafeInteger(pid) || pid < 2)
      throw Error("Missing window owner");
    return pid;
  }

  const child = spawn(target, [profile], {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let owner,
    failed,
    stage = "startup";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    if (chunk.includes("libfuse.so.2")) stage = "FUSE library";
    else if (stage === "startup" && /cannot mount|failed to mount/i.test(chunk))
      stage = "mount";
  });
  child.on("error", () => {
    failed = true;
  });
  try {
    for (let i = 0; i < 20 && !failed; i++) {
      await wait(1000);
      const pid = windowOwner();
      if (!pid) continue;
      const args = argsFor(pid);
      if (ownsProfile(pid)) owner = pid;
      const exe = readlinkSync("/proc/" + pid + "/exe");
      const type = execFileSync(
        "findmnt",
        ["-n", "-o", "FSTYPE", "-T", exe],
        opts,
      ).trim();
      checkOwner({
        target,
        exe,
        type,
        args,
        profile,
        mode,
        pid,
        original: child.pid,
        ownsLock: owner === pid,
      });
      await wait(20000);
      if (windowOwner() !== owner || !ownsProfile(owner))
        throw Error("Opensky did not keep its window open for 20 seconds");
      // Stop should reach the existing instance without quitting setup.
      const second = spawnSync(target, [profile, "--stop"], {
        env,
        stdio: "ignore",
        timeout: 10000,
      });
      if (second.status !== 0 || windowOwner() !== owner || !ownsProfile(owner))
        throw Error("The Stop invocation failed or replaced the setup window");
      console.log(mode, target, "opened and stayed visible on", type);
      return;
    }
    throw Error(
      "No Opensky window for " +
        target +
        " (" +
        mode +
        ", " +
        stage +
        ", launcher exit " +
        child.exitCode +
        ")",
    );
  } finally {
    try {
      if (owner && ownsProfile(owner)) process.kill(owner, "SIGTERM");
    } catch (e) {
      if (!["ENOENT", "ESRCH"].includes(e.code)) throw e;
    } finally {
      if (child.pid && child.pid !== owner && child.exitCode === null)
        child.kill();
      await wait(1000);
      rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

if (require.main === module) run(...process.argv.slice(2));
module.exports = { launchEnvironment, checkOwner };
