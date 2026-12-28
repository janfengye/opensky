const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { compileFunction } = require("node:vm");
const { modelFor } = require("../app/whisper");
const { digest, serverBuilds } = require("../scripts/native-build");

// Run the build entry point with a fixture model and no network,
// clock delays or compiler. Resolve only when the build reaches compilation.
const filename = require.resolve("../scripts/whisper");
const run = compileFunction(
  fs.readFileSync(filename, "utf8"),
  ["require", "fetch", "console", "process"],
  { filename },
);
const source =
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/";
const base = "ggml-base-q5_1.bin";
const pinned = source + base;
const sample = "synthetic speech model";
const busy = (after) =>
  new Response("busy", {
    status: 429,
    headers: after == null ? {} : { "Retry-After": after },
  });

function build(t, replies, cached, platform = "win32", arch = "x64") {
  const output = fs.mkdtempSync(join(tmpdir(), "opensky-speech-"));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  const file = join(output, platform === "darwin" ? "ggml-model.bin" : base);
  if (cached) fs.writeFileSync(file, cached);
  const urls = [],
    waits = [];
  const done = new Promise((resolve, reject) => {
    const mocks = {
      "../app/whisper": {
        modelFor: (system, cpu) => ({
          ...modelFor(system, cpu),
          sha256: digest(sample),
        }),
      },
      "./native-build": {
        platform,
        os: platform === "darwin" ? "mac" : "win",
        folder: () => output,
        digest,
        serverBuilds: (target) => serverBuilds(target, platform, arch),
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
      { argv: [], arch },
    );
  });
  return { done, file, urls, waits };
}

test("only Apple silicon builds download Small and both Mac builds use the same packaged name", async (t) => {
  for (const arch of ["arm64", "x64"]) {
    const b = build(t, [new Response(sample)], "stale", "darwin", arch);
    await b.done;
    assert.deepEqual(b.urls, [
      arch === "arm64" ? source + "ggml-small-q5_1.bin" : pinned,
    ]);
    assert.equal(fs.readFileSync(b.file, "utf8"), sample);
  }
});

test("the pinned speech digest follows the target, including Windows ARM and Linux", () => {
  for (const platform of ["darwin", "win32", "linux"]) {
    for (const arch of ["arm64", "x64"]) {
      const small = platform === "darwin" && arch === "arm64";
      assert.deepEqual(modelFor(platform, arch), {
        upstream: small ? "ggml-small-q5_1.bin" : base,
        file: platform === "darwin" ? "ggml-model.bin" : base,
        sha256: small
          ? "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"
          : "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
      });
    }
  }
});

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
