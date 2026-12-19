const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const Module = require("node:module");

// Only the window events matter here, so Electron itself isn't needed.
const load = Module._load;
Module._load = function (name, ...rest) {
  return name === "electron" ? {} : load.call(this, name, ...rest);
};
const { whenDrawn } = require("../app/setup-window");
Module._load = load;

test("both GNOME access rows remember a successful test only on this visit", async () => {
  const { readFileSync } = require("node:fs");
  const { runInNewContext } = require("node:vm");
  let fail = false,
    heading,
    button;
  const requests = [];
  const page = {
    append() {},
    replaceChildren() {},
    querySelector() {},
    classList: { toggle() {} },
    style: {},
  };
  const permissions = { input: "test", screen: "test" };
  const context = {
    document: { getElementById: () => page },
    window: { addEventListener() {} },
    Sky: class {
      climb() {}
    },
    draw() {},
    tr: (s) => s,
    words() {},
    round() {},
    h(tag, props, value) {
      if (tag.startsWith("h1.")) heading = value;
      return { getBoundingClientRect() {}, style: {} };
    },
    btn(kind, label) {
      button = label;
    },
    sky: {
      on() {},
      send() {},
      async invoke(name, action) {
        if (name !== "permissions") return new Promise(() => {});
        requests.push(action);
        if (fail) throw Error("Cancelled");
        return permissions;
      },
    },
  };
  const source = readFileSync(require.resolve("../app/setup.js"), "utf8");
  runInNewContext(
    source +
      '\nprefs={platform:"linux",gnome:true,permissions:{input:"test", screen:"test"}};',
    context,
  );
  for (const row of ["ctl", "scr"]) {
    context.go("access");
    assert.equal(button, "Choose a screen");
    fail = true;
    await context.openAccess(row);
    assert.equal(button, "Continue for now");
    fail = false;
    await context.openAccess(row);
    assert.equal(heading, "You’re in control");
    assert.equal(button, "Continue");
    context.go("access", "later");
    assert.equal(button, "Continue for now");
  }
  assert.deepEqual(requests, ["input", "input", "screen", "screen"]);
});

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const win = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
  });
  const state = { win, shown: 0 };
  whenDrawn(win, () => state.shown++);
  state.drawn = () => win.emit("ready-to-show");
  state.loaded = () => win.webContents.emit("did-finish-load");
  state.later = () => t.mock.timers.tick(5000);
  return state;
}

for (const [name, order] of [
  ["drawn before it loads", ["drawn", "loaded", "later"]],
  ["loaded before it is drawn", ["loaded", "drawn", "later"]],
  ["never drawn", ["loaded", "later"]],
  ["drawn after the fallback", ["loaded", "later", "drawn"]],
])
  test("a setup window " + name + " shows exactly once", (t) => {
    const state = fixture(t);
    for (const step of order) state[step]();
    assert.equal(state.shown, 1);
    assert.equal(state.win.webContents.listenerCount("did-finish-load"), 0);
  });

test("a setup window closed before the fallback stays closed", (t) => {
  const state = fixture(t);
  state.loaded();
  state.win.emit("closed");
  state.later();
  assert.equal(state.shown, 0);
});
