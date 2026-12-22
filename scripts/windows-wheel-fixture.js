const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { LocalCommands, validate } = require("../app/commands");

// Runs only inside the trusted runner's local document. Observe Chromium's
// default scrolling. A wheel receipt by itself does not prove the page moved.
function scrollSample(doc) {
  doc.body.innerHTML = "<p>Local scroll check</p>".repeat(100);
  const root = doc.scrollingElement;
  let count = 0,
    valid = true;
  doc.addEventListener(
    "wheel",
    (event) => {
      count++;
      valid &&=
        event.isTrusted &&
        event.deltaY > 0 &&
        !event.deltaX &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.metaKey;
    },
    { passive: true },
  );
  return () => ({
    count,
    valid: valid && doc.hasFocus(),
    top: root.scrollTop,
    scrollable: root.clientHeight > 0 && root.scrollHeight > root.clientHeight,
  });
}

function pointerTarget(win, driver, toPixels, rootAt) {
  const handle = win.getNativeWindowHandle().readBigUInt64LE();
  const page = win.webContents;
  const area = win.getContentBounds();
  const point = toPixels({
    x: area.x + Math.floor(area.width / 2),
    y: area.y + Math.floor(area.height / 2),
  });
  let lost = false;
  win.once("blur", () => {
    lost = true;
  });
  function check(placed) {
    assert(
      !lost &&
        handle &&
        !win.isDestroyed() &&
        win.isVisible() &&
        win.isFocused() &&
        page.isFocused() &&
        !driver.typing() &&
        !driver.pressing() &&
        driver.active() === handle,
      "The pointer fixture lost focus.",
    );
    assert.deepEqual(win.getContentBounds(), area);
    if (placed) {
      const cursor = driver.cursorPixels();
      assert(
        cursor.x === point.x && cursor.y === point.y,
        "The test pointer moved.",
      );
    }
    // Windows can send the wheel to the window under the pointer even
    // when the fixture still has the keyboard.
    assert(rootAt(point) === handle, "The pointer target changed.");
  }
  return { page, point, check };
}

async function firstWheel({ win, driver, toPixels, rootAt, delay = wait }) {
  const step = new LocalCommands().match("Scroll down.");
  assert.deepEqual(step, { action: "scroll", dy: 600 });
  validate([step]);
  const { page, point, check } = pointerTarget(win, driver, toPixels, rootAt);
  const read = () => page.executeJavaScript("window.sampleWheel()");
  function initial(sample) {
    assert(
      sample.valid &&
        sample.scrollable &&
        sample.count === 0 &&
        sample.top === 0,
      "Expected an untouched, focused, scrollable test page.",
    );
  }
  await page.executeJavaScript(
    "window.sampleWheel = (" + scrollSample.toString() + ")(document); void 0",
  );
  initial(await read());
  check(false);
  driver.move(point);
  await delay(20);
  initial(await read());
  check(true);
  const start = performance.now();
  driver.scroll(step.dy);

  // Wait for delivery and native scrolling, never retry the input.
  let received = false,
    moved = false;
  for (let i = 0; i < 100; i++) {
    await delay(20);
    const sample = await read();
    check(true);
    assert(sample.valid && sample.count <= 1, "Unexpected wheel event.");
    received = sample.count === 1;
    if (received && sample.top > 0) {
      if (moved) return Math.round(performance.now() - start);
      moved = true;
    }
  }
  throw Error(
    received
      ? "The first wheel arrived but the document did not move."
      : "The first wheel did not reach the document.",
  );
}

// This function runs in the fixture's renderer. Event delivery to a window
// does not establish that a real click reached the button we aimed for.
function clickSample(doc) {
  const button = doc.createElement("button");
  button.textContent = "OK";
  Object.assign(button.style, {
    position: "fixed",
    left: "calc(50% - 20px)",
    top: "calc(50% - 14px)",
    width: "40px",
    height: "28px",
  });
  doc.body.replaceChildren(button);
  const x = Math.floor(doc.defaultView.innerWidth / 2);
  const y = Math.floor(doc.defaultView.innerHeight / 2);
  let valid = true;
  const events = [];
  for (const type of ["mousedown", "mouseup", "click"]) {
    doc.addEventListener(type, (e) => {
      valid &&=
        e.isTrusted &&
        e.target === button &&
        e.button === 0 &&
        !e.shiftKey &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        Math.abs(e.clientX - x) <= 1 &&
        Math.abs(e.clientY - y) <= 1;
      events.push(e.type);
    });
  }
  return () => ({
    valid: valid && doc.hasFocus() && doc.elementFromPoint(x, y) === button,
    events,
  });
}

async function firstClick({ win, driver, toPixels, rootAt, delay = wait }) {
  const { page, point, check } = pointerTarget(win, driver, toPixels, rootAt);
  const read = () => page.executeJavaScript("window.sampleClick()");
  await page.executeJavaScript(
    "window.sampleClick = (" + clickSample.toString() + ")(document); void 0",
  );
  const fresh = (sample) =>
    assert(
      sample.valid && !sample.events.length,
      "Expected an untouched, focused click target.",
    );
  fresh(await read());
  check(false);
  driver.move(point);
  await delay(20);
  fresh(await read());
  check(true);
  driver.pin(point);
  try {
    check(true);
    driver.click(point, "left", 1);
  } finally {
    driver.unpin();
  }
  // Wait for the browser, including one more sample for duplicate events.
  let seen = false;
  for (let i = 0; i < 100; i++) {
    await delay(20);
    const sample = await read();
    check(true);
    assert(sample.valid, "Windows missed the center of the test button.");
    if (sample.events.length < 3) continue;
    assert.deepEqual(sample.events, ["mousedown", "mouseup", "click"]);
    if (seen) return;
    seen = true;
  }
  throw Error("The test button did not receive the click.");
}

module.exports = { firstWheel, scrollSample, firstClick, clickSample };
