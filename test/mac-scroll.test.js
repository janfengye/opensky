const { test } = require("node:test");
const assert = require("node:assert/strict");

// The real macOS function makes the event. It's read here instead of sent, so
// nothing on this Mac scrolls.
test(
  "macOS gets the distance and direction of a scroll",
  { skip: process.platform !== "darwin" },
  () => {
    const ffi = require("koffi");
    const sent = [];
    const id = require.resolve("koffi");
    const real = require.cache[id].exports;
    require.cache[id].exports = {
      ...ffi,
      load(path) {
        const lib = ffi.load(path);
        const read = lib.func(
          "int64_t CGEventGetIntegerValueField(void *, int)",
        );
        return {
          func: (signature, ...rest) =>
            /\bCGEventPost\(/.test(signature)
              ? // kCGScrollWheelEventPointDeltaAxis1
                (place, event) => sent.push(Number(read(event, 96)))
              : lib.func(signature, ...rest),
        };
      },
    };
    try {
      const driver = require("../app/native");
      for (const dy of [120, -120, 1, 600, -3000, 3000]) driver.scroll(dy);
    } finally {
      require.cache[id].exports = real;
    }
    assert.deepEqual(sent, [-120, 120, -1, -600, 3000, -3000]);
  },
);
