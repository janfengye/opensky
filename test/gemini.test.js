const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: flush } = require("node:timers/promises");
const { Gemini } = require("../app/gemini");
const { longPause } = require("../app/commands");
const { upToNextLook } = require("../app/controls/guard");
const { trouble } = require("../app/trouble");
const { translate } = require("../app/i18n");
const { typeWindowsText } = require("../app/input-guard");
const {
  defaults,
  saveConfig,
  credentials,
  readKey,
} = require("../app/providers");

const image = "data:image/jpeg;base64,";
const blue = image + "Ymx1ZQ==",
  red = image + "cmVk";
const label = [
  { action: "label", effect: "none", x: 500, y: 500, text: "Red" },
];
const call = { id: "one", name: "desktop", args: { steps: label } };
class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.headers = options.headers;
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  send(json) {
    assert.equal(this.readyState, 1);
    this.sent.push(JSON.parse(json));
  }
  message(event) {
    this.emit("message", Buffer.from(JSON.stringify(event)));
  }
  close() {
    this.readyState = 3;
    this.emit("close", 1000);
  }
}
// The picture after a step is a message of its own, after the results.
const results = (ws) =>
  ws.sent.findLast((m) => m.toolResponse).toolResponse.functionResponses;
const picture = (ws) =>
  ws.sent.at(-1).clientContent.turns[0].parts[0].inlineData.data;
function setup(t, provider = "gemini", options = {}) {
  const actions = [],
    answers = [],
    errors = [],
    status = [];
  let cancelled = 0;
  const bot = new Gemini(
    provider === "gemini" ? "google-test" : "sk-or-test",
    {
      provider,
      model: defaults[provider],
      preferences: "test preferences",
      frame: async () => blue,
      arm() {},
      cancel() {
        cancelled++;
      },
      status: (s) => status.push(s),
      done: (s) => answers.push(s),
      error: (s) => errors.push(s),
      act: async (steps) => {
        actions.push(steps);
        return "Executed";
      },
      ...options,
    },
    Socket,
  );
  t.after(() => bot.close());
  return { bot, actions, answers, errors, status, cancelled: () => cancelled };
}
async function start(bot) {
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  if (!bot.direct) ws.message({ type: "session.created" });
  assert.equal(ws.sent.length, 1);
  ws.message(bot.direct ? { setupComplete: {} } : { type: "session.updated" });
  await ready;
  return ws;
}
test("Google setup blocks media until handshake and typed input starts no background capture", async (t) => {
  const { bot, answers } = setup(t);
  const asking = bot.ask("What color?");
  const ws = bot.ws;
  ws.open();
  bot.audio(Buffer.alloc(640));
  await flush();
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.headers, undefined);
  assert.equal(new URL(ws.url).hostname, "generativelanguage.googleapis.com");
  const config = ws.sent[0].setup;
  assert.equal(config.model, "models/gemini-4-live");
  assert.equal(
    config.tools[0].functionDeclarations[0].behavior,
    "NON_BLOCKING",
  );
  assert.match(config.systemInstruction.parts[0].text, /test preferences/);
  // It has to answer in sound, but nobody hears it (#990).
  assert.match(config.systemInstruction.parts[0].text, /only as text/);
  assert.deepEqual(config.contextWindowCompression, { slidingWindow: {} });
  // A spoken request starts from these frames alone.
  assert.deepEqual(config.generationConfig, {
    responseModalities: ["AUDIO"],
    mediaResolution: "MEDIA_RESOLUTION_HIGH",
  });
  ws.message({ setupComplete: {} });
  await asking;
  assert.deepEqual(ws.sent[1].clientContent.turns[0].parts, [
    { inlineData: { mimeType: "image/jpeg", data: "Ymx1ZQ==" } },
    { text: "What color?" },
  ]);
  assert(!bot.screen.timer);
  ws.message({
    serverContent: {
      outputTranscription: { text: "Blue." },
      turnComplete: true,
    },
  });
  assert.deepEqual(answers, ["Blue."]);
});
test("Gemini pairs controls with the typed turn and final tool image", async (t) => {
  const frames = [blue, red],
    observed = [];
  const { bot, actions, errors } = setup(t, "gemini", {
    frame: async () => frames.shift(),
    observe: async (frame) => {
      observed.push(frame);
      return frame === blue ? "blue controls" : "red controls";
    },
  });
  const ws = await start(bot);
  await bot.ask("show me");
  assert.deepEqual(ws.sent.at(-1).clientContent.turns[0].parts, [
    { inlineData: { mimeType: "image/jpeg", data: "Ymx1ZQ==" } },
    { text: "blue controls\nshow me" },
  ]);
  const second = [{ ...label[0], x: 250, text: "Blue" }];
  ws.message({
    toolCall: {
      functionCalls: [call, { ...call, id: "two", args: { steps: second } }],
    },
  });
  await flush();
  assert.deepEqual(observed, [blue, red]);
  assert.deepEqual(actions, [label, second]);
  assert.deepEqual(
    results(ws).map((r) => r.response.output),
    ["Executed", "Executed\nred controls"],
  );
  // Google shrinks a picture inside of a result to a thumbnail.
  assert(results(ws).every((r) => !r.parts && r.scheduling === "SILENT"));
  assert(ws.sent.at(-2).toolResponse);
  assert.equal(ws.sent.at(-1).clientContent.turnComplete, true);
  assert.equal(picture(ws), "cmVk");
  assert.deepEqual(errors, []);
});

test("Gemini audio keeps its initial control lookup local and skips idle video", async (t) => {
  const observed = [];
  const { bot, actions } = setup(t, "gemini", {
    observe: async (frame, share = true) => {
      observed.push([frame, share]);
      return share ? "updated controls" : "private controls";
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  assert.deepEqual(observed, []);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(observed, [
    [blue, false],
    [blue, true],
  ]);
  assert.deepEqual(actions, [label]);
  assert(!JSON.stringify(ws.sent).includes("private controls"));
  assert.equal(results(ws)[0].response.output, "Executed\nupdated controls");
});

test("a spoken answer cannot use an old monitor, even with identical pixels", async (t) => {
  let version = 1;
  const { bot, actions, errors } = setup(t, "gemini", {
    displayVersion: () => version,
    observe: async () => "",
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  version++;
  await bot.screen.update(true);
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(actions, []);
  assert.match(errors.at(-1), /target changed/i);
});

test("a spoken Gemini click stays bound to the request even as live video changes", async (t) => {
  const { Guard } = require("../app/controls/guard");
  for (const moved of [true, false]) {
    let frame = blue;
    const clicks = [],
      observed = [];
    const guard = new Guard({
      bounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
      access: {
        close() {},
        run: async () => ({ window: "sample", controls: [] }),
      },
      reviewMode: () => "never",
      approve: assert.fail,
      read: async () => frame,
      patchMatches: (a, b) => a === b,
    });
    const { bot, errors } = setup(t, "gemini", {
      frame: async () => frame,
      observe: (image, share = true) => {
        observed.push([image, share]);
        return guard.observe(image, share);
      },
      bind: (image) =>
        guard.bind(image, async ([step], check) => {
          const before = await guard.before(step, check);
          await guard.recheck(before, step);
          check();
          clicks.push(image);
          frame = red;
        }),
      act: assert.fail,
    });
    const ws = await start(bot);
    bot.audio(Buffer.alloc(640));
    await flush();
    ws.message({
      serverContent: { inputTranscription: { text: "Click Edit" } },
    });
    if (moved) frame = red;
    await bot.screen.update(true);
    ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
    const steps = [{ action: "click", x: 500, y: 300, effect: "none" }];
    ws.message({ toolCall: { functionCalls: [{ ...call, args: { steps } }] } });
    await flush();
    assert.deepEqual(clicks, moved ? [] : [blue]);
    assert.deepEqual(
      observed,
      moved
        ? [[blue, false]]
        : [
            [blue, false],
            [red, true],
          ],
    );
    if (moved) assert.match(errors[0], /target changed/);
    else assert.deepEqual(errors, []);
  }
});

test("stale Gemini calls cannot act or finish a typed request during its control lookup", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    const late = Promise.withResolvers();
    let reads = 0;
    const { bot, actions, answers } = setup(t, provider, {
      observe: () => (++reads === 1 ? late.promise : ""),
    });
    const ws = await start(bot);
    const work = bot.ask("look");
    await flush();
    assert.equal(reads, 1);
    const count = ws.sent.length;
    await bot.receive({ calls: [call] });
    await bot.receive({ done: true });
    assert.deepEqual(actions, []);
    assert.deepEqual(answers, []);
    assert.equal(ws.sent.length, count);
    late.resolve("current controls");
    await work;
    const content = bot.direct
      ? ws.sent.at(-1).clientContent.turns[0].parts
      : ws.sent.at(-2).item.content;
    assert.equal(content.at(-1).text, "current controls\nlook");
  }
});

test("Gemini Stop discards pending lookups before sending prompts or tool results", async (t) => {
  for (const postAction of [false, true]) {
    const late = Promise.withResolvers();
    let reads = 0;
    const { bot, actions, errors } = setup(t, "gemini", {
      observe: () => (++reads === (postAction ? 2 : 1) ? late.promise : ""),
    });
    const ws = await start(bot);
    const pending = bot.ask("look");
    if (postAction) {
      await pending;
      ws.message({ toolCall: { functionCalls: [call] } });
    }
    await flush();
    assert.equal(reads, postAction ? 2 : 1);
    const sent = ws.sent.length;
    bot.close();
    late.resolve("late controls");
    await pending;
    await flush();
    assert.equal(ws.sent.length, sent);
    assert.deepEqual(actions, postAction ? [label] : []);
    assert.deepEqual(errors, []);
  }
});

test("live video suppresses duplicate frames and keeps streaming while a tool runs", async (t) => {
  let view = blue,
    release;
  const { bot, answers, errors } = setup(t, "gemini", {
    frame: async () => view,
    act: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  const videos = () => ws.sent.filter((s) => s.realtimeInput?.video);
  assert.equal(videos().length, 1);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  ws.message({ serverContent: { turnComplete: true } });
  bot.audio(Buffer.alloc(640));
  assert.equal(
    ws.sent.at(-1).realtimeInput.audio.mimeType,
    "audio/pcm;rate=16000",
  );
  assert.deepEqual(answers, []);
  view = red;
  // Force a sample while the tool is pending, respecting the one-second limit.
  const before = bot.screen.lastSent;
  await bot.screen.update();
  assert(performance.now() - before >= 900);
  assert.equal(videos().length, 2);
  assert.equal(videos()[1].realtimeInput.video.data, "cmVk");
  release("Applied");
  await flush();
  await bot.screen.reading;
  await flush();
  assert.equal(videos().length, 2);
  assert.equal(results(ws)[0].id, call.id);
  assert.equal(picture(ws), "cmVk");
  ws.message({
    serverContent: {
      outputTranscription: { text: "Applied." },
      turnComplete: true,
    },
  });
  assert.deepEqual(answers, ["Applied."]);
  assert.deepEqual(errors, []);
});
test("OpenRouter uses a bearer key, 24 kHz and one tool reply per completed call", async (t) => {
  const { bot, answers, actions, errors } = setup(t, "routerlive");
  const ws = await start(bot);
  assert.equal(new URL(ws.url).hostname, "openrouter.ai");
  assert(!ws.url.includes("sk-or-"));
  assert.equal(ws.headers.Authorization, "Bearer sk-or-test");
  assert.equal(ws.sent[0].session.audio.input.format.rate, 24000);
  bot.audio(Buffer.alloc(960));
  await flush();
  assert.equal(ws.sent[1].type, "input_audio_buffer.append");
  assert.equal(ws.sent[2].item.content[0].image_url, blue);
  const item = {
    type: "function_call",
    name: "desktop",
    status: "completed",
    call_id: "a",
    arguments: JSON.stringify({ steps: label }),
  };
  const response = {
    type: "response.done",
    response: { status: "completed", output: [item] },
  };
  ws.message(response);
  assert.deepEqual(actions, [], "a frame alone must never cause input");
  ws.message({ type: "input_audio_buffer.speech_stopped" });
  ws.message({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "Label the screen",
  });
  ws.message({ type: "response.output_item.done", item });
  ws.message(response);
  ws.message(response);
  assert.deepEqual(actions, [label]);
  await flush();
  await bot.screen.reading;
  await flush();
  assert.equal(ws.sent.at(-2).item.call_id, "a");
  assert.equal(ws.sent.at(-1).type, "response.create");
  ws.message({
    type: "response.output_audio_transcript.delta",
    delta: "Done.",
  });
  ws.message({ type: "response.done", response: { status: "completed" } });
  assert.deepEqual(answers, ["Done."]);
  assert.deepEqual(errors, []);
});
test("a plan that can't run is answered, stops its whole group and leaves Gemini Live open", async (t) => {
  for (const provider of ["gemini", "routerlive"])
    for (const [step, why] of [
      [{ action: "unknown", effect: "none" }, /Unsupported action\. Use only/],
      [{ action: "click", effect: "unknown" }, /Give every step an effect/],
      [
        { action: "open", text: "Blender", effect: "none" },
        /Unsupported app\. Use open only for listed/,
      ],
      [
        { action: "click", x: 1920, y: 5, effect: "none" },
        /Invalid position\. Give x and y from 0 to 1000/,
      ],
      [
        { action: "double_click", text: "Blender", effect: "none" },
        /Invalid position\. Give x and y from 0 to 1000/,
      ],
    ]) {
      const { bot, actions, answers, errors } = setup(t, provider);
      const ws = await start(bot);
      await bot.ask("test");
      const before = ws.sent.length;
      const wrong = (name) =>
        bot.receive({
          calls: [
            { ...call, id: name + "-1" },
            { ...call, id: name + "-2", args: { steps: [step] } },
          ],
        });
      await wrong("first");
      const sent = JSON.stringify(ws.sent.slice(before));
      assert.match(sent, /Nothing ran\./);
      assert.match(sent, why);
      assert.doesNotMatch(sent, /Blender|1920|Executed/);
      assert.deepEqual([actions, answers, errors], [[], [], []]);
      assert.equal(ws.readyState, 1);
      // Two in a row end it, as before.
      await assert.rejects(wrong("second"));
      assert.deepEqual(actions, []);
    }
});
test("silence after a plan that didn't run is never called done", async (t) => {
  const { bot, answers, errors } = setup(t, "routerlive");
  await start(bot);
  await bot.ask("Open Blender");
  const steps = [{ action: "open", text: "Blender", effect: "none" }];
  await bot.receive({ calls: [{ ...call, args: { steps } }] });
  await bot.receive({ done: true });
  assert.deepEqual([answers, errors], [["Paused. Ask to continue."], []]);
});
test("Windows typing pauses spare the live deadline only during input", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const text = "x".repeat(5000);
  const steps = [{ action: "type", effect: "none", text }];
  for (const provider of ["gemini", "routerlive"]) {
    let typed = 0;
    const { bot, errors } = setup(t, provider, {
      act: ([step]) => {
        const { signal } = bot.turn.controller;
        return typeWindowsText(
          step.text,
          { active: () => 1n, type: () => typed++ },
          () => signal.throwIfAborted(),
          (ms) => {
            bot.typingPause(ms);
            t.mock.timers.tick(ms);
          },
          1n,
        );
      },
    });
    await start(bot);
    await bot.ask("write");
    await bot.receive({ calls: [{ ...call, args: { steps } }] });
    assert.equal(typed, text.length);
    t.mock.timers.tick(29999);
    assert.deepEqual(errors, []);
    t.mock.timers.tick(1);
    assert.match(errors[0], /timed out/);
  }
});

test("a stalled action gets only the typing pause already incurred", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stalled = Promise.withResolvers();
  const { bot, errors } = setup(t, "gemini", {
    act: () => {
      bot.typingPause(15);
      return stalled.promise;
    },
  });
  await start(bot);
  await bot.ask("write");
  t.mock.timers.tick(29000);
  const steps = [{ action: "type", effect: "none", text: "x".repeat(5000) }];
  const pending = bot.receive({ calls: [{ ...call, args: { steps } }] });
  t.mock.timers.tick(1000);
  t.mock.timers.tick(14);
  assert.deepEqual(errors, []);
  t.mock.timers.tick(1);
  assert.match(errors[0], /timed out/);
  stalled.resolve();
  await pending;
});

test("tool cancellation aborts in-flight work and late tool feedback", async (t) => {
  let release;
  const { bot, cancelled, errors } = setup(t, "gemini", {
    act: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  await bot.ask("test");
  ws.message({ toolCall: { functionCalls: [call] } });
  ws.message({ toolCallCancellation: { ids: ["one"] } });
  release("Late");
  await flush();
  assert.equal(cancelled(), 1);
  assert(!ws.sent.some((e) => e.toolResponse));
  assert.deepEqual(errors, []);
});
test("Stop discards in-flight frames, pending setup and later socket events", async (t) => {
  let release;
  const { bot, actions } = setup(t, "gemini", {
    frame: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  const sent = ws.sent.length;
  bot.close();
  release(blue);
  bot.audio(Buffer.alloc(640));
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.equal(ws.sent.length, sent);
  assert.deepEqual(actions, []);
  const other = setup(t).bot;
  const connecting = other.voiceReady();
  other.close();
  await connecting;
  assert(!other.ready);
});
test("ask after close is a no-op and schedules no turn timer", async (t) => {
  let armed = 0;
  const statuses = [];
  const { bot } = setup(t, "gemini", {
    arm: () => armed++,
    status: (text) => statuses.push(text),
  });
  bot.close();
  await bot.ask("hi");
  assert.equal(armed, 0);
  assert.deepEqual(statuses, []);
  assert.equal(bot.turn, null);
  assert.equal(bot.timer ?? null, null);
});
test("Google refreshes only an idle session and ignores old socket messages", async (t) => {
  const { bot, actions } = setup(t);
  const ws = await start(bot);
  ws.message({
    sessionResumptionUpdate: { resumable: true, newHandle: "resume-test" },
  });
  ws.message({ goAway: { timeLeft: "10s" } });
  const next = bot.ws;
  assert.notEqual(next, ws);
  next.open();
  assert.equal(next.sent[0].setup.sessionResumption.handle, "resume-test");
  next.message({ setupComplete: {} });
  await bot.ask("test");
  ws.message({ toolCall: { functionCalls: [call] } });
  assert.deepEqual(actions, []);
});
const resumes = (ws) => ws.sent[0].setup.sessionResumption;
// Google also remembers the request itself, and would say that it's done.
const warned = (ws) => {
  const notes = ws.sent.filter(
    ({ clientContent: c }) => c && c.turnComplete === false,
  );
  assert(notes.length < 2);
  if (!notes.length) return false;
  assert.equal(ws.sent.indexOf(notes[0]), 1);
  assert.match(notes[0].clientContent.turns[0].parts[0].text, /may not have/);
  return true;
};
const known = (newHandle) => ({
  sessionResumptionUpdate: { resumable: !!newHandle, newHandle },
});
test("a live conversation goes on after a pause and knows that the request was cut off", async (t) => {
  const { bot, actions } = setup(t);
  const ws = await start(bot);
  assert.deepEqual(resumes(ws), {});
  assert(!warned(ws));
  ws.message(known("before"));
  const asking = bot.ask("Switch to the other window");
  // Google can't resume in the middle of an answer.
  ws.message(known());
  await asking;
  bot.interrupt();
  const again = bot.voiceReady();
  assert.notEqual(bot.ws, ws);
  bot.ws.open();
  assert.deepEqual(resumes(bot.ws), { handle: "before" });
  bot.ws.message({ setupComplete: {} });
  assert(warned(bot.ws));
  await again;
  // What the old request still wanted never runs.
  bot.ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(actions, []);
});
test("a pause in a step keeps the conversation", async (t) => {
  const { bot, errors } = setup(t, "gemini", {
    act: async () => {
      throw Error("Paused · The target changed. Ask again.");
    },
  });
  assert.equal(bot.past(), null);
  const ws = await start(bot);
  ws.message(known("before"));
  await bot.ask("Switch to the other window");
  ws.message(known("half of it"));
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  await flush();
  assert.deepEqual(errors, ["Paused · The target changed. Ask again."]);
  assert.deepEqual(bot.past(), { handle: "before", cut: true });
  // Between requests, everything so far counts.
  const next = setup(t, "gemini", bot.past()).bot;
  const resumed = await start(next);
  assert.deepEqual(resumes(resumed), { handle: "before" });
  assert(warned(resumed));
  assert.deepEqual(next.past(), { handle: "before", cut: true });
  // An answer makes up for the request that was cut off.
  await next.ask("What can you see?");
  resumed.message({
    serverContent: { outputTranscription: { text: "A form" } },
  });
  resumed.message({ serverContent: { turnComplete: true } });
  resumed.message(known("after"));
  next.close();
  assert.deepEqual(next.past(), { handle: "after", cut: false });
  const later = setup(t, "gemini", next.past()).bot;
  assert(!warned(await start(later)));
});
test("a conversation that Google no longer knows starts over", async (t) => {
  const { bot, errors } = setup(t, "gemini", {
    handle: "too old",
    cut: true,
  });
  const ready = bot.voiceReady();
  const first = bot.ws;
  bot.Socket = class extends Socket {
    constructor(...args) {
      super(...args);
      queueMicrotask(() => {
        this.open();
        this.message({ setupComplete: {} });
      });
    }
  };
  first.open();
  assert.deepEqual(resumes(first), { handle: "too old" });
  first.emit("close", 1008, "BidiGenerateContent session not found");
  await ready;
  assert.deepEqual(resumes(bot.ws), {});
  assert(!warned(bot.ws));
  assert.deepEqual(errors, []);
  assert.equal(bot.past(), null);
});
test("Gemini Live retries a reset before the socket opens, without replaying input", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  const first = bot.ws;
  bot.Socket = class extends Socket {
    constructor(...args) {
      super(...args);
      queueMicrotask(() => {
        this.open();
        this.message({ setupComplete: {} });
      });
    }
  };
  first.emit("error", Object.assign(Error(first.url), { code: "ECONNRESET" }));
  await ready;
  assert.deepEqual(first.sent, []);
  assert.equal(bot.ws.sent.length, 1);
  assert.ok(bot.ws.sent[0].setup);
});
for (const reason of ["ECONNRESET", "503"]) {
  test(`typed Gemini request keeps its original deadline after ${reason}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bot, errors } = setup(t);
    const asking = bot.ask("What color?");
    const first = bot.ws;
    const retry = Promise.withResolvers();
    bot.Socket = class extends Socket {
      constructor(...args) {
        super(...args);
        retry.resolve(this);
      }
    };
    t.mock.timers.tick(1000);
    if (reason === "503")
      first.emit("unexpected-response", null, { statusCode: 503, resume() {} });
    else first.emit("error", Object.assign(Error(), { code: reason }));

    t.mock.timers.tick(400);
    const second = await retry.promise;
    second.open();
    second.message({ setupComplete: {} });
    await asking;
    assert.deepEqual(first.sent, []);
    assert.equal(second.sent.length, 2);
    assert.ok(second.sent[0].setup);
    assert.deepEqual(second.sent[1].clientContent.turns[0].parts.at(-1), {
      text: "What color?",
    });

    t.mock.timers.tick(28599);
    assert.deepEqual(errors, []);
    t.mock.timers.tick(1);
    assert.deepEqual(errors, ["Gemini Live timed out. Start again to retry."]);
    assert.equal(bot.turn, null);
    assert.equal(second.readyState, 3);
  });
}
test("a 503 and a connection reset share one retry", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  let attempts = 0;
  bot.Socket = class extends Socket {
    constructor(...args) {
      super(...args);
      attempts++;
      queueMicrotask(() =>
        this.emit(
          "error",
          Object.assign(Error(this.url), { code: "ECONNRESET" }),
        ),
      );
    }
  };
  bot.ws.emit("unexpected-response", null, { statusCode: 503, resume() {} });
  await assert.rejects(ready, /connection was reset/);
  assert.equal(attempts, 1);
});
test("Stop cancels a pending handshake retry", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  bot.ws.emit(
    "error",
    Object.assign(Error(bot.ws.url), { code: "ECONNRESET" }),
  );
  bot.close();
  await ready;
  assert.equal(bot.ws, null);
});
test("a reset after opening does not retry and never echoes the key", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  bot.ws.open();
  bot.ws.emit(
    "error",
    Object.assign(Error(bot.ws.url), { code: "ECONNRESET" }),
  );
  await assert.rejects(ready, {
    message:
      "Gemini Live connection was reset. Check your network and try again.",
  });
});
test("a DNS failure does not suggest changing the API key", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  bot.ws.emit("error", Object.assign(Error(bot.ws.url), { code: "ENOTFOUND" }));
  await assert.rejects(ready, {
    message:
      "Could not resolve the Gemini Live server. Check your network and DNS.",
  });
});
test("Gemini Live reports handshake timeouts without exposing the URL", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    for (const code of [undefined, "ETIMEDOUT"]) {
      const { bot } = setup(t, provider);
      const pending = bot.voiceReady();
      const socket = bot.ws;
      const error = code
        ? Object.assign(Error(socket.url), { code })
        : Error("Opening handshake has timed out");
      socket.emit("error", error);
      await assert.rejects(pending, {
        message: "Gemini Live connection timed out.",
      });
      assert.equal(socket.readyState, 3);
      assert.deepEqual(socket.sent, []);
    }
  }
});
test("Gemini Live opening errors use fixed messages without keys or upstream text", async (t) => {
  const unreachable =
    "Could not reach Gemini Live. Check your network or proxy settings.";
  const certificate =
    "Could not verify the Gemini Live server certificate. Check your device clock or contact your network administrator.";
  const unknown = "Gemini Live connection failed. Try again.";
  for (const [provider, locale] of [
    ["gemini", "en"],
    ["routerlive", "ko"],
    ["gemini", "zh-Hans"],
    ["routerlive", "zh-Hant"],
  ]) {
    const tr = (text) => translate(locale, text);
    for (const [code, message] of [
      [
        "ECONNREFUSED",
        "The Gemini Live connection was refused. Check your network or proxy settings.",
      ],
      ["ENETDOWN", unreachable],
      ["ENETUNREACH", unreachable],
      ["EHOSTUNREACH", unreachable],
      ["CERT_HAS_EXPIRED", certificate],
      ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", certificate],
      ["SELF_SIGNED_CERT_IN_CHAIN", certificate],
      ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", certificate],
      ["ERR_TLS_CERT_ALTNAME_INVALID", certificate],
      ["CERT_UNKNOWN", unknown],
      [undefined, unknown],
    ]) {
      const { bot } = setup(t, provider, { tr });
      const pending = bot.voiceReady();
      const socket = bot.ws;
      const raw =
        "ECONNREFUSED " + socket.url + " " + socket.headers?.Authorization;
      socket.emit("error", Object.assign(Error(raw), { code }));
      await assert.rejects(pending, { message: tr(message) });
      if (locale !== "en") assert.notEqual(tr(message), message);
      assert.equal(socket.readyState, 3);
      assert.deepEqual(socket.sent, []);
    }
  }
});
test("Gemini Live ignores late opening errors after Stop", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    const { bot, errors } = setup(t, provider);
    const pending = bot.voiceReady();
    const socket = bot.ws;
    bot.close();
    socket.emit(
      "error",
      Object.assign(Error(socket.url), { code: "ECONNREFUSED" }),
    );
    await pending;
    assert.equal(bot.ws, null);
    assert.deepEqual(errors, []);
  }
});
test("an error on an established socket is not an opening failure", async (t) => {
  const { bot, errors } = setup(t);
  const socket = await start(bot);
  socket.emit("error", Object.assign(Error(socket.url), { code: "ENETDOWN" }));
  assert.deepEqual(errors, [
    "Gemini Live connection failed. Check your network and API key.",
  ]);
});
test("Gemini Live offers another AI for Google's explicit location rejection", async (t) => {
  const reason = Buffer.from("User location is not supported for the API use.");
  const original =
    "Gemini isn’t available in your location. Choose another AI.";
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (text) => translate(locale, text);
    const { bot, errors } = setup(t, "gemini", { tr });
    const pending = bot.voiceReady();
    const ws = bot.ws;
    ws.open();
    ws.emit("close", 1007, reason);
    await assert.rejects(pending, { message: tr(original) });
    if (locale !== "en") assert.notEqual(tr(original), original);
    const page = trouble(tr(original), { connection: "gemini", tr, original });
    assert.equal(page.text, tr(original));
    assert.equal(page.right.act, "setup:ai");
    assert.deepEqual(errors, []);
    assert.equal(bot.ws, null);
  }
});
test("Gemini Live keeps other close reasons private and ignores a late rejection", async (t) => {
  const reason = "User location is not supported for the API use.";
  for (const [provider, code, text] of [
    ["gemini", 1007, reason + " private"],
    ["gemini", 1008, reason],
    ["routerlive", 1007, reason],
  ]) {
    const { bot } = setup(t, provider);
    const pending = bot.voiceReady();
    bot.ws.emit("close", code, Buffer.from(text));
    await assert.rejects(pending, {
      message: "Check your API key and access to " + bot.model + ".",
    });
  }
  const { bot, errors } = setup(t);
  const pending = bot.voiceReady();
  const ws = bot.ws;
  bot.close();
  ws.emit("close", 1007, Buffer.from(reason));
  await pending;
  assert.deepEqual(errors, []);
});
// What Google really sends when it ends a conversation, as developers report it.
test("Gemini Live tells a used-up quota and a failing service from a lost connection", async (t) => {
  const quota =
    "You exceeded your current quota, please check your plan and billing details.";
  for (const [code, reason, id] of [
    [1011, quota, "limit"],
    [1011, "Resource has been exhausted (e.g. check quota).", "limit"],
    [1011, "Your prepayment credits are depleted.", "limit"],
    [1011, "Internal error encountered.", "failed"],
    [1011, "The service is currently unavailable.", "failed"],
    [1007, "Request contains an invalid argument.", "failed"],
    [1008, "Operation is not implemented, or supported, or enabled.", "failed"],
    [1008, "BidiGenerateContent session not found or expired", "failed"],
    [1007, "API key not valid. Please pass a valid API key.", "key"],
    [1008, "Your project has been denied access.", "key"],
    [1008, "", "key"],
    [1001, "", "failed"],
    // Nobody said goodbye.
    [1006, "", "offline"],
    [undefined, undefined, "offline"],
  ])
    for (const provider of ["gemini", "routerlive"]) {
      const { bot, errors } = setup(t, provider);
      const ws = await start(bot);
      ws.emit("close", code, reason && Buffer.from(reason));
      assert.equal(errors.length, 1);
      assert(!reason || !errors[0].includes(reason), "it stays private");
      for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
        const tr = (text, values) => translate(locale, text, values);
        const page = trouble(errors[0], { connection: provider, tr });
        assert.equal(page.id, id, `${code} ${reason}`);
        if (locale !== "en") assert.doesNotMatch(page.text, /Try again|Check/);
      }
    }
});
test("an error during a Gemini Live request is a limit only if it says so", async (t) => {
  const failed = (error) => ({
    type: "response.done",
    response: { status: "failed", status_details: { error } },
  });
  for (const [provider, event, id] of [
    ["routerlive", { type: "error", error: { code: 429 } }, "limit"],
    [
      "routerlive",
      { type: "error", error: { code: "insufficient_quota" } },
      "limit",
    ],
    ["routerlive", failed({ code: "rate_limit_exceeded" }), "limit"],
    [
      "routerlive",
      { type: "error", error: { type: "server_error", message: "Oops" } },
      "failed",
    ],
    ["routerlive", { type: "error" }, "failed"],
    ["routerlive", failed(), "failed"],
    ["gemini", { error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, "limit"],
    ["gemini", { error: { code: 500, message: "Internal" } }, "failed"],
  ]) {
    const { bot, errors } = setup(t, provider);
    const ws = await start(bot);
    ws.message(event);
    const page = trouble(errors[0], {
      connection: provider,
      tr: (text) => text,
    });
    assert.equal(page.id, id, JSON.stringify(event));
    assert.equal(page.right.act, id === "limit" ? "setup:ai" : "retry");
  }
});
test("Gemini Live keeps key guidance for authentication failures", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    for (const statusCode of [401, 403]) {
      const { bot } = setup(t, provider);
      const pending = bot.voiceReady();
      bot.ws.emit("unexpected-response", null, { statusCode, resume() {} });
      await assert.rejects(pending, /key/);
    }
  }
});
test("Google transcript fragments constrain the call like one transcript", async (t) => {
  const scroll = [
    { action: "scroll", effect: "none", dy: 600 },
    { action: "press", effect: "none", text: "space" },
  ];
  const click = [{ action: "click", effect: "none", x: 500, y: 500 }];
  for (const [fragments, steps, expected, error] of [
    [["Scroll", " up."], scroll, [[{ action: "scroll", dy: -600 }]]],
    [["Point at", " the Play", " button"], click, [], /marker/],
  ]) {
    const { bot, actions, errors } = setup(t, "gemini", {
      findLabel: async () => null,
    });
    const ws = await start(bot);
    bot.audio(Buffer.alloc(640));
    await flush();
    for (const text of fragments)
      ws.message({ serverContent: { inputTranscription: { text } } });
    assert.equal(bot.words, fragments.join(""));
    ws.message({
      toolCall: {
        functionCalls: [{ id: "call", name: "desktop", args: { steps } }],
      },
    });
    await flush();
    await flush();
    assert.deepEqual(actions, expected, fragments.join(""));
    if (error)
      assert.match(
        JSON.stringify(ws.sent.at(-1)) + errors.join(" "),
        error,
        fragments.join(""),
      );
  }
});
test("an exact new tab transcript permits one open shortcut and preserves review", async (t) => {
  for (const [provider, effect] of [
    ["gemini", "none"],
    ["routerlive", "delete"],
  ]) {
    const { bot, actions, answers } = setup(t, provider);
    await start(bot);
    bot.audio(Buffer.alloc(bot.direct ? 640 : 960));
    await flush();
    for (const transcript of bot.direct
      ? ["Open a", " new tab."]
      : ["New tab."])
      await bot.receive({ spoken: true, transcript });
    assert.deepEqual(actions, []);
    const close = { action: "press", text: "primary+w", effect };
    const proposal = { ...call, args: { steps: [close, { ...close }] } };
    await bot.receive({ calls: [proposal, { ...call, id: "two" }] });
    await bot.receive({ calls: [{ ...proposal, id: "later" }] });
    const open = { action: "press", text: "primary+t" };
    if (effect !== "none") open.effect = effect;
    assert.deepEqual(actions, [[open]]);
    assert.deepEqual(answers, ["Done"]);
  }
});

test("a different action or invalid later step cannot open a tab", async (t) => {
  const open = { action: "press", text: "primary+t", effect: "none" };
  for (const [steps, error] of [
    [[{ action: "click", x: 10, y: 20, effect: "none" }], /did not match/],
    [[open, { ...open, effect: "unknown" }], /invalid response/],
  ]) {
    const { bot, actions } = setup(t);
    await start(bot);
    await bot.ask("Open new tab");
    await assert.rejects(
      bot.receive({ calls: [{ ...call, args: { steps } }] }),
      error,
    );
    assert.deepEqual(actions, []);
  }
});

test("a longer, negative or dictated request is not a new tab shortcut", async (t) => {
  for (const fragments of [
    ["Open a new tab", " and find the weather"],
    ["Don't open a new tab"],
    ["Type open a new tab"],
  ]) {
    const { bot, actions } = setup(t);
    await start(bot);
    bot.audio(Buffer.alloc(640));
    await flush();
    for (const transcript of fragments)
      await bot.receive({ spoken: true, transcript });
    await bot.receive({ calls: [call] });
    assert.deepEqual(actions, [label]);
  }
});

test("Google pointing fragments read the frame's words once", async (t) => {
  let reads = 0;
  let frame = blue;
  const word = (text, i, last) => ({
    text,
    confidence: 0.9,
    flags: last ? 3 : 1,
    rect: { left: 40 * i, right: 40 * i + 30, top: 30, bottom: 50 },
  });
  const { bot, actions } = setup(t, "gemini", {
    frame: async () => frame,
    readWords: async (image) => {
      assert.equal(image, blue);
      reads++;
      return {
        words: [word("Play", 0, true)],
        width: 100,
        height: 200,
      };
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  await bot.screen.update(true);
  for (const text of ["Point at", " the Play", " button"]) {
    ws.message({ serverContent: { inputTranscription: { text } } });
    frame = red;
    await bot.screen.update(true);
  }
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  await flush();
  assert.equal(reads, 1);
  assert.deepEqual(actions, [
    [{ action: "label", text: "Play button", x: 150, y: 200 }],
  ]);
  // The words belong to the turn: Stop drops them and the next turn reads again.
  frame = blue;
  const ask = bot.ask("Point to the Play button.");
  await flush();
  bot.interrupt();
  await ask;
  const again = bot.ask("Point to the Play button.");
  await flush();
  if (bot.ws !== ws) {
    bot.ws.open();
    bot.ws.message({ setupComplete: {} });
  }
  await again;
  assert.equal(reads, 3);
  assert.equal(bot.ocr, undefined);
});
test("readLabel matches one target on a frame's words", async () => {
  const { readLabel } = require("../app/pointing");
  const words = [
    {
      text: "Play",
      confidence: 0.9,
      flags: 3,
      rect: { left: 0, right: 30, top: 30, bottom: 50 },
    },
  ];
  const read = async (frame, signal) => {
    assert.equal(frame, blue);
    assert.equal(signal, "signal");
    return { words, width: 100, height: 200 };
  };
  assert.deepEqual(await readLabel(blue, "the play button", "signal", read), {
    x: 150,
    y: 200,
  });
  assert.equal(await readLabel(blue, "pause", "signal", read), null);
  assert.equal(await readLabel(blue, "play", "signal", async () => null), null);
  assert.equal(await readLabel("", "play"), null);
});
test("OpenRouter uses its existing key and Google uses a separate key", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const prefs = {
    provider: "routerlive",
    model: defaults.routerlive,
    key: "sk-or-example",
    preferences: "",
  };
  const r = saveConfig({}, prefs, storage, {});
  const g = {
    ...prefs,
    provider: "gemini",
    model: defaults.gemini,
    key: "google-secret",
  };
  const both = saveConfig(r, g, storage, {});
  assert.equal(readKey("openrouter", both, storage, {}), prefs.key);
  assert.equal(readKey("routerlive", both, storage, {}), prefs.key);
  assert.equal(readKey("gemini", both, storage, {}), g.key);
  assert.equal(
    readKey("gemini", both, storage, { GEMINI_API_KEY: "direct" }),
    "direct",
  );
  assert(!JSON.stringify(credentials(both, {})).includes(g.key));
  assert.throws(
    () => saveConfig(r, { ...g, key: prefs.key }, storage, {}),
    /Google/,
  );
  assert.throws(
    () => saveConfig(r, { ...prefs, key: g.key }, storage, {}),
    /OpenRouter/,
  );
  assert.throws(
    () => saveConfig(r, { ...g, model: prefs.model }, storage, {}),
    /model/,
  );
});

test("Gemini streams an answer to the bar before waiting for the audio turn to end", async (t) => {
  const previews = [];
  const { bot, answers, status } = setup(t, "gemini", {
    preview: (s) => previews.push(s),
  });
  const ws = await start(bot);
  await bot.ask("How much flour?");
  ws.message({ serverContent: { outputTranscription: { text: "500" } } });
  ws.message({ serverContent: { outputTranscription: { text: " grams." } } });
  assert.deepEqual(previews, ["500"]);
  assert.equal(status.at(-1), "500 grams.");
  assert.deepEqual(answers, []);
  ws.message({ serverContent: { turnComplete: true } });
  assert.deepEqual(answers, ["500 grams."]);
  ws.message({ serverContent: { outputTranscription: { text: "late" } } });
  assert.deepEqual(previews, ["500"]);
});

test("a fresh tool ID cannot repeat a desktop input within a turn, but the next request can", async (t) => {
  const { bot, actions, answers } = setup(t);
  const ws = await start(bot);
  await bot.ask("Show the next paragraph");
  const scroll = async (id, step) => {
    ws.message({
      toolCall: {
        functionCalls: [{ id, name: "desktop", args: { steps: [step] } }],
      },
    });
    await flush();
    ws.message({ serverContent: { turnComplete: true } });
  };
  const step = { action: "scroll", effect: "none", dy: 600 };
  await scroll("a", step);
  await scroll("b", { dy: 600, action: "scroll", effect: "none" });
  assert.equal(actions.length, 1);
  assert.match(results(ws)[0].response.output, /duplicate was skipped/);
  await scroll("c", step);
  assert.equal(actions.length, 1);
  assert.match(answers.at(-1), /Paused/);
  await bot.ask("Scroll down again");
  await scroll("d", step);
  assert.equal(actions.length, 2);
});

for (const provider of ["gemini", "routerlive"]) {
  test(
    provider + " holds back a repeated click even if the parallel calls change",
    async (t) => {
      for (const parallelFirst of [true, false]) {
        const { bot, actions, errors } = setup(t, provider, {
          observe: async () => "",
        });
        bot.bind = () => bot.act;
        await start(bot);
        await bot.ask("Tick both boxes");
        const click = (x) => ({ action: "click", effect: "none", x, y: 100 });
        let id = 0;
        const send = (...points) =>
          bot.receive({
            calls: points.map((x) => ({
              id: String(++id),
              name: "desktop",
              args: { steps: [click(x)] },
            })),
          });
        const both = [100, 900];
        await send(...(parallelFirst ? both : [100]));
        await send(...(parallelFirst ? [100] : both));
        assert.deepEqual(actions, [[click(100)]]);
        // A call held back for a new picture can still run on that picture.
        await send(900);
        assert.deepEqual(actions, [[click(100)], [click(900)]]);
        assert.deepEqual(errors, []);
      }
    },
  );
}

test("an input that wasn't sent can follow again, and a built-in one is never called done", async (t) => {
  const { bot, actions, answers, errors } = setup(t);
  let sent = false;
  bot.bind = () =>
    Object.assign(
      async (steps) => {
        actions.push(steps);
        return sent ? "" : "It was not sent.";
      },
      { unsent: () => !sent },
    );
  bot.observe = async () => "";
  const ws = await start(bot);
  const call = async (id, step) => {
    ws.message({
      toolCall: {
        functionCalls: [{ id, name: "desktop", args: { steps: [step] } }],
      },
    });
    await flush();
  };
  const output = () => results(ws)[0].response.output;
  await bot.ask("Open the second result");
  const click = { action: "click", effect: "none", x: 500, y: 500 };
  await call("a", click);
  assert.match(output(), /was not sent/);
  sent = true;
  await call("b", click);
  assert.equal(actions.length, 2);
  // It ran now, so the same one again is a duplicate.
  await call("c", click);
  assert.equal(actions.length, 2);
  assert.match(output(), /duplicate was skipped/);
  // The first one closes the turn that sent the call.
  ws.message({ serverContent: { turnComplete: true } });
  ws.message({
    serverContent: {
      outputTranscription: { text: "It’s open." },
      turnComplete: true,
    },
  });

  sent = false;
  answers.length = 0;
  bot.audio(Buffer.alloc(640));
  await flush();
  ws.message({
    serverContent: { inputTranscription: { text: "Scroll up." } },
  });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  await call("d", { action: "scroll", effect: "none", dy: -600 });
  assert.equal(actions.length, 3);
  assert.deepEqual(answers, []);
  assert.match(errors.at(-1), /target changed/);
});

test("a final scroll transcript corrects direction, then closes the turn without a second input", async (t) => {
  const { bot, actions, answers } = setup(t);
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  ws.message({ serverContent: { inputTranscription: { text: "Scroll up." } } });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  assert.equal(actions.length, 0);
  const scroll = {
    name: "desktop",
    id: "scroll",
    args: {
      steps: [
        { action: "scroll", effect: "none", dy: 600 },
        { action: "press", effect: "none", text: "space" },
      ],
    },
  };
  ws.message({ toolCall: { functionCalls: [scroll] } });
  await flush();
  assert.deepEqual(actions, [[{ action: "scroll", dy: -600 }]]);
  assert.deepEqual(answers, ["Done"]);
  assert.equal(results(ws)[0].scheduling, "SILENT");
  ws.message({ toolCall: { functionCalls: [{ ...scroll, id: "later" }] } });
  assert.equal(actions.length, 1);
});

test("exact OpenRouter voice actions return a result without another response request", async (t) => {
  const { bot, actions } = setup(t, "routerlive");
  const ws = await start(bot);
  bot.audio(Buffer.alloc(960));
  await flush();
  ws.message({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "Press space.",
  });
  ws.message({
    type: "response.done",
    response: {
      status: "completed",
      output: [
        {
          type: "function_call",
          name: "desktop",
          status: "completed",
          call_id: "abc",
          arguments: JSON.stringify({
            steps: [{ action: "press", effect: "none", text: "enter" }],
          }),
        },
      ],
    },
  });
  await flush();
  assert.deepEqual(actions, [[{ action: "press", text: "space" }]]);
  assert.equal(ws.sent.at(-1).item.type, "function_call_output");
  assert(!ws.sent.some((e) => e.type === "response.create"));
});

test("the label reader can relocate a mark but cannot authorize a click", async (t) => {
  const { bot, actions, errors } = setup(t, "gemini", {
    findLabel: async (frame, target) => {
      assert.equal(frame, blue);
      assert.equal(target, "Play button");
      return { x: 400, y: 700 };
    },
  });
  const ws = await start(bot);
  await bot.ask("Point to the Play button.");
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(actions, [
    [{ action: "label", text: "Play button", x: 400, y: 700 }],
  ]);
  await bot.ask("Point to the Play button.");
  ws.message({
    toolCall: {
      functionCalls: [
        {
          ...call,
          id: "two",
          args: {
            steps: [{ action: "click", effect: "none", x: 500, y: 500 }],
          },
        },
      ],
    },
  });
  await flush();
  assert.equal(actions.length, 1);
  assert.match(errors[0], /pointing request/);
});

test("Stop while checking a label prevents a late mark", async (t) => {
  let release, signal;
  const { bot, actions } = setup(t, "gemini", {
    findLabel: (image, text, abort) => {
      signal = abort;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  const ws = await start(bot);
  await bot.ask("Point to the Play button.");
  ws.message({ toolCall: { functionCalls: [call] } });
  bot.close();
  assert(signal.aborted);
  release({ x: 345, y: 123 });
  await flush();
  assert.equal(actions.length, 0);
});

test("only unique, confident, whole lines can refine a label", () => {
  const { matchLabel } = require("../app/pointing");
  const word = {
    text: "Pause",
    confidence: 0.91,
    flags: 3,
    rect: { left: 5, right: 25, top: 30, bottom: 50 },
  };
  const find = (words) => matchLabel(words, "the pause button", 100, 200);
  assert.deepEqual(find([word]), { x: 150, y: 200 });
  assert.equal(find([word, word]), null);
  assert.equal(find([{ ...word, confidence: 0.3 }]), null);
  assert.equal(find([{ ...word, flags: 1, text: "Press" }, word]), null);
  assert.equal(find([{ ...word, text: "Paused" }]), null);
  const line = (...texts) =>
    texts.map((text, i) => ({
      ...word,
      text,
      flags: i === texts.length - 1 ? 3 : 1,
      rect: { left: 40 * i, right: 40 * i + 30, top: 30, bottom: 50 },
    }));
  const copy = line("Copy");
  const copyLink = line("Copy", "link");
  const link = (words) => matchLabel(words, "the copy link", 100, 200);
  assert.deepEqual(link(copyLink), { x: 350, y: 200 });
  assert.deepEqual(link(copy), { x: 150, y: 200 });
  assert.equal(link([...copy, ...copyLink]), null);
});

test("Gemini pairs the first tool with the exact screen and holds back parallel input", async (t) => {
  for (const multiple of [false, true]) {
    const sent = [];
    const frames = [blue, red];
    const { bot, actions, errors } = setup(t, "gemini", {
      frame: async () => frames.shift(),
      observe: async () => "",
      bind: (frame) => async (steps) => {
        sent.push({ frame, steps });
      },
    });
    const ws = await start(bot);
    await bot.ask("show me");
    ws.message({
      toolCall: {
        functionCalls: multiple ? [call, { ...call, id: "two" }] : [call],
      },
    });
    await flush();
    assert.deepEqual(actions, []);
    assert.deepEqual(sent, [{ frame: blue, steps: label }]);
    assert.deepEqual(errors, []);
    const { functionResponses } = ws.sent.find(
      (m) => m.toolResponse,
    ).toolResponse;
    assert.deepEqual(
      functionResponses.map(({ id }) => id),
      multiple ? [call.id, "two"] : [call.id],
    );
    if (multiple)
      assert.match(functionResponses[1].response.output, /^Not sent\./);
  }
});

test("both Gemini transports preserve a bound control and detect the same target with a fresh ref", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    const sent = [];
    const compared = [];
    const { bot, actions, errors } = setup(t, provider, {
      controlRefs: true,
      observe: async () => "Latest control",
      zoom: assert.fail,
      bind: () =>
        Object.assign(async (steps) => sent.push(steps), {
          forComparison: (steps) => {
            compared.push(steps[0].ref);
            return [{ action: "click", effect: "none", x: 50, y: 200 }];
          },
        }),
    });
    const ws = await start(bot);
    assert.match(JSON.stringify(ws.sent[0]), /click_control/);
    assert.doesNotMatch(JSON.stringify(ws.sent[0]), /"zoom"/);
    await bot.ask("Open the Share menu");
    const select = (ref) => [{ action: "click_control", ref, effect: "none" }];
    for (const id of ["c111111111111-1", "c222222222222-1"]) {
      const args = { steps: select(id) };
      ws.message(
        bot.direct
          ? { toolCall: { functionCalls: [{ id, name: "desktop", args }] } }
          : {
              type: "response.done",
              response: {
                status: "completed",
                output: [
                  {
                    type: "function_call",
                    name: "desktop",
                    status: "completed",
                    call_id: id,
                    arguments: JSON.stringify(args),
                  },
                ],
              },
            },
      );
      await flush();
    }
    assert.deepEqual(sent, [select("c111111111111-1")]);
    assert.deepEqual(compared, ["c111111111111-1", "c222222222222-1"]);
    assert.deepEqual(errors, []);
    assert.deepEqual(actions, []);
  }
});

test("Gemini can restore missing spaces only where matching visible text confirms a split", async (t) => {
  const { bot, answers, actions, status } = setup(t);
  const ws = await start(bot);
  async function reply(chunks, parts) {
    await bot.ask("Read that back");
    for (const text of chunks)
      ws.message({ serverContent: { outputTranscription: { text } } });
    for (const part of parts)
      ws.message({ serverContent: { modelTurn: { parts: [part] } } });
    ws.message({ serverContent: { turnComplete: true } });
    return answers.at(-1);
  }
  const chunks = ["Ya", "buscaste", "eso:", "las", "fotos", "telé", "fono."];
  assert.equal(
    await reply(chunks, [
      { text: "Ya buscaste eso:" },
      { text: " las fotos teléfono." },
    ]),
    "Ya buscaste eso: las fotos teléfono.",
  );
  assert.equal(await reply(chunks, []), chunks.join(""));
  assert.equal(
    await reply(["co", "mputer"], [{ text: "co mputer", thought: true }]),
    "computer",
  );
  assert.equal(
    await reply(["5", "00"], [{ text: "5 00", thought: "true" }]),
    "500",
  );
  assert.equal(
    await reply(["New", "York"], [{ text: "New York is a city" }]),
    "NewYork",
  );
  assert.equal(
    await reply(["Open", "sky"], [{ text: "O pen sky" }]),
    "Opensky",
  );
  assert.equal(
    await reply(["500", " grams."], [{ text: "50 0 grams." }]),
    "500 grams.",
  );
  assert.equal(await reply(["東京", "駅"], []), "東京駅");
  assert.equal(
    await reply(
      [],
      [
        { text: "Some private thought", thought: true },
        { text: "A different reply." },
      ],
    ),
    "Done",
  );
  assert(!status.some((s) => s.includes("private thought")));
  assert.deepEqual(actions, []);
});

test("OpenRouter silence cannot confirm a click held for a new picture", async (t) => {
  const ran = [];
  const { bot, answers } = setup(t, "routerlive", {
    bind: () => async (plan) => {
      const { steps, note } = upToNextLook(plan);
      ran.push(...steps);
      return note;
    },
  });
  await start(bot);
  const first = { action: "open", effect: "none", text: "calculator" };
  const second = { action: "click", effect: "none", x: 800, y: 100 };
  const send = (id, steps) =>
    bot.receive({ calls: [{ id, name: "desktop", args: { steps } }] });
  await bot.ask("Open Calculator and click 8");
  await send("a", [first, second]);
  // Skipping a duplicate plan doesn't complete the part that was held.
  await send("again", [first, second]);
  await bot.receive({ done: true });
  assert.deepEqual(ran, [first]);
  assert.deepEqual(answers, ["Paused. Ask to continue."]);
  await bot.ask("Open Calculator and click 8");
  await send("b", [first, second]);
  await send("c", [second]);
  await bot.receive({ done: true });
  assert.deepEqual(ran, [first, first, second]);
  assert.equal(answers.at(-1), "Done");
});

test("Gemini hears which part of a repeated plan is still missing", async (t) => {
  const click = (x) => ({ action: "click", x, y: 100, effect: "none" });
  const ran = [];
  const { bot, answers, errors } = setup(t, "gemini", {
    bind: () => async (plan) => {
      const { steps, note } = upToNextLook(plan);
      ran.push(...steps);
      return note;
    },
  });
  const asking = bot.ask("Tick both boxes");
  await flush();
  const { ws } = bot;
  ws.open();
  ws.message({ setupComplete: {} });
  await asking;
  const call = async (id, steps) => {
    ws.message({
      toolCall: { functionCalls: [{ id, name: "desktop", args: { steps } }] },
    });
    for (let i = 0; i < 20; i++) await flush();
    return results(ws)[0].response.output;
  };
  const both = [click(100), click(900)];
  assert.match(await call("one", both), /Step 2 and later were not sent/);
  assert.match(await call("two", both), /^The first part .* only the rest\.$/);
  assert.equal(await call("three", [click(900)]), "Executed");
  assert.deepEqual(ran, both, "Each click goes out once");
  // Now all of it ran.
  assert.match(await call("four", [click(900)]), /already ran.* Stop/);
  assert.deepEqual([ran.length, answers, errors], [2, [], []]);
});

test("every plan that Gemini can use earns another chance, and nothing goes out twice", async (t) => {
  const click = (x) => [{ action: "click", x, y: 100, effect: "none" }];
  const ran = [];
  const { bot, answers, errors } = setup(t, "gemini", {
    bind: () => async (steps) => void ran.push(steps[0].x),
  });
  const ws = await start(bot);
  await bot.ask("Tick the boxes");
  let id = 0;
  const send = async (steps) => {
    const from = ws.sent.length;
    ws.message({
      toolCall: {
        functionCalls: [{ id: "c" + ++id, name: "desktop", args: { steps } }],
      },
    });
    for (let i = 0; i < 20; i++) await flush();
    if (ws.sent.length > from) return results(ws)[0].response.output;
  };
  const wrong = [{ action: "open", text: "Blender", effect: "none" }];
  for (const x of [100, 300, 500]) {
    assert.match(await send(wrong), /^Nothing ran\. Unsupported app\./);
    assert.equal(await send(click(x)), "Executed");
  }
  // It still knows what ran before the mistake.
  await send(wrong);
  assert.match(await send(click(500)), /already ran/);
  assert.deepEqual([ran, answers, errors], [[100, 300, 500], [], []]);
  await send(wrong);
  await send(wrong);
  assert.deepEqual([ran.length, errors], [3, ["Unsupported app"]]);
  assert.equal(ws.readyState, 3);
});

test("a call that Gemini sends while another one runs is answered, not sent", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    const running = Promise.withResolvers();
    const ran = [];
    const { bot, answers, errors } = setup(t, provider, {
      bind: () => async (steps) => {
        ran.push(...steps);
        await running.promise;
      },
    });
    const ws = await start(bot);
    await bot.ask("Tick both boxes");
    const call = (id, x) => {
      const args = { steps: [{ action: "click", x, y: 100, effect: "none" }] };
      ws.message(
        bot.direct
          ? { toolCall: { functionCalls: [{ id, name: "desktop", args }] } }
          : {
              type: "response.done",
              response: {
                status: "completed",
                output: [
                  {
                    type: "function_call",
                    call_id: id,
                    name: "desktop",
                    status: "completed",
                    arguments: JSON.stringify(args),
                  },
                ],
              },
            },
      );
    };
    call("one", 100);
    await flush();
    call("two", 900);
    await flush();
    const sent = JSON.stringify(ws.sent.at(-1));
    assert.match(sent, /"two"/);
    assert.match(sent, /Not sent\. Send one call at a time/);
    running.resolve();
    for (let i = 0; i < 20; i++) await flush();
    assert.deepEqual(
      ran.map(({ x }) => x),
      [100],
    );
    assert.match(JSON.stringify(ws.sent), /"one"/);
    assert.deepEqual([answers, errors], [[], []]);
    // It looks at the new picture first. Then the second one goes out.
    call("three", 900);
    for (let i = 0; i < 20; i++) await flush();
    assert.equal(ran.length, 2);
  }
});

test("the picture after a step can cut Gemini off, but that is nobody speaking", async (t) => {
  const run = async () => {
    const all = setup(t);
    const ws = await start(all.bot);
    await all.bot.ask("Open the report");
    ws.message({ serverContent: { outputTranscription: { text: "I’ll op" } } });
    ws.message({ toolCall: { functionCalls: [call] } });
    await flush();
    assert.equal(all.actions.length, 1);
    return { ...all, ws };
  };
  const { ws, answers, errors, cancelled } = await run();
  ws.message({ serverContent: { interrupted: true } });
  ws.message({ serverContent: { turnComplete: true } });
  assert.deepEqual([answers, cancelled()], [[], 0]);
  ws.message({
    serverContent: { outputTranscription: { text: "It’s open." } },
  });
  ws.message({ serverContent: { turnComplete: true } });
  assert.deepEqual([answers, errors], [["It’s open."], []]);

  // Both can come in one message.
  const together = await run();
  together.ws.message({
    serverContent: { interrupted: true, turnComplete: true },
  });
  assert.deepEqual([together.answers, together.cancelled()], [[], 0]);
  together.ws.message({
    serverContent: { outputTranscription: { text: "It’s open." } },
  });
  together.ws.message({ serverContent: { turnComplete: true } });
  assert.deepEqual([together.answers, together.errors], [["It’s open."], []]);

  // Somebody who speaks still stops it, also in that moment.
  const spoken = await run();
  spoken.ws.message({ voiceActivity: { type: "ACTIVITY_START" } });
  assert.deepEqual([spoken.answers, spoken.cancelled()], [["Listening…"], 1]);
  const later = await run();
  later.ws.message({ serverContent: { turnComplete: true } });
  later.ws.message({ serverContent: { interrupted: true } });
  assert.deepEqual([later.answers, later.cancelled()], [["Listening…"], 1]);
});

test("a lost Gemini answer is asked for again, at most twice, and never called done", async (t) => {
  const views = [blue, red, red];
  let missed = 0;
  const { bot, actions, answers, errors } = setup(t, "gemini", {
    frame: async () => views.shift() ?? blue,
    missed: () => missed++,
  });
  const ws = await start(bot);
  const lost = async () => {
    ws.message({ serverContent: { turnComplete: true } });
    await flush();
  };
  await bot.ask("Open the report");
  assert.equal(picture(ws), "Ymx1ZQ==");
  const asked = ws.sent.length;
  await lost();
  assert.equal(ws.sent.length, asked + 1);
  assert.equal(picture(ws), "cmVk", "It looks again first");
  assert.equal(
    ws.sent.at(-1).clientContent.turns[0].parts[1].text,
    "Open the report",
  );
  // The second answer has a step in it, and the one after that is lost too.
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  await lost();
  const next = ws.sent.at(-1);
  assert.deepEqual(answers, []);
  await lost();
  assert.deepEqual(
    ws.sent.at(-1).clientContent.turns[0].parts[1],
    next.clientContent.turns[0].parts[1],
    "It never hears the whole request again after a step",
  );
  await lost();
  assert.deepEqual(answers, []);
  await lost();
  assert.deepEqual(answers, ["Paused. Ask to continue."]);
  assert.equal(actions.length, 1);

  await bot.ask("Open the report");
  for (let i = 0; i < 3; i++) await lost();
  assert.deepEqual([missed, answers.length, errors], [1, 1, []]);
  assert.equal(bot.turn, null);
});

test("a lost answer to a spoken request is asked for again, but noise isn't", async (t) => {
  let view = blue;
  const missed = [],
    bound = [];
  const { bot, answers, errors } = setup(t, "gemini", {
    frame: async () => view,
    missed: (quiet) => missed.push(quiet),
    observe: async () => "",
    bind: (frame) => async () => void bound.push(frame),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  const lost = async () => {
    ws.message({ serverContent: { turnComplete: true } });
    await flush();
  };
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  const sent = ws.sent.length;
  await lost();
  assert.deepEqual([ws.sent.length, missed, answers], [sent, [true], []]);

  ws.message({
    serverContent: { inputTranscription: { text: "Open the report." } },
  });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  view = red;
  await lost();
  assert.equal(picture(ws), "cmVk");
  // The transcript can be wrong, so it stays out of what's asked.
  assert(!JSON.stringify(ws.sent.at(-1)).includes("report"));
  const click = { action: "click", effect: "none", x: 500, y: 500 };
  ws.message({
    toolCall: { functionCalls: [{ ...call, args: { steps: [click] } }] },
  });
  await flush();
  assert.deepEqual(bound, [red], "The click belongs to the newer picture");
  assert.deepEqual([missed, answers, errors], [[true], [], []]);
});

test("Gemini pauses after 20 rounds instead of calling it a failure", async (t) => {
  const { bot, actions, errors } = setup(t);
  const ws = await start(bot);
  await bot.ask("Play the game");
  for (let i = 0; i <= 20; i++) {
    const steps = [{ action: "click", effect: "none", x: i, y: 5 }];
    ws.message({
      toolCall: {
        functionCalls: [{ ...call, id: "call-" + i, args: { steps } }],
      },
    });
    await flush();
    await flush();
    ws.message({ serverContent: { turnComplete: true } });
    await flush();
  }
  assert.equal(actions.length, 20);
  assert.deepEqual(errors, [longPause]);
});

test("a Live request for a key cannot turn into a click", async (t) => {
  const click = { action: "click", effect: "none", x: 100, y: 900 };
  for (const provider of ["gemini", "routerlive"])
    for (const [words, text] of [
      ["Press the Windows key.", "ctrl+escape"],
      ["Press the W key.", "w"],
      ["Press Enter.", "enter"],
      ["Press Control C.", "ctrl+c"],
    ]) {
      const { bot, actions } = setup(t, provider, { platform: "win32" });
      await start(bot);
      const hear = async () => {
        bot.audio(Buffer.alloc(bot.direct ? 640 : 960));
        await flush();
        for (const transcript of bot.direct
          ? [words.slice(0, 5), words.slice(5)]
          : [words])
          await bot.receive({ spoken: true, transcript });
      };
      const plan = (id, ...steps) =>
        bot.receive({ calls: [{ ...call, id, args: { steps } }] });
      await hear();
      assert.deepEqual(actions, []);
      await plan("wrong", click);
      assert.deepEqual(actions, []);
      // It hears which key was meant, once.
      const sent = JSON.stringify(bot.ws.sent);
      assert.match(sent, /Nothing ran\. Action did not match/);
      assert.ok(sent.includes(`Start with press ${text},`), text);
      await assert.rejects(plan("again", click), /did not match/);
      assert.deepEqual(actions, []);
    }
});
test("after one wrong step, the key that was asked for still works in Live", async (t) => {
  const { bot, actions } = setup(t, "gemini", { platform: "win32" });
  await start(bot);
  await bot.ask("Press the Windows key");
  const plan = (id, ...steps) =>
    bot.receive({ calls: [{ ...call, id, args: { steps } }] });
  await plan("wrong", { action: "press", text: "win", effect: "none" });
  assert.deepEqual(actions, []);
  assert.match(JSON.stringify(bot.ws.sent), /Start with press ctrl\+escape,/);
  const key = { action: "press", text: "ctrl+escape", effect: "send" };
  await plan("right", key);
  // The first key is pressed, so the next step is for the AI to choose.
  const next = { action: "click", effect: "none", x: 100, y: 900 };
  await plan("next", next);
  assert.deepEqual(actions, [[key], [next]]);
});
test("Live takes the same key under another name, and the steps after it", async (t) => {
  const then = { action: "type", text: "hello", effect: "none" };
  for (const [platform, words, text] of [
    ["win32", "Press Control C", "primary+c"],
    ["linux", "Press Control Shift T", "shift+primary+t"],
    ["win32", "Press Command C", "ctrl+c"],
    ["darwin", "Press Command C", "cmd+c"],
  ]) {
    const { bot, actions } = setup(t, "gemini", { platform });
    await start(bot);
    await bot.ask(words);
    const key = { action: "press", text, effect: "none" };
    await bot.receive({ calls: [{ ...call, args: { steps: [key, then] } }] });
    assert.equal(actions.length, 1, words);
    assert.equal(actions[0][0].action, "press");
    assert.deepEqual(actions[0][1], then);
  }
  // On a Mac those are two keys.
  const { bot, actions } = setup(t, "gemini", { platform: "darwin" });
  await start(bot);
  await bot.ask("Press Control C");
  const key = { action: "press", text: "primary+c", effect: "none" };
  await bot.receive({ calls: [{ ...call, args: { steps: [key] } }] });
  assert.deepEqual(actions, []);
});
test("words that can name a button, an app or more than a key stay with the AI in Live", async (t) => {
  const click = { action: "click", effect: "none", x: 100, y: 900 };
  for (const words of [
    "Press 5",
    "Press Home",
    "Press Delete",
    "Press Next",
    "Go back",
    "Open Calculator",
    "Press Enter and then click Save",
    "Don't press Enter",
  ]) {
    const { bot, actions } = setup(t, "gemini", { platform: "win32" });
    await start(bot);
    await bot.ask(words);
    await bot.receive({ calls: [{ ...call, args: { steps: [click] } }] });
    assert.deepEqual(actions, [[click]], words);
  }
});
