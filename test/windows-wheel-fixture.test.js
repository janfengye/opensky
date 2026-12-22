const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const {
  firstWheel,
  firstClick,
  clickSample,
  scrollSample,
} = require("../scripts/windows-wheel-fixture");

// No OS libraries, actual window, display or input.
function fixture() {
  const state = { count: 0, top: 0, valid: true, scrollable: true };
  const point = { x: 340, y: 230 };
  const calls = [];
  const win = Object.assign(new EventEmitter(), {
    getNativeWindowHandle: () => Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]),
    getContentBounds: () => ({ x: 20, y: 40, width: 300, height: 150 }),
    isVisible: () => true,
    isFocused: () => true,
    isDestroyed: () => false,
    webContents: {
      isFocused: () => true,
      executeJavaScript: async () => ({ ...state }),
    },
  });
  const driver = {
    active: () => 1n,
    pressing: () => false,
    typing: () => false,
    cursorPixels: () => point,
    move(p) {
      assert.deepEqual(p, point);
      calls.push("move");
    },
    scroll(dy) {
      calls.push(dy);
      state.count++;
      state.top = 120;
    },
  };
  const scene = {
    win,
    driver,
    calls,
    state,
    toPixels: ({ x, y }) => ({ x: x * 2, y: y * 2 }),
    hit: 1n,
    rootAt: (p) => (p.x === point.x && p.y === point.y ? scene.hit : null),
    delay: async () => {},
    run: () => firstWheel(scene),
  };
  return scene;
}

test("the page measures real downward wheels separately from page movement", () => {
  for (const change of [
    {},
    { isTrusted: false },
    { deltaY: -1 },
    { ctrlKey: true },
    { deltaX: 1 },
  ]) {
    let wheel;
    const root = { scrollTop: 0, scrollHeight: 2400, clientHeight: 150 };
    const read = scrollSample({
      body: {},
      scrollingElement: root,
      hasFocus: () => true,
      addEventListener(type, listener, options) {
        assert.equal(type, "wheel");
        assert.ok(options.passive);
        wheel = listener;
      },
    });
    assert.equal(read().count, 0);
    wheel({ isTrusted: true, deltaY: 600, deltaX: 0, ...change });
    assert.equal(read().valid, Object.keys(change).length === 0);
    assert.equal(read().top, 0);
    root.scrollTop = 123;
    assert.equal(read().top, 123);
    assert.equal(read().count, 1);
  }
});

test("the first local scroll must move the fixture once, even with delayed painting", async () => {
  const scene = fixture();
  scene.driver.scroll = (dy) => {
    scene.calls.push(dy);
    scene.state.count++;
  };
  scene.delay = async () => {
    if (scene.state.count) scene.state.top = 60;
  };
  await scene.run();
  assert.deepEqual(scene.calls, ["move", 600]);
});

test("never move over another window or a page that cannot scroll", async () => {
  for (const change of [
    (s) => (s.rootAt = () => 2n),
    (s) => (s.driver.active = () => 2n),
    (s) => (s.win.webContents.isFocused = () => false),
    (s) => (s.state.scrollable = false),
    (s) => (s.state.top = 5),
    (s) => (s.state.count = 1),
    (s) => (s.driver.pressing = () => true),
  ]) {
    const scene = fixture();
    change(scene);
    await assert.rejects(scene.run());
    assert.deepEqual(scene.calls, []);
  }
});

test("recheck native and page focus, hit target and pointer after positioning", async () => {
  for (const change of [
    (s) => s.win.emit("blur"),
    (s) => (s.driver.active = () => 2n),
    (s) => (s.hit = null),
    (s) => (s.driver.typing = () => true),
    (s) => (s.driver.cursorPixels = () => ({ x: 341, y: 230 })),
    (s) => (s.win.webContents.executeJavaScript = async () => false),
  ]) {
    const scene = fixture();
    scene.driver.move = () => {
      scene.calls.push("move");
      change(scene);
    };
    await assert.rejects(scene.run());
    assert.deepEqual(scene.calls, ["move"]);
  }
});

test("a lost, invalid, repeated or ineffective wheel fails without retrying", async () => {
  for (const change of [
    (s) => (s.state.count = 0),
    (s) => (s.state.valid = false),
    (s) => (s.state.count = 2),
    (s) => (s.state.top = 0),
    (s) => s.win.emit("blur"),
  ]) {
    const scene = fixture();
    const scroll = scene.driver.scroll;
    scene.driver.scroll = (dy) => {
      scroll(dy);
      change(scene);
    };
    await assert.rejects(scene.run());
    assert.deepEqual(scene.calls, ["move", 600]);
  }
});

function clickFixture() {
  const scene = fixture();
  scene.run = () => firstClick(scene);
  scene.state.events = [];
  scene.driver.pin = (p) => {
    assert.deepEqual(p, { x: 340, y: 230 });
    scene.calls.push("pin");
  };
  scene.driver.unpin = () => scene.calls.push("unpin");
  scene.driver.click = (p, button, count) => {
    assert.deepEqual(p, { x: 340, y: 230 });
    assert.equal(button, "left");
    assert.equal(count, 1);
    scene.calls.push("click");
    scene.state.events = ["mousedown", "mouseup", "click"];
  };
  return scene;
}

test("one click in the Windows fixture must reach its local target exactly once", async () => {
  const scene = clickFixture();
  await scene.run();
  assert.deepEqual(scene.calls, ["move", "pin", "click", "unpin"]);
});

test("a covered or blurred click target stops before input and frees the pointer", async () => {
  for (const change of [
    (s) => {
      s.hit = null;
    },
    (s) => {
      s.win.emit("blur");
    },
    (s) => {
      s.driver.cursorPixels = () => ({ x: 339, y: 230 });
    },
    (s) => {
      s.driver.active = () => 2n;
    },
    (s) => {
      s.state.valid = false;
    },
    (s) => {
      s.state.events = ["mousedown"];
    },
  ]) {
    const scene = clickFixture();
    scene.delay = async () => change(scene);
    await assert.rejects(scene.run());
    assert(!scene.calls.includes("click"));
    assert.equal(
      scene.calls.filter((c) => c === "pin").length,
      scene.calls.filter((c) => c === "unpin").length,
    );
  }
});

test("a blocked, missing, duplicate or misdirected click fails without retry", async () => {
  for (const outcome of ["blocked", "missing", "duplicate", "off target"]) {
    const scene = clickFixture();
    const click = scene.driver.click;
    scene.driver.click = (...args) => {
      click(...args);
      if (outcome === "blocked")
        throw Error("Windows blocked input to this window.");
      if (outcome === "missing") scene.state.events = [];
      if (outcome === "duplicate") scene.state.events.push("click");
      if (outcome === "off target") scene.state.valid = false;
    };
    await assert.rejects(scene.run());
    assert.deepEqual(scene.calls, ["move", "pin", "click", "unpin"]);
  }
});

test("the local button checks trusted events, coordinates and target ownership", () => {
  for (const change of [
    {},
    { clientX: 151 },
    { clientX: 152 },
    { isTrusted: false },
    { target: {} },
    { altKey: true },
  ]) {
    const button = { style: {} };
    const callbacks = {};
    const read = clickSample({
      createElement: () => button,
      body: { replaceChildren() {} },
      defaultView: { innerWidth: 300, innerHeight: 150 },
      hasFocus: () => true,
      elementFromPoint: () => button,
      addEventListener: (type, fn) => {
        callbacks[type] = fn;
      },
    });
    callbacks.click({
      type: "click",
      isTrusted: true,
      target: button,
      button: 0,
      clientX: 150,
      clientY: 75,
      ...change,
    });
    assert.deepEqual(read().events, ["click"]);
    assert.equal(
      read().valid,
      !Object.keys(change).length || change.clientX === 151,
    );
  }
});
