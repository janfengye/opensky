const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { translate } = require("../app/i18n");
const tr = (text, values) => translate("en", text, values);

// The real question with a pretend window, clock and shortcut.
function ask(options) {
  const ipcMain = new EventEmitter();
  const state = { now: 1000, pages: 0, presses: 0 };
  class BrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), {
      mainFrame: {},
      setWindowOpenHandler() {},
      send: (name, pages) => (state.pages += name === "page" ? pages : 0),
    });
    constructor() {
      super();
      state.panel = this;
    }
    isDestroyed = () => !!this.gone;
    destroy = () => (this.gone = true);
    getBounds = () => ({});
    setBounds() {}
    showInactive() {}
    setContentProtection() {}
    loadFile = async () => {};
  }
  const area = { x: 0, y: 0, width: 1440, height: 900 };
  const electron = {
    BrowserWindow,
    ipcMain,
    globalShortcut: {
      register: (_, pressed) => (state.press = pressed),
      unregister() {},
    },
    screen: { getPrimaryDisplay: () => ({ workArea: area }) },
  };
  const filename = require.resolve("../app/controls/review");
  const load = createRequire(filename);
  const module = { exports: {} };
  compileFunction(
    readFileSync(filename, "utf8"),
    ["require", "module", "__dirname", "performance"],
    { filename },
  )(
    (name) =>
      name === "electron"
        ? electron
        : name === "../visibility"
          ? { everywhere() {}, onTop() {} }
          : load(name),
    module,
    "",
    { now: () => state.now },
  );
  const { signal } = new AbortController();
  const step = { action: "type", text: "A long text. ".repeat(200) };
  state.answer = "open";
  module.exports
    .approve({ step, signal, kind: "send" }, tr, {
      onShortcut: () => state.presses++,
      ...options,
    })
    .then((allowed) => (state.answer = allowed));
  const { webContents } = state.panel;
  const event = { sender: webContents, senderFrame: webContents.mainFrame };
  state.tell = (name, ...args) => ipcMain.emit(name, event, ...args);
  state.tell("opensky:painted", 300);
  state.after = async (ms) => {
    state.now += ms;
    state.press();
    await new Promise(setImmediate);
    return state.answer;
  };
  return state;
}

test("the keys that allow an action turn the pages of a long text first", async () => {
  const question = ask();
  assert.equal(await question.after(500), "open");
  assert.equal(await question.after(1500), "open");
  assert.equal(question.pages, 2);
  question.tell("opensky:read");
  assert.equal(await question.after(1500), true);
  // Each press belongs to the question, not to the app below it.
  assert.equal(question.presses, 3);
});

test("keys that are held down never allow a text that nobody read", async () => {
  const question = ask();
  await question.after(500);
  question.tell("opensky:read");
  // The first repeat can take a second, and the others follow quickly.
  for (const ms of [990, 33, 33, 500, 33])
    assert.equal(await question.after(ms), "open");
  assert.equal(await question.after(1000), true);
});

test("a short text needs only one press", async () => {
  const question = ask();
  question.tell("opensky:read");
  assert.equal(await question.after(500), true);
  assert.equal(question.pages, 0);
});

test("a long text can be read and allowed without a hand", async () => {
  let said;
  const question = ask({
    listen({ words, answer }) {
      assert.match(words.hint, /^Allow \d\d\. Allow \d\d\.$/);
      said = answer;
      return { close() {} };
    },
  });
  for (const word of ["down", "down", "up"]) said(word);
  assert.equal(question.pages, 1);
  // Nobody can allow what they haven't read, so this only reads on.
  said(true);
  await new Promise(setImmediate);
  assert.equal(question.pages, 2);
  assert.equal(question.answer, "open");
  question.tell("opensky:read");
  said(true);
  await new Promise(setImmediate);
  assert.equal(question.answer, true);
});

test("each page of a long text gets the full time, and then the answer is no", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let said;
  const question = ask({
    listen: ({ answer }) => ((said = answer), { close() {} }),
  });
  t.mock.timers.tick(23000);
  said("down");
  t.mock.timers.tick(23000);
  await Promise.resolve();
  assert.equal(question.answer, "open");
  t.mock.timers.tick(1000);
  await new Promise(setImmediate);
  assert.equal(question.answer, false);
});
