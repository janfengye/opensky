const path = require("node:path");
const {
  BrowserWindow,
  ipcMain,
  globalShortcut,
  screen,
  nativeImage,
} = require("electron");
const { question } = require("./question");
const { clickPatch } = require("./map");
const { everywhere, onTop } = require("../visibility");

// Compare the same patch of the proposed and current view. This catches a
// moving target even when the app offers no usable accessibility metadata.
// `area` is the place that gets the keys, in thousandths of the screen like a
// step. Its edge is included, where a ring or a warning would be drawn.
const edge = 4;
function region(frame, step, marker, area) {
  const image = nativeImage.createFromDataURL(frame);
  const { width, height } = image.getSize();
  if (!width || !height) throw Error("Cannot check the current screen.");
  if (area) {
    const left = Math.max(0, Math.floor((area.x * width) / 1000) - edge),
      top = Math.max(0, Math.floor((area.y * height) / 1000) - edge);
    const right = Math.ceil(((area.x + area.w) * width) / 1000) + edge,
      bottom = Math.ceil(((area.y + area.h) * height) / 1000) + edge;
    return image.crop({
      x: left,
      y: top,
      width: Math.min(width, right) - left,
      height: Math.min(height, bottom) - top,
    });
  }
  if (!step.action.includes("click")) return image;
  const w = Math.min(clickPatch.width, width),
    h = Math.min(clickPatch.height, height);
  const x = Math.min(
    width - w,
    Math.max(0, Math.round((step.x * width) / 1000 - w / 2)),
  );
  const y = Math.min(
    height - h,
    Math.max(0, Math.round((step.y * height) / 1000 - h / 2)),
  );
  if (marker) {
    marker.x = Math.min(width - 1, Math.round((step.x * width) / 1000)) - x;
    marker.y = Math.min(height - 1, Math.round((step.y * height) / 1000)) - y;
  }
  return image.crop({ x, y, width: w, height: h });
}
function patchMatches(old, current, step, area) {
  if (!old || !current) return false;
  if (old === current) return !nativeImage.createFromDataURL(old).isEmpty();
  const a = region(old, step, null, area),
    b = region(current, step, null, area);
  const size = a.getSize(),
    other = b.getSize();
  if (size.width !== other.width || size.height !== other.height) return false;
  const first = a.toBitmap(),
    second = b.toBitmap();
  if (!first.length || first.length !== second.length) return false;
  // Ignore small JPEG fluctuations and a blinking caret, not a new button.
  // A text box is small, so it gets what a click's patch gets: 78 pixels.
  let different = 0;
  const limit = Math.min(
    320,
    Math.max(area ? 78 : 0, Math.ceil((first.length / 4) * 0.003)),
  );
  for (let i = 0; i < first.length; i += 4) {
    if (
      Math.abs(first[i] - second[i]) +
        Math.abs(first[i + 1] - second[i + 1]) +
        Math.abs(first[i + 2] - second[i + 2]) >
        84 &&
      ++different > limit
    )
      return false;
  }
  return true;
}

let pending,
  counter = 0;
const shortcut = "CommandOrControl+Shift+Enter";
const width = 352;
const wait = 24000;
// A click that was already on its way shouldn't answer a new question.
const settle = 400;

function pictureOf(step, frame, item) {
  if (step.action.includes("click")) {
    const marker = {};
    const picture = region(frame, step, marker).toDataURL();
    // Ring the whole control when its size is known.
    if (item) {
      const size = nativeImage.createFromDataURL(frame).getSize();
      marker.w = (item.w * size.width) / 1000 || 0;
      marker.h = (item.h * size.height) / 1000 || 0;
    }
    return { picture, marker };
  }
  if (step.action !== "copy_region") return {};
  const image = region(frame, step),
    size = image.getSize();
  const picture = image
    .crop({
      x: Math.floor((size.width * step.x) / 1000),
      y: Math.floor((size.height * step.y) / 1000),
      width: Math.max(1, Math.floor((size.width * step.w) / 1000)),
      height: Math.max(1, Math.floor((size.height * step.h) / 1000)),
    })
    .resize(
      size.width * step.w > size.height * step.h
        ? { width: 320 }
        : { height: 180 },
    )
    .toDataURL();
  return { picture };
}

function approve(
  proposal,
  tr,
  {
    locale = "en",
    display,
    anchor,
    globalKeys = true,
    listen,
    onClick,
    onShortcut,
    onVisible,
    onEnd,
    onStop,
  } = {},
) {
  const { step, frame, signal } = proposal;
  if (signal.aborted || pending) return Promise.resolve(false);
  const mac = process.platform === "darwin";
  const words = question(proposal, tr, {
    voice: !!listen,
    keys: globalKeys ? (mac ? "⌘ ⇧ Return" : "Ctrl + Shift + Enter") : "",
  });
  const { picture, marker } = pictureOf(step, frame, proposal.item);
  return new Promise((resolve) => {
    const { workArea } = display || screen.getPrimaryDisplay();
    const { x, y, height } = workArea;
    // Drop down from the bar, so the question looks like part of it.
    const center = anchor?.center ?? x + workArea.width / 2;
    const top = anchor?.top ?? y + 7;
    const panel = new BrowserWindow({
      focusable: false,
      frame: false,
      transparent: true,
      resizable: false,
      hasShadow: mac,
      show: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      width,
      height: 200,
      x: Math.round(
        Math.max(x, Math.min(center - width / 2, x + workArea.width - width)),
      ),
      y: Math.round(top),
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        // The hidden panel must decode the preview before it can be shown.
        backgroundThrottling: false,
        preload: path.join(__dirname, "review-preload.js"),
      },
    });
    let registered = false,
      ready = 0,
      read = false,
      voice;
    const trusted = (event) =>
      !panel.isDestroyed() &&
      event.sender === panel.webContents &&
      event.senderFrame === panel.webContents.mainFrame;
    const respond = (event, answer) => {
      if (!trusted(event)) return;
      onClick?.(answer === true);
      if (answer === "stop") {
        finish(false, "stop");
        onStop?.();
      } else if (answer !== true) finish(false, "no");
      else if (read && performance.now() - ready >= settle)
        finish(true, "allow");
    };
    const reached = (event) => {
      if (trusted(event)) read = true;
    };
    const painted = (event, size) => {
      if (!trusted(event) || ready || pending !== panel) return;
      const tall = Math.min(
        height - 24,
        Math.max(120, Number.isFinite(size) ? Math.ceil(size) : 200),
      );
      panel.setBounds({
        ...panel.getBounds(),
        width,
        height: tall,
        y: Math.round(Math.max(y, Math.min(top, y + height - tall))),
      });
      onVisible?.(true);
      panel.showInactive();
      ready = performance.now();
      registered =
        globalKeys &&
        globalShortcut.register(shortcut, () => {
          if (pending !== panel || signal.aborted || !read) return;
          onShortcut?.();
          finish(true, "allow");
        });
      // Start after the question is on screen. Only a whole “Allow” counts,
      // and paying, deleting and running commands can’t be allowed this way.
      if (listen)
        voice = listen({
          words: { yes: words.yes, no: words.no },
          answer: (yes) => {
            if (pending !== panel) return;
            if (!yes) finish(false, "no");
            else if (words.spoken && read) finish(true, "allow");
          },
          level: (value) =>
            panel.isDestroyed() || panel.webContents.send("level", value),
        });
    };
    const finish = (answer = false, why = "gone") => {
      if (pending !== panel) return;
      pending = null;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      ipcMain.off("opensky:review", respond);
      ipcMain.off("opensky:painted", painted);
      ipcMain.off("opensky:read", reached);
      if (registered) globalShortcut.unregister(shortcut);
      voice?.close();
      if (!panel.isDestroyed()) panel.destroy();
      if (ready) onVisible?.(false);
      const allowed = answer && !!ready && !signal.aborted;
      onEnd?.(allowed ? "allow" : why, words);
      resolve(allowed);
    };
    const cancel = () => finish(false);
    pending = panel;
    counter++;
    const timer = setTimeout(() => finish(false, "timeout"), wait);
    signal.addEventListener("abort", cancel, { once: true });
    ipcMain.on("opensky:review", respond);
    ipcMain.on("opensky:painted", painted);
    ipcMain.on("opensky:read", reached);
    panel.webContents.once("preload-error", cancel);
    panel.on("closed", cancel);
    panel.webContents.once("render-process-gone", cancel);
    panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    panel.webContents.on("will-navigate", (e) => e.preventDefault());
    panel.setContentProtection(true);
    onTop(panel);
    everywhere(panel);
    panel
      .loadFile(path.join(__dirname, "review.html"))
      .then(() => {
        if (pending !== panel) return;
        panel.webContents.send("proposal", {
          ...words,
          locale,
          picture,
          marker,
          platform: process.platform,
          waiting: tr("Waiting for you"),
          stop: tr("Stop"),
          scroll: tr("Scroll to the end first"),
        });
      })
      .catch(cancel);
  });
}
module.exports = {
  approve,
  patchMatches,
  reviewing: () => !!pending,
  reviewCount: () => counter,
};
