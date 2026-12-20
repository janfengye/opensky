const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { checkRunner, exercise } = require("../scripts/windows-arrow-fixture");

test("the foreground arrow fixture runs only in trusted Windows CI", () => {
  const repo = "saadkamal/opensky";
  const env = {
    GITHUB_ACTIONS: "true",
    RUNNER_ENVIRONMENT: "github-hosted",
    RUNNER_OS: "Windows",
    GITHUB_REPOSITORY: repo,
    OPENSKY_ARROW_SOURCE: repo,
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_BASE_REF: "main",
  };
  const host = { platform: "win32", arch: "x64", env };
  checkRunner(host);
  const push = { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" };
  checkRunner({ ...host, env: { ...env, ...push } });
  for (const key of Object.keys(env))
    assert.throws(() => checkRunner({ ...host, env: { ...env, [key]: "" } }));
  for (const change of [
    { RUNNER_ENVIRONMENT: "self-hosted" },
    { OPENSKY_ARROW_SOURCE: "fork/opensky" },
    { GITHUB_REPOSITORY: "fork/opensky" },
    { GITHUB_EVENT_NAME: "workflow_dispatch" },
    { ...push, GITHUB_REF: "refs/heads/other" },
  ])
    assert.throws(() => checkRunner({ ...host, env: { ...env, ...change } }));
  assert.throws(() => checkRunner({ ...host, platform: "darwin" }));
  assert.throws(() => checkRunner({ ...host, arch: "arm64" }));
});

// No Electron window, real driver, native library or input.
function fixture() {
  const events = [];
  const sent = [];
  const win = Object.assign(new EventEmitter(), {
    getNativeWindowHandle: () => Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]),
    isDestroyed: () => false,
    isFocused: () => true,
    isVisible: () => true,
    webContents: { executeJavaScript: async () => events.slice() },
  });
  const driver = {
    active: () => 1n,
    typing: () => false,
    pressing: () => false,
    press(name) {
      sent.push(name);
      const key = "Arrow" + name[0].toUpperCase() + name.slice(1);
      events.push(["keydown", key, key], ["keyup", key, key]);
    },
  };
  const send = (count, record, size) => {
    assert.equal(count, 1);
    assert.equal(size, 40);
    assert.equal(record.readUInt16LE(8), 38);
    assert.equal(record.readUInt16LE(10), 0);
    const up = record.readUInt32LE(12) === 3;
    events.push([up ? "keyup" : "keydown", "ArrowUp", ""]);
    return 1;
  };
  return { win, driver, sent, events, run: () => exercise(win, driver, send) };
}

test("the original Up has an empty code and the four current arrows must match on both edges", async () => {
  const good = fixture();
  await good.run();
  assert.deepEqual(good.sent, ["up", "left", "right", "down"]);
  for (const index of [2, 3]) {
    const bad = fixture();
    const press = bad.driver.press;
    bad.driver.press = (name) => {
      press(name);
      bad.events[index][2] = "";
    };
    await assert.rejects(bad.run());
    assert.deepEqual(bad.sent, ["up"]);
  }
});

test("the control pair never starts with held keys or unexpected input", async () => {
  const held = fixture();
  held.driver.typing = () => true;
  await assert.rejects(held.run());
  assert.deepEqual(held.events, []);
  const busy = fixture();
  busy.events.push(["unexpected"]);
  await assert.rejects(busy.run());
  assert.deepEqual(busy.events, [["unexpected"]]);
});

test("lost focus or held input stops the fixture without retrying", async () => {
  for (const lose of [
    ({ win }) => win.emit("blur"),
    ({ win }) => (win.isFocused = () => false),
    ({ driver }) => (driver.active = () => 2n),
    ({ driver }) => (driver.typing = () => true),
    ({ driver }) => (driver.pressing = () => true),
  ]) {
    const desk = fixture();
    const press = desk.driver.press;
    desk.driver.press = (name) => {
      press(name);
      lose(desk);
    };
    await assert.rejects(desk.run());
    assert.deepEqual(desk.sent, ["up"]);
  }
});
