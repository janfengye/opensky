const test = require("node:test");
const assert = require("node:assert/strict");
const { DeepSeek, deepseekModels } = require("../app/deepseek");
const { longPause } = require("../app/commands");
const {
  availableKey,
  saveConfig,
  readKey,
  credentials,
  defaults,
} = require("../app/providers");

const base = "https://api.deepseek.com";
const json = (data) => Response.json(data);
const reply = (message) => json({ choices: [{ message }] });
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
function client(request, overrides = {}) {
  return new DeepSeek(
    "sk-deepseek",
    {
      model: defaults.deepseek,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      error: assert.fail,
      done: assert.fail,
      ...overrides,
    },
    request,
  );
}

test("DeepSeek gets the model, image and tool with thinking disabled", async () => {
  const answers = [];
  await client(
    async (url, options) => {
      assert.equal(url, base + "/chat/completions");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer sk-deepseek");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "deepseek-flash");
      assert.equal(body.stream, true);
      assert.deepEqual(body.thinking, { type: "disabled" });
      assert.equal(body.parallel_tool_calls, undefined);
      assert.equal(body.messages.at(-1).content[1].type, "image_url");
      assert.equal(body.tools[0].function.name, "desktop");
      return reply({ content: "A browser window" });
    },
    { done: (answer) => answers.push(answer) },
  ).ask("What is on my screen?");
  assert.deepEqual(answers, ["A browser window"]);
});

const streamHeaders = { "Content-Type": "text/event-stream" };
function toolStream() {
  // Shaped like DeepSeek's SSE: a keep-alive comment, split arguments and
  // usage on the last content chunk instead of a separate usage event.
  const events = [
    ": keep-alive",
    { delta: { role: "assistant", content: "" } },
    {
      delta: {
        tool_calls: [
          {
            index: 0,
            id: "call_0",
            type: "function",
            function: { name: "desktop", arguments: '{"steps": [{"action"' },
          },
        ],
      },
    },
    {
      delta: {
        tool_calls: [
          {
            index: 0,
            function: {
              arguments: ': "click", "x": 867, "y": 844, "effect": "none"}]}',
            },
          },
        ],
      },
    },
    { delta: {}, finish_reason: "tool_calls", usage: true },
  ];
  const chunks = events.map((e) =>
    typeof e === "string"
      ? e + "\n\n"
      : "data: " +
        JSON.stringify({
          choices: [
            { index: 0, delta: e.delta, finish_reason: e.finish_reason },
          ],
          ...(e.usage ? { usage: { prompt_tokens: 1253 } } : {}),
        }) +
        "\n\n",
  );
  const finish = chunks.pop();
  return { pending: chunks.join(""), finish };
}

test("DeepSeek's streamed tool call runs once after the stream completes", async () => {
  const { pending, finish } = toolStream();
  const actions = [],
    answers = [];
  let calls = 0;
  await client(
    async () =>
      calls++
        ? reply({ content: "Saved" })
        : new Response(pending + finish + "data: [DONE]\n\n", {
            headers: streamHeaders,
          }),
    {
      act: async (steps) => {
        actions.push(steps);
        return "Executed";
      },
      done: (answer) => answers.push(answer),
    },
  ).ask("Click Save");
  assert.deepEqual(actions, [
    [{ action: "click", effect: "none", x: 867, y: 844 }],
  ]);
  assert.deepEqual(answers, ["Saved"]);
});

test("a DeepSeek click with complete arguments but no finish reason sends no input", async () => {
  const errors = [];
  const actions = [];
  await client(
    async () => new Response(toolStream().pending, { headers: streamHeaders }),
    {
      act: async (steps) => actions.push(steps),
      error: (message) => errors.push(message),
    },
  ).ask("Click Save");
  assert.deepEqual(actions, []);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /DeepSeek ended early/);
});

test("interrupting a queued DeepSeek click discards it and leaves the next turn usable", async () => {
  const { pending, finish } = toolStream();
  const waiting = Promise.withResolvers();
  let cancelled = 0;
  // A pull with no buffer space means the client is waiting for the finish.
  const body = new ReadableStream(
    {
      start(controller) {
        controller.enqueue(Buffer.from(pending));
      },
      pull(controller) {
        waiting.resolve(controller);
      },
      cancel() {
        cancelled++;
      },
    },
    { highWaterMark: 0 },
  );
  const actions = [],
    requests = [],
    answers = [];
  const session = client(
    async (_, options) => {
      requests.push(JSON.parse(options.body).messages);
      return requests.length === 1
        ? new Response(body, { headers: streamHeaders })
        : reply({ content: "A blank page" });
    },
    {
      act: async (steps) => actions.push(steps),
      done: (answer) => answers.push(answer),
    },
  );
  const turn = session.ask("Click Save");
  const stream = await waiting.promise;
  stream.enqueue(Buffer.from(finish));
  session.interrupt();
  await turn;
  assert.equal(cancelled, 1);
  assert.equal(body.locked, false);
  assert.equal(requests.length, 1);
  await session.ask("Describe the page");
  assert.equal(requests.length, 2);
  // The next request may correct this one, so its words stay. The click doesn’t.
  assert.doesNotMatch(JSON.stringify(requests[1]), /tool_calls|call_0/);
  assert.deepEqual(
    requests[1].map(({ role }) => role),
    ["system", "user", "assistant", "user"],
  );
  assert.match(requests[1][2].content, /interrupted.*only if the next request/);
  assert.deepEqual(actions, []);
  assert.deepEqual(answers, ["A blank page"]);
});

function desktop(id, steps) {
  return reply({
    role: "assistant",
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "desktop", arguments: JSON.stringify({ steps }) },
      },
    ],
  });
}

test("DeepSeek can correct the batch size once on the original screen", async () => {
  const step = { action: "scroll", dy: 90, effect: "none" };
  for (const invalid of [[], Array(9).fill(step)]) {
    const requests = [],
      actions = [],
      answers = [];
    let frames = 0,
      arms = 0;
    await client(
      async (_, init) => {
        requests.push(JSON.parse(init.body).messages.at(-1).content);
        if (requests.length === 1) return desktop("bad", invalid);
        if (requests.length === 2) return desktop("fixed", [step]);
        return reply({ content: "Done" });
      },
      {
        arm: () => ++arms,
        frame: async () => "frame-" + ++frames,
        bind: (frame) => (steps) => void actions.push({ frame, steps }),
        done: (answer) => answers.push(answer),
      },
    ).ask("Scroll down");
    assert.deepEqual(actions, [{ frame: "frame-1", steps: [step] }]);
    assert.deepEqual(answers, ["Done"]);
    assert.equal(frames, 2);
    assert.equal(arms, 2);
    assert.deepEqual(requests[1].slice(0, -1), requests[0]);
    assert.match(requests[1].at(-1).text, /1 to 8/);
    assert.equal(requests[2].at(-1).image_url.url, "frame-2");
  }
});

test("DeepSeek must submit a fresh list when steps are missing or text", async () => {
  const embedded = JSON.stringify([{ action: "click", x: 5, y: 10 }]);
  for (const steps of [undefined, null, embedded]) {
    const requests = [],
      answers = [];
    await client(
      async (_, init) => {
        requests.push(init.body);
        return requests.length === 1
          ? desktop("bad", steps)
          : reply({ content: "I need a clearer target." });
      },
      { done: (message) => answers.push(message) },
    ).ask("Find the button");
    assert.deepEqual(answers, ["I need a clearer target."]);
    assert.equal(requests.length, 2);
    assert.match(requests[1], /steps array/);
    assert.equal(/not as text/.test(requests[1]), steps === embedded);
    assert.doesNotMatch(requests[1], /"id":"bad"|\\"action\\"/);
  }
});

test("DeepSeek gets one correction and never repeats a rejected call", async () => {
  for (const [steps, id, expected, count] of [
    [[], "new", /Expected 1–8 actions/, 2],
    [[], "first", /Duplicate tool request/, 2],
    [
      [{ action: "scroll", effect: "none", dy: 4000 }],
      "new",
      /Invalid scroll amount/,
      2,
    ],
    ["[]", "new", /Expected 1–8 actions/, 2],
    [
      [{ action: "press", effect: "none", text: "f5" }],
      "new",
      /Unsupported shortcut/,
      2,
    ],
  ]) {
    const errors = [];
    let calls = 0;
    await client(async () => desktop(calls++ ? id : "first", steps), {
      error: (message) => errors.push(message),
    }).ask("Scroll down");
    assert.equal(calls, count);
    assert.equal(errors.length, 1);
    assert.match(errors[0], expected);
  }
});

test("DeepSeek discards a correction after Stop or a change of target", async () => {
  for (const stop of [true, false]) {
    let calls = 0;
    const errors = [];
    const bot = client(
      async () => {
        if (++calls === 1) return desktop("bad", []);
        if (stop) bot.interrupt();
        return desktop("late", [
          { action: "click", x: 5, y: 10, effect: "none" },
        ]);
      },
      {
        bind: () => () => {
          throw Error("Paused · The target changed. Ask again.");
        },
        error: (message) => errors.push(message),
      },
    );
    await bot.ask("Click the button");
    assert.equal(calls, 2);
    assert.deepEqual(
      errors,
      stop ? [] : ["Paused · The target changed. Ask again."],
    );
  }
});

test("DeepSeek counts the correction toward the 20-round limit", async () => {
  let calls = 0,
    actions = 0;
  const errors = [];
  await client(
    async () => {
      const steps = ++calls === 2 ? [] : [{ action: "wait", effect: "none" }];
      return desktop("call-" + calls, steps);
    },
    {
      act: async () => void actions++,
      error: (message) => errors.push(message),
    },
  ).ask("Wait for the page");
  assert.deepEqual(errors, [longPause]);
  assert.equal(calls, 20);
  assert.equal(actions, 19);
});

test("DeepSeek failures name DeepSeek", async () => {
  const errors = [];
  for (const status of [401, 402, 429, 500])
    await client(async () => ({ ok: false, status }), {
      error: (message) => errors.push(message),
    }).ask("What is this?");
  assert.match(errors[0], /DeepSeek API key/);
  assert.match(errors[1], /DeepSeek needs more credits/);
  assert.match(errors[2], /DeepSeek rate limit/);
  assert.match(errors[3], /DeepSeek returned 500/);
});

test("model list keeps only image models and sends the key", async () => {
  const list = await deepseekModels("sk-deepseek", async (url, init) => {
    assert.equal(url, base + "/models");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer sk-deepseek");
    assert(init.signal);
    return json({
      data: [
        null,
        { id: 17, input_modalities: ["image"] },
        { id: "bad id", input_modalities: ["image"] },
        { id: "wrong-input", input_modalities: "image" },
        { id: "deepseek-v4-pro", input_modalities: ["text"] },
        { id: "deepseek-flash", input_modalities: ["text", "image"] },
        { id: "broken", input_modalities: {} },
        { id: "deepseek-chat" },
        { id: "deepseek-a-vision", input_modalities: ["image", "text"] },
      ],
    });
  });
  assert.deepEqual(list, [
    { id: "deepseek-a-vision" },
    { id: "deepseek-flash" },
  ]);
  await assert.rejects(
    deepseekModels("bad", async () => ({ ok: false, status: 401 })),
    /DeepSeek model list unavailable/,
  );
  assert.deepEqual(
    await deepseekModels("", () => assert.fail("no request without a key")),
    [],
  );
});

test("DeepSeek saves its own key and rejects keys for other services", () => {
  const prefs = {
    provider: "deepseek",
    key: "sk-0123456789abcdef",
    preferences: "",
    model: defaults.deepseek,
  };
  const before = { gatewaySecret: "vercel-secret" };
  const config = saveConfig(before, prefs, storage, {});
  assert.equal(config.gatewaySecret, before.gatewaySecret);
  assert.equal(readKey("deepseek", config, storage, {}), prefs.key);
  const env = { DEEPSEEK_API_KEY: "sk-env" };
  assert.equal(readKey("deepseek", config, storage, env), "sk-env");
  assert.deepEqual(credentials(config, env).deepseek, {
    saved: true,
    env: "DEEPSEEK_API_KEY",
  });
  for (const [key, message] of [
    ["sk-or-v1-abc", /OpenRouter/],
    ["vck_abc", /Vercel/],
    ["AIzaSyExample", /Google/],
    ["sk-proj-abc", /OpenAI/],
  ])
    assert.throws(
      () => saveConfig({}, { ...prefs, key }, storage, {}),
      message,
    );
  assert.throws(
    () => saveConfig({}, { ...prefs, key: "" }, storage, {}),
    /Enter your DeepSeek API key/,
  );
  const after = saveConfig(
    config,
    { ...prefs, key: "", remove: true },
    storage,
    {},
  );
  assert.equal(readKey("deepseek", after, storage, {}), "");
  assert.equal(after.gatewaySecret, before.gatewaySecret);
});

test("a DeepSeek key is detected last, after the existing services", () => {
  assert.equal(availableKey({}, { DEEPSEEK_API_KEY: "sk-x" }), "deepseek");
  assert.equal(
    availableKey({}, { DEEPSEEK_API_KEY: "sk-x", AI_GATEWAY_API_KEY: "vck_x" }),
    "vercel",
  );
});
