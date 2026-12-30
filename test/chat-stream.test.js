const test = require("node:test");
const assert = require("node:assert/strict");
const { readMessage } = require("../app/chat-stream");
const { OpenRouter } = require("../app/openrouter");
const { Vercel } = require("../app/vercel");

const headers = { "Content-Type": "Text/Event-Stream ; charset=utf-8" };
const response = (data) => new Response(data, { headers });
const event = (data) => "data: " + JSON.stringify(data) + "\n\n";
const delta = (part = {}, finish_reason = null) =>
  event({ choices: [{ index: 0, delta: part, finish_reason }] });
const tool = (args, name = "desktop") => ({
  index: 0,
  id: "call-1",
  type: "function",
  function: { name, arguments: args },
});
const calls = (...parts) => ({ tool_calls: parts });
const finish = delta({}, "tool_calls");
const args = JSON.stringify({
  steps: [{ action: "scroll", effect: "none", dy: 200 }],
});

function streaming() {
  let source;
  const state = { cancelled: 0 };
  const body = new ReadableStream({
    start(controller) {
      source = controller;
    },
    cancel() {
      state.cancelled++;
    },
  });
  state.send = (text) => source.enqueue(Buffer.from(text));
  state.response = response(body);
  return state;
}

test("non-streaming gateways keep complete JSON and headerless mocks", async () => {
  const message = { role: "assistant", content: "Hello", provider: "custom" };
  const payload = { choices: [{ message }] };
  assert.deepEqual(await readMessage(Response.json(payload)), message);
  assert.equal(await readMessage({ json: async () => payload }), message);
  assert.equal(await readMessage({ json: async () => ({}) }), undefined);
});

test("an empty reply cannot hide an error or invalid choice metadata", async () => {
  for (const payload of [
    { error: { message: "private" } },
    { type: "error", choices: [] },
    { choices: {} },
    { choices: [null] },
    { choices: [{}, {}] },
    { choices: [{ error: "private" }] },
    { choices: [{ index: 1 }] },
    { choices: [{ finish_reason: "length" }] },
    { choices: [{ message: "private" }] },
    { choices: [{ message: [] }] },
    [],
  ]) {
    await assert.rejects(readMessage(Response.json(payload)), {
      message: "The model sent an invalid response.",
    });
  }
  for (const empty of [
    {},
    { choices: [] },
    { choices: [{ finish_reason: "stop" }] },
  ])
    assert.equal(await readMessage(Response.json(empty)), undefined);
});

test("JSON answers require a successful finish when the gateway reports one", async () => {
  const message = { role: "assistant", content: "A partial answer" };
  const choice = { index: 0, message, finish_reason: "stop" };
  for (const tool_calls of [undefined, null, []]) {
    const payload = {
      choices: [{ ...choice, message: { ...message, tool_calls } }],
    };
    const answer = await readMessage(Response.json(payload));
    assert.equal(answer.content, message.content);
  }
  for (const result of [
    { error: "private", choices: [choice] },
    { choices: [{ ...choice, error: "private" }] },
    { choices: [{ ...choice, message: { ...message, error: "private" } }] },
    { choices: [{ ...choice, message: { ...message, tool_calls: {} } }] },
    ...["length", "content_filter", "tool_calls", "error", null].map(
      (finish_reason) => ({ choices: [{ ...choice, finish_reason }] }),
    ),
  ])
    await assert.rejects(readMessage(Response.json(result)), {
      message: "The model sent an invalid response.",
    });
});

test("JSON tool replies respect the finish reason and preserve gateway metadata", async () => {
  const message = {
    role: "assistant",
    ...calls({ ...tool(args), extra_content: { signature: "opaque" } }),
  };
  const choice = { index: 0, message, finish_reason: "tool_calls" };
  for (const entry of [choice, { message }])
    assert.deepEqual(
      await readMessage(Response.json({ choices: [entry] })),
      message,
    );
  for (const result of [
    { choices: [choice, choice] },
    { choices: [{ ...choice, index: 1 }] },
    { error: { message: "private" }, choices: [choice] },
    { type: "error", choices: [choice] },
    { choices: [{ ...choice, error: "private" }] },
    { choices: [{ ...choice, message: { ...message, error: "private" } }] },
    { choices: [{ ...choice, message: { ...message, function_call: {} } }] },
    { choices: [{ ...choice, message: { ...message, refusal: "private" } }] },
    { choices: [{ ...choice, message: { ...message, role: "user" } }] },
    ...["length", "content_filter", "error", null].map((finish_reason) => ({
      choices: [{ ...choice, finish_reason }],
    })),
  ])
    await assert.rejects(readMessage(Response.json(result)), {
      message: "The model sent an invalid response.",
    });
});

test("only the terminal choice releases a tool, without waiting for usage or EOF", async () => {
  const stream = streaming();
  const previews = [];
  const read = readMessage(stream.response, undefined, (text) =>
    previews.push(text),
  );
  const extra = { google: { thought_signature: "signed" } };
  const details = [{ type: "reasoning.encrypted", data: "opaque" }];
  stream.send(
    ": OPENROUTER PROCESSING\n\n" +
      delta({ role: "assistant", reasoning_details: details }),
  );
  stream.send(
    delta(calls({ ...tool(args.slice(0, 8), "desk"), extra_content: extra })),
  );
  stream.send(
    delta(
      calls({ index: 0, function: { name: "top", arguments: args.slice(8) } }),
    ),
  );
  // The arguments are already valid JSON, but the response is still open.
  let ready = false;
  read.then(() => {
    ready = true;
  });
  await new Promise(setImmediate);
  assert.equal(ready, false);
  stream.send(finish);
  const result = await read;
  assert.deepEqual(result, {
    role: "assistant",
    content: null,
    reasoning_details: details,
    tool_calls: [
      {
        id: "call-1",
        type: "function",
        function: { name: "desktop", arguments: args },
        extra_content: extra,
      },
    ],
  });
  assert.deepEqual(previews, []);
  assert.equal(stream.cancelled, 1);
  assert.equal(stream.response.body.locked, false);
});

test("streams accumulated display text across UTF-8 and CRLF boundaries", async () => {
  const stream = streaming();
  const previews = [];
  const read = readMessage(stream.response, undefined, (text) =>
    previews.push(text),
  );
  const text =
    ": keepalive\r\nid: update\r\n" +
    'data: {"choices": [\r\ndata: {"delta":{"content":"오늘"}}]}\r\n\r\n' +
    delta({ content: " 🌻" }, "stop").replaceAll("\n", "\r");
  for (const byte of Buffer.from(text)) stream.send([byte]);
  assert.deepEqual(await read, { role: "assistant", content: "오늘 🌻" });
  assert.deepEqual(previews, ["오늘", "오늘 🌻"]);
  assert.equal(stream.cancelled, 1);
});

test("a blank call ID after the first piece keeps the original", async () => {
  // Qwen repeats the ID and name as empty strings on every later piece.
  const later = (text, id = "") =>
    delta(calls({ index: 0, id, function: { name: "", arguments: text } }));
  const first = delta(calls(tool(args.slice(0, 8))));
  const { index: _index, ...whole } = tool(args);
  const message = await readMessage(
    response(first + later(args.slice(8, 20)) + later(args.slice(20)) + finish),
  );
  assert.deepEqual(message.tool_calls, [whole]);

  // A blank piece doesn't let another ID in, and a call still needs one.
  const rest = args.slice(8);
  for (const data of [
    first + later("") + later(rest, "call-2") + finish,
    first + later(rest, " ") + finish,
    first + later(rest, 1) + finish,
    delta(calls({ ...tool(args.slice(0, 8)), id: "" })) + later(rest) + finish,
  ])
    await assert.rejects(readMessage(response(data)), {
      message: "Unsupported tool request.",
    });
});

test("a tool may finish with its final fragment in the same event", async () => {
  const data =
    event({ choices: [], usage: {} }) +
    delta(calls(tool(args)), "tool_calls") +
    "data: [DONE]\n\n";
  const message = await readMessage(response(data));
  assert.equal(message.tool_calls[0].function.arguments, args);
});

test("several calls in one reply stay apart", async () => {
  const second = { ...tool(args), index: 1, id: "call-2" };
  const { index: _first, ...one } = tool(args);
  const { index: _second, ...two } = second;
  for (const data of [
    delta(calls(tool(args), second), "tool_calls"),
    delta(calls(tool(args))) + delta(calls(second)) + finish,
    delta(calls(tool(args.slice(0, 8)))) +
      delta(calls({ ...second, function: { name: "desktop" } })) +
      delta(
        calls(
          { index: 1, function: { arguments: args } },
          { index: 0, function: { arguments: args.slice(8) } },
        ),
      ) +
      finish,
  ]) {
    const message = await readMessage(response(data));
    assert.deepEqual(message.tool_calls, [one, two]);
  }
});

// Google ends a streamed call like an answer, and doesn't number several.
test("a complete call counts when the service only says that the reply is over", async () => {
  const extra_content = { google: { thought_signature: "signed" } };
  const { index, ...one } = { ...tool(args), extra_content };
  const { extra_content: _, ...two } = { ...one, id: "call-2" };
  const end = delta({ role: "assistant" }, "stop");
  for (const [data, expected] of [
    [delta(calls(one)) + end, [one]],
    [delta(calls(one), "stop"), [one]],
    [delta(calls(tool(args))) + end, [tool(args)]],
    [delta(calls(one, two)) + end, [one, two]],
    [delta(calls(one)) + delta(calls(two)) + end, [one, two]],
    // Pieces without a number go on with the last call.
    [
      delta(calls({ ...one, function: { name: "desktop" } })) +
        delta(calls({ function: { arguments: args.slice(0, 8) } })) +
        delta(calls({ id: "call-1", function: { arguments: args.slice(8) } })) +
        delta(calls({ ...two, function: { name: "desktop" } })) +
        delta(calls({ id: "", function: { arguments: args } })) +
        end,
      [one, two],
    ],
  ]) {
    const { tool_calls } = await readMessage(response(data));
    assert.deepEqual(
      tool_calls,
      expected.map(({ index, ...call }) => call),
    );
  }
  // Also in one piece.
  const message = { role: "assistant", ...calls(one) };
  const choices = [{ index: 0, message, finish_reason: "stop" }];
  assert.deepEqual(await readMessage(Response.json({ choices })), message);
});

test("refuses partial, conflicting and failed tool streams", async () => {
  const pending = delta(calls(tool(args)));
  for (const data of [
    pending,
    pending + "data: [DONE]\n\n",
    pending + finish.trimEnd(),
    pending + delta({}, "length"),
    pending + delta({}, "content_filter"),
    pending + delta({}, "error"),
    delta(calls(tool('{"private":'))) + delta({}, "stop"),
    delta(calls({ ...tool(args), id: "" })) + delta({}, "stop"),
    pending + delta({ refusal: "no" }, "tool_calls"),
    pending + delta({ error: "private" }, "tool_calls"),
    event({ id: "one", choices: [{ delta: calls(tool(args)) }] }) +
      event({
        id: "two",
        choices: [{ delta: {}, finish_reason: "tool_calls" }],
      }),
    pending + event({ error: { message: "private" }, choices: [] }) + finish,
    pending + "event: error\ndata: {}\n\n" + finish,
    pending + "data: private\n\n" + finish,
    pending + delta(calls({ index: 1 })) + finish,
    pending + delta(calls({ ...tool("[]"), index: 1, id: "b" })) + finish,
    delta(calls({ ...tool(args), index: 1 })) + finish,
    delta(calls({ ...tool(args), index: -1 })) + finish,
    delta(calls({ ...tool(args), index: "0" })) + finish,
    pending + delta(calls({ id: "call-2", index: 0 })) + finish,
    delta(calls(tool(args), tool(args))) + finish,
    delta(calls({ ...tool(args), type: "command" })) + finish,
    event({ choices: [{ index: 1, delta: calls(tool(args)) }] }) + finish,
    event({ choices: [{ delta: calls(tool(args)) }, { delta: {} }] }) + finish,
    delta(calls(tool('{"private":'))) + finish,
    delta(calls(tool("[]"))) + finish,
    delta(calls(tool({}))) + finish,
    delta(calls({ ...tool(args), id: "" })) + finish,
    delta({ content: "Text only" }, "tool_calls"),
  ]) {
    await assert.rejects(readMessage(response(data)), (error) => {
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
  }
});

test("a limit or failure in the middle of a reply says what it is", async () => {
  // The format is OpenRouter's: https://openrouter.ai/docs/api-reference/errors
  const failure = (code) => ({
    id: "gen-1",
    error: { code, message: "private", metadata: { error_type: "private" } },
    choices: [{ index: 0, delta: { content: "" }, finish_reason: "error" }],
  });
  const limit = "OpenRouter rate limit reached. Try again shortly.";
  const failed = "The model stream failed.";
  for (const [code, message] of [
    [429, limit],
    ["429", limit],
    ["rate_limit_exceeded", limit],
    ["insufficient_quota", limit],
    ["credit_balance_exhausted", limit],
    ["project_spend_limit_exceeded", limit],
    [402, "OpenRouter needs more credits."],
    [502, "OpenRouter returned 502."],
    ["server_error", "OpenRouter returned 500."],
    // The key was already accepted, and anything else could be private.
    [401, failed],
    [400, failed],
    [200, failed],
    [5e10, failed],
    ["token_limit_exceeded", failed],
    ["private", failed],
    [{ private: 429 }, failed],
    [null, failed],
    [undefined, failed],
  ]) {
    const pending = delta(calls(tool(args)));
    for (const data of [
      ": OPENROUTER PROCESSING\n\n" + event(failure(code)),
      pending + event(failure(code)) + finish,
      pending + "event: error\n" + event(failure(code)) + finish,
      pending + "event: error\n" + event({ code, message: "private" }) + finish,
    ])
      await assert.rejects(
        readMessage(response(data), undefined, undefined, "OpenRouter"),
        { message },
      );
  }
  // An error without details, or with some that can't be read, is still one.
  const pending = delta(calls(tool(args)));
  for (const data of ["", "data: null\n", "data: private\n"])
    await assert.rejects(
      readMessage(response(pending + "event: error\n" + data + "\n" + finish)),
      (error) => !/private/.test(error.message),
    );
  // Some close the connection without the empty line that ends an event.
  for (const data of ["", "data: {", 'data: {"message":"private"}\n'])
    await assert.rejects(
      readMessage(response(pending + "event: error\n" + data)),
      { message: failed },
    );
});

test("a limit in a reply that arrives in one piece says what it is", async () => {
  const error = { code: 429, message: "private" };
  for (const payload of [
    { error },
    { choices: [{ index: 0, error, finish_reason: "error" }] },
  ])
    await assert.rejects(
      readMessage(Response.json(payload), undefined, undefined, "OpenRouter"),
      { message: "OpenRouter rate limit reached. Try again shortly." },
    );
});

test("a failure on a streamed choice keeps its reason and drops a pending call", async () => {
  for (const [code, message] of [
    [429, "OpenRouter rate limit reached. Try again shortly."],
    ["insufficient_quota", "OpenRouter rate limit reached. Try again shortly."],
    [402, "OpenRouter needs more credits."],
    [502, "OpenRouter returned 502."],
    ["unknown", "The model sent an invalid response."],
  ]) {
    const error = { code, message: "private" };
    const payload = { choices: [{ index: 0, error, finish_reason: "error" }] };
    const pending = delta(calls(tool(args)));
    for (const reply of [
      Response.json(payload),
      response(pending + event(payload) + finish),
    ])
      await assert.rejects(
        readMessage(reply, undefined, undefined, "OpenRouter"),
        { message },
      );
  }
});

test("Stop cancels an idle reader and prevents a buffered finish from escaping", async () => {
  for (const waiting of [true, false]) {
    const controller = new AbortController();
    const stream = streaming();
    const read = readMessage(stream.response, controller.signal, () =>
      controller.abort(),
    );
    if (waiting) {
      stream.send(delta(calls(tool(args))));
      await new Promise(setImmediate);
      controller.abort();
    } else {
      stream.send(
        delta({ content: "Wait" }) + delta(calls(tool(args)), "tool_calls"),
      );
    }
    await assert.rejects(read, { name: "AbortError" });
    assert.equal(stream.cancelled, 1);
    assert.equal(stream.response.body.locked, false);
  }
});

test("an aborted stream read preserves the request deadline", async () => {
  const deadline = new AbortController();
  const response = new Response(
    new ReadableStream({
      start(controller) {
        deadline.signal.addEventListener("abort", () => {
          controller.error(new DOMException("aborted", "AbortError"));
        });
      },
    }),
    { headers },
  );
  const reading = readMessage(response, deadline.signal);
  deadline.abort(new DOMException("deadline", "TimeoutError"));
  await assert.rejects(reading, { name: "TimeoutError" });
  assert.equal(response.body.locked, false);
});

// Services wrap every few letters in a few hundred bytes.
const piece = (part, finish_reason = null) =>
  event({
    id: "gen-1766700000-abcdefghijklmnopqrst",
    object: "chat.completion.chunk",
    created: 1766700000,
    model: "example/thinking-model",
    system_fingerprint: "fp_0123456789",
    choices: [{ index: 0, delta: part, logprobs: null, finish_reason }],
  });

test("a model can think for a long time before it acts", async () => {
  const thought = piece({ content: null, reasoning_content: " the" });
  const stream = streaming();
  const read = readMessage(stream.response);
  for (let i = 0; i < 100; i++) stream.send(thought.repeat(100));
  stream.send(piece(calls(tool(args))) + piece({}, "tool_calls"));
  const message = await read;
  assert.equal(message.reasoning_content, " the".repeat(10000));
  assert.equal(message.tool_calls[0].function.arguments, args);
});

test("a stream that never finishes still has a limit", async () => {
  const stream = streaming();
  const read = readMessage(stream.response);
  const pieces = piece({ reasoning_content: " the" }).repeat(3500);
  const enough = Math.ceil((16 * 1024 * 1024) / pieces.length) + 1;
  for (let i = 0; i < enough; i++) stream.send(pieces);
  await assert.rejects(read, /too large/);
  assert.equal(stream.cancelled, 1);
});

test("oversized streams stop before buffering an unterminated event", async () => {
  const stream = streaming();
  const read = readMessage(stream.response);
  stream.send("data: " + "x".repeat(1024 * 1024));
  await assert.rejects(read, /too large/);
  assert.equal(stream.cancelled, 1);
});

for (const Provider of [OpenRouter, Vercel]) {
  test(
    Provider.label + " runs a finished call before EOF and sends a fresh frame",
    async () => {
      const first = streaming(),
        next = streaming();
      const requests = [],
        actions = [],
        previews = [],
        answers = [];
      let frames = 0;
      const client = new Provider(
        "test",
        {
          model: "example",
          preferences: "",
          arm() {},
          status: (text) => previews.push(text),
          frame: async () => "screen-" + ++frames,
          observe: async (url) => "controls-" + url,
          act: async (steps) => {
            actions.push(steps);
          },
          done: (text) => answers.push(text),
          error: assert.fail,
        },
        async (_, { body }) => {
          requests.push(JSON.parse(body));
          return requests.length === 1 ? first.response : next.response;
        },
      );

      const turn = client.ask("Show more of this article");
      first.send(delta(calls(tool(args))));
      await new Promise(setImmediate);
      assert.equal(requests[0].stream, true);
      assert.deepEqual(actions, []);

      // Neither provider connection ever sends [DONE] or closes on its own.
      first.send(finish);
      await new Promise(setImmediate);
      assert.equal(first.cancelled, 1);
      assert.deepEqual(actions, [JSON.parse(args).steps]);
      assert.equal(requests[1].stream, true);
      const { messages } = requests[1];
      assert.equal(messages.at(-3).tool_calls[0].function.arguments, args);
      assert.equal(messages.at(-2).tool_call_id, "call-1");
      assert.equal(messages.at(-1).content.at(-1).image_url.url, "screen-2");
      assert.doesNotMatch(JSON.stringify(messages), /screen-1/);

      next.send(delta({ content: "All " }));
      await new Promise(setImmediate);
      assert.equal(previews.at(-1), "All ");
      assert.deepEqual(answers, []);
      next.send(delta({ content: "done" }, "stop"));
      await turn;
      assert.equal(next.cancelled, 1);
      assert.deepEqual(answers, ["All done"]);
      assert.equal(actions.length, 1);
    },
  );
}
