// Only the hosted job's fresh virtual display may be captured. Check the
// X server as well as the environment before calling any Electron API.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");

function checkXvfb(env, files = fs) {
  const { DISPLAY, XAUTHORITY } = env;
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.GITHUB_REPOSITORY, "saadkamal/opensky");
  assert.equal(env.OPENSKY_LINUX_SOURCE, env.GITHUB_REPOSITORY);
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.match(DISPLAY, /^:\d+$/);
  assert.match(XAUTHORITY, /^\/tmp\/xvfb-run\.[^/]+\/Xauthority$/);
  const pid = files
    .readFileSync("/tmp/.X" + DISPLAY.slice(1) + "-lock", "utf8")
    .trim();
  assert.match(pid, /^[1-9]\d*$/);
  const server = "/proc/" + pid;
  assert.equal(files.readlinkSync(server + "/exe"), "/usr/bin/Xvfb");
  const args = files.readFileSync(server + "/cmdline", "utf8").split("\0");
  assert(
    args.includes(DISPLAY) &&
      args.includes("-auth") &&
      args[args.indexOf("-auth") + 1] === XAUTHORITY,
  );
}

// A fresh Xvfb cursor can cover the center pixel. Swap two colored panels
// and require both to match in one frame, away from the pointer. Only the
// result and dimensions leave this renderer, never an image or live track.
async function checkPicture(blue) {
  document.body.style.background = blue
    ? "linear-gradient(to right, blue 50%, red 50%)"
    : "linear-gradient(to right, red 50%, blue 50%)";
  const video = document.createElement("video");
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: 24 },
    audio: false,
  });
  try {
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    const ctx = document
      .createElement("canvas")
      .getContext("2d", { willReadFrequently: true });
    const { videoWidth: w, videoHeight: h } = video;
    const matches = (x, wantBlue) => {
      ctx.drawImage(video, x, h / 2, 1, 1, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return g < 40 && (wantBlue ? r < 40 && b > 210 : r > 210 && b < 40);
    };
    for (let i = 0; i < 40; i++) {
      if (matches(w / 4, blue) && matches((3 * w) / 4, !blue)) return [w, h];
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error(
      `Missing marker pair on X11 stream ${blue ? 1 : 2} (${w} x ${h}).`,
    );
  } finally {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  }
}

async function run() {
  checkXvfb(process.env);
  const { app, BrowserWindow, desktopCapturer, screen } = require("electron");
  const { createShare, WorkScreen } = require("../app/share");
  const profile = process.argv[2];
  app.setPath("userData", profile);
  app.commandLine.appendSwitch("disable-background-networking");
  await app.whenReady();
  assert.equal(screen.getAllDisplays().length, 1);
  const work = new WorkScreen(screen, { x11: true });
  const sharing = createShare(async () => {
    checkXvfb(process.env);
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 0, height: 0 },
    });
    return work.source(sources);
  });
  const win = new BrowserWindow({
    ...work.display().bounds,
    frame: false,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const page = win.webContents;
  page.setWindowOpenHandler(() => ({ action: "deny" }));
  page.on("will-navigate", (event) => event.preventDefault());
  page.session.setDisplayMediaRequestHandler((req, callback) => {
    if (
      req.frame !== page.mainFrame ||
      req.audioRequested ||
      !req.videoRequested
    )
      return callback(null);
    sharing.answer(callback);
  });
  const file = join(profile, "sample.html");
  fs.writeFileSync(
    file,
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><body></body>`,
  );
  await win.loadFile(file);
  win.show();
  // Open, close and reopen. A stale stream must not satisfy the second check.
  for (let i = 0; i < 2; i++) {
    const size = await page.executeJavaScript(
      "(" + checkPicture.toString() + ")(" + (i === 0) + ")",
      true,
    );
    sharing.end();
    assert.deepEqual(size, [1920, 1200]);
  }
  console.log(
    "Verified both local markers before and after reopening Electron display capture at 1920 x 1200.",
  );
  win.destroy();
  app.exit(0);
}

if (process.versions.electron) {
  run().catch((error) => {
    console.error(error.message);
    require("electron").app.exit(1);
  });
}
module.exports = { checkXvfb, checkPicture };
