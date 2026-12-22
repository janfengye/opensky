const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { compileFunction } = require("node:vm");
const { model } = require("../app/whisper");
const { digest, serverBuilds } = require("../scripts/native-build");

// Run the Windows build entry point with a fixture model and no network,
// clock delays or compiler. Resolve only when the build reaches compilation.
const filename = require.resolve("../scripts/whisper");
const run = compileFunction(
  fs.readFileSync(filename, "utf8"),
  ["require", "fetch", "console", "process"],
  { filename },
);
const pinned =
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/" +
  model;
const sample = "synthetic speech model";
const busy = (after) =>
  new Response("busy", {
    status: 429,
    headers: after == null ? {} : { "Retry-After": after },
  });

function build(t, replies, cached) {
  const output = fs.mkdtempSync(join(tmpdir(), "opensky-speech-"));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  const file = join(output, model);
  if (cached) fs.writeFileSync(file, cached);
  const urls = [],
    waits = [];
  const done = new Promise((resolve, reject) => {
    const mocks = {
      "../app/whisper": { model, modelDigest: digest(sample) },
      "./native-build": {
        platform: "win32",
        os: "win",
        folder: () => output,
        digest,
        serverBuilds: (target) => serverBuilds(target, "win32", "x64"),
        compile: resolve,
      },
      "node:timers/promises": { setTimeout: async (ms) => waits.push(ms) },
    };
    run(
      (id) => mocks[id] ?? require(id),
      async (url) => {
        urls.push(url);
        return replies.shift() ?? assert.fail("unexpected request");
      },
      { log() {}, error: (message) => reject(Error(message)) },
      { argv: [] },
    );
  });
  return { done, file, urls, waits };
}

test("Whisper retries the pinned model after a 429, honoring seconds and HTTP dates", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 21) });
  const first = busy(new Date(Date.now() + 31_000).toUTCString());
  const second = busy("7");
  const b = build(t, [first, second, new Response(sample)], "stale");
  await b.done;
  assert.deepEqual(b.urls, [pinned, pinned, pinned]);
  assert.deepEqual(b.waits, [31_000, 7000]);
  assert.ok(first.bodyUsed && second.bodyUsed);
  assert.equal(fs.readFileSync(b.file, "utf8"), sample);
});

test("Whisper backs off on missing or invalid retry headers and stops after three attempts", async (t) => {
  const b = build(t, [busy(), busy("invalid"), busy("2")]);
  await assert.rejects(b.done, /returned 429/);
  assert.deepEqual(b.urls, [pinned, pinned, pinned]);
  assert.deepEqual(b.waits, [15_000, 45_000]);
  assert.ok(!fs.existsSync(b.file));
});

test("Whisper never shortens a server delay to fit the remaining two-minute budget", async (t) => {
  const b = build(t, [busy("90"), busy("31")]);
  await assert.rejects(b.done, /returned 429/);
  assert.deepEqual(b.urls, [pinned, pinned]);
  assert.deepEqual(b.waits, [90_000]);
  assert.ok(!fs.existsSync(b.file));
});

test("Whisper never retries other HTTP errors or corrupt downloads", async (t) => {
  for (const [status, error] of [
    [404, /returned 404/],
    [200, /checksum/],
  ]) {
    for (const rateLimited of [false, true]) {
      const replies = rateLimited ? [busy("5")] : [];
      const b = build(t, [...replies, new Response("wrong", { status })]);
      await assert.rejects(b.done, error);
      assert.deepEqual(b.urls, rateLimited ? [pinned, pinned] : [pinned]);
      assert.deepEqual(b.waits, rateLimited ? [5000] : []);
      assert.ok(!fs.existsSync(b.file));
    }
  }
});

test("Whisper can reuse a cached model with the expected digest offline", async (t) => {
  const cached = build(t, [], sample);
  await cached.done;
  assert.deepEqual(cached.urls, []);
});
