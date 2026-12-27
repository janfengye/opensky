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
          throw stop.signal.reason;
        },
        stop.signal,
        "en",
      ),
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
