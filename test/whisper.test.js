const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { EventEmitter, once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { WhisperServer, files, programs } = require("../app/whisper");
const { ModelServer } = require("../app/on-device");
const { keepInMemory } = require("../app/windows-memory");
const LocalVision = require("../app/local-vision");
const { wave } = require("../app/speech");
const {
  ready,
  transcribe,
  usePackagedWhisper,
  expectLanguages,
  canPreviewSpeech,
  WhisperUnavailable,
} = require("../app/local-services");

const wav = "data:audio/wav;base64,UklGRg==";
const ok = (data) => ({
  ok: true,
  json: async () => data,
  arrayBuffer: async () => new ArrayBuffer(0),
});
const healthy = async (url) =>
  ok(
    url.endsWith("/health")
      ? { status: "ok" }
      : { text: " Scroll down.", language_probabilities: { en: 0.9 } },
  );

function fixture(options = {}) {
  const launched = [];
  const spawn = (program, args, { cwd, stdio }) => {
    const child = new EventEmitter();
    Object.assign(child, {
      program: path.basename(program),
      args,
      cwd,
      stdio,
      pid: launched.length + 1,
      stdin: Object.assign(new EventEmitter(), { end() {} }),
      kill(signal) {
        child.killed = true;
        // One that hangs doesn't get to handle any other signal.
        assert.equal(signal, "SIGKILL");
      },
    });
    launched.push(child);
    options.launched?.(child);
    return child;
  };
  const server = new WhisperServer("/speech", {
    platform: "win32",
    arch: "x64",
    request: healthy,
    prioritize() {},
    keep() {},
    free: () => 0.5,
    ...options,
    spawn,
  });
  return { server, launched };
}

test("the packaged server is private to Opensky and starts once", async () => {
  const { server, launched } = fixture();
  const [a, b] = await Promise.all([server.start(), server.start()]);
  assert.equal(a, b);
  assert.equal(await server.start(), a);
  assert.equal(launched.length, 1);
  assert.match(a, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{32}$/);
  const { args, cwd, stdio } = launched[0];
  assert.equal(args[args.indexOf("--host") + 1], "127.0.0.1");
  assert(a.endsWith(args[args.indexOf("--request-path") + 1]));
  // A user name outside the Windows code page must not reach the server.
  assert.equal(cwd, "/speech");
  assert.equal(path.basename(args.at(-1)), args.at(-1));
  assert.equal(stdio[0], "pipe");
  const other = fixture();
  assert.notEqual(
    new URL(await other.server.start()).pathname,
    new URL(a).pathname,
  );
});

// A program that keeps one processor busy makes the others wait for it.
test("the packaged Whisper leaves one processor to everything else", async (t) => {
  for (const [processors, threads] of [
    [1, "1"],
    [2, "1"],
    [4, "3"],
    [5, "4"],
    [16, "4"],
  ]) {
    t.mock.method(os, "availableParallelism", () => processors);
    const { server, launched } = fixture();
    await server.start();
    const { args } = launched[0];
    assert.equal(args[args.indexOf("--threads") + 1], threads);
  }
});

test("on Windows, speech goes before programs that use the whole processor", async () => {
  const raised = [];
  const prioritize = (...change) => raised.push(change);
  const windows = fixture({ prioritize });
  await windows.server.start();
  assert.deepEqual(raised, [[1, os.constants.priority.PRIORITY_ABOVE_NORMAL]]);
  // Other systems only let an administrator do that.
  await fixture({ prioritize, platform: "darwin" }).server.start();
  assert.equal(raised.length, 1);
  // Speech still works on a PC that doesn't allow it.
  const refused = fixture({
    prioritize() {
      throw Error("EACCES");
    },
  });
  assert.match(await refused.server.start(), /^http:/);
  assert.equal(refused.launched.length, 1);
});

test("Windows leaves the speech program in memory once it has warmed up", async () => {
  const steps = [];
  const watched = (extra) =>
    fixture({
      request: async (url) => {
        if (url.endsWith("/inference")) steps.push("warm");
        return healthy(url);
      },
      keep: (pid) => steps.push(pid),
      ...extra,
    });
  await watched().server.start();
  assert.deepEqual(steps, ["warm", 1]);
  // A Mac makes memory smaller instead of using the disk first.
  await watched({ platform: "darwin" }).server.start();
  assert.deepEqual(steps, ["warm", 1, "warm"]);
  // Speech still works on a PC that doesn't allow it.
  const refused = fixture({
    keep() {
      throw Error("Access denied");
    },
  });
  assert.match(await refused.server.start(), /^http:/);
  assert.equal(refused.launched.length, 1);
});

test("the memory limit is what the program uses, and its handle is closed", () => {
  const calls = [];
  let handle = 9n,
    known = 1;
  const system = {
    OpenProcess(access, inherit, pid) {
      calls.push(["open", access, inherit, pid]);
      return handle;
    },
    K32GetProcessMemoryInfo(program, counters, size) {
      assert.deepEqual([program, size], [handle, counters.length]);
      assert.equal(counters.readUInt32LE(0), size);
      counters.writeBigUInt64LE(170000000n, 16);
      return known;
    },
    SetProcessWorkingSetSizeEx(...change) {
      calls.push(["limit", ...change]);
      return 1;
    },
    CloseHandle: (program) => calls.push(["close", program]),
  };
  const ffi = {
    load: () => ({
      func: (signature) => system[signature.match(/\w+(?=\()/)[0]],
    }),
  };
  const open = ["open", 0x1100, 0, 42];
  assert.equal(keepInMemory(42, ffi), true);
  assert.deepEqual(calls.splice(0), [
    open,
    ["limit", 9n, 170000000, 340000000, 9],
    ["close", 9n],
  ]);
  known = 0;
  assert.equal(keepInMemory(42, ffi), false);
  assert.deepEqual(calls.splice(0), [open, ["close", 9n]]);
  handle = null;
  assert.equal(keepInMemory(42, ffi), false);
  assert.deepEqual(calls, [open]);
});

test(
  "Windows accepts the limit for a real program",
  { skip: process.platform !== "win32" },
  async () => {
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)"]);
    await once(child, "spawn");
    try {
      assert.equal(keepInMemory(child.pid), true);
    } finally {
      child.kill();
    }
  },
);

test("a slow packaged Whisper skips previews and still runs the final command", async (t) => {
  t.after(() => usePackagedWhisper(null));
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { server } = fixture({
    request: async (url) => {
      if (url.endsWith("/inference")) now += 500;
      return healthy(url);
    },
  });
  usePackagedWhisper(server);
  let calls = 0;
  const actions = [];
  const client = new LocalVision(
    null,
    {
      partial() {},
      arm() {},
      cancel() {},
      status() {},
      done() {},
      act: async (steps) => void actions.push(...steps),
      error: assert.fail,
      frame: assert.fail,
    },
    (url) => {
      assert.equal(url, server.url + "/inference");
      calls++;
      return healthy(url);
    },
  );
  t.after(() => {
    client.close();
    server.close();
  });
  await client.voiceReady();
  for (let i = 0; i < 20; i++) client.audio(Buffer.alloc(640, 20));
  await new Promise(setImmediate);
  assert.equal(calls, 0);
  for (let i = 0; i < 13; i++) client.audio(Buffer.alloc(640));
  await new Promise(setImmediate);
  assert.equal(calls, 1);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
  // The completed command was fast, so a new utterance can show a preview.
  for (let i = 0; i < 20; i++) client.audio(Buffer.alloc(640, 20));
  await new Promise(setImmediate);
  assert.equal(calls, 2);
  assert.equal(actions.length, 1);
});

test("a processor without AVX moves to the compatible build and stays there", async () => {
  const { server, launched } = fixture({
    launched: (child) => {
      if (child.program === "whisper-server.exe")
        setImmediate(() => child.emit("exit", 0xc000001d));
    },
    request: async (url, options) => {
      if (launched.at(-1).program === "whisper-server.exe")
        return new Promise((_, reject) =>
          options.signal.addEventListener("abort", () =>
            reject(options.signal.reason),
          ),
        );
      return healthy(url);
    },
  });
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    ["whisper-server.exe", "whisper-server-compat.exe"],
  );
  launched.at(-1).emit("exit", 1);
  await server.start();
  assert.equal(launched.at(-1).program, "whisper-server-compat.exe");
});

test("Linux moves to the compatible build when the processor can’t run the faster one", async () => {
  const { server, launched } = fixture({
    platform: "linux",
    launched: (child) => {
      if (child.program === "whisper-server")
        setImmediate(() => child.emit("exit", null, "SIGILL"));
    },
    request: async (url, options) => {
      if (launched.at(-1).program === "whisper-server")
        return new Promise((_, reject) =>
          options.signal.addEventListener("abort", () =>
            reject(options.signal.reason),
          ),
        );
      return healthy(url);
    },
  });
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    ["whisper-server", "whisper-server-compat"],
  );
  // Closed by somebody, not refused by the processor.
  launched.at(-1).emit("exit", null, "SIGTERM");
  await server.start();
  assert.equal(launched.at(-1).program, "whisper-server-compat");
});

test("a person’s own speech server goes on after Linux got one, while it runs", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { server, launched } = fixture({ platform: "linux" });
  const { signal } = new AbortController();
  let earlier = false;
  usePackagedWhisper(server, () => earlier);
  let running = true;
  const asked = [];
  const request = async (url, options) => {
    if (!url.startsWith("http://127.0.0.1:8178")) return healthy(url);
    asked.push(url);
    if (!running) throw new TypeError("fetch failed");
    // Settings of the packaged build mean nothing to another one.
    if (options.body) assert.equal(options.body.get("no_speech_thold"), null);
    return healthy(url);
  };
  // Somebody who set up Opensky with speech in it never meets another server.
  await transcribe(wav, request, signal, "en");
  assert.deepEqual(asked, []);
  assert.equal(launched.length, 1);
  earlier = true;
  assert.equal(await ready("whisper", request, signal), undefined);
  assert.equal(await transcribe(wav, request, signal, "en"), "Scroll down");
  assert.deepEqual(
    asked.map((url) => new URL(url).pathname),
    ["/health", "/health", "/inference"],
  );
  running = false;
  assert.equal(await transcribe(wav, request, signal, "en"), "Scroll down");
  assert.equal(asked.length, 4);
  // A cancelled request asks nobody.
  await assert.rejects(
    ready("whisper", request, AbortSignal.abort()),
    /abort/i,
  );
  server.close();
});

test("Windows on ARM uses its own program and falls back to the x64 ones", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-arm-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const own = "whisper-server-arm64.exe";
  const x64 = programs("win32", "x64");
  const list = (options) =>
    new WhisperServer(dir, { platform: "win32", arch: "x64", ...options })
      .programs;
  // A build from source can come without it.
  assert.deepEqual(list({ translated: true }), x64);
  fs.writeFileSync(path.join(dir, own), "");
  assert.deepEqual(list({}), x64);
  assert.deepEqual(list({ translated: true }), [own, ...x64]);
  assert.deepEqual(
    new ModelServer(dir, dir, { platform: "win32", translated: true }).programs,
    ["llama-server.exe"],
  );
  fs.writeFileSync(path.join(dir, "llama-server-arm64.exe"), "");
  assert.deepEqual(
    new ModelServer(dir, dir, { platform: "win32", translated: true }).programs,
    ["llama-server-arm64.exe", "llama-server.exe"],
  );
  const { server, launched } = fixture({
    list: list({ translated: true }),
    launched: (child) => {
      if (child.program === own)
        setImmediate(() => child.emit("exit", 0xc000001d));
    },
    request: async (url, options) => {
      if (launched.at(-1).program === own)
        return new Promise((_, reject) =>
          options.signal.addEventListener("abort", () =>
            reject(options.signal.reason),
          ),
        );
      return healthy(url);
    },
  });
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    [own, "whisper-server.exe"],
  );
});

test("a connection lost just before the crash still picks the compatible build", async () => {
  const { server, launched } = fixture({
    request: async (url) => {
      const child = launched.at(-1);
      if (
        child.program === "whisper-server.exe" &&
        url.endsWith("/inference")
      ) {
        setImmediate(() => child.emit("exit", 0xc000001d));
        throw new TypeError("fetch failed");
      }
      return healthy(url);
    },
  });
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    ["whisper-server.exe", "whisper-server-compat.exe"],
  );
});

test("a damaged installation says so and asks no other speech server", async () => {
  const { server, launched } = fixture();
  server.incomplete = true;
  usePackagedWhisper(server);
  try {
    await assert.rejects(
      ready("whisper", async () => assert.fail("Contacted another server")),
      /Install Opensky again/,
    );
    assert.equal(launched.length, 0);
  } finally {
    usePackagedWhisper(null);
  }
});

test("other failures retry the same build, then give up", async () => {
  const { server, launched } = fixture({
    launched: (child) => setImmediate(() => child.emit("exit", 1)),
    request: async () => {
      throw Error("fetch failed");
    },
  });
  await assert.rejects(server.start(), /exited with 1/);
  assert.deepEqual(
    launched.map((c) => c.program),
    Array(3).fill("whisper-server.exe"),
  );
});

test("a stalled server is stopped instead of hanging voice", async () => {
  const { server, launched } = fixture({
    timeout: 30,
    request: async () => ({ ok: false }),
  });
  await assert.rejects(server.start(), { name: "TimeoutError" });
  assert.deepEqual(
    launched.map((c) => c.killed),
    [true],
  );
});

for (const late of ["health", "body", "abort"]) {
  test(
    "speech startup keeps one deadline during warm-up: " + late,
    async (t) => {
      let deadline;
      t.mock.method(AbortSignal, "timeout", () => {
        deadline = new AbortController();
        return deadline.signal;
      });
      const expire = () =>
        deadline.abort(new DOMException("late", "TimeoutError"));
      let calls = 0;
      const { server, launched } = fixture({
        request: async (url) => {
          if (url.endsWith("/health"))
            return {
              ok: true,
              json: async () => {
                if (late === "health") expire();
                return { status: "ok" };
              },
            };
          calls++;
          return {
            ok: true,
            arrayBuffer: async () => {
              expire();
              if (late === "abort")
                throw new DOMException("aborted", "AbortError");
              return new ArrayBuffer(0);
            },
          };
        },
      });
      await assert.rejects(server.start(), { name: "TimeoutError" }, late);
      assert.equal(calls, late === "health" ? 0 : 1);
      assert.equal(launched.length, 1);
      assert(launched[0].killed);
      assert(!server.url);
      server.request = healthy;
      assert(await server.start());
      assert.equal(launched.length, 2);
      server.close();
    },
  );
}

test("closing Opensky stops the server, even while it starts", async () => {
  const running = fixture();
  await running.server.start();
  running.server.close();
  assert(running.launched[0].killed);
  await assert.rejects(running.server.start(), /closing/);

  const { server, launched } = fixture({
    request: async () => ({ ok: false }),
    launched: (child) => {
      child.kill = () => {
        child.killed = true;
        setImmediate(() => child.emit("exit", null));
      };
    },
  });
  const starting = server.start();
  while (!launched.length) await new Promise(setImmediate);
  server.close();
  await assert.rejects(starting);
  assert.equal(launched.length, 1);
});

test("speech uses the packaged server, restarts it and explains a failure", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { signal } = new AbortController();
  const { server, launched } = fixture();
  usePackagedWhisper(server);
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    return healthy(url);
  };
  assert.equal(await transcribe(wav, request, signal, "en"), "Scroll down");
  launched[0].emit("exit", 1);
  assert.equal(await transcribe(wav, request, signal, "en"), "Scroll down");
  assert.equal(launched.length, 2);
  assert.notEqual(urls[0], urls[1]);
  assert(urls.every((url) => /\/[a-f0-9]{32}\/inference$/.test(url)));

  usePackagedWhisper({ start: () => Promise.reject(Error("spawn EACCES")) });
  await assert.rejects(ready("whisper"), (error) => {
    assert(error instanceof WhisperUnavailable);
    assert.match(error.message, /Voice couldn’t start.*You can still type/);
    assert.doesNotMatch(error.message, /127\.0\.0\.1|whisper-server|EACCES/);
    return true;
  });
});

test("an incomplete installation falls back to a separate server", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-speech-"));
  try {
    for (const platform of ["darwin", "win32"]) {
      const server = new WhisperServer(dir, { platform });
      const list = files(platform);
      for (const name of list) {
        assert.equal(server.available(), false);
        fs.writeFileSync(path.join(dir, name), "");
      }
      assert.equal(server.available(), true);
      for (const name of list) fs.rmSync(path.join(dir, name));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("voice problems never ask people to start a server", () => {
  const { translate } = require("../app/i18n");
  for (const text of [
    "Voice couldn’t start. Try again, or reopen Opensky. You can still type.",
    "Voice couldn’t start. You can skip this and type, then try again later.",
    "Voice stopped unexpectedly. Try again.",
  ]) {
    assert.doesNotMatch(text, /whisper|server/i);
    for (const locale of ["ko", "zh-Hans", "zh-Hant"])
      assert.notEqual(translate(locale, text), text, locale);
  }
});

test("Windows ARM voice needs only the native server and never launches an x64 fallback", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-arm-speech-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const options = { platform: "win32", arch: "arm64" };
  const server = new WhisperServer(dir, options);
  const native = ["whisper-server.exe", "ggml-base-q5_1.bin", "LICENSE"];
  for (const file of native) fs.writeFileSync(path.join(dir, file), "");
  assert.deepEqual(files("win32", "arm64"), native);
  assert(server.available());
  assert.equal(
    new WhisperServer(dir, { ...options, arch: "x64" }).available(),
    false,
  );
  const broken = fixture({
    ...options,
    launched: (child) => setImmediate(() => child.emit("exit", 0xc000001d)),
    request: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(broken.server.start());
  assert.deepEqual(
    [...new Set(broken.launched.map((c) => c.program))],
    ["whisper-server.exe"],
  );
});

test("Small ignores pure hiss and bursts, but still reads a word at the end", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  usePackagedWhisper(server);
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
  });
  const signal = new AbortController().signal;
  const noise = Buffer.alloc(2 * 32000);
  let calls = 0;
  const read = (pcm) =>
    transcribe(
      wave(pcm, 16000),
      async () => {
        calls++;
        return ok({ text: "Click on the right side of the page." });
      },
      signal,
      "en",
    );
  assert.equal(await read(noise), "");
  for (const burst of [false, true]) {
    let seed = 7;
    for (let i = 0; i < noise.length / 2; i++) {
      seed = (seed * 16807) % 2147483647;
      const level = burst ? (i % 2600 < 260 ? 3000 : 0) : 900;
      noise.writeInt16LE(
        Math.round(((seed / 2147483647) * 2 - 1) * level * Math.sqrt(3)),
        i * 2,
      );
    }
    assert.equal(await read(noise), "");
  }
  assert.equal(calls, 0);
  const stop = fs.readFileSync(
    path.join(__dirname, "fixtures/stop-listening.pcm"),
  );
  const text = await transcribe(
    wave(Buffer.concat([noise, stop]), 16000),
    async () => {
      calls++;
      return ok({ text: "Stop listening." });
    },
    signal,
    "en",
  );
  assert.equal(text, "Stop listening");
  assert.equal(calls, 1);
});

test("Small keeps the audio, limits padding and uses plain English hints only in English", async (t) => {
  const { wave } = require("../app/speech");
  const { LocalCommands } = require("../app/commands");
  const { spokenStop } = require("../app/languages");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
  });
  usePackagedWhisper(server);
  await server.start();
  async function read(blocks, size, { language = "en", echo, untimed } = {}) {
    const data = wave(Buffer.alloc(640 * blocks, 1), 16000);
    let prompt;
    const text = await transcribe(
      data,
      async (_, { body }) => {
        assert.equal(body.get("audio_ctx"), size);
        assert.equal(body.get("no_timestamps"), untimed ? "true" : null);
        assert.deepEqual(
          Buffer.from(await body.get("file").arrayBuffer()),
          Buffer.from(data.split(",")[1], "base64"),
        );
        prompt = body.get("prompt");
        return ok({ text: echo ? prompt : "Stop." });
      },
      new AbortController().signal,
      language,
    );
    assert.equal(text, echo ? "" : "Stop");
    return prompt;
  }
  assert.match(await read(39, null), /tab, window/);
  const hint = await read(40, "512", { echo: true, untimed: true });
  await read(50, "512", { untimed: true });
  await read(50, "512", { language: "es" });
  await read(51, "512");
  assert.match(hint, /workflow.*Command Shift.*keyboard shortcuts/);
  assert.doesNotMatch(hint, /[,."]/);
  const commands = new LocalCommands();
  for (const noun of [hint, ...hint.split(" ")]) {
    assert(!commands.match(noun, "en"), noun);
    assert(!spokenStop(noun), noun);
  }
  assert.equal(await read(256, "512", { language: "es" }), null);
  await read(257, null);
  server.inferenceMs = 900;
  await read(600, "1112");
  await read(1500, null);
});

test("a slow warm-up helps the first short command without trimming a word", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { wave } = require("../app/speech");
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const { server } = fixture({
    request: async (url) => {
      if (url.endsWith("/inference")) now += 15000;
      return healthy(url);
    },
  });
  t.after(() => server.close());
  usePackagedWhisper(server);
  const sizes = [];
  async function speak(seconds, elapsed) {
    const data = wave(Buffer.alloc(32000 * seconds, 8), 16000);
    const signal = new AbortController().signal;
    return transcribe(
      data,
      async (_, { body }) => {
        sizes.push(body.get("audio_ctx"));
        assert.deepEqual(
          Buffer.from(await body.get("file").arrayBuffer()),
          Buffer.from(data.split(",")[1], "base64"),
        );
        now += elapsed;
        return ok({ text: "Scroll down." });
      },
      signal,
      "en",
    );
  }
  await speak(2, 8000);
  await speak(12, 9000);
  await speak(25, 90);
  await speak(2, 90);
  usePackagedWhisper(null);
  await speak(2, 90);
  assert.deepEqual(sizes, ["1024", "1112", null, null, null]);
});

test("a barely fast enough short window does not put a full preview ahead of the next command", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture();
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
  });
  usePackagedWhisper(server);
  await server.start();
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const wav = wave(Buffer.alloc(32000), 16000);
  const { signal } = new AbortController();
  server.inferenceMs = 420;
  for (const [ms, size, preview] of [
    [290, "1024", false],
    [190, "1024", true],
    [310, null, false],
  ]) {
    await transcribe(
      wav,
      async (_, { body }) => {
        assert.equal(body.get("audio_ctx"), size);
        now += ms;
        return ok({ text: "Scroll down." });
      },
      signal,
      "en",
    );
    assert.equal(canPreviewSpeech(300), preview);
  }
});

// After a problem with the graphics chip, a Mac refuses everything from that
// program until it's started again.
test("a speech program that's stuck is replaced for the next request", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { signal } = new AbortController();
  const failures = {
    "an error for every clip": async () => ({ ok: false, status: 500 }),
    "an answer without words": async () => ok({ error: "failed" }),
    "an answer nobody can read": async () => ({
      ok: true,
      json: async () => JSON.parse("<html>"),
    }),
    "no answer at all": async () => {
      throw new DOMException("too long", "TimeoutError");
    },
    "nobody at its address": async () => {
      throw new TypeError("fetch failed");
    },
  };
  for (const [name, fail] of Object.entries(failures)) {
    const { server, launched } = fixture();
    t.after(() => server.close());
    usePackagedWhisper(server);
    const urls = [];
    let stuck = true;
    const request = async (url) => {
      urls.push(url);
      return launched.length === 1 && stuck ? fail() : healthy(url);
    };
    await assert.rejects(transcribe(wav, request, signal, "en"), (error) => {
      assert.match(error.message, /Voice stopped unexpectedly|30 seconds/);
      return true;
    });
    assert.equal(launched[0].killed, true, name);
    // Nothing starts and no sound is sent again until somebody speaks.
    assert.equal(launched.length, 1, name);
    assert.equal(urls.length, 1, name);
    // The old one can take a moment to go away.
    const said = transcribe(wav, request, signal, "en");
    launched[0].emit("exit", null);
    assert.equal(await said, "Scroll down", name);
    assert.equal(launched.length, 2, name);
    assert.equal(launched[1].killed, undefined, name);
    assert.notEqual(urls[0], urls[1], name);
    // Somebody who presses Stop doesn't mean that the program is broken.
    stuck = false;
    const stop = new AbortController();
    await assert.rejects(
      transcribe(
        wav,
        async () => {
          stop.abort();
          // The connection can break in the same moment.
          throw name.startsWith("nobody")
            ? new TypeError("fetch failed")
            : stop.signal.reason;
        },
        stop.signal,
        "en",
      ),
      { name: "AbortError" },
    );
    assert.equal(launched[1].killed, undefined, name);
  }
});

test("a server that people run themselves is never stopped", async () => {
  for (const reply of [{ ok: false, status: 500 }, ok({ error: "failed" })])
    await assert.rejects(
      transcribe(wav, async () => reply, new AbortController().signal, "en"),
      /Check whisper-server|Missing local transcript/,
    );
});

test("on a slow computer, a timeout changes only the next request and never resends audio", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { wave } = require("../app/speech");
  const data = wave(Buffer.alloc(64000, 8), 16000);
  const { server, launched } = fixture();
  t.after(() => server.close());
  usePackagedWhisper(server);
  await server.start();
  const sizes = [];
  const fail = (failure) =>
    assert.rejects(
      transcribe(
        data,
        async (_, { body }) => {
          sizes.push(body.get("audio_ctx"));
          throw new DOMException("cancelled", failure);
        },
        new AbortController().signal,
        "en",
      ),
    );
  await fail("AbortError");
  server.inferenceMs = 9000;
  await fail("TimeoutError");
  const read = async (_, { body }) => {
    sizes.push(body.get("audio_ctx"));
    return ok({ text: "Stop." });
  };
  await transcribe(data, read, new AbortController().signal, "en");
  const other = fixture().server;
  t.after(() => other.close());
  usePackagedWhisper(other);
  await transcribe(data, read, new AbortController().signal, "en");
  assert.deepEqual(sizes, [null, "1024", "1024", null]);
  assert.equal(launched.length, 1);
  // Twice in a row is more than slow.
  usePackagedWhisper(server);
  server.inferenceMs = 9000;
  await fail("TimeoutError");
  assert.equal(launched[0].killed, undefined);
  await fail("TimeoutError");
  assert.equal(launched[0].killed, true);
});

test("a program that's slow because memory is full isn't thrown away", async (t) => {
  t.after(() => usePackagedWhisper(null));
  let free = 0.1;
  const late = async () => {
    throw new DOMException("too long", "TimeoutError");
  };
  const say = (request) =>
    transcribe(wav, request, new AbortController().signal, "en");
  const full = /^Error: Your computer’s memory is full\. Close /;
  const stopped = /^Error: Voice stopped unexpectedly/;
  const { server, launched } = fixture({ free: () => free });
  t.after(() => server.close());
  usePackagedWhisper(server);
  await server.start();
  // It was quick before. Windows had moved it out to the disk.
  server.inferenceMs = 200;
  await assert.rejects(say(late), full);
  assert.equal(launched[0].killed, undefined);
  assert.equal(await say(healthy), "Scroll down");
  // The connection can break then, too.
  const lost = async () => {
    throw TypeError("fetch failed");
  };
  await assert.rejects(say(lost), full);
  assert.equal(launched[0].killed, undefined);
  // Twice in a row, it's stuck as well.
  await assert.rejects(say(late), full);
  await assert.rejects(say(late), stopped);
  assert.equal(launched[0].killed, true);
  // With enough memory, one that was quick before is stuck at once.
  await server.start();
  free = 0.4;
  server.inferenceMs = 200;
  await assert.rejects(say(lost), stopped);
  await assert.rejects(say(late), stopped);
  // A Mac counts what it could free up as used.
  const mac = fixture({ free: () => 0.01, platform: "darwin" });
  t.after(() => mac.server.close());
  usePackagedWhisper(mac.server);
  await mac.server.start();
  mac.server.inferenceMs = 200;
  await assert.rejects(say(late), stopped);
});

test("two disconnects under memory pressure replace only the stuck speech program", async (t) => {
  const { server, launched } = fixture({ free: () => 0.1 });
  usePackagedWhisper(server);
  t.after(() => {
    usePackagedWhisper(null);
    server.close();
  });
  const say = (request, signal = new AbortController().signal) =>
    transcribe(wav, request, signal, "en");
  const full = /Your computer’s memory is full/;
  const stopped = /Voice stopped unexpectedly/;
  const requests = [];
  const lost = async (url) => {
    requests.push(url);
    throw TypeError("fetch failed");
  };
  await assert.rejects(say(lost), full);
  assert.equal(await say(healthy), "Scroll down");
  await assert.rejects(say(lost), full);
  const stop = new AbortController();
  await assert.rejects(
    say(async () => {
      stop.abort();
      throw TypeError("fetch failed");
    }, stop.signal),
    { name: "AbortError" },
  );
  assert.equal(launched[0].killed, undefined);
  await assert.rejects(say(lost), stopped);
  assert.equal(launched[0].killed, true);
  assert.equal(launched.length, 1);
  assert.equal(requests.length, 3);
  // The next clip starts a fresh program with its own chance to recover.
  await assert.rejects(say(lost), full);
  assert.notEqual(requests[3], requests[2]);
  assert.equal(launched[1].killed, undefined);
  assert.equal(await say(healthy), "Scroll down");
});

// Answers like the packaged server: the words, and with `verbose_json` how
// likely each language is, whichever one it was told to write.
const spoken = (odds, texts) => {
  const passes = [];
  const request = async (_, { body }) => {
    const language = body.get("language");
    const report = body.get("response_format") === "verbose_json";
    passes.push({ language, hint: body.get("prompt"), report });
    return ok({
      text: texts[language] ?? "?",
      ...(report ? { language_probabilities: odds } : {}),
    });
  };
  return { passes, request };
};

test("Automatic starts with the likely language and listens again only if it was another", async (t) => {
  t.after(() => {
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  const { server } = fixture();
  t.after(() => server.close());
  usePackagedWhisper(server);
  expectLanguages(["en-US"]);
  const hear = async (odds, texts, language = "auto") => {
    const { passes, request } = spoken(odds, texts);
    const { signal } = new AbortController();
    const text = await transcribe(wav, request, signal, language);
    return { text, languages: passes.map((p) => p.language), passes };
  };

  // English gets its words, in one pass.
  const english = await hear({ en: 0.9, de: 0.02 }, { en: "New tab" });
  assert.equal(english.text, "New tab");
  assert.deepEqual(english.languages, ["en"]);
  assert.match(english.passes[0].hint, /Chrome.*tab, window/);

  // English words never touch what's said in another language.
  const texts = {
    en: "Oven Chrome",
    es: "Abre Chrome",
    ja: "クロームを開いて",
    fr: "Ouvre Chrome",
  };
  const spanish = await hear({ es: 0.97, en: 0.002 }, texts);
  assert.equal(spanish.text, "Abre Chrome");
  assert.deepEqual(spanish.languages, ["en", "es"]);
  assert.equal(spanish.passes[1].hint, null);
  // It keeps to that language from then on.
  assert.deepEqual((await hear({ es: 0.9 }, texts)).languages, ["es"]);
  // Japanese has its own words.
  const japanese = await hear({ ja: 0.97 }, texts);
  assert.deepEqual(japanese.languages, ["es", "ja"]);
  assert.match(japanese.passes[1].hint, /ブラウザ/);
  // A noise isn't a language.
  await hear({ nn: 0.4, en: 0.1 }, { nn: "[BLANK_AUDIO]" });
  assert.deepEqual((await hear({ ja: 0.9 }, texts)).languages, ["ja"]);
  // French has its own words too.
  const french = await hear({ fr: 0.97 }, texts);
  assert.match(french.passes[1].hint, /navigateur, onglet/);
  // A language chosen in Settings is never questioned.
  const chosen = await hear({ es: 0.97 }, texts, "en");
  assert.deepEqual(chosen.languages, ["en"]);
  assert.equal(chosen.passes[0].report, false);
});

test("Automatic takes a short request for the computer’s own language before a rare one", async (t) => {
  t.after(() => {
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  const texts = {
    es: "Abre Chrome",
    pl: "A w rekrym",
    en: "Scroll down",
    hi: "नीचे स्क्रॉल करो",
  };
  for (const [languages, odds, expected] of [
    // “Abre Chrome” sounds Polish to the small speech model.
    [["es-ES", "en-GB"], { pl: 0.41, es: 0.2, en: 0.05 }, "es"],
    // Without Spanish on this computer, nothing speaks for it.
    [["en-US"], { pl: 0.41, es: 0.2, en: 0.05 }, "pl"],
    // “Click the blue button” with an Indian accent, on an English computer.
    [["en-IN"], { hi: 0.39, en: 0.37, bn: 0.12 }, "en"],
    [["en-US"], { hi: 0.7, en: 0.05 }, "hi"],
    // Clear speech in a third language stays what it is.
    [["es-ES"], { pl: 0.95, es: 0.01, en: 0.002 }, "pl"],
    // Clear English stays English on a Spanish computer.
    [["es-MX"], { en: 0.6, es: 0.05 }, "en"],
    // A tag that the speech model doesn’t know is left out.
    [["tlh", "xx-YY", ""], { pl: 0.41, en: 0.05 }, "pl"],
  ]) {
    const { server } = fixture();
    t.after(() => server.close());
    usePackagedWhisper(server);
    expectLanguages(languages);
    const { passes, request } = spoken(odds, texts);
    const { signal } = new AbortController();
    const text = await transcribe(wav, request, signal, "auto");
    assert.equal(text, texts[expected], languages.join());
    assert.equal(passes.at(-1).language, expected);
    assert.ok(passes.length <= 2);
  }
});

test("Chinese comes in the characters of the computer or the chosen language", async (t) => {
  t.after(() => {
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  const simplified = /浏览器、标签页/;
  const traditional = /瀏覽器、分頁/;
  for (const [languages, choice, expected] of [
    [["zh-CN"], "auto", simplified],
    [["zh-Hans-SG", "zh-TW"], "auto", simplified],
    [["en-US", "zh-Hant-TW"], "auto", traditional],
    [["zh-HK"], "zh", traditional],
    // A choice in Settings comes first.
    [["zh-TW"], "zh-Hans", simplified],
    [["zh-CN"], "zh-Hant", traditional],
    [["de-DE"], "zh-Hans", simplified],
    // Nothing tells which characters this person reads.
    [["en-US"], "auto", null],
    [["en-US"], "zh", null],
  ]) {
    const { server } = fixture();
    t.after(() => server.close());
    usePackagedWhisper(server);
    expectLanguages(languages);
    const { passes, request } = spoken({ zh: 0.98 }, { zh: "打开浏览器" });
    const { signal } = new AbortController();
    await transcribe(wav, request, signal, choice);
    const { language, hint } = passes.at(-1);
    assert.equal(language, "zh");
    if (expected) assert.match(hint, expected, languages.join());
    else assert.equal(hint, null);
  }
});

test("a sound without a voice counts as words only if it's heard twice", async (t) => {
  t.after(() => {
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  const { server } = fixture();
  t.after(() => server.close());
  usePackagedWhisper(server);
  expectLanguages(["ja-JP"]);
  // One second at 16 kHz. A voice repeats, here 130 times a second.
  const sound = (sample) => {
    const data = Buffer.alloc(32000);
    for (let i = 4000; i < 12000; i++)
      data.writeInt16LE(Math.round(sample(i)), i * 2);
    return wave(data, 16000);
  };
  let seed = 7;
  const random = () =>
    ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const cough = sound(() => random() * 9000);
  const voice = sound((i) => {
    const turn = (2 * Math.PI * 130 * i) / 16000;
    return 6000 * (Math.sin(turn) + 0.5 * Math.sin(3 * turn));
  });
  const hear = async (clip, hinted, plain, language = "ja") => {
    const hints = [];
    const request = async (_, { body }) => {
      hints.push(body.get("prompt"));
      return ok({ text: body.get("prompt") ? hinted : plain });
    };
    const { signal } = new AbortController();
    const text = await transcribe(clip, request, signal, language);
    return [text, hints.length];
  };
  // With the hint words, Whisper makes this out of a cough.
  assert.deepEqual(await hear(cough, "ブラウォン。", "(咳)"), ["", 2]);
  assert.deepEqual(await hear(cough, "チャンネル登録よろしく", "おはよう"), [
    "",
    2,
  ]);
  // A whisper has no voice in it either.
  assert.deepEqual(await hear(cough, "ブラウザを開いて", "ブラウザー開いて"), [
    "ブラウザを開いて",
    2,
  ]);
  // It's spelled differently each time, and Hindi can come in Urdu's letters.
  for (const [hinted, plain, language] of [
    ["계산기, 예라저", "기산기 열었죠", "ko"],
    ["点击蓝色按钮", "點擊藍色按鈕", "zh-Hans"],
    ["नीले बटन पर क्लिक करो", "نیلے باتن پر گلیک کرو", "hi"],
  ])
    assert.deepEqual(await hear(cough, hinted, plain, language), [hinted, 2]);
  // Speech is read once, whatever comes out.
  assert.deepEqual(await hear(voice, "電卓を開いて", ""), ["電卓を開いて", 1]);
  // Nothing heard stays nothing.
  assert.deepEqual(await hear(cough, "[BLANK_AUDIO]", "x"), ["", 1]);
});

test("descriptions of sounds and the hint words are no request", async () => {
  const hear = (text, language) =>
    transcribe(
      wav,
      async () => ok({ text }),
      new AbortController().signal,
      language,
    );
  for (const [text, language] of [
    ["*clap*", "fr"],
    ["* Musik *", "de"],
    ["*bruits de la bêche*", "fr"],
    ["(笑)", "ja"],
    ["字幕:J Chong", "zh"],
    ["字幕製作:貝爾", "zh"],
    // The hint words, with one of them missing or twice.
    ["デスクトップ、電卓、メール、設定、カレンダー。", "ja"],
    ["「ブラウザ、ブラウザ、メール、設定」", "ja"],
    ["navigateur, onglet, fenêtre.", "fr"],
  ])
    assert.equal(await hear(text, language), "", text);
  for (const [text, language] of [
    ["打开字幕", "zh"],
    ["5 * 3 * 2", "en"],
    // One word can be the answer to a question.
    ["カレンダー", "ja"],
    ["navigateur, onglet, musique", "fr"],
    ["Chrome, Gmail and Slack", "en"],
  ])
    assert.equal(await hear(text, language), text);
});

test("Stop between the two readings ends the request", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { server } = fixture();
  t.after(() => server.close());
  usePackagedWhisper(server);
  const turn = new AbortController();
  const { passes, request } = spoken({ es: 0.97 }, { es: "Abre Chrome" });
  await assert.rejects(
    transcribe(
      wav,
      async (...sent) => {
        const reply = await request(...sent);
        return { ...reply, json: async () => (turn.abort(), reply.json()) };
      },
      turn.signal,
      "auto",
    ),
  );
  assert.equal(passes.length, 1);
});

test("an answer without language figures falls back to automatic, without hints", async (t) => {
  t.after(() => usePackagedWhisper(null));
  for (const odds of [undefined, null, {}, "es", { es: "high" }]) {
    const { server } = fixture();
    t.after(() => server.close());
    usePackagedWhisper(server);
    const { passes, request } = spoken(odds, { auto: "Baja un poco" });
    const { signal } = new AbortController();
    assert.equal(
      await transcribe(wav, request, signal, "auto"),
      "Baja un poco",
    );
    assert.deepEqual(passes.at(-1), {
      language: "auto",
      hint: null,
      report: false,
    });
  }
});

test("a clear switch away from English gets full padding on Small", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  for (const [ko, expected] of [
    [0.71, null],
    [0.4, "512"],
  ]) {
    const sizes = [];
    server.spoken = "en";
    const data = wave(Buffer.alloc(640 * 80, 8), 16000);
    const text = await transcribe(
      data,
      async (_, { body }) => {
        sizes.push(body.get("audio_ctx"));
        return ok({
          text: body.get("language") === "en" ? "ChungJi" : "중지",
          language_probabilities: { ko, en: 0.1 },
        });
      },
      new AbortController().signal,
      "auto",
    );
    assert.equal(text, "중지");
    // The test sound has no voice in it, so Korean is heard twice.
    assert.deepEqual(sizes, ["512", expected, expected]);
  }
});

test("an uncertain language cannot turn a request into literal English typing", async (t) => {
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  for (const [line, en, language, expected] of [
    ["Type in the last", 0.27, "auto", ""],
    ["Type Meeting notes", 0.72, "auto", "Type Meeting notes"],
    ["Type Meeting notes", 0.27, "en", "Type Meeting notes"],
    ["Stop", 0.27, "auto", "Stop"],
    ["Typewriter", 0.27, "auto", "Typewriter"],
  ]) {
    server.spoken = undefined;
    const { request } = spoken({ en, ko: 0.17, pt: 0.12 }, { en: line });
    const clip = {};
    const text = await transcribe(
      wav,
      request,
      new AbortController().signal,
      language,
      undefined,
      clip,
    );
    assert.equal(text, expected);
    if (!expected) {
      assert.equal(clip.uncertain, true);
      assert.equal(clip.rememberLanguage, undefined);
    }
  }
});

test("Small checks doubtful literal words against the same clip with full padding", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  const data = wave(Buffer.alloc(640 * 65, 1), 16000);
  const words = (lead, last) => [
    { word: " Type", probability: lead },
    { word: " later", probability: 0.9 },
    { word: " rival", probability: last },
    { word: ".", probability: 0.001 },
  ];
  async function hear(
    tokens,
    again,
    language = "auto",
    first = " Type later rival.",
    en = 0.98,
  ) {
    const clip = {};
    server.spoken = undefined;
    const sizes = [];
    const controller = new AbortController();
    const result = transcribe(
      data,
      async (_, { body }) => {
        sizes.push(body.get("audio_ctx"));
        assert.equal(body.get("language"), "en");
        assert.deepEqual(
          Buffer.from(await body.get("file").arrayBuffer()),
          Buffer.from(data.split(",")[1], "base64"),
        );
        if (sizes.length === 1) {
          assert.equal(body.get("response_format"), "verbose_json");
          assert.equal(
            body.get("no_language_probabilities"),
            language === "en" ? "true" : null,
          );
          return ok({
            text: first,
            segments: [{ words: tokens }],
            language_probabilities: { en },
          });
        }
        assert.equal(sizes.length, 2);
        assert.equal(body.get("response_format"), "json");
        if (again === "cancel") controller.abort();
        return ok({ text: again });
      },
      controller.signal,
      language,
      undefined,
      clip,
    );
    if (again === "cancel") {
      await assert.rejects(result, { name: "AbortError" });
      assert.equal(clip.rememberLanguage, undefined);
      return;
    }
    const text = await result;
    assert.deepEqual(sizes, again === undefined ? ["512"] : ["512", null]);
    if (!text) {
      assert.equal(clip.uncertain, true);
      assert.equal(clip.rememberLanguage, undefined);
      assert.equal(server.spoken, undefined);
    } else assert.equal(clip.uncertain, undefined);
    return text;
  }
  for (const other of [
    "Type late arrival",
    "Type Later rival",
    "Stop",
    "Allow",
    "",
  ]) {
    assert.equal(await hear(words(0.9, 0.22), other), "");
  }
  assert.equal(
    await hear(words(0.08, 0.9), "type later rival", "en"),
    "Type later rival",
  );
  assert.equal(await hear(words(0.9, 0.22), "Type late arrival", "en"), "");
  assert.equal(await hear(words(0.1, 0.3)), "Type later rival");
  assert.equal(
    await hear(words(0.1, 0.01), undefined, "auto", undefined, 0.3),
    "",
  );
  assert.equal(
    await hear(
      [{ word: " Stop", probability: 0.01 }],
      undefined,
      "auto",
      "Stop",
    ),
    "Stop",
  );
  for (const tokens of [
    undefined,
    [],
    words(0.9, null),
    words(0.9, -1),
    words(0.05, 1).slice(0, 2),
  ]) {
    assert.equal(await hear(tokens), "Type later rival");
  }
  await hear(words(0.9, 0.1), "cancel");
});

test("doubtful words split across segments cannot become a different instruction on a failed check", async (t) => {
  const { Speech } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
  });
  usePackagedWhisper(server);
  const calls = [];
  const request = async (_, { body }) => {
    calls.push(body.get("audio_ctx"));
    if (calls.length > 3)
      return ok({ text: "Open Safari", language_probabilities: { en: 0.98 } });
    if (!body.has("audio_ctx")) return { ok: false };
    return ok({
      text: " Type\n later rival.\n",
      language_probabilities: { en: 0.98 },
      segments: [
        { words: [{ word: " Type", probability: 0.98 }] },
        {
          words: [
            { word: " later", probability: 0.9 },
            { word: " rival", probability: 0.08 },
            { word: ".", probability: 0.01 },
          ],
        },
      ],
    });
  };
  const events = [];
  const speech = new Speech(
    () => events.push("interrupt"),
    () => events.push("submit"),
    undefined,
    16000,
  );
  speech.useLocalTranscription(
    (audio, signal, clip) =>
      transcribe(audio, request, signal, "auto", undefined, clip),
    (text) => events.push(text),
  );
  speech.parts = Array.from({ length: 65 }, () => Buffer.alloc(640, 1));
  speech.sound = 65;
  speech.held = true;
  await server.start();
  speech.startPartial();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(events, ["interrupt"]);
  assert.deepEqual(calls, ["512"]);
  speech.quiet = speech.pauseBlocks;
  speech.hear(false);
  const pending = speech.pending;
  await pending.result;
  await assert.rejects(
    speech.transcript("audio", pending.controller.signal, pending),
    /Voice stopped unexpectedly/,
  );
  assert.deepEqual(calls, ["512", "512", null]);
  assert.deepEqual(events, ["interrupt"]);
});

test("Small reads a short request again with full padding, unless Opensky acts on it itself", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  await server.start();
  // What the short window hears, what the full one hears, and what comes out.
  // `sure` is how likely Small found each of the two.
  async function hear(quick, full, options = {}) {
    const { language = "en", clip, blocks = 80, fail } = options;
    const { sure = [0.5, 0.5] } = options;
    const data = wave(Buffer.alloc(640 * blocks, 8), 16000);
    const sizes = [];
    server.spoken = undefined;
    const controller = new AbortController();
    const scored = (text, probability) => ({
      text,
      segments: probability && [{ words: [{ word: text, probability }] }],
    });
    const result = transcribe(
      data,
      async (_, { body }) => {
        sizes.push(body.get("audio_ctx"));
        assert.deepEqual(
          Buffer.from(await body.get("file").arrayBuffer()),
          Buffer.from(data.split(",")[1], "base64"),
        );
        if (sizes.length === 1)
          return ok({
            ...scored(quick, sure[0]),
            language_probabilities: { en: 0.95 },
          });
        // The second reading is English, as usual, with nothing left out.
        assert.equal(sizes.length, 2);
        assert.equal(body.get("language"), "en");
        assert.equal(body.get("response_format"), "verbose_json");
        assert.equal(body.get("no_language_probabilities"), "true");
        assert.equal(body.get("token_timestamps"), "false");
        assert.equal(body.get("no_timestamps"), null);
        assert.match(body.get("prompt"), /Chrome Gmail/);
        if (fail === "cancel") controller.abort();
        if (fail === "server") return { ok: false };
        return ok(scored(full, sure[1]));
      },
      controller.signal,
      language,
      undefined,
      clip,
    );
    if (fail) return { result, sizes };
    return { text: await result, sizes };
  }
  const twice = ["512", null];
  for (const language of ["en", "auto"]) {
    // A command that only the full window hears is taken, however sure.
    assert.deepEqual(
      await hear(" Go to the next time.", " Go to the next tab.", {
        language,
        sure: [0.9, 0.3],
      }),
      { text: "Go to the next tab", sizes: twice },
    );
    // Other words are taken if Small was surer of them.
    assert.deepEqual(
      await hear("Summarize this patch", "Summarize this page.", {
        language,
        sure: [0.6, 0.9],
      }),
      { text: "Summarize this page", sizes: twice },
    );
  }
  // Either reading can be the better one. In doubt the first one stays.
  for (const sure of [[0.9, 0.6], [0.7, 0.7], [0.7], [undefined, 0.7], []])
    assert.deepEqual(
      await hear("Summarize this page", "Summarize this patch", { sure }),
      { text: "Summarize this page", sizes: twice },
    );
  // One second of speech keeps normal decoding in the full window.
  assert.deepEqual(await hear("Open crime", "Open Chrome", { blocks: 45 }), {
    text: "Open Chrome",
    sizes: twice,
  });
  // What Opensky does itself is done as it was first heard, and at once.
  for (const quick of [
    "Stop.",
    "Scroll down.",
    "Open Chrome",
    "Show numbers",
    "Click five",
    "Type hello there",
    "Label first draft",
  ])
    assert.deepEqual(await hear(quick, "Open Safari", { sure: [0.2, 0.9] }), {
      text: quick.replace(".", ""),
      sizes: ["512"],
    });
  // No words stays no words: a second reading of a noise could invent some.
  assert.deepEqual(await hear("[BLANK_AUDIO]", "Open Safari"), {
    text: "",
    sizes: ["512"],
  });
  // A second reading never types, and never takes a request away.
  for (const full of ["Type hello there", "Label hello there", " ", "you"])
    assert.deepEqual(
      await hear("Tie hello there", full, { sure: [0.2, 0.9] }),
      {
        text: "Tie hello there",
        sizes: twice,
      },
    );
  // Words shown while somebody speaks are read once. So is an answer to
  // “Allow?”, which has rules of its own.
  for (const clip of [{ preview: true }, { useFirstReading: () => false }])
    assert.deepEqual(
      await hear("Go to the next time", "Go to the next tab", { clip }),
      { text: "Go to the next time", sizes: ["512"] },
    );
  // Only the short window left words out. Other clips had the full one.
  for (const blocks of [39, 257])
    assert.deepEqual(await hear("Go to the next time", "", { blocks }), {
      text: "Go to the next time",
      sizes: [null],
    });
  // Other languages weren't measured, so they stay as they were.
  assert.deepEqual(await hear("Ve a la pestaña", "", { language: "es" }), {
    text: "Ve a la pestaña",
    sizes: ["512"],
  });
  // The time of the second reading says nothing about previews.
  const clip = {};
  await hear("Go to the next time", "Go to the next tab", { clip });
  assert.equal(typeof clip.extraMs, "number");
  assert.ok(clip.extraMs >= 0);
  const once = {};
  await hear("Scroll down", "", { clip: once });
  assert.equal(once.extraMs, undefined);
  // Stop during the second reading ends the request. A failure there leaves
  // the words as they were first heard.
  const stopped = await hear("Go to the next time", "", { fail: "cancel" });
  await assert.rejects(stopped.result, { name: "AbortError" });
  const failed = await hear("Go to the next time", "", { fail: "server" });
  assert.equal(await failed.result, "Go to the next time");
  assert.deepEqual(failed.sizes, twice);
});

test("words that Small only hears after its plain list are not a request", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  await server.start();
  // What Small writes after the plain list, how likely it found that nobody
  // spoke, and what it writes for the same clip after the punctuated list.
  async function hear(plain, silent, punctuated, options = {}) {
    const { language = "en", clip, blocks = 80, fail, full = plain } = options;
    const data = wave(Buffer.alloc(640 * blocks, 8), 16000);
    const asked = [];
    let names;
    server.spoken = undefined;
    const controller = new AbortController();
    const result = transcribe(
      data,
      async (_, { body }) => {
        const prompt = body.get("prompt");
        const check = asked.length > 0 && prompt.includes(",");
        const size = body.get("audio_ctx") ?? "full";
        asked.push((check ? "check " : "read ") + size);
        // Whisper's own silence check is off for every reading.
        assert.equal(body.get("no_speech_thold"), "2");
        assert.equal(body.get("language"), "en");
        assert.deepEqual(
          Buffer.from(await body.get("file").arrayBuffer()),
          Buffer.from(data.split(",")[1], "base64"),
        );
        // One second of speech is read without timestamps, both times.
        if (check || asked.length === 1)
          assert.equal(
            body.get("no_timestamps"),
            blocks >= 40 && blocks <= 50 ? "true" : null,
          );
        if (asked.length === 1) {
          names = prompt;
          return ok({
            text: plain,
            segments: [silent]
              .flat()
              .map((odd) => ({ no_speech_prob: odd, words: [] })),
            language_probabilities: { en: 0.95 },
          });
        }
        if (!check) return ok({ text: full });
        // The same names, as a list that Small doesn't carry on from.
        assert.equal(prompt.replace(/[,.]/g, ""), names);
        assert.match(prompt, /^Chrome, Gmail, .*, address bar, clipboard\.$/);
        assert.equal(body.get("response_format"), "json");
        if (fail === "cancel") controller.abort();
        if (fail === "server") return { ok: false };
        return ok({ text: punctuated });
      },
      controller.signal,
      language,
      undefined,
      clip,
    );
    if (fail) return { result, asked };
    return { text: await result, asked };
  }
  const checked = ["read 512", "check 512"];
  for (const language of ["en", "auto"]) {
    // A knock that became a click, and a hum that became a sentence.
    for (const [plain, sound] of [
      ["click", "(thumping)"],
      [" Click on the icon to select the page.", "[MUSIC PLAYING]"],
      ["Google Docs", "*cough*"],
      ["button", " "],
      // The list read back is no speech either.
      [
        "button",
        "Chrome, Gmail, Google Docs, Excel, Slack, GitHub, Figma, Notion, YouTube, Spotify, Opensky, browser, tab, window, folder, desktop, spreadsheet, document, calendar, settings, button, workflow, Command, Shift, Option, Control, keyboard shortcuts, selected text, address bar, clipboard.",
      ],
    ])
      assert.deepEqual(await hear(plain, 0.3, sound, { language }), {
        text: "",
        asked: checked,
      });
    // Nothing remembers a language for it.
    assert.equal(server.spoken, undefined);
    // Somebody who is hard to hear keeps the words as they were first read,
    // and the command is done.
    assert.deepEqual(
      await hear("Go forward", 0.11, "Go for it.", { language }),
      {
        text: "Go forward",
        asked: checked,
      },
    );
  }
  // Other words go on to their second reading as usual.
  assert.deepEqual(
    await hear("Summarize this page", 0.2, "Summer is this page."),
    { text: "Summarize this page", asked: [...checked, "read full"] },
  );
  // Most speech is never in doubt, and is read as before.
  for (const silent of [0.001, 0.049])
    assert.deepEqual(await hear("Scroll down", silent, "(thumping)"), {
      text: "Scroll down",
      asked: ["read 512"],
    });
  assert.equal((await hear("Scroll down", 0.05, "(thumping)")).text, "");
  // Stop is never held back, whatever it sounded like.
  assert.deepEqual(await hear("Stop.", 0.5, "(thumping)"), {
    text: "Stop",
    asked: ["read 512"],
  });
  // One second of speech keeps its way of reading in the check.
  assert.deepEqual(await hear("click", 0.3, "(beep)", { blocks: 45 }), {
    text: "",
    asked: checked,
  });
  // A shorter word had a punctuated list from the start.
  assert.deepEqual(await hear("button", 0.3, "", { blocks: 39 }), {
    text: "button",
    asked: ["read full"],
  });
  // In a long clip, speech in one half minute is enough.
  assert.deepEqual(
    await hear("Send it to Maya", [0.4, 0.01], "", { blocks: 3200 }),
    { text: "Send it to Maya", asked: ["read full"] },
  );
  assert.deepEqual(
    await hear("click", [0.4, 0.3], "(humming)", { blocks: 3200 }),
    { text: "", asked: ["read full", "check full"] },
  );
  // A server that says nothing usable about silence is taken at its word.
  for (const silent of [undefined, null, "0.9", -1, 1.5, NaN, []])
    assert.deepEqual(await hear("click", silent, "(thumping)"), {
      text: "click",
      asked: ["read 512"],
    });
  // Words shown while somebody speaks are never in doubt, and cost no check.
  const preview = { preview: true };
  assert.deepEqual(await hear("click", 0.3, "click", { clip: preview }), {
    text: "",
    asked: ["read 512"],
  });
  assert.equal(preview.uncertain, undefined);
  // An answer to “Allow?” keeps its own rules.
  const answer = { useFirstReading: () => false };
  assert.deepEqual(await hear("allow", 0.3, "(thumping)", { clip: answer }), {
    text: "allow",
    asked: ["read 512"],
  });
  // The time of the check says nothing about this computer.
  const clip = {};
  await hear("Go forward", 0.2, "Go forward.", { clip });
  assert.equal(typeof clip.extraMs, "number");
  const sure = {};
  await hear("Go forward", 0.01, "", { clip: sure });
  assert.equal(sure.extraMs, undefined);
  // Without an answer nobody knows, and that is a failure like any other.
  const stopped = await hear("click", 0.3, "", { fail: "cancel" });
  await assert.rejects(stopped.result, { name: "AbortError" });
  const failed = await hear("click", 0.3, "", { fail: "server" });
  await assert.rejects(failed.result, /Voice stopped unexpectedly/);
  assert.deepEqual(failed.asked, checked);
});

test("Small looks again for the pause before a “stop” at the end", async (t) => {
  const { wave } = require("../app/speech");
  const { spokenStop } = require("../app/languages");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  expectLanguages(["en"]);
  await server.start();
  const data = wave(Buffer.alloc(640 * 80, 8), 16000);
  // What it writes after the plain list, and then after the one with commas.
  async function hear(plain, commas, { small = true, clip, fail } = {}) {
    let checks = 0;
    usePackagedWhisper(small ? server : null);
    const controller = new AbortController();
    const text = await transcribe(
      data,
      async (_, { body }) => {
        if (!small || !body.get("prompt").includes(","))
          return ok({ text: plain });
        checks++;
        if (fail === "cancel") controller.abort();
        return fail ? { ok: false } : ok({ text: commas });
      },
      controller.signal,
      "en",
      undefined,
      clip,
    );
    return [text, checks];
  }
  const taken = await hear("fill that in stop", "Fill that in, stop.");
  assert.deepEqual(taken, ["Fill that in, stop", 1]);
  assert(spokenStop(taken[0]));
  assert.deepEqual(
    await hear("open the calendar nevermind", "Open the calendar. Never mind."),
    ["Open the calendar. Never mind", 1],
  );
  for (const [plain, punctuated] of [
    ["open the calendar stop listening", "Open the calendar. Stop listening"],
    ["send the email forget it", "Send the email. Forget it"],
    ["close the window stop please", "Close the window, stop please"],
  ]) {
    const [text, checks] = await hear(plain, punctuated);
    assert.equal(checks, 1, plain);
    assert.equal(text, punctuated);
    assert(spokenStop(text));
  }
  // Any other words stay as they were heard first.
  for (const [plain, commas] of [
    ["go to the bus stop", "Go to the bus stop."],
    ["find the last stop", "Find the last step."],
    ["when it's done stop", "When it's done, stop."],
    ["when it's done stop listening", "When it's done, stop listening."],
    ["play the song forget it", "Play the song Forget It."],
  ])
    assert.deepEqual(await hear(plain, commas), [plain, 1]);
  // Nothing else costs a look.
  for (const plain of ["Click stop", "type go to the bus stop", "Stop"])
    assert.deepEqual(await hear(plain, "Click, stop"), [plain, 0]);
  const preview = { clip: { preview: true } };
  assert.equal((await hear("fill that in stop", "", preview))[1], 0);
  const answer = { clip: { useFirstReading: () => false } };
  assert.equal((await hear("allow it to stop", "", answer))[1], 0);
  assert.deepEqual(await hear("fill that in stop", "", { small: false }), [
    "fill that in stop",
    0,
  ]);
  // If it fails, the first words count. If somebody ends it, nothing does.
  assert.deepEqual(await hear("fill that in stop", "", { fail: "server" }), [
    "fill that in stop",
    1,
  ]);
  await assert.rejects(hear("fill that in stop", "", { fail: "cancel" }), {
    name: "AbortError",
  });
});

test("the answer to a question is read once, with its own hint and in its language", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  await server.start();
  const hear = async (heard, hint, language) => {
    const asked = [];
    const text = await transcribe(
      wave(Buffer.alloc(640 * 100, 1), 16000),
      async (_, { body }) => {
        asked.push([body.get("language"), body.get("prompt")]);
        return { ok: true, json: async () => ({ text: heard }) };
      },
      new AbortController().signal,
      language,
      undefined,
      { hint },
    );
    return { text, asked };
  };
  const english = "Allow 21. Allow 35.";
  assert.deepEqual(await hear("Allow 47.", english, "en"), {
    text: "Allow 47",
    asked: [["en", english]],
  });
  const chinese = "允许21。允许35。";
  assert.deepEqual(await hear("允许47", chinese, "zh-Hans"), {
    text: "允许47",
    asked: [["zh", chinese]],
  });
  // The hint coming back as a whole is no answer.
  assert.equal((await hear(english, english, "en")).text, "");
});

test("a sound that English has no words for is not a request in another language", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  await server.start();
  // What Small writes in English and how likely it found that nobody spoke,
  // the language it names for the clip, and what it writes in that one.
  // `check` is the English reading after the punctuated list.
  async function hear(english, silent, [to, other], options = {}) {
    const { clip, blocks = 80, check = "", share = 0.4, spoken } = options;
    // English counts three times, so another language needs more than that.
    const { en = 0.1 } = options;
    const data = wave(Buffer.alloc(640 * blocks, 8), 16000);
    const asked = [];
    server.spoken = spoken;
    const text = await transcribe(
      data,
      async (_, { body }) => {
        const language = body.get("language");
        const size = body.get("audio_ctx") ?? "full";
        const first = !asked.length;
        const again =
          language === "en" && !first && !body.get("prompt").includes(",");
        asked.push(
          (language !== "en" || first ? language : again ? "again" : "check") +
            " " +
            size,
        );
        if (first)
          return ok({
            text: spoken ? other : english,
            segments: [{ no_speech_prob: silent, words: [] }],
            language_probabilities: { en, [to]: share },
          });
        return ok({
          text: language !== "en" ? other : again ? english : check,
        });
      },
      new AbortController().signal,
      "auto",
      undefined,
      clip,
    );
    return { text, asked, spoken: server.spoken };
  }
  const nothing = { text: "", spoken: undefined };
  // An alert sound, and a tap running. English has a label for each. Small
  // names Korean or Norwegian all the same, and has words in it.
  assert.deepEqual(
    await hear("[MUSIC PLAYING]", 0.89, ["ko", "-네."], { blocks: 30 }),
    { ...nothing, asked: ["en full", "ko full"] },
  );
  assert.deepEqual(await hear("(wind blowing)", 0.047, ["nn", "functioning"]), {
    ...nothing,
    asked: ["en 512", "nn 512"],
  });
  assert.deepEqual(await hear(" ", 0.9, ["ja", "チョコレート。"]), {
    ...nothing,
    asked: ["en 512", "ja 512"],
  });
  // Words that only the plain list put there count as none.
  const invented = "click on the icon to select the page";
  assert.deepEqual(
    await hear(invented, 0.13, ["nn", "ʕ ʕ ʕ ʕ ʕ"], {
      check: "(water running)",
    }),
    { ...nothing, asked: ["en 512", "nn 512", "check 512"] },
  );
  // Somebody who speaks another language has English words of some kind,
  // and is heard as before. In doubt that takes one more reading.
  const russian = ["ru", "Открой браузер"];
  assert.deepEqual(await hear("Scroll to your.", 0.01, russian), {
    text: "Открой браузер",
    asked: ["en 512", "ru 512"],
    spoken: "ru",
  });
  assert.deepEqual(
    await hear("Scroll to your.", 0.058, russian, { check: "Scroll to you." }),
    {
      text: "Открой браузер",
      asked: ["en 512", "ru 512", "check 512"],
      spoken: "ru",
    },
  );
  // A clear other language gets its full padding, and the check stays in the
  // window of the reading it is about.
  assert.deepEqual(
    await hear("Scroll to your.", 0.058, russian, { check: "So.", share: 0.9 }),
    {
      text: "Открой браузер",
      asked: ["en 512", "ru full", "check 512"],
      spoken: "ru",
    },
  );
  // Stop in any language is never held back, with English words or without.
  assert.deepEqual(
    await hear("[END PLAYBACK]", 0.19, ["pt", "Para."], { blocks: 30 }),
    { text: "Para", asked: ["en full", "pt full"], spoken: "pt" },
  );
  // The test sound has no voice in it. In Arabic and four other languages
  // such a clip is heard once more, without the list.
  assert.deepEqual(
    await hear("the walk", 0.3, ["ar", "توقف"], { check: "(thumping)" }),
    { text: "توقف", asked: ["en 512", "ar 512", "ar 512"], spoken: "ar" },
  );
  // English words that stay are checked once, not once for each rule.
  assert.deepEqual(
    await hear("Skip this track", 0.2, ["ms", "Teruskan eskip"], {
      check: "Skip this track.",
      en: 0.2,
      share: 0.7,
    }),
    {
      text: "Skip this track",
      asked: ["en 512", "ms full", "check 512", "again full"],
      spoken: "en",
    },
  );
  // Words shown while somebody speaks cost no check, and none are in doubt.
  const preview = { preview: true };
  assert.deepEqual(
    await hear(invented, 0.13, ["nn", "ʕ ʕ ʕ ʕ ʕ"], { clip: preview }),
    { ...nothing, asked: ["en 512", "nn 512"] },
  );
  assert.equal(preview.uncertain, undefined);
  assert.deepEqual(
    await hear("(sigh)", 0.2, ["ko", "아..."], { clip: { preview: true } }),
    { ...nothing, asked: ["en 512", "ko 512"] },
  );
  // An answer to “Allow?” keeps its own rules: both readings have to agree.
  const answer = { useFirstReading: () => false };
  const allowed = await hear("[MUSIC PLAYING]", 0.89, ["ko", "허용"], {
    clip: answer,
    blocks: 30,
  });
  assert.deepEqual(allowed.asked, ["en full", "ko full", "ko full"]);
  assert.equal(allowed.text, "허용");
  // The time of the check says nothing about this computer.
  const clip = {};
  await hear("Scroll to your.", 0.058, russian, { check: "So.", clip });
  assert.equal(typeof clip.extraMs, "number");
  // After a request in Korean the next clip is read in Korean first, as it
  // was. There is no English reading to go by.
  assert.deepEqual(
    await hear("", 0.9, ["ko", "브라우저 열어 줘"], { spoken: "ko" }),
    { text: "브라우저 열어 줘", asked: ["ko 512", "ko 512"], spoken: "ko" },
  );
  // Base, as on Windows, writes a label for speech in another language too.
  // There a sound is a label that comes with near certainty of silence.
  server.close();
  const { server: base } = fixture();
  t.after(() => base.close());
  usePackagedWhisper(base);
  await base.start();
  async function onBase(english, silent, [to, other], clip) {
    const asked = [];
    base.spoken = undefined;
    const text = await transcribe(
      wave(Buffer.alloc(640 * 80, 8), 16000),
      async (_, { body }) => {
        const language = body.get("language");
        asked.push(language);
        return ok({
          text: language === "en" ? english : other,
          segments: [silent].flat().map((odd) => ({ no_speech_prob: odd })),
          language_probabilities: { en: 0.1, [to]: 0.4 },
        });
      },
      new AbortController().signal,
      "auto",
      undefined,
      clip,
    );
    return { text, asked, spoken: base.spoken };
  }
  for (const [label, silent] of [
    ["[BELL RINGING]", 0.9],
    ["[MUSIC]", 0.97],
    [" ", 0.93],
  ])
    assert.deepEqual(await onBase(label, silent, ["ko", "-감사합니다."]), {
      ...nothing,
      asked: ["en", "ko"],
    });
  // Somebody speaking Korean, whatever Base called it in English. The test
  // sound has no voice in it, so Korean is heard once more.
  const korean = ["ko", "창 닫아 줘"];
  for (const [label, silent] of [
    ["[Speaking in Spanish]", 0.845],
    ["[Music]", 0.899],
    ["Thank you.", 0.6],
    // A server that says nothing usable about silence is taken at its word.
    ["[Music]", undefined],
    ["[Music]", "0.95"],
    ["[Music]", 1.5],
    // In a long clip, speech in one half minute is enough.
    ["[Music]", [0.95, 0.2]],
    // English words of any kind are no label.
    ["Chang that I do", 0.95],
  ])
    assert.deepEqual(await onBase(label, silent, korean), {
      text: "창 닫아 줘",
      asked: ["en", "ko", "ko"],
      spoken: "ko",
    });
  // Stop is never held back, and an answer to “Allow?” keeps its own rules.
  assert.equal((await onBase("[MUSIC]", 0.97, ["ko", "중지"])).text, "중지");
  assert.equal(
    (await onBase("[MUSIC]", 0.97, ["ko", "허용"], answer)).text,
    "허용",
  );
});

test("only Small with its plain list is asked how likely silence was", async (t) => {
  const { wave } = require("../app/speech");
  t.after(() => {
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  expectLanguages(["en"]);
  const data = wave(Buffer.alloc(640 * 80, 8), 16000);
  async function formats(server, language) {
    usePackagedWhisper(server);
    const seen = [];
    const text = await transcribe(
      data,
      async (url, { body }) => {
        if (url.endsWith("/health")) return ok({ status: "ok" });
        seen.push([body.get("response_format"), body.get("no_speech_thold")]);
        return ok({
          text: "click",
          segments: [{ no_speech_prob: 0.9 }],
          language_probabilities: { en: 0.9, es: 0.9 },
        });
      },
      new AbortController().signal,
      language,
    );
    assert.equal(text, "click");
    return seen;
  }
  // Base has the punctuated list, which no sound carries on from.
  const { server: base } = fixture();
  t.after(() => base.close());
  assert.deepEqual(await formats(base, "en"), [["json", "2"]]);
  // Small in another language has no list of names.
  const { server: small } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => small.close());
  assert.deepEqual(await formats(small, "es"), [["json", "2"]]);
  // Somebody's own server is asked as before.
  assert.deepEqual(await formats(null, "en"), [["json", null]]);
});

test("a second reading that takes too long is dropped, and the server stops working on it", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  // The time limit alone doesn't keep Node 22 running until it's reached.
  const running = setInterval(() => {}, 1000);
  t.after(() => {
    clearInterval(running);
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  await server.start();
  const data = wave(Buffer.alloc(640 * 80, 8), 16000);
  for (const [language, odds, readings, expected] of [
    ["en", { en: 0.9 }, 2, "Go to the next time"],
    // Nor does the question which language it was wait for an answer.
    ["auto", { ms: 0.7, en: 0.1 }, 3, "Pergi ke masa"],
  ]) {
    const signals = [];
    server.spoken = undefined;
    server.inferenceMs = 60;
    const clip = {};
    const started = performance.now();
    const text = await transcribe(
      data,
      async (_, { body, signal }) => {
        signals.push(signal);
        if (signals.length < readings)
          return ok({
            text: body.get("language") === "en" ? expected : "Pergi ke masa",
            language_probabilities: odds,
          });
        // Like fetch: it ends when the request is cancelled.
        return new Promise((resolve, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        );
      },
      new AbortController().signal,
      language,
      undefined,
      clip,
    );
    const waited = performance.now() - started;
    assert.equal(text, expected);
    assert.equal(signals.length, readings);
    // Cancelling the request is what makes the server stop.
    assert.equal(signals.at(-1).aborted, true);
    assert.ok(waited >= 290 && waited < 600, String(waited));
    assert.ok(clip.extraMs >= 290 && clip.extraMs < 600);
    // It was this clip, not this computer.
    assert.ok(server.inferenceMs < 300);
  }
});

test("a computer too slow for previews reads a short request once", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  await server.start();
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const data = wave(Buffer.alloc(640 * 80, 8), 16000);
  for (const [ms, sizes, estimate, language, odds] of [
    // 100 ms for a third of the window: the full one fits before a preview.
    [100, ["512", null], 293, "en"],
    [103, ["512"], 302, "en"],
    // Nor does it ask a third time which language this was.
    [100, ["512", null, null], 293, "auto", { ms: 0.7, en: 0.1 }],
    [103, ["512", null], 302, "auto", { ms: 0.7, en: 0.1 }],
  ]) {
    const seen = [];
    server.spoken = undefined;
    const clip = {};
    await transcribe(
      data,
      async (_, { body }) => {
        seen.push(body.get("audio_ctx"));
        // Only the first reading is as slow as this computer.
        now += seen.length === 1 ? ms : 1000;
        return ok({
          text: body.get("language") === "en" ? "Skip this track" : "Teruskan",
          language_probabilities: seen.length === 1 ? odds : { en: 0.9 },
        });
      },
      new AbortController().signal,
      language,
      undefined,
      clip,
    );
    assert.deepEqual(seen, sizes);
    if (language === "en") {
      // The estimate for the next clip comes from the first reading alone.
      assert.equal(Math.round(server.inferenceMs), estimate);
      assert.equal(clip.extraMs, sizes.length > 1 ? 1000 : undefined);
    }
  }
});

test("Automatic leaves English on Small only for a command or a clear other language", async (t) => {
  const { wave } = require("../app/speech");
  const { server } = fixture({ platform: "darwin", arch: "arm64" });
  t.after(() => {
    server.close();
    usePackagedWhisper(null);
    expectLanguages([]);
  });
  usePackagedWhisper(server);
  await server.start();
  const data = wave(Buffer.alloc(640 * 80, 8), 16000);
  // `odds` is what the short window says about the language, `whole` what
  // the full one says. Each reading is listed as language, window, figures.
  async function hear(odds, texts, options = {}) {
    const { whole, clip, languages = ["en-US"], language = "auto" } = options;
    expectLanguages(languages);
    server.spoken = undefined;
    const readings = [];
    const text = await transcribe(
      data,
      async (_, { body }) => {
        const spoken = body.get("language");
        const size = body.get("audio_ctx");
        const figures =
          body.get("response_format") === "verbose_json" &&
          !body.has("no_language_probabilities");
        readings.push([spoken, size, figures].join(" "));
        const full = spoken === "en" && size === null;
        const words = (full ? texts.whole : undefined) ?? texts[spoken] ?? "?";
        return ok({
          text: words,
          // Small is surer of what the full window heard.
          segments: [
            { words: [{ word: words, probability: full ? 0.9 : 0.6 }] },
          ],
          ...(figures ? { language_probabilities: full ? whole : odds } : {}),
        });
      },
      new AbortController().signal,
      language,
      undefined,
      clip,
    );
    return { text, readings, spoken: server.spoken };
  }
  const malay = { en: "Open Chrome", ms: "Buka krom" };
  const track = {
    en: "Skip this truck",
    ms: "Teruskan eskip",
    whole: "Skip this track",
  };
  // English counts three times as much as another language, and then it
  // isn't read in another one at all.
  assert.deepEqual(await hear({ ms: 0.5, en: 0.3 }, malay), {
    text: "Open Chrome",
    readings: ["en 512 true"],
    spoken: "en",
  });
  // An accent or a noise makes the small model name another language for
  // English words. A fifth of the vote for English is enough to stay.
  assert.deepEqual(await hear({ ms: 0.7, en: 0.2 }, malay), {
    text: "Open Chrome",
    readings: ["en 512 true", "ms  false"],
    spoken: "en",
  });
  // What isn't a command gets the full window, like any English request.
  assert.deepEqual(await hear({ ms: 0.7, en: 0.2 }, track), {
    text: "Skip this track",
    readings: ["en 512 true", "ms  false", "en  false"],
    spoken: "en",
  });
  // With less than that, the full window has the say. It hears the language
  // in everything that was said, and returns the English words with it.
  assert.deepEqual(
    await hear({ ms: 0.7, en: 0.1 }, track, { whole: { en: 0.6, ms: 0.3 } }),
    {
      text: "Skip this track",
      readings: ["en 512 true", "ms  false", "en  true"],
      spoken: "en",
    },
  );
  // Another language stays what it is when the full window hears it too.
  const hindi = { en: "Mujhe kal ka", hi: "मुझे कल का मौसम बताओ", whole: "Much" };
  assert.deepEqual(
    await hear({ hi: 0.9, en: 0.05 }, hindi, { whole: { hi: 0.8, en: 0.1 } }),
    {
      text: hindi.hi,
      // The test sound has no voice in it, so Hindi is heard twice.
      readings: ["en 512 true", "hi  false", "en  true", "hi  false"],
      spoken: "hi",
    },
  );
  // A command or Stop in another language is taken at once.
  const spanish = { en: "This plaza the", es: "Desplázate hacia abajo" };
  for (const [texts, to, word] of [
    [spanish, "es", spanish.es],
    [{ en: "Bear and tea", ms: "Berhenti." }, "ms", "Berhenti"],
  ])
    assert.deepEqual(await hear({ [to]: 0.5, en: 0.1 }, texts), {
      text: word,
      readings: ["en 512 true", to + " 512 false"],
      spoken: to,
    });
  // So is a language this computer is set to.
  assert.deepEqual(
    await hear({ ms: 0.5, en: 0.3 }, malay, { languages: ["en-US", "ms-MY"] }),
    {
      text: "Buka krom",
      readings: ["en 512 true", "ms 512 false"],
      spoken: "ms",
    },
  );
  // No English words, no English: Stop is taken in the language it came in.
  // Other words without English ones are a sound, which has its own test.
  assert.deepEqual(
    await hear({ ms: 0.5, en: 0.1 }, { en: "[BLANK_AUDIO]", ms: "Berhenti." }),
    {
      text: "Berhenti",
      readings: ["en 512 true", "ms 512 false"],
      spoken: "ms",
    },
  );
  // A preview doesn't wait for the full window.
  const preview = await hear({ ms: 0.7, en: 0.1 }, track, {
    whole: { en: 0.6 },
    clip: { preview: true },
  });
  assert.equal(preview.text, "Teruskan eskip");
  assert.deepEqual(preview.readings, ["en 512 true", "ms  false"]);
  // An answer to “Allow?” keeps both readings, as before.
  let first;
  const answer = await hear(
    { ms: 0.5, en: 0.1 },
    { en: "Allow", ms: "Alau" },
    {
      clip: { useFirstReading: (text) => ((first = text), false) },
    },
  );
  assert.equal(first, "Allow");
  assert.equal(answer.text, "Alau");
  assert.deepEqual(answer.readings, ["en 512 true", "ms 512 false"]);
  // Staying in English never turns doubtful words into typing.
  const clip = {};
  const typed = await hear(
    { ms: 0.7, en: 0.2 },
    { en: "Type hello there", ms: "Taip helo" },
    { clip },
  );
  assert.equal(typed.text, "");
  assert.equal(clip.uncertain, true);
  assert.equal(clip.rememberLanguage, undefined);
  assert.deepEqual(typed.readings, ["en 512 true", "ms  false"]);
});

test("a Windows speech crash during Arabic recognition changes the next start, without replaying audio", async (t) => {
  for (const after of [false, true]) {
    const { server, launched } = fixture();
    t.after(() => {
      server.close();
      usePackagedWhisper(null);
    });
    usePackagedWhisper(server);
    let calls = 0;
    const say = () =>
      transcribe(
        wav,
        async (url, { body }) => {
          calls++;
          assert.equal(body.get("language"), "ar");
          if (launched.length === 1) {
            const fail = () => launched[0].emit("exit", 0xc0000005);
            if (after) setImmediate(fail);
            else fail();
            throw TypeError("fetch failed");
          }
          return ok({ text: "افتح التقويم" });
        },
        new AbortController().signal,
        "ar",
      );
    await assert.rejects(say(), /Voice stopped unexpectedly/);
    await new Promise(setImmediate);
    assert.equal(calls, 1);
    assert.equal(launched.length, 1);
    assert.equal(await say(), "افتح التقويم");
    assert.equal(launched[1].program, "whisper-server-compat.exe");
    assert.equal(calls, 2);
  }
});

test("two native Windows crashes in warm-up try the bundled compatible speech program", async (t) => {
  const { server, launched } = fixture({
    request: async (url) => {
      const child = launched.at(-1);
      if (
        child.program === "whisper-server.exe" &&
        url.endsWith("/inference")
      ) {
        child.emit("exit", 0xc0000005);
        throw TypeError("fetch failed");
      }
      return healthy(url);
    },
  });
  t.after(() => server.close());
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    ["whisper-server.exe", "whisper-server.exe", "whisper-server-compat.exe"],
  );
});

test("an ordinary exit followed by one native crash still gives the usual server a second try", async (t) => {
  const { server, launched } = fixture({
    request: async (url) => {
      const child = launched.at(-1);
      if (launched.length < 3 && url.endsWith("/inference")) {
        child.emit("exit", launched.length === 1 ? 1 : 0xc0000005);
        throw TypeError("fetch failed");
      }
      return healthy(url);
    },
  });
  t.after(() => server.close());
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    Array(3).fill("whisper-server.exe"),
  );
});
