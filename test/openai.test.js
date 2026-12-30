const test = require("node:test");
const assert = require("node:assert/strict");
const { OpenAI, Google } = require("../app/openai");
const { endpoint } = require("../app/local-services");
const { defaults } = require("../app/providers");
const { kind, trouble } = require("../app/trouble");

const stream = (...events) =>
  new Response(
    events
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
const completed = (...output) => ({
  type: "response.completed",
  response: { status: "completed", output },
});
const message = (text) => ({
  type: "message",
  role: "assistant",
  content: [{ type: "output_text", text }],
});
const call = (steps, id = "call-1") => ({
  type: "function_call",
  status: "completed",
  call_id: id,
  name: "desktop",
  arguments: JSON.stringify({ steps }),
});
const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "xx" };
function client(request, overrides = {}) {
  const log = { done: [], errors: [], statuses: [], acts: [] };
  let frames = 0;
  const bot = new OpenAI(
    "synthetic",
    {
      model: defaults.openai,
      preferences: "Be brief.",
      arm() {},
      cancel() {},
      status: (text) => log.statuses.push(text),
      frame: async () => "data:image/jpeg;base64,frame" + ++frames,
      act: async (steps) => void log.acts.push(steps),
      error: (text) => log.errors.push(text),
      done: (text) => log.done.push(text),
      ...overrides,
    },
    request,
  );
  return { bot, log };
}

test("OpenAI gets the Responses format, with storage off and reasoning replayed", async () => {
  const bodies = [];
  const { bot, log } = client(async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer synthetic");
    const body = JSON.parse(init.body);
    bodies.push(body);
    return bodies.length === 1
      ? stream(
          completed(
            reasoning,
            call([{ action: "scroll", effect: "none", dy: 600 }]),
          ),
        )
      : stream(
          { type: "response.output_text.delta", delta: "Fin" },
          { type: "response.output_text.delta", delta: "ished" },
          completed(message("Finished")),
        );
  });
  await bot.ask("Go down twice");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.acts, [[{ action: "scroll", effect: "none", dy: 600 }]]);
  assert.deepEqual(log.done, ["Finished"]);
  assert(log.statuses.includes("Fin"));
  const [first, second] = bodies;
  assert.equal(first.store, false);
  assert.equal(first.parallel_tool_calls, false);
  assert.match(first.instructions, /Be brief\./);
  assert.equal(first.tools[0].name, "desktop");
  assert.deepEqual(first.input[0].content, [
    { type: "input_text", text: "Go down twice" },
    { type: "input_image", image_url: "data:image/jpeg;base64,frame1" },
  ]);
  assert.deepEqual(second.input.slice(1, 4), [
    reasoning,
    call([{ action: "scroll", effect: "none", dy: 600 }]),
    { type: "function_call_output", call_id: "call-1", output: "Executed" },
  ]);
  // Only the newest screen is sent again.
  assert(!JSON.stringify(second.input).includes("frame1"));
  assert(JSON.stringify(second.input).includes("frame2"));
});

test("OpenAI replies that stop early, fail or ask for two actions never act", async () => {
  const act = call([{ action: "scroll", effect: "none", dy: 600 }]);
  for (const events of [
    [{ type: "response.output_item.done", item: act }],
    [{ type: "response.failed", response: { error: { message: "secret" } } }],
    [{ type: "response.incomplete" }],
    [{ type: "error", message: "secret" }],
    [completed({ ...act, status: "incomplete" })],
    [
      completed(
        act,
        call([{ action: "scroll", effect: "none", dy: 1 }], "call-2"),
      ),
    ],
    [completed({ ...act, name: "shell" })],
    [completed({ ...act, arguments: '{"steps":[{"action":"nope"}]}' })],
    [completed()],
  ]) {
    const { bot, log } = client(async () => stream(...events), {
      act: assert.fail,
    });
    await bot.ask("Do it");
    assert.equal(log.errors.length, 1);
    assert(!log.errors[0].includes("secret"));
    assert.deepEqual(log.done, []);
  }
});

test("a limit in the middle of an OpenAI reply is called a limit", async () => {
  const act = call([{ action: "scroll", effect: "none", dy: 600 }]);
  const limit = "OpenAI rate limit reached. Try again shortly.";
  const failed = (code) => ({
    type: "response.failed",
    response: { status: "failed", error: { code, message: "secret" } },
  });
  for (const [event, message] of [
    [failed("rate_limit_exceeded"), limit],
    [{ type: "error", code: "insufficient_quota", message: "secret" }, limit],
    [failed("server_error"), "OpenAI returned 500."],
    [failed("invalid_prompt"), "The model stream failed."],
  ]) {
    let requests = 0;
    const { bot, log } = client(
      async () => {
        requests++;
        return stream(
          { type: "response.output_item.done", item: act },
          event,
          completed(act),
        );
      },
      { act: assert.fail },
    );
    await bot.ask("Go down");
    assert.deepEqual([requests, log.errors, log.done], [1, [message], []]);
  }
});

test("OpenAI can send a reply again that ran out of room, but not one that was filtered", async () => {
  const act = call([{ action: "scroll", effect: "none", dy: 600 }]);
  const cut = (reason) => ({
    type: "response.incomplete",
    response: { incomplete_details: { reason }, output: [act] },
  });
  for (const [reason, sent] of [
    ["max_output_tokens", 3],
    ["content_filter", 1],
  ]) {
    const replies = [cut(reason), completed(act), completed(message("Down"))];
    let requests = 0;
    const { bot, log } = client(async () => stream(replies[requests++]));
    await bot.ask("Go down");
    assert.equal(requests, sent);
    assert.equal(log.acts.length, sent === 3 ? 1 : 0);
    assert.deepEqual(log.done, sent === 3 ? ["Down"] : []);
    assert.equal(log.errors.length, sent === 3 ? 0 : 1);
  }
});

test("Stop during an OpenAI reply drops the action", async () => {
  let release;
  const { bot, log } = client(
    async () => {
      await new Promise((resolve) => (release = resolve));
      return stream(
        completed(call([{ action: "scroll", effect: "none", dy: 600 }])),
      );
    },
    { act: assert.fail },
  );
  const asked = bot.ask("Do it");
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  bot.interrupt();
  release();
  await asked;
  assert.deepEqual([log.done, log.errors], [[], []]);
});

test("OpenAI and Google only get the words, never the recording", async () => {
  for (const Client of [OpenAI, Google]) {
    const sent = [];
    const bot = new Client(
      "synthetic",
      {
        model: "mock",
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,AA==",
        act: assert.fail,
        error: assert.fail,
        done() {},
      },
      async (url, init) => {
        if (url === endpoint("whisper") + "/inference")
          return Response.json({ text: "What is this page about?" });
        assert.equal(url, Client.endpoint);
        sent.push(init.body);
        return Client === OpenAI
          ? stream(completed(message("A budget")))
          : new Response(
              'data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"A budget"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
              { headers: { "Content-Type": "text/event-stream" } },
            );
      },
    );
    await bot.ask(null, "data:audio/wav;base64,YXVkaW8=");
    assert.equal(sent.length, 1);
    assert.match(sent[0], /What is this page about/);
    assert(!sent[0].includes("YXVkaW8="));
  }
});

// As Google really sends it: the call in one piece without a number, then an
// end that says “stop”.
test("Google clicks, sees the result and answers", async () => {
  const sent = [],
    acts = [],
    done = [];
  const event = (delta, finish) =>
    `data: ${JSON.stringify({ id: "a", choices: [{ delta: { role: "assistant", ...delta }, ...finish, index: 0 }] })}\n\n`;
  const steps = [{ action: "click", x: 100, y: 250, effect: "none" }];
  const extra_content = { google: { thought_signature: "signed" } };
  const call = {
    extra_content,
    function: { arguments: JSON.stringify({ steps }), name: "desktop" },
    id: "call_1839541",
    type: "function",
  };
  const replies = [{ tool_calls: [call] }, { content: "Saved" }];
  const bot = new Google(
    "synthetic",
    {
      model: defaults.google,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,frame" + sent.length,
      act: async (steps) => void acts.push(steps),
      error: assert.fail,
      done: (text) => done.push(text),
    },
    async (_, { body }) => {
      sent.push(JSON.parse(body).messages);
      return new Response(
        event(replies.shift()) +
          event({}, { finish_reason: "stop" }) +
          "data: [DONE]\n\n",
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  );
  await bot.ask("Click Save");
  assert.deepEqual(
    acts.map(([{ action, x }]) => [action, x]),
    [["click", 100]],
  );
  assert.deepEqual(done, ["Saved"]);
  // It gets its own call back as it was, signature included.
  const own = sent[1].find((message) => message.tool_calls);
  assert.deepEqual(own.tool_calls, [call]);
});

// What people report from this address: a deleted, wrong or expired key gets a
// 400 that only says so in its text, and a leaked one a 403.
test("a key that Google refuses is called a key, whatever the status", async () => {
  const reason = (message, status) => ({
    error: { code: 400, message, status, details: ["private"] },
  });
  const invalid = (message) => reason(message, "INVALID_ARGUMENT");
  const key = "Check your Google API key.";
  const model = "Google returned 400. Check model availability.";
  const location = "User location is not supported for the API use.";
  for (const [status, body, message, id] of [
    [400, [invalid("Please pass a valid API key")], key, "key"],
    [400, [invalid("API key expired. Please renew the API key.")], key, "key"],
    [
      400,
      invalid("API key not valid. Please pass a valid API key."),
      key,
      "key",
    ],
    [401, [invalid("Request had invalid authentication")], key, "key"],
    [403, [reason("Your API key was reported as leaked.")], key, "key"],
    [403, [reason("Your project has been denied access")], key, "key"],
    [
      400,
      [reason(location, "FAILED_PRECONDITION")],
      "Gemini isn’t available in your location. Choose another AI.",
      "other",
    ],
    [400, [invalid("private")], model, "other"],
    [400, [invalid(["Please pass a valid API key"])], model, "other"],
    [400, [], model, "other"],
    [400, "{private", model, "other"],
    [400, "API key" + "x".repeat(8192), model, "other"],
    [404, [invalid("API key")], model.replace("400", "404"), "other"],
    [503, [invalid("API key")], "Google returned 503.", "failed"],
  ]) {
    const errors = [];
    let requests = 0;
    const bot = new Google(
      "synthetic",
      {
        model: defaults.google,
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,frame",
        act: assert.fail,
        error: (text) => errors.push(text),
        done: assert.fail,
      },
      async () => {
        requests++;
        const text = typeof body === "string" ? body : JSON.stringify(body);
        return new Response(text, { status });
      },
    );
    await bot.ask("Click Save");
    assert.deepEqual([requests, errors], [1, [message]]);
    assert.equal(kind(message, "google"), id);
  }
});

test("OpenAI in a country it doesn’t serve isn’t called a missing model", async () => {
  const { translate } = require("../app/i18n");
  const location =
    "OpenAI isn’t available in your location. Choose another AI.";
  const other = "OpenAI returned 403. Check model availability.";
  const error = (code) => ({ error: { code, message: "private" } });
  for (const [status, body, message] of [
    [403, error("unsupported_country_region_territory"), location],
    [403, error("model_not_found"), other],
    [403, "{private", other],
    [
      401,
      error("unsupported_country_region_territory"),
      "Check your OpenAI API key.",
    ],
  ]) {
    const errors = [];
    let requests = 0;
    const bot = new OpenAI(
      "synthetic",
      {
        model: defaults.openai,
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,frame",
        act: assert.fail,
        error: (text) => errors.push(text),
        done: assert.fail,
      },
      async () => {
        requests++;
        const text = typeof body === "string" ? body : JSON.stringify(body);
        return new Response(text, { status });
      },
    );
    await bot.ask("Click Save");
    assert.deepEqual([requests, errors], [1, [message]]);
  }
  // Another try can’t help there. Another AI can.
  for (const [connection, message] of [
    ["openai", location],
    ["api", location],
    ["google", "Gemini isn’t available in your location. Choose another AI."],
  ]) {
    const page = trouble(message, {
      connection,
      platform: "win32",
      tr: (text) => text,
    });
    assert.equal(page.text, message);
    assert.equal(page.right.act, "setup:ai");
  }
  for (const locale of ["ko", "zh-Hans", "zh-Hant"])
    assert.notEqual(translate(locale, location), location);
});

test("Stop while Google explains a refusal says nothing more", async () => {
  let cancelled = 0;
  const body = new ReadableStream({ cancel: () => void cancelled++ });
  const bot = new Google(
    "synthetic",
    {
      model: defaults.google,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,frame",
      act: assert.fail,
      error: assert.fail,
      done: assert.fail,
    },
    async () => new Response(body, { status: 400 }),
  );
  const asked = bot.ask("Click Save");
  while (!body.locked) await new Promise((resolve) => setImmediate(resolve));
  bot.interrupt();
  await asked;
  assert.equal(cancelled, 1);
});

// OpenAI streams some models only to accounts it has verified. The same request
// works in one piece.
const unverified = () =>
  Response.json(
    {
      error: {
        message:
          "Your organization must be verified to stream this model. private",
        type: "invalid_request_error",
        param: "stream",
        code: "unsupported_value",
      },
    },
    { status: 400 },
  );
const whole = (status, ...output) =>
  Response.json({ id: "resp_1", object: "response", status, output });

test("OpenAI answers in one piece if it may not stream", async () => {
  const steps = [{ action: "scroll", effect: "none", dy: 600 }];
  const sent = [];
  const replies = [
    unverified(),
    whole("completed", reasoning, call(steps)),
    whole("completed", message("Finished")),
    whole("completed", message("Hello")),
  ];
  const { bot, log } = client(async (_, { body }) => {
    sent.push(JSON.parse(body));
    return replies.shift();
  });
  await bot.ask("Go down");
  await bot.ask("Say hello");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.acts, [steps]);
  assert.deepEqual(log.done, ["Finished", "Hello"]);
  // It asks the same thing once more, and remembers it from then on.
  assert.deepEqual(
    sent.map(({ stream }) => stream),
    [true, false, false, false],
  );
  assert.deepEqual({ ...sent[1], stream: true }, sent[0]);
  assert.deepEqual(sent[2].input.slice(1, 3), [reasoning, call(steps)]);
});

test("an answer in one piece only acts if it's complete", async () => {
  const act = call([{ action: "scroll", effect: "none", dy: 600 }]);
  const json = (value) => () => Response.json(value);
  const invalid = "The model sent an invalid response.";
  for (const [reply, message] of [
    [() => whole("failed", act), "The model stream failed."],
    [() => whole("in_progress", act), invalid],
    [() => whole("completed", { ...act, status: "incomplete" }), invalid],
    [json({ output: [act] }), invalid],
    [json(null), invalid],
    [json([act]), invalid],
    [() => new Response("{private"), invalid],
    [
      json({ status: "failed", error: { code: "rate_limit_exceeded" } }),
      "OpenAI rate limit reached. Try again shortly.",
    ],
    [unverified, "OpenAI returned 400. Check model availability."],
  ]) {
    let requests = 0;
    const { bot, log } = client(
      async () => (requests++ ? reply() : unverified()),
      { act: assert.fail },
    );
    await bot.ask("Go down");
    assert.deepEqual([requests, log.errors, log.done], [2, [message], []]);
  }
});

test("OpenAI is asked again only if streaming was the reason", async () => {
  for (const error of [
    { message: "Unsupported value", param: "model" },
    { message: "stream", param: null },
    "stream",
  ]) {
    let requests = 0;
    const { bot, log } = client(async () => {
      requests++;
      return Response.json({ error }, { status: 400 });
    });
    await bot.ask("Go down");
    assert.equal(requests, 1);
    assert.deepEqual(log.errors, [
      "OpenAI returned 400. Check model availability.",
    ]);
  }
  // Stop also counts while OpenAI explains the refusal.
  let requests = 0;
  const body = new ReadableStream({ cancel() {} });
  const { bot, log } = client(async () => {
    requests++;
    return new Response(body, { status: 400 });
  });
  const asked = bot.ask("Go down");
  while (!body.locked) await new Promise((resolve) => setImmediate(resolve));
  bot.interrupt();
  await asked;
  assert.deepEqual([requests, log.errors, log.done], [1, [], []]);
});

test("a complete action decoded after the deadline cannot run", async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  let requests = 0;
  const { bot, log } = client(async () => {
    if (requests++) return stream(completed(message("Finished")));
    const reply = completed(
      call([{ action: "scroll", effect: "none", dy: 600 }]),
    );
    const response = Response.json(reply.response);
    const decode = response.json.bind(response);
    // The body is already buffered. Reading it can still succeed after timeout.
    response.json = async () => {
      const result = await decode();
      deadline.abort(new DOMException("deadline", "TimeoutError"));
      return result;
    };
    return response;
  });
  await bot.ask("Go down");
  assert.deepEqual(log.acts, []);
  assert.deepEqual([requests, log.done], [1, []]);
  assert.equal(log.errors.length, 1);
  assert.match(log.errors[0], /timed out/);
});

test("an answer in one piece that never ends is a timeout", async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  let requests = 0,
    body;
  const { bot, log } = client(
    async (_, { signal }) => {
      if (!requests++) return unverified();
      // Like the real fetch, the signal also ends the body.
      body = new ReadableStream({
        start: (it) =>
          signal.addEventListener("abort", () => it.error(signal.reason)),
      });
      return new Response(body, {
        headers: { "Content-Type": "application/json" },
      });
    },
    { act: assert.fail },
  );
  const asked = bot.ask("Go down");
  while (!body?.locked) await new Promise((resolve) => setImmediate(resolve));
  deadline.abort(new DOMException("deadline", "TimeoutError"));
  await asked;
  assert.deepEqual([requests, log.done], [2, []]);
  assert.deepEqual(log.errors, ["OpenAI timed out. Try again."]);
});
