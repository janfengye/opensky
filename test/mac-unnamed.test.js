const test = require("node:test");
const assert = require("node:assert/strict");

// A Mac with one program in front. Each test file runs in its own process, so
// this koffi stays here. An object is a map from what somebody asks it.
let front;
const focused = { window: 1 };
const calls = {
  objc_getClass: (name) => ({ sharedWorkspace: workspace, name }),
  sel_registerName: (name) => name,
  objc_msgSend: (object, name) => object?.[name] ?? null,
  AXUIElementCreateApplication: (pid) => pid,
  AXUIElementCopyAttributeValue: (pid, _, out) => {
    out[0] = focused;
    return 0;
  },
  CFEqual: Object.is,
};
const workspace = {
  get frontmostApplication() {
    return front;
  },
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: {
    load: () => ({
      func: (signature) =>
        calls[/(objc_\w+|sel_\w+|AX\w+|CF\w+)/.exec(signature)[1]] ??
        (() => {}),
    }),
  },
};
const { frontApp, frontWindow } = require("../app/controls/front");
const text = (value) => ({ UTF8String: value });

test("a Mac program without an ID can still get the keys", () => {
  front = {
    processIdentifier: 42,
    localizedName: text("scrcpy"),
    bundleURL: null,
    bundleIdentifier: null,
  };
  assert.deepEqual(frontApp("darwin"), {
    id: "",
    name: "scrcpy",
    file: "",
    pid: 42,
  });
  const window = frontWindow();
  assert.match(window, /^42:\d+$/);
  assert.equal(frontWindow(), window);
  front = null;
  assert.equal(frontApp("darwin"), null);
  assert.equal(frontWindow(), null);
});
