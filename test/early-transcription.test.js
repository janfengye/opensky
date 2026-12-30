const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setImmediate: tick } = require("node:timers/promises");
const { endpoint, usePackagedWhisper } = require("../app/local-services");
const { isLoud, Speech } = require("../app/speech");
const LocalVision = require("../app/local-vision");
const { Vercel, CustomGateway } = require("../app/vercel");
const { OpenRouter } = require("../app/openrouter");
const { DeepSeek } = require("../app/deepseek");
const { complete } = require("../app/complete");
const { LocalCommands } = require("../app/commands");

function setup(Client, recognize, partial, initialBlocks = 10) {
  const actions = [],
    signals = [],
    errors = [];
  const client = new Client(
    null,
    {
      baseUrl: "https://gateway.example.com/v1",
      partial,
      arm() {},
      cancel() {},
      status() {},
      done() {},
      error: (message) => errors.push(message),
      frame: assert.fail,
      act: async (steps, local) => {
        assert.equal(local, true);
        actions.push(...steps);
      },
    },
    async (url, options) => {
      signals.push(options.signal);
      assert.equal(url, endpoint("whisper") + "/inference");
      const text = await recognize(signals.length, options.body);
      return Response.json({ text });
    },
  );
  const input = (n, loud = false) => {
    const frame = Buffer.alloc(client.rate / 25, loud ? 20 : 0);
    for (let i = 0; i < n; i++) client.audio(frame);
  };
  input(initialBlocks, true);
  return { client, input, actions, signals, errors };
}

test("short impacts leave a pending local command alone, but speech interrupts it", async () => {
  const late = Promise.withResolvers();
  const { client, input, signals, actions } = setup(
    LocalVision,
    () => late.promise,
  );
  input(60);
  await tick();
  assert.equal(signals.length, 1);
  // A loud one-millisecond peak in each 20 ms block used to be enough
  // to start a new turn even though the rest of each block is quiet.
  const impact = Buffer.alloc(640);
  for (let i = 0; i < 16; i++)
    impact.writeInt16LE(i % 2 ? 30000 : -30000, 2 * i);
  // The timing benchmarks still measure every loud block in a clip.
  assert.equal([impact, impact].findLastIndex(isLoud), 1);
  for (let i = 0; i < 8; i++) client.audio(impact);
  assert.equal(signals[0].aborted, false);
  // The synthetic “Stop listening” fixture has four consecutive blocks
  // of speech by 100 ms. It must still interrupt before transcription.
  const stop = readFileSync(join(__dirname, "fixtures", "stop-listening.pcm"));
  for (let i = 0; i < 5; i++)
    client.audio(stop.subarray(i * 640, (i + 1) * 640));
  assert.equal(signals[0].aborted, true);
  late.resolve("Scroll down.");
  await tick();
  assert.deepEqual(actions, []);
  client.close();
});

test("a preview that misses a pause does not queue more previews ahead of the command", async () => {
  const late = Promise.withResolvers();
  const previews = [];
  const { client, input, signals, actions } = setup(
    LocalVision,
    (n) => (n === 1 ? late.promise : "Scroll down."),
    (text) => previews.push(text),
  );
  input(10, true);
  input(2);
  input(20, true);
  input(2);
  input(20, true);
  assert.equal(signals.length, 1);
  assert(signals[0].aborted);
  input(13);
  late.resolve("Scroll up.");
  await tick();
  assert.equal(signals.length, 2);
  assert.deepEqual(previews, ["Scroll down"]);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
  client.close();
});

for (const Client of [LocalVision, Vercel, CustomGateway]) {
  for (const preview of [true, false]) {
    const discarded = preview ? "a preview" : "an abandoned early guess";
    test(Client.name + " ignores the language of " + discarded, async (t) => {
      usePackagedWhisper({ start: async () => endpoint("whisper") });
      t.after(() => usePackagedWhisper(null));
      const { client, input, actions, errors } = setup(
        Client,
        assert.fail,
        () => {},
      );
      t.after(() => client.close());
      const passes = [];
      let spoken = "es";
      client.request = async (_, { body }) => {
        const language = body.get("language");
        passes.push(language);
        return Response.json({
          text: language === "es" ? "Baja la página" : "Scroll down",
          language_probabilities: { [spoken]: 1 },
        });
      };
      if (preview) input(9, true);
      else input(6);
      await tick();
      assert.deepEqual(passes.splice(0), ["en", "es"]);
      assert.deepEqual(actions, []);

      // The speaker continues. The full sentence needs just one English read.
      spoken = "en";
      input(3, true);
      input(13);
      await tick();
      assert.deepEqual(passes.splice(0), ["en"]);
      assert.equal(actions.length, 1);

      // An accepted change of language does carry over to the next command.
      spoken = "es";
      for (const expected of [["en", "es"], ["es"]]) {
        input(10, true);
        input(13);
        await tick();
        assert.deepEqual(passes.splice(0), expected);
      }
      assert.equal(actions.length, 3);
      assert.deepEqual(errors, []);
    });
  }

  test(
    Client.name +
      " explains an empty Whisper result and accepts the next command",
    async () => {
      const replies = [],
        previews = [];
      const transcripts = ["open docs", "[BLANK_AUDIO]", "   ", "Scroll down."];
      const { client, input, actions, signals, errors } = setup(
        Client,
        (n) => transcripts[n - 1],
        (text) => previews.push(text),
      );
      client.done = (text) => replies.push(text);
      // Speak long enough to show a preview before the pause.
      input(12, true);
      await tick();
      assert.deepEqual(previews, ["open docs"]);
      input(12);
      await tick();
      assert.deepEqual(replies, []);
      input(1);
      await tick();
      assert.equal(signals.length, 3);
      assert.deepEqual(actions, []);
      assert.deepEqual(previews, ["open docs", ""]);
      assert.deepEqual(replies, [
        "Whisper didn’t recognize a command. Try again or type it.",
      ]);

      input(10, true);
      input(13);
      await tick();
      assert.deepEqual(previews, ["open docs", "", "Scroll down"]);
      assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
      assert.deepEqual(errors, []);
    },
  );

  test(
    Client.name + " transcribes locally during the pause and waits to act",
    async () => {
      const { input, signals, actions, errors } = setup(
        Client,
        () => "Scroll down.",
      );
      input(5);
      assert.equal(signals.length, 0);
      input(7);
      await tick();
      assert.equal(signals.length, 1);
      assert.deepEqual(actions, []);
      input(1);
      await tick();
      assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
      assert.equal(signals.length, 1);
      assert.deepEqual(errors, []);
    },
  );

  test(
    Client.name + " reports an early Whisper timeout once without retrying",
    async () => {
      const late = Promise.withResolvers();
      const { client, input, signals, actions, errors } = setup(
        Client,
        () => late.promise,
      );
      const { translate } = require("../app/i18n");
      client.tr = (key, values) => translate("zh-Hans", key, values);
      input(13);
      late.reject(new DOMException("deadline", "TimeoutError"));
      await tick();
      assert.equal(signals.length, 1);
      assert.deepEqual(actions, []);
      assert.deepEqual(errors, [
        "本地 Whisper 超过 30 秒未完成识别。请缩短指令或换用更小的 Whisper 模型。",
      ]);
    },
  );

  test(
    Client.name + " drops the first transcript when speech resumes",
    async () => {
      const { input, signals, actions, errors } = setup(Client, (n) =>
        n === 1 ? "Click." : "Scroll up.",
      );
      input(12);
      await tick();
      input(5, true);
      assert(signals[0].aborted);
      input(13);
      await tick();
      assert.deepEqual(actions, [{ action: "scroll", dy: -600 }]);
      assert.equal(signals.length, 2);
      assert.deepEqual(errors, []);
    },
  );

  test(
    Client.name + " cancels a late transcript before and after the pause",
    async () => {
      for (const quiet of [6, 13]) {
        const late = Promise.withResolvers();
        const { client, input, signals, actions, errors } = setup(
          Client,
          () => late.promise,
        );
        input(quiet);
        client.close();
        late.resolve("Click.");
        await tick();
        assert.equal(signals.length, 1);
        assert(signals[0].aborted);
        assert.deepEqual(actions, []);
        assert.deepEqual(errors, []);
      }
    },
  );
}

for (const Client of [LocalVision, Vercel, CustomGateway]) {
  const words = "Open the sample document budget final";
  test(
    Client.name + " joins a request with a pause for thought in it",
    async () => {
      const { client, input, signals, actions, errors } = setup(Client, (n) =>
        n === 1 ? "Open the sample document" : words,
      );
      const log = [],
        heard = [];
      client.cancel = () => log.push("new request");
      client.status = (text) => log.push(text);
      client.speech.prepare = () => log.push("bar hidden");
      // The built-in workflow hook sees every request before it goes anywhere.
      client.workflow = async (text) => void heard.push(text);
      // 700 ms, like somebody looking for the file name.
      input(35);
      await tick();
      assert.equal(signals.length, 1);
      assert.deepEqual(log, []);
      assert.deepEqual(heard, []);
      input(20, true);
      assert(signals[0].aborted);
      input(59);
      await tick();
      assert.deepEqual(log, []);
      input(1);
      await tick();
      assert.deepEqual(log, ["Transcribing locally…"]);
      assert.deepEqual(heard, [words]);
      assert.deepEqual(actions, []);
      assert.deepEqual(errors, []);
      client.close();
    },
  );

  test(Client.name + " can be stopped during a pause", async () => {
    const { client, input, signals, actions, errors } = setup(
      Client,
      () => "Open the sample",
    );
    input(40);
    await tick();
    client.close();
    input(40);
    await tick();
    assert.equal(signals.length, 1);
    assert.deepEqual(actions, []);
    assert.deepEqual(errors, []);
  });
}

test("a stopped caller never starts or keeps a local transcription", async () => {
  const { Speech } = require("../app/speech");
  const speech = new Speech();
  speech.useLocalTranscription(() => assert.fail("Unexpected transcription"));
  const signal = AbortSignal.abort();
  const controller = new AbortController();
  const result = Promise.resolve("Scroll down");
  for (const pending of [undefined, { controller, result }])
    await assert.rejects(speech.transcript("audio", signal, pending), {
      name: "AbortError",
    });
  assert.equal(controller.signal.aborted, true);
});

test("a command runs as soon as a slow transcript arrives", async () => {
  const late = Promise.withResolvers();
  const { input, signals, actions } = setup(LocalVision, () => late.promise);
  input(20);
  await tick();
  assert.deepEqual(actions, []);
  late.resolve("Scroll down.");
  await tick();
  assert.equal(signals.length, 1);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
});

test("a slow transcript never runs a command while the speaker goes on", async () => {
  const late = Promise.withResolvers();
  const { input, actions } = setup(LocalVision, (n) =>
    n === 1 ? late.promise : "Scroll down to the map",
  );
  input(20);
  input(2, true);
  late.resolve("Scroll down.");
  await tick();
  assert.deepEqual(actions, []);
  input(10, true);
  input(20);
  await tick();
  assert.deepEqual(actions, []);
});

test("a short voice onset at the end of a pause can continue after a quiet block", async () => {
  for (const onset of [1, 2, 3]) {
    const { client, input, signals } = setup(LocalVision, (n) =>
      n === 1 ? "Type the words" : "Type the words sample text",
    );
    const heard = [];
    client.workflow = async (text) => void heard.push(text);
    input(60 - onset);
    await tick();
    input(onset, true);
    input(1);
    await tick();
    assert.deepEqual(heard, []);
    input(10, true);
    input(60);
    await tick();
    assert(signals[0].aborted);
    assert.deepEqual(heard, ["Type the words sample text"]);
    client.close();
  }
});

test("a short noise in the middle of a pause neither ends nor prolongs it", async () => {
  const { client, input, signals } = setup(LocalVision, (n) =>
    n === 1 ? "Scroll" : "Scroll up",
  );
  const heard = [];
  client.workflow = async (text) => void heard.push(text);
  input(30);
  await tick();
  input(2, true);
  input(27);
  await tick();
  assert.deepEqual(heard, []);
  input(1);
  await tick();
  // It may have been a word, so the whole clip counts.
  assert.deepEqual(heard, ["Scroll up"]);
  assert.equal(signals.length, 2);
  client.close();
});

test("only a whole command that can’t go on skips the longer wait", () => {
  const commands = new LocalCommands();
  commands.completed({ action: "scroll", dy: 600 });
  for (const text of [
    "Scroll down",
    "a little more",
    "Open Chrome",
    "New tab",
    "go back",
    "Take a screenshot",
    "Press the left arrow key",
    "Show numbers",
    "向下滚动",
    "打开 Chrome",
  ])
    assert(complete(text, commands, "auto"), text);
  for (const text of [
    "Click",
    "Double click",
    "Click 3",
    "Type hello",
    "Label the",
    "Press a",
    "Press enter",
    "Press delete",
    "Record 10",
    "Open the sample document",
    "Scroll down to the map",
    "What does this",
    "",
  ])
    assert(!complete(text, commands, "auto"), text);
  // Looking at the words doesn't use up the follow-up.
  assert.deepEqual(commands.match("a little more"), {
    action: "scroll",
    dy: 200,
  });
});

test("Spanish scroll transcripts from Whisper stay local only for whole commands", async () => {
  for (const verb of ["desplazate", "desplásate"]) {
    for (const [direction, dy] of [
      ["abajo", 600],
      ["arriba", -600],
    ]) {
      const text = verb + " hacia " + direction;
      for (const language of ["es", "auto"]) {
        const { client, input, signals, actions, errors } = setup(
          DeepSeek,
          () => text + ".",
        );
        client.language = language;
        input(13);
        await tick();
        assert.deepEqual(errors, []);
        assert.equal(signals.length, 1);
        assert.deepEqual(actions, [{ action: "scroll", dy }], text);
        assert.equal(client.shortcuts.peek("No " + text, language), undefined);
        assert.equal(
          client.shortcuts.peek(text + " y haz clic", language),
          undefined,
        );
        assert.equal(client.shortcuts.peek(text, "fr"), undefined);
        client.close();
      }
    }
  }
});

test("a Simplified Whisper transcript stays local with Traditional Chinese selected", async () => {
  const { client, input, actions, errors } = setup(
    CustomGateway,
    () => "向下滚动。",
  );
  client.language = "zh-Hant";
  input(13);
  await tick();
  assert.deepEqual(errors, []);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
});

test("a Chinese Chrome transcript opens locally without a frame or gateway request", async () => {
  const { client, input, signals, actions, errors } = setup(
    CustomGateway,
    () => "打开 Chrome。",
  );
  client.language = "zh-Hant";
  input(13);
  await tick();
  assert.deepEqual(errors, []);
  assert.equal(signals.length, 1);
  assert.deepEqual(actions, [{ action: "open", text: "chrome" }]);
});

test("an early timeout is discarded if the speaker resumes", async () => {
  const { input, signals, actions, errors } = setup(LocalVision, (n) => {
    if (n === 1) throw new DOMException("deadline", "TimeoutError");
    return "Scroll down.";
  });
  input(6);
  await tick();
  assert.deepEqual(errors, []);
  input(5, true);
  input(13);
  await tick();
  assert.equal(signals.length, 2);
  assert.deepEqual(errors, []);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
});

test("a failed early request retries only the completed clip", async () => {
  const { input, signals, actions, errors } = setup(LocalVision, (n) => {
    if (n === 1) throw Error("transient");
    return "Scroll down.";
  });
  input(12);
  await tick();
  assert.equal(signals.length, 1);
  input(1);
  await tick();
  assert.equal(signals.length, 2);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
  assert.deepEqual(errors, []);
});

test("long speech and repeated pauses bound the amount of early local work", async () => {
  for (const long of [true, false]) {
    const { input, signals, actions } = setup(LocalVision, () => "Scroll up.");
    // Real speech has gaps. An unbroken sound is taken for the room.
    if (long)
      for (let word = 0; word < 15; word++) {
        input(9, true);
        input(1);
      }
    for (let pause = 0; pause < 4; pause++) {
      input(8);
      input(4, true);
    }
    await tick();
    assert.equal(signals.length, long ? 0 : 2);
    assert(signals.every((s) => s.aborted));
    assert.deepEqual(actions, []);
    input(13);
    await tick();
    assert.equal(signals.length, long ? 1 : 3);
    assert.deepEqual(actions, [{ action: "scroll", dy: -600 }]);
  }
});

// A pipeline that is already working on an earlier request.
function busySpeech(recognize, working = () => true) {
  const { Speech } = require("../app/speech");
  const events = [];
  const speech = new Speech(
    () => {
      // Clients forget what they were hearing when a request is interrupted.
      speech.reset();
      events.push("start");
    },
    async (audio, pending) => {
      const { signal } = pending.controller;
      const text = await speech
        .transcript(audio, signal, pending)
        .catch((error) => error.message);
      events.push("submit " + text);
    },
    undefined,
    16000,
    working,
  );
  speech.useLocalTranscription(
    recognize,
    (text) => events.push("partial " + text),
    (text) => complete(text, new LocalCommands(), "en"),
  );
  const input = async (n, level = 0) => {
    for (let i = 0; i < n; i++) {
      speech.push(Buffer.alloc(640, level));
      await tick();
    }
  };
  return { speech, events, input };
}

// Somebody talks with short gaps between words, never long enough for a pause.
function talker(local) {
  const clips = [];
  let starts = 0,
    reads = 0;
  const speech = new Speech(
    () => starts++,
    (audio) => clips.push(audio),
    () => {},
    16000,
    () => clips.length > 0,
  );
  if (local)
    speech.useLocalTranscription(async () => {
      reads++;
      return "words";
    });
  const say = async (seconds, loud = true) => {
    for (let i = 0; i < seconds * 50; i++) {
      speech.push(Buffer.alloc(640, loud && i % 32 < 16 ? 20 : 0));
      if (i % 10 === 0) await tick();
    }
    await tick();
  };
  const seconds = () =>
    clips
      .map((audio) => Buffer.from(audio.split(",")[1], "base64").length)
      .map((bytes) => Math.round((bytes - 44) / 32000));
  return {
    say,
    seconds,
    stop: () => speech.reset(),
    starts: () => starts,
    reads: () => reads,
  };
}

for (const local of [true, false]) {
  const who = local ? "this computer" : "the AI";
  test(`40 seconds of speech stay one request when ${who} hears it`, async () => {
    const { say, seconds, starts, reads } = talker(local);
    await say(32);
    const early = reads();
    await say(8);
    assert.deepEqual(seconds(), []);
    // Reading a long clip again in every gap would keep a slow computer busy.
    assert.equal(reads(), early);
    await say(2, false);
    assert.deepEqual(seconds(), [41]);
    assert.equal(starts(), 1);
  });

  test(`speech past the limit never cancels the request when ${who} hears it`, async () => {
    const { say, seconds, starts } = talker(local);
    await say(150);
    assert.deepEqual(seconds(), [120]);
    assert.equal(starts(), 1);
    // After a pause it listens again, so a new instruction still takes over.
    await say(2, false);
    await say(2);
    await say(2, false);
    assert.equal(starts(), 2);
    assert.equal(seconds().length, 2);
  });
}

for (const local of [true, false])
  test(`after Stop, the next words count at once when ${local ? "this computer" : "the AI"} hears them`, async () => {
    const { say, seconds, stop } = talker(local);
    await say(121);
    assert.deepEqual(seconds(), [120]);
    stop();
    await say(3);
    await say(2, false);
    assert.equal(seconds().length, 2);
  });

test("a late first half doesn’t let the rest of a long request cancel it", async () => {
  // Something is under way, and this computer needs a while for the long clip.
  const events = [];
  let answer;
  const speech = new Speech(
    () => {
      events.push("start");
      speech.reset(); // As every connection does when it's interrupted.
    },
    () => events.push("sent"),
    () => {},
    16000,
    () => true,
  );
  speech.useLocalTranscription(
    () => new Promise((resolve) => (answer = () => resolve("words"))),
  );
  const say = async (seconds) => {
    for (let i = 0; i < seconds * 50; i++) {
      speech.push(Buffer.alloc(640, i % 32 < 16 ? 20 : 0));
      if (i % 10 === 0) await tick();
    }
  };
  await say(121);
  assert.deepEqual(events, []);
  answer();
  await tick();
  assert.deepEqual(events, ["start", "sent"]);
  await say(5);
  answer();
  await tick();
  assert.deepEqual(events, ["start", "sent"]);
});

test("a noise never interrupts the work under way", async () => {
  const { speech, events, input } = busySpeech(async () => "");
  for (let noise = 0; noise < 3; noise++) {
    await input(20, 20);
    await input(70);
  }
  assert.deepEqual(events, []);
  assert.equal(speech.unclear, false);
});

test("words interrupt the work under way as soon as they’re recognized", async () => {
  for (const early of [true, false]) {
    let calls = 0;
    const { events, input } = busySpeech(async () =>
      ++calls > 1 || early ? "make it blue instead" : "",
    );
    await input(4, 20);
    assert.deepEqual(events, []);
    await input(8, 20);
    assert.deepEqual(
      events,
      early ? ["start", "partial make it blue instead"] : [],
    );
    await input(20, 20);
    await input(70);
    assert.equal(events[0], "start");
    assert.equal(events.at(-1), "submit make it blue instead");
    assert.equal(events.filter((event) => event === "start").length, 1);
  }
});

test("a stop too short for a preview still interrupts before the pause ends", async () => {
  const { events, input } = busySpeech(async () => "Stop.");
  await input(9, 20);
  await input(5);
  assert.deepEqual(events, []);
  await input(1);
  assert.deepEqual(events, ["start"]);
});

test("loud typing holds up the work only until Whisper finds no words in it", async () => {
  for (const took of [100, 5000]) {
    const answers = [];
    const { speech, events, input } = busySpeech((audio, signal) => {
      const { promise, resolve, reject } = Promise.withResolvers();
      signal.addEventListener("abort", () => reject(signal.reason));
      answers.push(() => resolve(""));
      return promise;
    });
    Object.defineProperty(speech, "took", { get: () => took, set() {} });
    let held = 0;
    // Thirty seconds of keys, with gaps too short to end a clip.
    for (let key = 0; key < 100; key++) {
      await input(7, 20);
      await input(8);
      held += speech.unclear;
      // Every answer takes longer than the time between two keys.
      if (key % 3 === 2) for (const answer of answers.splice(0)) answer();
      await tick();
    }
    assert.ok(held < 6, `${took}: ${held}`);
    assert.deepEqual(events, []);
  }
});

test("“no words” is never about a word that Whisper hasn’t read yet", async () => {
  // A click of the mouse or half of the word, then the rest of “stop”.
  for (const [noise, gap, word] of [
    [4, 6, 20],
    [12, 0, 4],
  ]) {
    const answers = [];
    const { speech, events, input } = busySpeech((audio, signal) => {
      const { promise, resolve, reject } = Promise.withResolvers();
      signal.addEventListener("abort", () => reject(signal.reason));
      answers.push(resolve);
      return promise;
    });
    await input(noise, 20);
    await input(gap);
    assert.equal(answers.length, 1);
    answers.pop()("");
    await tick();
    await input(word, 20);
    assert.equal(speech.unclear, true);
    // The next step waits until the whole word was read, also when that takes
    // longer than the pause after it.
    await input(1);
    assert.equal(speech.unclear, true);
    await input(65);
    assert.equal(speech.unclear, true);
    assert.deepEqual(events, []);
    answers.at(-1)("Stop.");
    await tick();
    assert.deepEqual(events, ["start", "submit Stop."]);
    assert.equal(speech.unclear, false);
  }
});

test("a noise that goes on doesn’t hold up the work forever", async () => {
  const { speech, events, input } = busySpeech(async () => "");
  let held = 0;
  // Thirty seconds of hammering.
  for (let hit = 0; hit < 55; hit++) {
    await input(15, 20);
    held += speech.unclear;
    await input(12);
  }
  assert.ok(held <= 3, String(held));
  assert.deepEqual(events, []);
});

test("a sound that Whisper couldn’t check stops the work and says so", async () => {
  const { speech, events, input } = busySpeech(async () => {
    throw Error("Voice stopped unexpectedly. Try again.");
  });
  await input(20, 20);
  // An answer that never came doesn’t say that there were no words.
  await input(10);
  assert.equal(speech.unclear, true);
  await input(60);
  assert.deepEqual(events, [
    "start",
    "submit Voice stopped unexpectedly. Try again.",
  ]);
  assert.equal(speech.unclear, false);
});

test("words said at the end of the work survive the next noise", async () => {
  for (const second of ["", "and then print it"]) {
    let working = true;
    const answers = [];
    const { speech, events, input } = busySpeech(
      (audio, signal) => {
        const { promise, resolve, reject } = Promise.withResolvers();
        signal.addEventListener("abort", () => reject(signal.reason));
        if (answers.length) resolve(second);
        else answers.push(resolve);
        return promise;
      },
      () => working,
    );
    // No look at the first words before the clip ends.
    speech.onPartial = null;
    await input(20, 20);
    await input(65);
    // The earlier request ends, and a door slams.
    working = false;
    await input(20, 20);
    answers[0]("make it bold");
    await tick();
    await input(65);
    assert.deepEqual(
      events.filter((event) => event !== "start"),
      ["submit make it bold", ...(second ? ["submit " + second] : [])],
    );
  }
});

test("a slow computer decides about each clip after it ends, and Stop drops both", async () => {
  for (const stopped of [false, true]) {
    const answers = [];
    const { speech, events, input } = busySpeech((audio, signal) => {
      const { promise, resolve, reject } = Promise.withResolvers();
      signal.addEventListener("abort", () => reject(signal.reason));
      answers.push({ resolve, signal });
      return promise;
    });
    const waiting = () => answers.filter(({ signal }) => !signal.aborted);
    speech.took = 5000;
    await input(20, 20);
    await input(65);
    assert.equal(waiting().length, 1);
    await input(20, 20);
    await input(65);
    assert.equal(waiting().length, 2);
    const [first, second] = waiting();
    assert.equal(speech.unclear, true);
    if (stopped) speech.reset();
    assert.equal(speech.unclear, !stopped);
    first.resolve("open the second result");
    await tick();
    // The first clip had words. A later noise doesn’t take them away.
    second.resolve("");
    await tick();
    assert.deepEqual(
      events,
      stopped ? [] : ["start", "submit open the second result"],
    );
    assert.equal(speech.unclear, false);
  }
});

// A recognizer can finish clips out of order, even after cancellation.
function delayedSpeech() {
  const readings = [];
  const { speech, events, input } = busySpeech((_, signal) => {
    const { promise, resolve } = Promise.withResolvers();
    readings.push({ signal, resolve });
    return promise;
  });
  speech.onPartial = null;
  async function say(pause = 65) {
    await input(20, 20);
    await input(pause);
    return readings.at(-1);
  }
  return { speech, events, input, say };
}

test("an older command or Stop cannot interrupt newer words that arrived first", async () => {
  // The newer words can be recognized during the pause or after it ends.
  for (const pause of [6, 65]) {
    for (const words of ["Scroll down", "Stop"]) {
      const { speech, events, input, say } = delayedSpeech();
      const first = await say();
      const second = await say(pause);
      second.resolve("Scroll up");
      await tick();
      assert.equal(first.signal.aborted, true);
      assert.equal(second.signal.aborted, false);
      assert.equal(speech.unclear, false);
      await input(60);
      first.resolve(words);
      await tick();
      assert.deepEqual(events, ["start", "submit Scroll up"]);
    }
  }
});

test("only words cancel an earlier clip, and never a later one", async () => {
  for (const words of ["", "Scroll down"]) {
    const { speech, events, say } = delayedSpeech();
    const first = await say();
    const middle = await say();
    const last = await say();
    middle.resolve(words);
    await tick();
    assert.equal(first.signal.aborted, !!words);
    if (!words) assert.deepEqual(events, []);
    first.resolve("Scroll up");
    await tick();
    assert.equal(last.signal.aborted, false);
    assert.equal(speech.unclear, true);
    last.resolve("Stop");
    await tick();
    assert.deepEqual(events, [
      "start",
      "submit " + (words || "Scroll up"),
      "start",
      "submit Stop",
    ]);
    assert.equal(speech.unclear, false);
  }
});

test("a slow computer makes no previews and one early guess", async () => {
  for (const working of [true, false]) {
    let calls = 0;
    const { speech, events, input } = busySpeech(
      async () => {
        calls++;
        return "";
      },
      () => working,
    );
    // Each answer updates the measurement, so keep it slow.
    Object.defineProperty(speech, "took", { get: () => 5000, set() {} });
    // Half a sound says nothing, and the whole one would have to wait for it.
    await input(60, 20);
    assert.equal(calls, 0);
    assert.equal(speech.unclear, working);
    for (let pause = 0; pause < 3; pause++) {
      await input(8);
      await input(6, 20);
    }
    // One look decides if this is speech at all.
    assert.equal(calls, 1);
    assert.equal(speech.unclear, false);
    assert.deepEqual(events, working ? [] : ["start"]);
  }
});

test("a second reading after the words doesn’t count against previews", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const clips = [];
  const { speech, events, input } = busySpeech(
    async (audio, signal, clip) => {
      clips.push(clip);
      // Each clip takes 90 ms to read. Words that wait for the longer pause
      // anyway are read again, which takes 400 ms more.
      now += 90;
      if (!clip.preview) {
        now += 400;
        clip.extraMs = 400;
      }
      return "open the second result";
    },
    () => false,
  );
  await input(20, 20);
  await input(70);
  assert.deepEqual(events, [
    "start",
    "partial open the second result",
    "submit open the second result",
  ]);
  // Only the words shown while somebody speaks are marked as a preview.
  assert.deepEqual(
    clips.map((clip) => !!clip.preview),
    [true, false],
  );
  assert.equal(speech.took, 90);
  assert.equal(speech.quick, true);
  // So the next request still shows its words while they are said.
  await input(20, 20);
  assert.equal(clips.length, 3);
  assert.equal(clips[2].preview, true);
});

test("a cough while nothing is running isn’t a request that went wrong", async () => {
  for (const [length, brief] of [
    [8, true],
    [20, false],
  ]) {
    const { client, input } = setup(LocalVision, () => "");
    client.interrupt();
    const missed = [];
    client.missed = (...args) => missed.push(args);
    input(length, true);
    input(60);
    await tick();
    assert.deepEqual(missed, [[brief]]);
  }
});

test("a steady noise becomes the room, and a request in it still ends", async () => {
  const { Speech } = require("../app/speech");
  const clips = [];
  const speech = new Speech(
    () => {},
    (audio) => clips.push(audio),
    undefined,
    16000,
  );
  const push = (n, value) => {
    for (let i = 0; i < n; i++) {
      const data = Buffer.alloc(640);
      for (let j = 0; j < 640; j += 2) data.writeInt16LE(value, j);
      speech.push(data);
    }
  };
  push(230, 900);
  const before = clips.length;
  for (let word = 0; word < 6; word++) {
    push(12, 5000);
    push(3, 900);
  }
  push(60, 900);
  assert.equal(clips.length, before + 1);
  push(300, 900);
  assert.equal(clips.length, before + 1);
});

test("words said before the noise of a room is known stay in the request", async () => {
  const { Speech } = require("../app/speech");
  const clips = [];
  const speech = new Speech(
    () => {},
    (audio) => clips.push(Buffer.from(audio.split(",")[1], "base64")),
    undefined,
    16000,
  );
  const push = (n, value) => {
    for (let i = 0; i < n; i++) {
      const data = Buffer.alloc(640);
      for (let j = 0; j < 640; j += 2) data.writeInt16LE(value, j);
      speech.push(data);
    }
  };
  push(60, 900);
  // A soft first word, below three times the noise.
  push(12, 2100);
  for (let word = 0; word < 6; word++) {
    push(3, 900);
    push(12, 5000);
  }
  push(70, 900);
  assert.equal(clips.length, 1);
  const samples = new Int16Array(clips[0].buffer.slice(44));
  assert.equal(samples.filter((sample) => sample === 2100).length, 12 * 320);
  assert.equal(samples.filter((sample) => sample === 5000).length, 72 * 320);
  assert.ok(samples.length < 180 * 320, String(samples.length / 320));
});

test("the noise of a room isn’t part of the first request in it", async () => {
  const { Speech } = require("../app/speech");
  for (const spoken of [true, false]) {
    const heard = [];
    const submitted = [];
    const speech = new Speech(
      () => {},
      async (audio, pending) =>
        submitted.push({
          text: await speech.transcript(
            audio,
            new AbortController().signal,
            pending,
          ),
          brief: pending.brief,
        }),
      undefined,
      16000,
    );
    // Whisper can make up words for a clip without any.
    speech.useLocalTranscription(async (audio) => {
      heard.push(Buffer.from(audio.split(",")[1], "base64").length - 44);
      return "thank you";
    });
    speech.onPartial = null;
    const push = async (n, value) => {
      for (let i = 0; i < n; i++) {
        const data = Buffer.alloc(640);
        for (let j = 0; j < 640; j += 2) data.writeInt16LE(value, j);
        speech.push(data);
        await tick();
      }
    };
    // A loud fan. It takes three seconds to know that this is the room.
    await push(170, 900);
    if (spoken) await push(50, 5000);
    await push(70, 900);
    // The noise ends by itself, without a message.
    const noise = { text: "", brief: true };
    const words = { text: "thank you", brief: false };
    assert.deepEqual(submitted, spoken ? [noise, words] : [noise]);
    // The words, a moment before them and the pause at the end.
    for (const size of heard) assert.ok(size / 640 <= 130, String(size / 640));
    assert.equal(heard.length > 0, spoken);
  }
});

test("speech reports partial text while the user speaks", async () => {
  const { Speech } = require("../app/speech");
  const partials = [];
  const speech = new Speech(
    () => {},
    () => {},
    undefined,
    16000,
  );
  speech.useLocalTranscription(
    async () => "open discord",
    (text) => partials.push(text),
  );
  const loud = Buffer.alloc(16000 / 25, 20);
  for (let i = 0; i < 20; i++) speech.push(loud);
  await tick();
  assert.deepEqual(partials, ["open discord"]);
});

test("a remote audio provider gets no speculative request", async () => {
  const { client, input, signals, actions } = setup(OpenRouter, assert.fail);
  input(client.speech.pauseBlocks - 1);
  await tick();
  client.close();
  assert.equal(signals.length, 0);
  assert.deepEqual(actions, []);
});

function roomSpeech() {
  const { Speech } = require("../app/speech");
  const clips = [],
    reads = [];
  const speech = new Speech(
    () => {},
    (audio) => clips.push(audio),
    undefined,
    16000,
  );
  speech.useLocalTranscription(async (audio) => {
    reads.push(Buffer.from(audio.split(",")[1], "base64").subarray(44));
    return "Stop listening.";
  });
  const push = (count, level) => {
    const data = Buffer.alloc(640);
    for (let j = 0; j < 640; j += 2)
      data.writeInt16LE(j % 4 ? level : -level, j);
    for (let i = 0; i < count; i++) speech.push(data);
  };
  return { speech, push, clips, reads };
}

test("steady headset noise is never read as a request and a spoken stop over it ends", async () => {
  const { push, reads, clips } = roomSpeech();
  push(240, 900);
  await tick();
  assert.equal(reads.length, 0);
  // Until it knows the room, the noise looks like speech. Ending that puts the
  // bar back to waiting.
  assert.equal(clips.length, 1);
  push(15, 5400);
  push(65, 900);
  await tick();
  assert.equal(reads.length, 1);
  assert.equal(clips.length, 2);
  push(300, 900);
  assert.equal(reads.length, 1);
  assert.equal(clips.length, 2);
});

test("a spoken stop is heard over a very loud room, and that room never ends up as one", async () => {
  // Somebody at a normal distance is hardly louder than these rooms. The last
  // room is as loud as clear speech.
  for (const [room, voice] of [
    [1700, 4300],
    [2300, 4300],
    [4500, 8000],
  ]) {
    const { push, reads, clips } = roomSpeech();
    push(260, room);
    await tick();
    const before = clips.length;
    assert.equal(reads.length, 0);
    push(15, voice);
    push(75, room);
    await tick();
    assert.equal(reads.length, 1, String(room));
    push(300, room);
    await tick();
    assert.equal(reads.length, 1, String(room));
    assert.equal(clips.length, before + 1, String(room));
  }
});

test("learning the room keeps a quiet “do not” before “scroll down”", async (t) => {
  // Each level marks part of the sentence. Only recognize what made it
  // into the WAV, including on a second reading after the pause.
  const prefix = [];
  const recognize = async (_, body) => {
    const pcm = new Int16Array(await body.get("file").arrayBuffer(), 44);
    const blocks = pcm.filter((x) => Math.abs(x) === 600).length / 320;
    prefix.push(blocks);
    if (!pcm.includes(4100)) return blocks ? "Do not" : "";
    return blocks ? "Do not scroll down" : "Scroll down";
  };
  const { client, actions, errors } = setup(LocalVision, recognize, null, 0);
  t.after(() => client.close());
  const heard = [];
  client.workflow = (text) => {
    heard.push(text);
    if (text === "Do not scroll down") return Promise.resolve();
  };
  const push = (count, level) => {
    const data = Buffer.alloc(640);
    for (let j = 0; j < 640; j += 2)
      data.writeInt16LE(j % 32 < 16 ? level : -level, j);
    for (let i = 0; i < count; i++) client.audio(data);
  };
  push(108, 310); // Below the original threshold, so the room is quiet.
  push(12, 600); // Do not
  push(15, 310);
  await tick();
  push(21, 4100); // Scroll down, as the room reaches three seconds.
  push(65, 310);
  await tick();
  assert.deepEqual(actions, []);
  assert.deepEqual(heard, ["Do not scroll down"]);
  assert.deepEqual(prefix, [12, 12]);
  assert.deepEqual(errors, []);
});

test("learning the noise level keeps a soft first word, then follows a quieter room", async () => {
  const { push, reads, clips } = roomSpeech();
  push(60, 850);
  push(12, 2100);
  for (let i = 0; i < 6; i++) {
    push(3, 850);
    push(12, 5100);
  }
  push(70, 850);
  await tick();
  assert.equal(clips.length, 1);
  const data = reads[0];
  const samples = new Int16Array(data.buffer, data.byteOffset, data.length / 2);
  assert.equal(samples.filter((x) => Math.abs(x) === 2100).length, 12 * 320);
  assert.equal(samples.filter((x) => Math.abs(x) === 5100).length, 72 * 320);
  push(70, 0);
  push(15, 580);
  push(65, 0);
  await tick();
  assert.equal(clips.length, 2);
});

test("a pending local task survives a learned hum until the Stop fixture starts", async () => {
  const task = Promise.withResolvers();
  const { client, signals, actions } = setup(LocalVision, () => task.promise);
  const hum = Buffer.alloc(640);
  for (let i = 0; i < 320; i++)
    hum.writeInt16LE(Math.round(800 * Math.sin((i * Math.PI) / 80)), i * 2);
  for (let i = 0; i < 240; i++) client.audio(hum);
  await tick();
  assert.equal(signals.length, 1);
  for (let i = 0; i < 50; i++) client.audio(hum);
  assert(!signals[0].aborted);
  const stop = readFileSync(join(__dirname, "fixtures", "stop-listening.pcm"));
  for (let i = 0; i < 15; i++) {
    const block = Buffer.from(stop.subarray(i * 640, (i + 1) * 640));
    for (let j = 0; j < 640; j += 2)
      block.writeInt16LE(
        Math.min(
          32767,
          Math.max(-32768, block.readInt16LE(j) + hum.readInt16LE(j)),
        ),
        j,
      );
    client.audio(block);
  }
  assert(signals[0].aborted);
  task.resolve("Scroll down.");
  await tick();
  assert.deepEqual(actions, []);
  client.close();
});

test("uncertain speech interrupts, never previews a command or retries the same words", async () => {
  let calls = 0;
  const { events, input } = busySpeech(async (_, signal, clip) => {
    calls++;
    clip.uncertain = true;
    return "";
  });
  await input(12, 20);
  assert.deepEqual(events, ["start"]);
  await input(70);
  assert.deepEqual(events, ["start", "submit "]);
  assert.equal(calls, 2); // One preview, one read after the pause.
});

test("an uncertain late reading still interrupts work", async () => {
  const result = Promise.withResolvers();
  const { events, input } = busySpeech(async (_, signal, clip) => {
    await result.promise;
    clip.uncertain = true;
    return "";
  });
  await input(8, 20);
  await input(70);
  assert.deepEqual(events, []);
  result.resolve();
  await tick();
  assert.deepEqual(events, ["start", "submit "]);
});
