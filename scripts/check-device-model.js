// Exercise the same download, model server and screen question as setup would.
// No real screen, model credentials, desktop driver or microphone.
const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { OnDevice, model } = require("../app/on-device");
const LocalVision = require("../app/local-vision");

async function check(programs) {
  const folder = mkdtempSync(join(tmpdir(), "opensky-qwen-"));
  const device = new OnDevice({ programs, folder });
  const sample = readFileSync(
    join(__dirname, "../test/fixtures/circle-blue.jpg"),
  );
  let answer;
  const client = new LocalVision(null, {
    provider: "here",
    model: model.id,
    preferences: "",
    server: () => device.start(),
    frame: async () => "data:image/jpeg;base64," + sample.toString("base64"),
    arm() {},
    status() {},
    act: () => assert.fail("A screen question must not send input."),
    done: (text) => {
      answer = text;
    },
    error: assert.fail,
  });
  try {
    assert(device.state().supported, "Missing packaged model server.");
    await device.download();
    assert.equal(
      device.state().state,
      "ready",
      "Could not verify the two pinned model files.",
    );
    const start = performance.now();
    await device.start();
    const ready = performance.now();
    await client.ask(
      "What color is the large circle on the screen? Answer in one word.",
    );
    assert.match(answer, /\bblue\b/i);
    console.log(
      JSON.stringify({
        model: model.id,
        arch: process.arch,
        loadMs: Math.round(ready - start),
        questionMs: Math.round(performance.now() - ready),
        recognizedColor: true,
      }),
    );
  } finally {
    client.close();
    device.close();
    rmSync(folder, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
}

check(resolve(process.argv[2])).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
