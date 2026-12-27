const test = require("node:test");
const assert = require("node:assert/strict");
const { WindowOnly, windowNumber, scopedBatch } = require("../app/window-only");
const { setOption } = require("../app/options");
const frame = { x: -900, y: 5, width: 600, height: 400 };
const source = { id: "window:44:0", name: "private" };
function fixture() {
  const state = {
    enabled: true,
    target: {
      id: "44",
      token: "application/window",
      frame,
      display: { id: 8, bounds: frame, scaleFactor: 1.5, rotation: 0 },
    },
    sources: [source],
  };
  const scope = new WindowOnly(
    () => state.enabled,
    async () => state.target,
    async () => state.sources,
  );
  return { scope, state };
}
test("one-window mode stays locked when no window is selected", async () => {
  assert.throws(() => setOption({}, "oneWindow", "true"));
  const { scope } = fixture();
  assert.throws(() => scope.display());
  await assert.rejects(scope.source());
  await assert.rejects(scope.verify());
  await assert.rejects(scope.select());
  await assert.rejects(scope.select("old window"));
  await scope.select("application/window");
  assert.deepEqual(scope.display().bounds, frame);
  assert.equal(await scope.source(), source);
  scope.clear();
  assert.equal(scope.active, true);
  await assert.rejects(scope.verify());
});
test("a different owner, window, scale, position or missing focus invalidates capture", async () => {
  for (const change of [
    { id: "45" },
    { token: "reused" },
    { frame: { ...frame, x: 0 } },
    { display: { id: 8, bounds: frame, scaleFactor: 1 } },
    null,
  ]) {
    const { scope, state } = fixture();
    await scope.select("application/window");
    state.target = change && { ...state.target, ...change };
    await assert.rejects(scope.verify());
  }
});
test("never use a title, an own-app source, a screen or an ambiguous window", async () => {
  for (const sources of [
    [],
    [{ id: "screen:44:0" }],
    [{ ...source, id: "window:45:0" }],
    [{ id: "window:44:1" }],
    [source, source],
  ]) {
    const { scope, state } = fixture();
    state.sources = sources;
    await assert.rejects(scope.select("application/window"));
    assert.throws(() => scope.display());
  }
});
test("recheck focus after enumeration and drop a late result after Stop", async () => {
  const { scope, state } = fixture();
  let ready;
  const pending = new Promise((resolve) => {
    ready = resolve;
  });
  state.sources = pending;
  const selecting = scope.select("application/window");
  await Promise.resolve();
  scope.clear();
  ready([source]);
  await assert.rejects(selecting);
  assert.throws(() => scope.display());
  state.sources = [source];
  await scope.select("application/window");
  state.sources = {
    then(resolve) {
      state.target = null;
      resolve([source]);
    },
  };
  await assert.rejects(scope.source());
});
test("a read spanning a pin or mode change cannot deliver content to a new session", async () => {
  const { scope, state } = fixture();
  await scope.select("application/window");
  for (const change of [
    () => {
      state.enabled = false;
    },
    () => scope.clear(),
  ]) {
    await assert.rejects(
      scope.read(async () => {
        change();
        return "private frame";
      }),
    );
    state.enabled = true;
  }
});
test("macOS requires one matching onscreen window from the foreground process", () => {
  const match = { pid: 12, layer: 0, frame, id: 44 };
  assert.equal(windowNumber([match, { ...match, layer: 1 }], 12, frame), "44");
  for (const windows of [
    [match, match],
    [{ ...match, pid: 9 }],
    [{ ...match, frame: { ...frame, x: 0 } }],
    [{ ...match, id: 0 }],
    [],
  ])
    assert.equal(windowNumber(windows, 12, frame), null);
});
test("reject the whole scoped batch for app launch, global input, pointer fallback or data export", () => {
  const good = [
    { action: "click", x: 1, y: 2 },
    { action: "press", text: "tab" },
    { action: "type", text: "sample" },
  ];
  assert.doesNotThrow(() => scopedBatch(good));
  for (const step of [
    { action: "move" },
    { action: "scroll" },
    { action: "press", text: "primary+tab" },
    { action: "click" },
    { action: "open" },
    { action: "type", text: "a\nb" },
    { action: "copy_region" },
    { action: "record" },
    { action: "double_click" },
  ]) {
    assert.throws(() => scopedBatch([...good, step]));
  }
});

test("a cancelled, unused control lookup cannot escape as a rejected promise", async () => {
  const { Guard } = require("../app/controls/guard");
  const ready = Promise.withResolvers();
  const guard = new Guard({
    scope: { active: true, verify: () => ready.promise },
    access: { close() {}, run: assert.fail },
    bounds: () => frame,
  });
  await guard.observe("private", false);
  guard.reset();
  ready.reject(Error("lost"));
  await new Promise((resolve) => setImmediate(resolve));
});
test("keyboard input in a pinned window is split into individually checked events", () => {
  const { scopedText } = require("../app/window-only");
  assert.deepEqual([...scopedText("A💙Z", false)], ["A", "💙", "Z"]);
  assert.deepEqual([...scopedText("A👩‍💻Z", true)], [["A"], ["👩‍💻"], ["Z"]]);
  // macOS can take a space on its own for the second of two.
  assert.deepEqual(
    [...scopedText(" to  be", true)],
    [[" "], ["t"], ["o  "], ["b"], ["e"]],
  );
  const marks = "e" + "\u0301".repeat(30);
  assert.equal(
    [...scopedText("a " + marks + " b", true)].join(""),
    "a " + marks + " b",
  );
});
