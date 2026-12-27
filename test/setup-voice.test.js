const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");

// Run the setup window and main IPC handlers together. Each Whisper start
// waits for the test, so closing and reopening can race the same load.
function voiceSetup(platform = "win32") {
  const ipcMain = new EventEmitter();
  const permission = Promise.withResolvers();
  const handlers = {};
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const loads = [];
  const events = [];
  let trialId;
  let access = "granted";
  const bar = {
    isDestroyed: () => false,
    showInactive: () => events.push("show"),
    webContents: {
      send(_, name, data) {
        if (name === "listen") trialId = data;
        events.push(name);
      },
    },
  };
  const mocks = {
    electron: {
      ipcMain,
      app: {
        commandLine: { appendSwitch() {} },
        requestSingleInstanceLock: () => false,
        quit() {},
        on() {},
      },
      globalShortcut: { unregister() {}, isRegistered: () => false },
      systemPreferences: { getMediaAccessStatus: () => access },
      screen: {
        getPrimaryDisplay: () => ({
          workArea: { x: 0, y: 0, width: 1000, height: 800 },
        }),
      },
    },
    "./native": {},
    "./presence": {},
    "./controls/review": { reviewing: () => false },
    "./permissions": {
      ...require("../app/permissions"),
      requestMicrophone: () => permission.promise,
    },
    "./updates": { Updates: class {} },
    "./controls/platform": {
      platformAccess: () => ({ close() {}, run: async () => null }),
    },
    "./local-services": {
      ready(name, _, signal) {
        assert.equal(name, "whisper");
        const load = Promise.withResolvers();
        loads.push({ ...load, signal });
        return load.promise;
      },
    },
  };
  function load(name, tail = "") {
    const filename = require.resolve("../app/" + name);
    const source = readFileSync(filename, "utf8");
    const requireApp = createRequire(filename);
    const module = { exports: {} };
    compileFunction(source + tail, ["require", "module", "process", "state"], {
      filename,
    })(
      (id) => mocks[id] ?? requireApp(id),
      module,
      { platform, env: {}, argv: [] },
      { bar, events },
    );
    return module.exports;
  }
  mocks["./setup-window"] = load("setup-window");
  const setup = load(
    "main",
    `
    bar = state.bar;
    setup = new Setup({ stopListening: () => state.events.push("reset") });
    module.exports = setup;`,
  );
  setup.create = () =>
    Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      webContents: Object.assign(new EventEmitter(), {
        mainFrame: {},
        send() {},
      }),
    });
  function open() {
    setup.open("voice");
    setup.moved("voice");
  }
  function invoke(action) {
    const sender = setup.window.webContents;
    return handlers.setup({ sender, senderFrame: sender.mainFrame }, action);
  }
  open();
  return {
    setup,
    events,
    loads,
    permission,
    invoke,
    open,
    microphone: (id) => handlers.voice({ sender: bar.webContents }, false, id),
    get trialId() {
      return trialId;
    },
    stop: () => ipcMain.emit("stop", { sender: bar.webContents }),
    set access(status) {
      access = status;
    },
  };
}

for (const cancel of ["close", "reopen", "leave and return", "quiet", "stop"])
  test("a pending voice trial stays cancelled after " + cancel, async () => {
    const { setup, events, loads, invoke, open, stop } = voiceSetup();
    const start = invoke("listen");
    assert.equal(loads.length, 1);
    if (cancel === "close" || cancel === "reopen") setup.window.emit("closed");
    if (cancel === "reopen") open();
    if (cancel === "leave and return") {
      setup.moved("ai");
      setup.moved("voice");
    }
    if (cancel === "quiet") await invoke("quiet");
    if (cancel === "stop") stop();
    if (cancel === "quiet") loads[0].reject(Error("Cancelled"));
    else loads[0].resolve();
    await start;
    assert.ok(!setup.trial);
    assert.ok(!events.includes("show") && !events.includes("listen"));
    assert.equal(loads[0].signal.aborted, true);
  });

test("only the current visit starts the microphone, once", async () => {
  const { setup, events, loads, invoke, open } = voiceSetup();
  const first = invoke("listen");
  setup.window.emit("closed");
  open();
  const second = invoke("listen");
  const duplicate = invoke("listen");
  assert.equal(loads.length, 2);
  loads[1].resolve();
  await Promise.all([second, duplicate]);
  const trial = setup.trial;
  assert.ok(trial);
  loads[0].resolve();
  await first;
  await invoke("listen");
  assert.equal(setup.trial, trial);
  assert.deepEqual(events, ["show", "listen"]);
  setup.window.emit("closed");
  assert.ok(!setup.trial);
  assert.equal(loads[1].signal.aborted, true);
  assert.deepEqual(events, ["show", "listen", "reset"]);
});

test("a delayed trial microphone request cannot become a normal request or join the next trial", async () => {
  const page = voiceSetup();
  const start = page.invoke("listen");
  page.loads[0].resolve();
  await start;
  const { trialId } = page;
  const local = { capture: false, rate: 16000 };
  assert.deepEqual(await page.microphone(trialId), local);
  page.setup.window.emit("closed");
  assert.equal(await page.microphone(trialId), undefined);
  assert.equal(page.setup.active, false);
  page.open();
  const retry = page.invoke("listen");
  page.loads[1].resolve();
  await retry;
  assert.equal(await page.microphone(trialId), undefined);
  assert.deepEqual(await page.microphone(page.trialId), local);
});

test("a voice trial that Windows refuses leads to the microphone's switch", async () => {
  for (const [status, reason] of [
    ["denied", "microphone"],
    ["restricted", "microphone"],
    // No microphone is connected, or another app keeps it.
    ["granted", ""],
  ]) {
    const page = voiceSetup();
    const heard = [];
    page.setup.send = (name, data) => name === "heard" && heard.push(data);
    const start = page.invoke("listen");
    page.loads[0].resolve();
    await start;
    page.access = status;
    page.stop();
    assert.deepEqual(heard, [{ failed: true, reason }], status);
    assert.ok(!page.setup.trial);
  }
});

test("a failed voice trial can be tried again", async () => {
  const { events, loads, invoke } = voiceSetup();
  const start = invoke("listen");
  loads[0].reject(Error("Unavailable"));
  await assert.rejects(start, /Unavailable/);
  assert.deepEqual(events, []);
  const retry = invoke("listen");
  loads[1].resolve();
  await retry;
  assert.deepEqual(events, ["show", "listen"]);
});

test("stopping the trial cancels local transcription after the clip was submitted", async () => {
  const { setup, loads, invoke } = voiceSetup();
  const late = Promise.withResolvers();
  const signals = [],
    heard = [];
  setup.transcribe = async (_, signal) => {
    signals.push(signal);
    return signals.length === 1 ? late.promise : "Scroll down";
  };
  setup.isScroll = (text) => text === "Scroll down";
  setup.send = (name, data) => {
    if (name === "heard") heard.push(data);
  };
  async function speak() {
    const start = invoke("listen");
    loads.at(-1).resolve();
    await start;
    for (let i = 0; i < 10; i++) setup.audio(Buffer.alloc(640, 20));
    for (let i = 0; i < 60; i++) setup.audio(Buffer.alloc(640));
    await new Promise(setImmediate);
  }
  await speak();
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  await invoke("quiet");
  assert.equal(signals[0].aborted, true);
  await speak();
  late.resolve("Scroll up");
  await new Promise(setImmediate);
  assert.deepEqual(heard, [{ text: "Scroll down", scroll: true }]);
  assert.equal(signals.length, 2);
  await invoke("quiet");
  assert.equal(signals[1].aborted, false);
});

test("macOS microphone permission arriving after setup closes stays unused", async () => {
  const page = voiceSetup("darwin");
  const start = page.invoke("listen");
  page.loads[0].resolve();
  await start;
  const microphone = page.microphone(page.trialId);
  page.setup.window.emit("closed");
  page.permission.resolve();
  assert.equal(await microphone, undefined);
  assert.deepEqual(page.events, ["show", "listen", "reset"]);
});
