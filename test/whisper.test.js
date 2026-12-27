const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { WhisperServer, files, programs } = require("../app/whisper");
const { ModelServer } = require("../app/on-device");
const LocalVision = require("../app/local-vision");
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
      kill() {
        child.killed = true;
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

test("a timeout changes only the next request on the same server and never resends audio", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { wave } = require("../app/speech");
  const data = wave(Buffer.alloc(64000, 8), 16000);
  const { server } = fixture();
  t.after(() => server.close());
  usePackagedWhisper(server);
  const sizes = [];
  for (const failure of ["AbortError", "TimeoutError"]) {
    await assert.rejects(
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
  }
  const read = async (_, { body }) => {
    sizes.push(body.get("audio_ctx"));
    return ok({ text: "Stop." });
  };
  await transcribe(data, read, new AbortController().signal, "en");
  const other = fixture().server;
  t.after(() => other.close());
  usePackagedWhisper(other);
  await transcribe(data, read, new AbortController().signal, "en");
  assert.deepEqual(sizes, [null, null, "1024", null]);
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
  const texts = { es: "Abre Chrome", pl: "A w rekrym", en: "Scroll down" };
  for (const [languages, odds, expected] of [
    // “Abre Chrome” sounds Polish to the small speech model.
    [["es-ES", "en-GB"], { pl: 0.41, es: 0.2, en: 0.05 }, "es"],
    // Without Spanish on this computer, nothing speaks for it.
    [["en-US"], { pl: 0.41, es: 0.2, en: 0.05 }, "pl"],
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
