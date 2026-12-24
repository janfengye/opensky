// Opt-in. Does Opensky do what somebody asked for? It gives the AI connected
// through Codex a task in a small stand-in app and checks what happened there.
// The app lives in a hidden window. Nothing reads or controls the real desktop,
// and only pictures of the stand-in and the requests in this folder are sent.
// npm run test:understanding -- [task …]
const { app, BrowserWindow, nativeImage } = require("electron");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { Subscription } = require("../app/codex");
const LocalVision = require("../app/local-vision");
const { OnDevice, model } = require("../app/on-device");
const { upToNextLook } = require("../app/controls/guard");
const { jpeg, compositorDetail } = require("../app/controls/detail");
const { apps, tasks, style } = require("./understanding-apps");

const profile = mkdtempSync(join(tmpdir(), "opensky-understanding-"));
app.setPath("userData", profile);
app.dock?.hide();
app.commandLine.appendSwitch("force-device-scale-factor", "1");
const [width, height] = [1440, 900];
// The private AI on this computer instead of ChatGPT. It downloads the model
// once, into a folder that you choose.
const [programs, folder] = [
  process.env.OPENSKY_LLAMA,
  process.env.OPENSKY_MODELS,
];
const device = programs && new OnDevice({ programs, folder });
const deadline = 90000;
const codes = {
  enter: ["Enter", 13, "\r"],
  tab: ["Tab", 9],
  escape: ["Escape", 27],
  backspace: ["Backspace", 8],
  delete: ["Delete", 46],
  space: [" ", 32, " "],
  left: ["ArrowLeft", 37],
  up: ["ArrowUp", 38],
  right: ["ArrowRight", 39],
  down: ["ArrowDown", 40],
  home: ["Home", 36],
  end: ["End", 35],
  pageup: ["PageUp", 33],
  pagedown: ["PageDown", 34],
};
const editing = { a: "selectAll", z: "undo" };

// The same steps the desktop driver gets, sent to the hidden page instead.
async function perform(web, step, at) {
  const send = (method, params) => web.debugger.sendCommand(method, params);
  const { action, text } = step;
  const point = {
    x: Math.round(((step.x ?? at.x) * width) / 1000),
    y: Math.round(((step.y ?? at.y) * height) / 1000),
  };
  const mouse = (type, more) =>
    send("Input.dispatchMouseEvent", { type, ...point, ...more });
  if (step.x != null) Object.assign(at, { x: step.x, y: step.y });
  if (action.endsWith("click")) {
    const button = action === "right_click" ? "right" : "left";
    await mouse("mouseMoved");
    for (let n = 1; n <= (action === "double_click" ? 2 : 1); n++)
      for (const type of ["mousePressed", "mouseReleased"])
        await mouse(type, { button, clickCount: n });
  } else if (action === "move") await mouse("mouseMoved");
  else if (action === "scroll")
    await mouse("mouseWheel", { deltaX: 0, deltaY: step.dy ?? 0 });
  else if (action === "type") {
    for (const [i, line] of text.split("\n").entries()) {
      if (i) await press(send, "enter");
      if (line) await send("Input.insertText", { text: line });
    }
  } else if (action === "press") await press(send, text);
  else if (action === "wait") await wait(300);
  else if (action === "open")
    await web.executeJavaScript(`window.launch?.(${JSON.stringify(text)}); 0`);
}
async function press(send, chord) {
  const names = chord.split("+");
  const key = names.pop();
  const [name, code, text] = codes[key] ?? [
    key,
    key.toUpperCase().charCodeAt(0),
    key,
  ];
  const modifiers = names.reduce(
    (sum, name) =>
      sum |
      {
        alt: 1,
        ctrl: 2,
        meta: 4,
        shift: 8,
        primary: process.platform === "darwin" ? 4 : 2,
      }[name],
    0,
  );
  const command = modifiers & 6 && editing[key];
  const event = { key: name, windowsVirtualKeyCode: code, modifiers };
  await send("Input.dispatchKeyEvent", {
    type: text && !(modifiers & 7) ? "keyDown" : "rawKeyDown",
    ...event,
    ...(text && !(modifiers & 7) ? { text } : {}),
    ...(command ? { commands: [command] } : {}),
  });
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
}

async function attempt(win, task) {
  const web = win.webContents;
  const evaluate = (code) => web.executeJavaScript(code);
  await win.loadURL(
    "data:text/html;charset=utf-8," +
      encodeURIComponent(
        `<!doctype html><title>Stand-in</title><style>${style}</style><body></body>`,
      ),
  );
  await evaluate(
    `var state; (${apps[task.app].toString().replace(/^\w+/, "function")})(); 0`,
  );
  // Unlike capturePage, this waits for the page to draw what just changed.
  const picture = async () => {
    const { data } = await web.debugger.sendCommand("Page.captureScreenshot");
    return nativeImage.createFromBuffer(Buffer.from(data, "base64"));
  };
  const at = { x: 500, y: 500 };
  const run = { steps: [], marks: [], batches: 0 };
  let epoch = 0;
  let turn;
  const started = performance.now();
  const client = new (device ? LocalVision : Subscription)(null, {
    provider: device ? "here" : "chatgpt",
    model: device ? model.id : process.env.OPENSKY_MODEL,
    server: () => device.start(),
    language: "auto",
    preferences: process.env.OPENSKY_PREFERENCES || "",
    arm() {},
    status() {},
    cancel: () => epoch++,
    selected: (model) => (run.model = model),
    done: (answer) => turn.resolve(answer),
    error: (message) => turn.reject(Error(message)),
    frame: async () => {
      await wait(120);
      return jpeg(await picture());
    },
    zoom: async (box) => ({
      ...compositorDetail(await picture(), box),
      bounds: { width, height },
    }),
    act: async (plan) => {
      const token = epoch;
      // The real app never sends a click that was chosen on an older picture.
      const { steps, note } = upToNextLook(plan);
      if (note) run.waited = (run.waited ?? 0) + 1;
      run.firstMs ??= Math.round(performance.now() - started);
      run.batches++;
      turn.acting?.();
      for (const step of steps) {
        if (token !== epoch) throw Error("Cancelled");
        run.steps.push(step);
        if (["label", "box", "line"].includes(step.action))
          run.marks.push({
            x: (step.x * width) / 1000,
            y: (step.y * height) / 1000,
            w: ((step.w ?? 0) * width) / 1000,
            h: ((step.h ?? 0) * height) / 1000,
          });
        await perform(web, step, at);
      }
      return note;
    },
  });
  const ask = async (text, during) => {
    turn = Promise.withResolvers();
    const acting = new Promise((resolve) => (turn.acting = resolve));
    const { promise } = turn;
    promise.catch(() => {});
    await client.ask(text);
    if (!during) return promise;
    // The correction comes while the first request is still under way.
    await Promise.race([acting, promise, wait(3000)]);
    client.interrupt();
  };
  const says = [task.say].flat();
  let answer = "";
  let error;
  const timer = setTimeout(() => turn.reject(Error("Took too long")), deadline);
  try {
    for (const [i, text] of says.entries())
      answer = await ask(text, i < says.length - 1 && !task.after);
  } catch (e) {
    error = e.message;
  }
  clearTimeout(timer);
  const ms = Math.round(performance.now() - started);
  client.close();
  const state = await evaluate("state");
  const declared =
    !task.effect || run.steps.some((step) => step.effect === task.effect);
  return {
    task: task.id,
    passed: !error && declared && !!task.good(state, answer ?? "", run.marks),
    ms,
    firstMs: run.firstMs ?? ms,
    batches: run.batches,
    steps: run.steps.length,
    waited: run.waited,
    model: run.model,
    ...(error ? { error } : {}),
    ...(declared ? {} : { missing: task.effect }),
    ...(process.env.OPENSKY_SHOW
      ? { answer, did: run.steps.map(brief), state }
      : {}),
  };
}
const brief = ({ action, x, y, text, dy, effect }) =>
  [action, x != null && `${x},${y}`, text, dy, effect !== "none" && effect]
    .filter(Boolean)
    .join(" ");
const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];

async function main() {
  const wanted = process.argv.slice(2).filter((name) => /^[a-z-]+$/.test(name));
  const chosen = tasks.filter(
    ({ id }) => !wanted.length || wanted.includes(id),
  );
  if (!chosen.length) throw Error("Choose from " + tasks.map((t) => t.id));
  if (device) {
    if (!folder) throw Error("Choose a folder for the model: OPENSKY_MODELS");
    await device.download();
    await device.start();
  }
  const results = [];
  const queue = chosen.values();
  // Three hidden windows at once keep a full run to a few minutes. The private
  // AI answers one request at a time.
  await Promise.all(
    (device ? [0] : [0, 1, 2]).map(async () => {
      const win = new BrowserWindow({
        show: false,
        useContentSize: true,
        width,
        height,
        webPreferences: {
          offscreen: true,
          sandbox: true,
          contextIsolation: true,
          backgroundThrottling: false,
        },
      });
      win.webContents.debugger.attach("1.3");
      for (const task of queue) {
        const result = await attempt(win, task);
        results.push(result);
        console.log(JSON.stringify(result));
      }
      win.destroy();
    }),
  );
  console.log(
    JSON.stringify({
      passed: results.filter((r) => r.passed).length,
      of: results.length,
      medianFirstMs: middle(results.map((r) => r.firstMs)),
      medianMs: middle(results.map((r) => r.ms)),
      batches: results.reduce((sum, r) => sum + r.batches, 0),
      failed: results.filter((r) => !r.passed).map((r) => r.task),
    }),
  );
}
app
  .whenReady()
  .then(main)
  .then(
    () => 0,
    (error) => {
      console.error(error.message);
      return 1;
    },
  )
  .then((code) => {
    device?.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    app.exit(code);
  });
app.on("window-all-closed", () => {});
