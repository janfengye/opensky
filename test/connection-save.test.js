const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");

// Run the real connection and settings handlers with a fake key store, disk
// and provider. Each key check completes when the test chooses.
function session(initial = {}) {
  const handlers = {};
  const checks = [];
  const writes = [];
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, fn) => (handlers[name] = fn);
  const mocks = {
    electron: {
      app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
      ipcMain,
      globalShortcut: { unregister() {}, isRegistered: () => false },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(text),
        decryptString: (data) => data.toString(),
      },
    },
    "./native": {},
    "./updates": { Updates: class {} },
    "./controls/platform": { platformAccess: () => ({ close() {} }) },
    "./connections": {
      checkKey() {
        const check = Promise.withResolvers();
        checks.push(check);
        return check.promise;
      },
    },
    "node:fs": { writeFileSync: (_, data) => writes.push(JSON.parse(data)) },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const boot = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = { provider: "chatgpt", ...initial };
      setup = { owns: () => true, send() {}, ended() {}, stopTrial() {} };
      settings = () => ({ provider: provider(), model: config.models?.[provider()] });`,
    ["require", "process", "initial"],
    { filename },
  );
  boot(
    (name) => mocks[name] ?? load(name),
    { platform: "win32", env: {}, argv: [] },
    initial,
  );
  const invoke = (name, ...args) => handlers[name]({}, ...args);
  const connect = (model) =>
    invoke("connect", {
      connection: "openai",
      model,
      key: "synthetic-" + model,
    });
  return { checks, writes, invoke, connect };
}

test("an earlier check cannot undo a newer model, key or setup progress", async () => {
  const { checks, writes, invoke, connect } = session();
  const first = connect("first");
  const second = connect("second");
  checks[1].resolve();
  await second;
  invoke("set", "setupStep", "practice");
  invoke("set", "preferences", "Current instructions");
  checks[0].resolve();
  const stale = await first;
  assert.equal(writes.length, 3);
  const saved = writes.at(-1);
  assert.equal(saved.models.openai, "second");
  assert.equal(
    Buffer.from(saved.secret, "base64").toString(),
    "synthetic-second",
  );
  assert.equal(saved.preferences, "Current instructions");
  assert.equal(saved.setupStep, "practice");
  assert.equal(stale, null);
});

test("the latest key check keeps settings changed while it ran", async () => {
  const { checks, writes, invoke, connect } = session();
  const pending = connect("vision");
  invoke("set", "preferences", "Updated while checking");
  invoke("set", "reviewMode", "all");
  invoke("set", "autoListen", true);
  invoke("set", "shareControls", true);
  checks[0].resolve();
  await pending;
  const saved = writes.at(-1);
  assert.equal(saved.models.openai, "vision");
  assert.equal(saved.preferences, "Updated while checking");
  assert.equal(saved.reviewMode, "all");
  // Consent for the old provider stays with that provider.
  assert.notEqual(saved.autoListen, true);
  assert.equal(saved.shareControls, false);
  assert.equal(checks.length, 1);
});

test("a key change keeps the current provider’s consent and a switch respects an opt-out", async () => {
  for (const same of [true, false]) {
    const { checks, writes, invoke, connect } = session({
      provider: same ? "openai" : "chatgpt",
    });
    const pending = connect("vision");
    invoke("set", "autoListen", same);
    invoke("set", "shareControls", true);
    invoke("set", "reviewMode", "never");
    checks[0].resolve();
    await pending;
    const saved = writes.at(-1);
    assert.equal(saved.autoListen, same);
    assert.equal(saved.shareControls, same);
    assert.equal(saved.reviewMode, same ? "never" : "matters");
  }
});

test("a superseded check cannot save or report an error while its replacement is pending", async () => {
  for (const outcome of ["resolve", "reject"]) {
    const { checks, writes, connect } = session();
    const first = connect("first");
    const second = connect("second");
    checks[0][outcome](Error("old error"));
    assert.equal(await first, null);
    checks[1].reject(Error("new error"));
    await assert.rejects(second, /new error/);
    assert.deepEqual(writes, []);
  }
});

test("forgetting a key or selecting a local model cancels an earlier check", async () => {
  for (const forget of [true, false]) {
    const { checks, writes, invoke, connect } = session({
      provider: "openai",
      secret: Buffer.from("synthetic").toString("base64"),
    });
    const pending = connect("replacement");
    if (forget) await invoke("forgetKey");
    else await invoke("connect", { connection: "here", model: "qwen3-vl-2b" });
    checks[0].resolve();
    await pending;
    assert.equal(writes.length, 1);
    if (forget) assert.equal(writes[0].secret, undefined);
    else assert.equal(writes[0].provider, "here");
  }
});
