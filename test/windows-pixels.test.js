const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const { gridPoint } = require("../app/pointer");
const { windowsClick } = require("../app/input-guard");

test("the encoded click lands on the requested pixel on either side of the primary display", () => {
  const desktop = [-2560, -720, 4480, 2160];
  for (const left of [-2560, 0]) {
    const width = left ? 2560 : 1920;
    const bounds = { x: left, y: -720, width, height: 1440 };
    for (let x = 0; x <= 1000; x += 10) {
      for (let y = 0; y <= 1000; y += 10) {
        const point = gridPoint(bounds, { x, y });
        const event = windowsClick(point, desktop, 2, 1);
        assert.equal(
          Math.floor((event.readInt32LE(8) * 4480) / 65536) - 2560,
          left + Math.min(width - 1, Math.floor((width * x) / 1000)),
        );
        assert.equal(
          Math.floor((event.readInt32LE(12) * 2160) / 65536) - 720,
          -720 + Math.min(1439, Math.floor((1440 * y) / 1000)),
        );
      }
    }
  }
});

test("a pixel's own place on the grid leads back to it at every size", () => {
  for (const size of [800, 1366, 1512, 1920, 2560, 3440, 3840, 7680])
    for (let at = 0; at < size; at++)
      for (const inside of [0, 0.5, 0.999]) {
        const place = ((at + inside) * 1000) / size;
        const bounds = { x: 0, y: 0, width: size, height: size };
        assert.equal(gridPoint(bounds, { x: place, y: place }).x, at);
      }
});

test("a stale virtual desktop cannot redirect a Windows click", () => {
  const point = { x: -1280, y: 720 };
  for (const desktop of [
    [0, 0, 1920, 1080], // The monitor on the left disappeared.
    [-1280, -720, 3200, 1440], // The target is just below the desktop.
    [-2560, 0, 0, 1440],
    [-2560, 0, 4480, 0],
    [-2561, 0, 131072, 1440], // Not every pixel can be represented.
  ]) {
    assert.throws(() => windowsClick(point, desktop, 2, 1), /Display changed/);
  }
});

test("the renderer uses the monitor pixel offset for the label and pointer at 150%", () => {
  const listeners = {},
    elements = [];
  const create = () => ({
    style: {},
    offsetWidth: 60,
    offsetHeight: 24,
    setAttribute() {},
    replaceChildren() {},
    classList: { add() {}, toggle() {}, remove() {} },
  });
  const document = {
    documentElement: create(),
    body: { append: (el) => elements.push(el) },
    createElement: create,
    createElementNS: create,
  };
  const source = (name) =>
    readFileSync(require.resolve("../app/" + name), "utf8");
  runInNewContext(source("label.js") + "\n" + source("overlay.js"), {
    navigator: { platform: "Win32" },
    document,
    innerWidth: 1707,
    innerHeight: 960,
    devicePixelRatio: 1.5,
    sky: {
      on: (event, fn) => {
        listeners[event] = fn;
      },
    },
  });
  const step = { x: 790, y: 10 },
    pixel = { x: 2022, y: 14 };
  listeners.mark({ ...step, action: "pointer" }, pixel);
  listeners.mark({ ...step, action: "label", text: "Target" }, pixel);
  const [arrow, label] = elements;
  const x = pixel.x / 1.5 + "px",
    y = pixel.y / 1.5 + "px";
  assert.equal(arrow.style.transform, "translate(" + x + ", " + y + ")");
  assert.equal(label.style.left, x);
  assert.equal(label.style.top, y);
  listeners.mark({ ...step, action: "label", text: "Unscaled" });
  assert.equal(elements[2].style.left, (790 * 1707) / 1000 + "px");
});
