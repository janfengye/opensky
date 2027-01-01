const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { Wake } = require("../app/wake");
const { afterName, almostName, onlyName } = require("../app/languages");
const { heardName, usePackagedWhisper } = require("../app/local-services");
const { wave } = require("../app/speech");

// 20 ms of a voice, of a quiet room or, with a mark, of one that can be found
// again later.
function block(level, rate = 16000, mark = 0) {
  const data = Buffer.alloc(rate / 25);
  for (let i = 0; i < data.length / 2; i++)
    data.writeInt16LE(
      Math.round(level * Math.sin((2 * Math.PI * 200 * i) / rate)) + mark,
      i * 2,
    );
  return data;
}
const settled = () => new Promise(setImmediate);
function waiting(answers = [""]) {
  const reads = [];
  let heard = 0;
  const wake = new Wake({
    read: async (audio, signal) => {
      const reading = { audio, signal, blocks: (audio.length - 60) / 853 };
      reads.push(reading);
      return typeof answers === "function"
        ? answers(reading)
        : answers[reads.length - 1];
    },
    heard: () => heard++,
  });
  const push = async (count, level) => {
    for (let i = 0; i < count; i++) wake.push(block(level));
    await settled();
  };
  return { wake, reads, push, heard: () => heard };
}

test("only “Hey Opensky” at the beginning counts", () => {
  for (const [text, rest] of [
    ["Hey Opensky", ""],
    ["Hey, Open Sky!", ""],
    ["hey open sky, open Chrome.", "open Chrome."],
    ["Okay Opensky. Scroll down.", "Scroll down."],
    // How it reads in a noisy room or with an accent.
    ["They open sky, stop!", "stop!"],
    ["He opens sky what's the weather like?", "what's the weather like?"],
    ["He opened sky.", ""],
  ])
    assert.equal(afterName(text), rest, text);
  for (const text of [
    "",
    "Hey, open Skype",
    "Hey! Open Spotify!",
    "Hey, open the door",
    "Under the open sky",
    "The open sky",
    "Hey, look at the open sky",
    "Open Sky Settings",
    "Hey Siri!",
    "Hey, how are you?",
    "The airline has an open skies agreement",
  ])
    assert.equal(afterName(text), undefined, text);
  for (const text of ["Hey, open spy!", "Hail the Sky.", "Hey, Openski!"])
    assert(almostName(text), text);
  for (const text of [
    "(water splashing)",
    "[speaking in a foreign language]",
    "Hey, how are you?",
    "Good morning",
    "Hey, open the door",
  ])
    assert(!almostName(text), text);
  assert(onlyName("Hey Opensky."));
  assert(onlyName("Hey, Open Sky!"));
  for (const text of ["Hey Opensky, stop", "Take open sky", "Opensky settings"])
    assert(!onlyName(text), text);
});

test("the beginning is read on this computer, and once more only if it's close", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const audio = wave(Buffer.concat(Array(60).fill(block(3000))), 16000);
  const asked = [];
  const hear = (...texts) => {
    asked.length = 0;
    return heardName(
      audio,
      async (url, { body }) => {
        asked.push([url, body.get("prompt"), body.get("language")]);
        return Response.json({ text: texts[asked.length - 1] });
      },
      new AbortController().signal,
    );
  };
  usePackagedWhisper(null);
  assert.equal(await hear("Hey Opensky"), undefined);
  assert.equal(asked.length, 0, "only with the speech program of the app");
  usePackagedWhisper({ start: async () => "http://127.0.0.1:1/secret" });
  assert.equal(await hear(" Hey open sky, open Chrome.\n"), "open Chrome.");
  assert.deepEqual(asked, [
    ["http://127.0.0.1:1/secret/inference", null, "en"],
  ]);
  assert.equal(await hear("Hey, open spy!", "Hey Opensky."), "");
  assert.deepEqual(
    asked.map(([, prompt]) => prompt),
    [null, "Hey Opensky."],
  );
  assert.equal(await hear("Hey! Open Spotify!", "Hey OpenSpotify."), undefined);
  assert.equal(await hear("Did you see the game?"), undefined);
  assert.equal(asked.length, 1);
});

test("somebody's own speech server never hears what's said before “Hey Opensky”", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const audio = wave(Buffer.concat(Array(60).fill(block(3000))), 16000);
  const asked = [];
  const hear = () =>
    heardName(
      audio,
      async (url) => {
        asked.push(url);
        if (url.endsWith("/health")) return Response.json({ status: "ok" });
        return Response.json({ text: "Hey Opensky, scroll down." });
      },
      new AbortController().signal,
    );
  const included = { start: async () => "http://127.0.0.1:1/secret" };
  // They set up Opensky before it came with one, and theirs is running.
  usePackagedWhisper(included, () => true);
  assert.equal(await hear(), "scroll down.");
  assert.deepEqual(asked, ["http://127.0.0.1:1/secret/inference"]);
});

test("a request in the same breath goes on to the bar, whole and in order", async () => {
  const { wake, reads, push, heard } = waiting(["open"]);
  await push(100, 20);
  await push(45, 4000);
  assert.equal(reads.length, 0, "nobody reads before the first pause");
  await push(6, 20);
  assert.equal(reads.length, 1);
  assert.equal(heard(), 1);
  // Still speaking while the bar opens.
  await push(30, 4000);
  const first = block(4000, 24000, 7);
  const parts = wake.follow(first, 24000);
  assert(parts.every((part) => part.length === 960));
  // The moment before the first word, the words, the pause and the rest.
  assert.equal(parts.length, 14 + 41 + 6 + 30 + 1);
  assert.deepEqual(parts.at(-1), first);
  const loud = parts.map((part) => part.readInt16LE(60) > 1000);
  assert.deepEqual(loud.slice(0, 14).filter(Boolean).length, 4);
  // From now on the bar hears the microphone as it is.
  const next = block(20, 24000);
  assert.deepEqual(wake.follow(next, 24000), [next]);
});

test("“Hey Opensky” alone isn't a request, and the next words are", async () => {
  const { wake, push, heard } = waiting([""]);
  await push(100, 20);
  await push(45, 4000);
  await push(6, 20);
  assert.equal(heard(), 1);
  let passed = 0;
  for (let i = 0; i < 60; i++) passed += wake.follow(block(20), 16000).length;
  assert.equal(passed, 60 - (40 - 6));
  const words = block(4000);
  assert.deepEqual(wake.follow(words, 16000), [words]);
});

test("words that start right after it aren't lost either", async () => {
  let answer;
  const { wake, push } = waiting(() => new Promise((r) => (answer = r)));
  await push(100, 20);
  await push(45, 4000);
  await push(6, 20);
  // A slow computer is still reading when they go on.
  await push(20, 4000);
  answer("");
  await settled();
  assert.equal(wake.follow(block(4000), 16000).length, 14 + 41 + 6 + 20 + 1);
});

test("other words are forgotten, and a long talk is read only once", async () => {
  const { wake, reads, push, heard } = waiting([
    undefined,
    undefined,
    undefined,
  ]);
  await push(100, 20);
  // Somebody tells a story for a minute.
  await push(3000, 4000);
  assert.equal(reads.length, 1);
  assert.equal(reads[0].audio.length, wave(Buffer.alloc(120 * 640)).length);
  assert(wake.parts.length <= 14, "nothing of it is kept");
  await push(3000, 20);
  assert.equal(reads.length, 1, "a quiet room is never read");
  assert(wake.parts.length <= 14);
  assert.equal(heard(), 0);
  // It starts over with the next words.
  await push(45, 4000);
  await push(6, 20);
  assert.equal(reads.length, 2);
});

test("a cough or a click of the keyboard isn't worth reading", async () => {
  const { reads, push } = waiting();
  await push(200, 20);
  for (let i = 0; i < 20; i++) {
    await push(6, 6000);
    await push(50, 20);
  }
  assert.equal(reads.length, 0);
});

test("a failed reading or Stop leaves it waiting", async () => {
  let fail;
  const { wake, reads, push, heard } = waiting(
    () => new Promise((_, reject) => (fail = reject)),
  );
  await push(100, 20);
  await push(45, 4000);
  await push(6, 20);
  fail(Error("Local speech recognition failed."));
  await settled();
  await push(60, 20);
  await push(45, 4000);
  await push(6, 20);
  assert.equal(reads.length, 2);
  wake.stop();
  assert(reads[1].signal.aborted);
  assert.equal(heard(), 0);
  const words = block(4000);
  assert.deepEqual(wake.follow(words, 16000), [words]);
});

test("a bar that never starts to listen doesn't keep the words", async () => {
  const { wake, push, heard } = waiting([""]);
  await push(100, 20);
  await push(45, 4000);
  await push(6, 20);
  assert.equal(heard(), 1);
  await push(1001, 20);
  assert.equal(wake.woken, null);
});

// The real main process with a pretend bar and speech program.
async function app({ config = {}, locked = false, hint = "no" } = {}) {
  const handlers = {};
  const shown = [];
  const tips = [];
  const clients = [];
  let hidden = 0;
  const timers = [];
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const bar = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => false,
    show() {},
    focus() {},
    hide: () => hidden++,
    webContents: { send: (_, name, data) => shown.push([name, data]) },
  };
  const power = Object.assign(new EventEmitter(), {
    getSystemIdleState: () => (locked ? "locked" : "active"),
    getSystemIdleTime: () => 0,
  });
  const asked = [];
  const mocks = {
    electron: {
      app: {
        commandLine: { appendSwitch() {} },
        requestSingleInstanceLock: () => false,
        getVersion: () => "0",
        getPath: () => "/nowhere",
        quit() {},
        on() {},
      },
      ipcMain,
      powerMonitor: power,
      globalShortcut: {
        register() {},
        unregister() {},
        isRegistered: () => true,
      },
      systemPreferences: { getMediaAccessStatus: () => "granted" },
    },
    "node:child_process": {
      execFile: Object.assign(() => {}, {
        [require("node:util").promisify.custom]: async (...args) => {
          asked.push(args);
          return { stdout: hint + "\n" };
        },
      }),
    },
    "./native": {
      active: () => 1,
      clicks: () => 0,
      strokes: () => 0,
      typing: () => false,
      pressing: () => false,
    },
    "./setup-window": {},
    "./presence": {},
    "./controls/review": { reviewing: () => false, reviewCount: () => 0 },
    "./codex": {
      Subscription: class {
        speech = { recognize: true };
        rate = 16000;
        sound = [];
        constructor(_, callbacks) {
          Object.assign(this, callbacks);
          clients.push(this);
        }
        interrupt() {}
        close() {
          this.closed = true;
        }
        audio(bytes) {
          this.sound.push(bytes);
        }
      },
    },
    "./updates": {
      Updates: class {
        shouldTell() {}
      },
    },
    "./controls/platform": {
      platformAccess: () => ({ close() {}, run: async () => null }),
    },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const api = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = { provider: "chatgpt", localVoice: true, onboarded: true, wake: true, ...given };
      bar = pretend;
      whisper = { start: async () => "http://127.0.0.1:1" };
      visibility = { park: () => false, restore() {}, cancelFocus() {}, review() {} };
      presence = { setToolTip: (tip) => tips.push(tip), refresh() {}, holds() {} };
      followScreen = async () => {};
      refreshSettings = () => { earOpen = waits(); };
      refreshSettings();
      return {
        waits, stop, finish, awaken, goAway, locked, wake,
        listening: () => voice,
        setup: (active) => { setup = { active }; },
      };`,
    [
      "require",
      "process",
      "pretend",
      "given",
      "tips",
      "setTimeout",
      "clearTimeout",
    ],
    { filename },
  )(
    (name) => mocks[name] ?? load(name),
    { platform: "linux", env: { XDG_SESSION_ID: "3" }, argv: [], on() {} },
    bar,
    config,
    tips,
    (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return timer;
    },
    (timer) => timer && (timer.gone = true),
  );
  const event = { sender: bar.webContents };
  return {
    ...api,
    shown,
    tips,
    clients,
    asked,
    power,
    hidden: () => hidden,
    // Ten seconds go by.
    later: () =>
      timers
        .splice(0)
        .filter(({ gone, ms }) => !gone && ms === 10000)
        .forEach(({ fn }) => fn()),
    listen: (mode = false) => handlers.voice(event, mode),
    sound: (name, bytes, from = event) => ipcMain.emit(name, from, bytes),
    opens: () => shown.splice(0).filter(([name]) => name === "listen").length,
  };
}

test("it's off until somebody turns it on, and never waits in private moments", async () => {
  assert.equal((await app({ config: { wake: undefined } })).waits(), false);
  assert.equal((await app({ config: { voice: false } })).waits(), false);
  assert.equal((await app({ config: { onboarded: false } })).waits(), false);
  const { waits, setup, goAway } = await app();
  assert.equal(waits(), true);
  setup(true);
  assert.equal(waits(), false, "setup uses the microphone itself");
  setup(false);
  goAway(true);
  assert.equal(waits(), false, "the computer is locked or asleep");
  goAway(false);
  assert.equal(waits(), true);
});

// As if somebody had just said it.
function called({ wake }, more = false) {
  wake.woken = { parts: [block(4000)], more, quiet: 0 };
}

test("“Hey Opensky” opens the bar and starts to listen, unless the computer is locked", async () => {
  const free = await app();
  called(free);
  await free.awaken();
  assert.equal(free.opens(), 1);
  assert.equal(free.asked[0][0], "loginctl");
  assert(free.asked[0][1].includes("3"));
  for (const options of [{ locked: true }, { hint: "yes" }]) {
    const away = await app(options);
    called(away);
    await away.awaken();
    assert.equal(away.opens(), 0);
    assert.equal(away.wake.woken, null, "what was said is forgotten");
  }
  // It listens already.
  await free.listen();
  called(free);
  await free.awaken();
  assert.equal(free.opens(), 0);
});

test("the AI gets the words after it, and only after the bar listens", async () => {
  const { listen, sound, clients, wake, goAway } = await app();
  sound("wake", block(4000), { sender: {} });
  assert.equal(wake.parts.length, 0, "only the bar has the microphone");
  sound("wake", block(20));
  assert.equal(wake.parts.length, 1);
  called({ wake }, true);
  assert.equal(clients.length, 0);
  await listen();
  sound("wake", block(4000));
  assert.equal(clients[0].sound.length, 0);
  sound("audio", block(4000));
  assert.equal(clients[0].sound.length, 3);
  sound("audio", block(20));
  assert.equal(clients[0].sound.length, 4);
  goAway(true);
  sound("wake", block(4000));
  assert.equal(wake.parts.length, 0, "a late sound after locking is dropped");
});

test("what it began ends by itself, and the next request needs the words again", async () => {
  const told = await app();
  const { listen, listening, later, finish, hidden } = told;
  called(told);
  await listen();
  later();
  assert.equal(listening(), false, "nobody said anything");
  assert.equal(hidden(), 1);
  // While it works, and while an answer waits for a word, it goes on.
  called(told);
  await listen();
  told.clients.at(-1).status("Listening…");
  later();
  assert.equal(listening(), true);
  finish("Twelve", "reply");
  later();
  assert.equal(listening(), false);
  assert.equal(hidden(), 1, "the answer stays in sight");
  // Somebody who opened it by hand closes it by hand.
  await listen();
  finish("");
  later();
  assert.equal(listening(), true);
});

test("the icon says that the microphone is on", async () => {
  const { stop, tips } = await app();
  stop();
  assert.equal(tips.at(-1), "Opensky · Waiting for “Hey Opensky”");
  const off = await app({ config: { wake: false } });
  off.stop();
  assert.equal(off.tips.at(-1), "Opensky");
});
