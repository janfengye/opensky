const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");

// The real main process with a pretend bar, microphone and AI. It covers people
// who speak and have no hand free for a button.
async function talk({ direct = false } = {}) {
  const handlers = {};
  const clients = [];
  const shown = [];
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const bar = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => false,
    webContents: { send: (_, name, data) => shown.push([name, data]) },
  };
  const driver = {
    active: () => 1,
    clicks: () => 0,
    strokes: () => 0,
    typing: () => false,
    pressing: () => false,
  };
  const mocks = {
    electron: {
      app: {
        commandLine: { appendSwitch() {} },
        requestSingleInstanceLock: () => false,
        quit() {},
        on() {},
      },
      ipcMain,
      globalShortcut: {
        register() {},
        unregister() {},
        isRegistered: () => true,
      },
      systemPreferences: { getMediaAccessStatus: () => "granted" },
    },
    "./native": driver,
    "./setup-window": {},
    "./presence": {},
    "./controls/review": { reviewing: () => false, reviewCount: () => 0 },
    "./codex": {
      Subscription: class {
        speech = { recognize: !direct };
        asked = [];
        constructor(_, callbacks) {
          Object.assign(this, callbacks);
          clients.push(this);
        }
        interrupt() {}
        close() {
          this.closed = true;
        }
        async ask(text) {
          this.asked.push(text);
        }
      },
    },
    "./updates": { Updates: class {} },
    "./controls/platform": {
      platformAccess: () => ({ close() {}, run: async () => null }),
    },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const api = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = { provider: "chatgpt", localVoice, language: "en-US" };
      bar = pretend;
      visibility = { park: () => false, restore() {}, cancelFocus() {}, review() {} };
      followScreen = async () => {};
      rememberRequest("");
      request = undefined;
      return { stop, end, listening: () => voice };`,
    ["require", "process", "pretend", "localVoice"],
    { filename },
  )(
    (name) => mocks[name] ?? load(name),
    { platform: "win32", env: {}, argv: [], on() {} },
    bar,
    !direct,
  );
  const event = { sender: bar.webContents };
  const listen = (mode = false) => handlers.voice(event, mode);
  assert(await listen());
  const client = () => clients.at(-1);
  const seen = (name) =>
    shown
      .splice(0)
      .filter(([n]) => n === name)
      .map(([, data]) => data);
  return {
    ...api,
    listen,
    client,
    clients,
    seen,
    // What the bar's button does.
    press: (act) => ipcMain.emit("next", event, act),
    // The bar says whether Settings is open for somebody who speaks.
    naming: (on) => ipcMain.emit("naming", event, on),
    // Somebody speaks, and their words arrive.
    say(text) {
      client().status("Listening…");
      client().status("Transcribing locally…");
      return client().workflow(text);
    },
  };
}

test("after a problem, listening goes on and “Carry on” resumes the request", async () => {
  const { say, seen, listen, listening, client, clients, press } = await talk();
  assert.equal(say("Book a table for two"), undefined);
  client().error("Paused · The target changed. Ask again.");
  assert.equal(listening(), false);
  assert.deepEqual(
    seen("again"),
    [undefined],
    "the bar should open the microphone again",
  );
  assert(await listen("again"));
  assert.equal(clients.length, 2);
  // The message stays open while the words are turned into text.
  seen();
  client().status("Listening…");
  client().status("Transcribing locally…");
  assert.deepEqual(seen("status"), []);
  client().workflow("Carry on.");
  assert.deepEqual(seen("press"), [1]);
  press("carry");
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  assert.match(client().asked[0], /^Carry on with .*: Book a table for two$/);
  assert.equal(listening(), true);
});

test("starting by hand closes the message, so its buttons can't be said any more", async () => {
  const { say, seen, listen, client } = await talk();
  say("Book a table for two");
  client().error("Paused · The target changed. Ask again.");
  assert(await listen());
  seen();
  client().status("Listening…");
  client().status("Transcribing locally…");
  assert.deepEqual(seen("status"), ["Working"]);
  assert.equal(client().workflow("Carry on."), undefined);
  assert.deepEqual(seen("press"), []);
});

test("words that name no button are a new request", async () => {
  const { say, seen, listen, client } = await talk();
  say("Book a table for two");
  client().error("Paused · The target changed. Ask again.");
  await listen("again");
  seen();
  assert.equal(say("Carry on with the other table"), undefined);
  client().status("Looking…");
  const steps = seen("status");
  assert.deepEqual(steps, ["Looking at your screen"]);
  // The message belongs to the earlier request.
  say("Carry on");
  assert.deepEqual(seen("press"), []);
});

test("“OK” closes a message, and the microphone stays on", async () => {
  const { say, seen, listen, listening, client } = await talk();
  say("Open the report");
  client().error("Something unexpected.");
  await listen("again");
  seen();
  say("Okay.");
  assert.deepEqual(seen("press"), [0]);
  assert.equal(listening(), true);
});

test("the first “Stop” ends the work, the next one ends listening", async () => {
  const { say, client, listening } = await talk();
  say("Book a table for two");
  assert.equal(say("Stop"), "Stopped");
  client().done("Stopped");
  assert.equal(listening(), true);
  assert.equal(client().closed, undefined);
  say("Stop");
  assert.equal(listening(), false);
  assert.equal(client().closed, true);
});

test("a request that ends with “Stop” is dropped, and listening goes on", async () => {
  for (const text of ["Fill that in. Stop!", "Open the report. Never mind."]) {
    const { say, listening, client } = await talk();
    say("Stop");
    client().done("Stopped");
    // Nothing is under way, and later something is.
    assert.equal(say(text), "Stopped", text);
    client().done("Stopped");
    assert.equal(listening(), true);
    assert.equal(say("Book a table for two"), undefined);
    assert.equal(say(text), "Stopped", text);
    client().done("Stopped");
    assert.equal(listening(), true);
    say("Open the report. Stop listening.");
    assert.equal(listening(), false);
  }
});

test("“Cancel that” ends the work, and is a request without any", async () => {
  const { say, listening, client } = await talk();
  say("Stop");
  client().done("Stopped");
  assert.equal(say("Cancel that"), undefined);
  assert.equal(say("Cancel that."), "Stopped");
  client().done("Stopped");
  assert.equal(listening(), true);
  assert.equal(say("Cancel."), undefined, "the work has ended");
});

test("“Stop listening” and the button always end listening", async () => {
  for (const text of ["Stop listening", "듣기 중지", "停止聆听"]) {
    const { say, listening } = await talk();
    say("Book a table for two");
    say(text);
    assert.equal(listening(), false, text);
  }
  const { say, seen, stop, listening } = await talk();
  say("Book a table for two");
  stop();
  assert.equal(listening(), false);
  assert.deepEqual(seen("again"), []);
});

test("listening doesn't go on after a takeover, without a microphone or before anybody spoke", async () => {
  for (const message of [
    "Paused · You took control",
    "Voice stopped. Check your microphone and try again.",
  ]) {
    const { say, seen, client } = await talk();
    say("Book a table for two");
    client().error(message);
    assert.deepEqual(seen("again"), [], message);
  }
  // A connection that fails right away would only fail again, forever.
  const { seen, client, listening } = await talk();
  client().error("Sign in with ChatGPT first.");
  assert.equal(listening(), false);
  assert.deepEqual(seen("again"), []);
});

test("an AI that hears people directly gets no sound after a lost connection", async () => {
  for (const [message, again] of [
    ["ChatGPT timed out. Try again.", []],
    ["Paused · The target changed. Ask again.", [undefined]],
  ]) {
    const { seen, client } = await talk({ direct: true });
    client().status("Listening…");
    client().error(message);
    assert.deepEqual(seen("again"), again, message);
  }
});

test("a live conversation is remembered after a pause, but not after Stop", async (t) => {
  const target = "Paused · The target changed. Ask again.";
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  for (const [what, end, kept] of [
    ["a pause", ({ client }) => client().error(target), "so far"],
    ["a no", ({ client }) => client().error("Action cancelled"), "so far"],
    ["Stop", ({ stop }) => stop()],
    ["a problem", ({ client }) => client().error("Something unexpected.")],
    [
      "Stop on the message",
      ({ client, press }) => {
        client().error(target);
        press("dismiss");
      },
    ],
    [
      "a long break",
      ({ client }) => {
        client().error(target);
        now += 11 * 60000;
      },
    ],
  ]) {
    const desk = await talk({ direct: true });
    const { listen, client, clients } = desk;
    client().past = () => ({ handle: "so far", cut: true });
    client().status("Listening…");
    end(desk);
    assert(await listen("again"), what);
    assert.equal(clients.length, 2);
    assert.equal(client().handle, kept, what);
    assert.equal(client().cut, kept && true, what);
    // It counts once. If going on with it fails, the next one starts over.
    client().status("Listening…");
    client().error(target);
    assert(await listen("again"), what);
    assert.equal(client().handle, undefined, what);
  }
});

test("Opensky's settings open by voice, and the names there never reach an AI", async () => {
  const { say, seen, naming, listening, client } = await talk();
  say("Opensky settings");
  assert.deepEqual(seen("pages"), ["main"]);
  naming(true);
  for (const text of ["Voice.", "Book a table for two"]) {
    say(text);
    assert.deepEqual(seen("say"), [{ text, dy: undefined }]);
  }
  say("Scroll down");
  assert(seen("say")[0].dy > 0);
  assert.deepEqual(client().asked, []);
  assert.equal(listening(), true);
  // Back on the desktop, the same words are a request again.
  naming(false);
  assert.equal(say("Book a table for two"), undefined);
  assert.deepEqual(seen("say"), []);
  say("Check my computer");
  assert.deepEqual(seen("pages"), ["access"]);
  // Stop always means Stop.
  naming(true);
  say("Stop");
  assert.equal(listening(), false);
});
