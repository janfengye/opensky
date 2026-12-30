const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway, Vercel } = require("../app/vercel");
const { OpenRouter, OpenRouterText } = require("../app/openrouter");
const { kind, trouble } = require("../app/trouble");
const { translate } = require("../app/i18n");
const { longPause } = require("../app/commands");

function makeClient(request, errors, Client = CustomGateway) {
  return new Client(
    "sample",
    {
      baseUrl: "http://127.0.0.1:8081/v1",
      model: "vision/model",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      done: assert.fail,
      error: (message) => errors.push(message),
    },
    request,
  );
}

test("null or non-JSON gateway responses report clean provider errors", async () => {
  const errors = [];
  await makeClient(
    async () => new Response("null", { status: 200 }),
    errors,
  ).ask("What is on screen?");
  await makeClient(
    async () => new Response("<html>proxy error</html>", { status: 200 }),
    errors,
  ).ask("What is on screen?");
  assert.equal(errors[0], "No response from Custom gateway.");
  assert.equal(errors[1], "Invalid response from Custom gateway.");
});

test("a correction arrives with the request it interrupts", async () => {
  const errors = [],
    answers = [],
    sent = [];
  const held = Promise.withResolvers();
  const client = makeClient(async (_, { body }) => {
    sent.push(JSON.parse(body).messages);
    if (sent.length === 1) return held.promise;
    return Response.json({
      choices: [{ message: { content: "It’s green now." } }],
    });
  }, errors);
  client.done = (text) => answers.push(text);
  const first = client.ask("Make the chart red");
  await new Promise(setImmediate);
  client.interrupt();
  held.reject(new DOMException("stopped", "AbortError"));
  await first;
  await client.ask("No, make it green");
  const words = ({ content }) => content[0]?.text ?? content;
  assert.deepEqual(sent[1].slice(1).map(words), [
    "Make the chart red",
    "The user interrupted this before it was finished. Some of it may be done. Continue it only if the next request is about it.",
    "No, make it green",
  ]);
  // Nothing is under way now, so another interruption adds nothing.
  const { length } = client.history;
  client.interrupt();
  assert.equal(client.history.length, length);
  assert.deepEqual(answers, ["It’s green now."]);
  assert.deepEqual(errors, []);
});

test("a correction of an interrupted request can still act on the screen", async () => {
  const sent = [];
  const held = Promise.withResolvers();
  const client = makeClient(async (_, { body }) => {
    sent.push(JSON.parse(body));
    if (sent.length === 1) return held.promise;
    return Response.json({
      choices: [{ message: { content: "It’s green now." } }],
    });
  }, []);
  client.done = () => {};
  const first = client.ask("Make the chart red");
  await new Promise(setImmediate);
  client.interrupt();
  held.reject(new DOMException("stopped", "AbortError"));
  await first;
  await client.ask("No, I meant green");
  assert.ok(sent[1].tools);
  assert.ok(sent[1].messages.at(-1).content.some((c) => c.image_url));
  // After an answer the same words are about the conversation again.
  await client.ask("No, I meant green");
  assert.equal(sent[2].tools, undefined);
});

test("truncated JSON text never reaches the final answer or history", async () => {
  const errors = [],
    answers = [];
  const client = makeClient(
    async () =>
      Response.json({
        choices: [{ finish_reason: "length", message: { content: "Cut off" } }],
      }),
    errors,
  );
  client.done = (text) => answers.push(text);
  await client.ask("Summarize this page");
  assert.deepEqual(answers, []);
  assert.deepEqual(client.history, []);
  assert.deepEqual(errors, ["The model sent an invalid response."]);
});

let calls = 0;
function toolResponse(args, finish_reason) {
  return Response.json({
    choices: [
      {
        finish_reason,
        message: {
          role: "assistant",
          tool_calls: [
            {
              id: "call-" + ++calls,
              type: "function",
              function: { name: "desktop", arguments: args },
            },
          ],
        },
      },
    ],
  });
}

test("malformed tool call arguments report clean errors instead of raw TypeError or SyntaxError", async () => {
  const errors = [];
  await makeClient(async () => toolResponse("{truncated"), errors).ask(
    "Scroll down",
  );
  await makeClient(async () => toolResponse("null"), errors).ask("Scroll down");
  assert.equal(errors[0], "Invalid tool arguments from Custom gateway.");
  assert.equal(errors[1], "Invalid tool arguments from Custom gateway.");
});

test("a truncated JSON tool reply cannot dispatch actions or capture a follow-up frame", async () => {
  const errors = [],
    actions = [];
  let frames = 0;
  const args = JSON.stringify({
    steps: [{ action: "scroll", effect: "none", dy: 90 }],
  });
  const client = makeClient(async () => toolResponse(args, "length"), errors);
  client.frame = async () => "screen-" + ++frames;
  client.act = async (steps) => actions.push(steps);
  await client.ask("Show more of this article");
  assert.deepEqual(actions, []);
  assert.equal(frames, 1);
  assert.deepEqual(errors, ["The model sent an invalid response."]);
});

test("closed ChatCompletions client ignores late ask() and duplicate fail()", async () => {
  let requests = 0;
  const errors = [];
  const client = makeClient(async () => {
    requests++;
    return Response.json({ choices: [{ message: { content: "ok" } }] });
  }, errors);
  client.close();
  client.fail("late error");
  await client.ask("Hello");
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
});

test("closed ChatCompletions client ignores late audio() frames", async () => {
  let cancels = 0,
    prepares = 0,
    requests = 0;
  const statuses = [];
  const client = makeClient(async () => {
    requests++;
    return Response.json({ text: "late" });
  }, []);
  client.cancel = () => cancels++;
  client.status = (text) => statuses.push(text);
  client.prepare = () => prepares++;
  client.close();
  const loud = Buffer.alloc(640);
  for (let i = 0; i < loud.length; i += 2) loud.writeInt16LE(12000, i);
  const quiet = Buffer.alloc(640);
  for (let i = 0; i < 4; i++) client.audio(loud);
  for (let i = 0; i < 6; i++) client.audio(quiet);
  assert.equal(cancels, 0);
  assert.deepEqual(statuses, []);
  assert.equal(prepares, 0);
  assert.equal(requests, 0);
});

const steps = '{"steps":[{"action":"click","x":125,"y":250}]}';

test("a desktop call written as text gets a local hint and never acts", async () => {
  for (const content of [
    steps,
    steps + "}\n</tool_call>",
    "<tool_call>" + steps + "</tool_call>",
  ]) {
    const errors = [],
      answers = [];
    let actions = 0,
      frames = 0;
    const client = makeClient(
      async () => Response.json({ choices: [{ message: { content } }] }),
      errors,
    );
    client.frame = async () => "image-" + ++frames;
    client.act = () => actions++;
    client.done = (answer) => answers.push(answer);
    await client.ask("Click the sample button");
    assert.equal(actions, 0);
    assert.equal(frames, 1);
    assert.deepEqual(errors, []);
    assert.equal(answers.length, 1);
    assert.ok(answers[0].startsWith(content + "\n\n"));
    assert.match(answers[0], /native tool calls/);
    assert.equal(client.history.at(-1).content, content);
  }
});

test("only a standalone desktop plan on a tool-enabled turn gets the hint", async () => {
  const errors = [],
    answers = [];
  let content;
  const client = makeClient(
    async () => Response.json({ choices: [{ message: { content } }] }),
    errors,
  );
  client.done = (answer) => answers.push(answer);
  client.tr = (text) => translate("zh-Hans", text);
  for (content of [
    "For example, " + steps,
    "```json\n" + steps + "\n```",
    '{"steps":[{"action":"mix"}]}',
    '{"steps":[{"action":"click"}],"description":"example"}',
    '{"steps":[',
  ]) {
    await client.ask("Explain this snippet");
    assert.equal(answers.at(-1), content);
  }
  content = steps;
  await client.ask("What did I just ask?");
  assert.equal(answers.at(-1), content);
  await client.ask("Click the sample button");
  assert.match(answers.at(-1), /工具调用/);
  assert.deepEqual(errors, []);
});

test("request failures use fixed messages without the key or upstream text", async () => {
  const { DeepSeek } = require("../app/deepseek");
  const options = (errors, tr) => ({
    model: "vision/model",
    preferences: "",
    tr,
    arm() {},
    cancel() {},
    status() {},
    frame: async () => "data:image/jpeg;base64,AA==",
    act: assert.fail,
    done: assert.fail,
    error: (message) => errors.push(message),
  });

  // The real fetch rejects this header before connecting and quotes it.
  const key = "sk-or-v1-sample\nsecret";
  const errors = [];
  await new OpenRouter(key, options(errors)).ask("What is on screen?");
  assert.deepEqual(errors, [
    "OpenRouter request failed. Check your network and API key.",
  ]);

  const failed = (code) =>
    Object.assign(TypeError("fetch failed"), {
      cause: Object.assign(Error("connect " + code + " " + key), { code }),
    });
  for (const [Client, label] of [
    [Vercel, "Vercel AI Gateway"],
    [DeepSeek, "DeepSeek"],
  ]) {
    for (const [error, message] of [
      [
        failed("ENOTFOUND"),
        "Could not resolve {provider}. Check your network and DNS.",
      ],
      [
        failed("ECONNREFUSED"),
        "The {provider} connection was refused. Check your network or proxy settings.",
      ],
      [
        failed("UND_ERR_CONNECT_TIMEOUT"),
        "Could not reach {provider}. Check your network or proxy settings.",
      ],
      [
        failed("CERT_HAS_EXPIRED"),
        "Could not verify the {provider} server certificate. Check your device clock or contact your network administrator.",
      ],
      [
        failed("UNKNOWN"),
        "{provider} request failed. Check your network and API key.",
      ],
      [
        new DOMException(
          "The operation was aborted due to timeout",
          "TimeoutError",
        ),
        "{provider} timed out. Try again.",
      ],
    ]) {
      for (const locale of ["en", "ko", "zh-Hans"]) {
        const tr = (text, values) => translate(locale, text, values);
        const errors = [];
        await new Client("sample", options(errors, tr), async () =>
          Promise.reject(error),
        ).ask("What is on screen?");
        const expected = translate(locale, message, { provider: label });
        assert.deepEqual(errors, [expected]);
        assert.ok(expected.includes(label));
        if (locale !== "en") assert.notEqual(expected, message);
      }
    }
  }
});

test("an interrupted gateway stream reports an incomplete reply and discards the draft", async () => {
  const message =
    "The response from {provider} ended early. Check your connection.";
  const values = { provider: "Custom gateway" };
  for (const abrupt of [true, false]) {
    for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
      const errors = [];
      let stream, preview;
      const body = new ReadableStream({
        start(controller) {
          stream = controller;
        },
      });
      const response = new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
      const client = makeClient(async () => response, errors);
      client.tr = (text, data) => translate(locale, text, data);
      client.status = (text) => (preview = text);
      const turn = client.ask("Describe this page");
      stream.enqueue(
        Buffer.from('data: {"choices":[{"delta":{"content":"Draft"}}]}\n\n'),
      );
      await new Promise(setImmediate);
      assert.equal(preview, "Draft");
      if (abrupt) stream.error(new TypeError("terminated"));
      else stream.close();
      await turn;

      const expected = translate(locale, message, values);
      assert.deepEqual(errors, [expected]);
      assert.ok(expected.includes(values.provider));
      if (locale !== "en")
        assert.notEqual(expected, translate("en", message, values));
      assert.equal(response.body.locked, false);
      assert.deepEqual(client.history, []);
    }
  }
});

test("a stream that outlasts the request deadline reports a timeout", async () => {
  const errors = [];
  const client = makeClient(async () => {
    // The 90-second request signal aborts the body read with this reason.
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(": waiting\n\n"));
      },
      pull(controller) {
        controller.error(
          new DOMException(
            "The operation was aborted due to timeout",
            "TimeoutError",
          ),
        );
      },
    });
    return new Response(body, {
      headers: { "content-type": "text/event-stream" },
    });
  }, errors);
  client.tr = (text, values) => translate("zh-Hans", text, values);
  await client.ask("What is on screen?");
  assert.deepEqual(errors, ["Custom gateway 响应超时。请重试。"]);
});

test("a server's own error never blames the model", async () => {
  for (const [status, message] of [
    [500, "Custom gateway returned 500."],
    [503, "Custom gateway returned 503."],
    [404, "Custom gateway returned 404. Check model availability."],
  ]) {
    const errors = [];
    let calls = 0;
    const client = makeClient(async () => {
      calls++;
      const error = { message: "private tool arguments" };
      return Response.json({ error }, { status });
    }, errors);
    await client.ask("What is on screen?");
    assert.deepEqual([calls, errors], [1, [message]]);
  }
});

// OpenRouter answers 403 for a used-up budget and for a request it blocked.
// https://openrouter.ai/docs/api-reference/errors
test("a used-up OpenRouter budget is called a limit, not a missing model", async () => {
  const error = (message, metadata) => ({
    error: { code: 403, message, metadata },
  });
  const limit = "OpenRouter needs more credits.";
  const other = "OpenRouter returned 403. Check model availability.";
  for (const [body, message, id] of [
    [
      error("Budget private", { limit_source: "openrouter_guardrail_budget" }),
      limit,
      "limit",
    ],
    [
      error("Private", { limit_source: "openrouter_key_limit" }),
      limit,
      "limit",
    ],
    [error("Key limit exceeded (total limit). Private"), limit, "limit"],
    [error("This model is not available in your region."), other, "other"],
    [
      error("Request blocked: private", { patterns: ["limit exceeded"] }),
      other,
      "other",
    ],
    [{ error: "private" }, other, "other"],
    [null, other, "other"],
  ])
    for (const Client of [OpenRouter, OpenRouterText]) {
      const errors = [];
      let requests = 0;
      const client = makeClient(
        async () => {
          requests++;
          return Response.json(body, { status: 403 });
        },
        errors,
        Client,
      );
      await client.ask("What is on screen?");
      assert.deepEqual([requests, errors], [1, [message]]);
      assert.equal(kind(message, "openrouter"), id);
    }
});

// What people report from Vercel, for a new account without a payment card.
test("Vercel's request for a payment card isn't called a missing model", async () => {
  const card =
    "Vercel needs a payment card on your account before it answers. Add one there, then try again.";
  const other = "Vercel AI Gateway returned 403. Check model availability.";
  const error = (type) => ({ error: { message: "private", type } });
  for (const [status, body, message] of [
    [403, error("customer_verification_required"), card],
    [403, error("access_denied"), other],
    [403, "customer_verification_required", other],
    [
      402,
      error("customer_verification_required"),
      "Vercel AI Gateway needs more credits.",
    ],
  ]) {
    const errors = [];
    let requests = 0;
    const client = makeClient(
      async () => {
        requests++;
        return Response.json(body, { status });
      },
      errors,
      Vercel,
    );
    await client.ask("What is on screen?");
    assert.deepEqual([requests, errors], [1, [message]]);
  }
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (text, values) => translate(locale, text, values);
    const page = trouble(card, { connection: "vercel", tr });
    assert.equal(page.right.act, "retry");
    assert.equal(page.text === card, locale === "en");
  }
});

test("Gemini where Google doesn't offer it leads to another AI", () => {
  const tr = (text, values) => translate("en", text, values);
  const message = "Gemini isn’t available in your location. Choose another AI.";
  for (const connection of ["google", "gemini"])
    assert.equal(trouble(message, { connection, tr }).right.act, "setup:ai");
});

test("only the first of several calls runs, and the others wait for a new screen", async () => {
  const errors = [],
    actions = [],
    answers = [],
    sent = [];
  const step = (x) => ({ action: "click", effect: "none", x, y: 200 });
  const calls = [1, 2, 3].map((n) => ({
    id: "call-" + n,
    type: "function",
    function: {
      name: "desktop",
      arguments: JSON.stringify({ steps: [step(n * 100)] }),
    },
  }));
  const client = makeClient(async (_, { body }) => {
    sent.push(JSON.parse(body).messages);
    return Response.json({
      choices: [
        {
          message:
            sent.length === 1
              ? { role: "assistant", tool_calls: calls }
              : { content: "The first box is checked." },
        },
      ],
    });
  }, errors);
  client.act = async (steps) => void actions.push(steps);
  client.done = (text) => answers.push(text);
  await client.ask("Check these three boxes");
  assert.deepEqual(actions, [[step(100)]]);
  assert.deepEqual(errors, []);
  assert.deepEqual(answers, ["The first box is checked."]);
  // Services refuse a history in which a call has no result.
  const results = sent[1].filter(({ role }) => role === "tool");
  assert.deepEqual(
    results.map((m) => m.tool_call_id),
    ["call-1", "call-2", "call-3"],
  );
  assert.equal(results[0].content, "Executed");
  for (const { content } of results.slice(1))
    assert.match(content, /^Not sent\./);
});

test("an unknown tool or a repeated call stops all calls that came with it", async () => {
  const good = toolCall("a", "desktop");
  for (const [others, expected] of [
    [[toolCall("b", "shell")], /Unsupported tool request/],
    [[toolCall("a", "desktop")], /Duplicate tool request/],
    [[toolCall("", "desktop")], /Unsupported tool request/],
    [[null], /Unsupported tool request/],
  ]) {
    const errors = [];
    await makeClient(
      async () =>
        Response.json({
          choices: [{ message: { tool_calls: [good, ...others] } }],
        }),
      errors,
    ).ask("Scroll down");
    assert.equal(errors.length, 1);
    assert.match(errors[0], expected);
  }
});
function toolCall(id, name) {
  const steps = [{ action: "scroll", effect: "none", dy: 90 }];
  return {
    id,
    type: "function",
    function: { name, arguments: JSON.stringify({ steps }) },
  };
}

test("an AI that does the same thing over and over is stopped", async () => {
  const click = (x) => ({ action: "click", x, y: 257, effect: "none" });
  const down = { action: "scroll", dy: 600, effect: "none" };
  const type = { action: "type", text: "The draft is ready.", effect: "none" };
  const press = (text) => ({ action: "press", text, effect: "none" });
  const unsure = /can’t tell if it’s finished/;
  const loop = (plans) => (round) => plans[round % plans.length];
  for (const [plan, runs] of [
    // One more bottle of milk every time, in nearly the same place.
    [(round) => [click(57 + (round % 3))], 12],
    // Something else came in between.
    [(round) => [round === 2 ? type : click(57)], 6],
    // Typing the same again and again is never what somebody wants.
    [loop([[type]]), 5],
    // The same two in turns: ten rounds, then the first one a sixth time.
    [loop([[type], [click(970)]]), 10],
    [loop([[click(57), click(480)]]), 5],
    // The same value in one cell after another.
    [loop([[type, press("tab")]]), 12],
    [loop([[type, press("down")]]), 12],
    // Enter can send it, so that isn't the next cell.
    [loop([[type, press("enter")]]), 5],
    // Reading a long page is no loop, and neither is a list of different things.
    [loop([[down]]), 20],
    [(round) => [click(40 * round)], 20],
  ]) {
    const errors = [],
      acted = [],
      done = [];
    let calls = 0;
    const client = makeClient(async () => {
      const steps = plan(calls);
      const reply = await toolResponse(JSON.stringify({ steps })).json();
      reply.choices[0].message.tool_calls[0].id = "call-" + calls++;
      return Response.json(reply);
    }, errors);
    client.act = async (steps) => void acted.push(steps);
    client.done = (text) => done.push(text);
    await client.ask("Add milk and bananas to my cart");
    assert.equal(acted.length, runs);
    if (runs === 20) assert.deepEqual(errors, [longPause]);
    else {
      assert.deepEqual(errors, []);
      assert.match(done[0], unsure);
      // The next request can continue from here.
      assert.match(client.history.at(-1).content, unsure);
    }
  }
});

test("steps that weren’t sent don’t count as repeated", async () => {
  const steps = [{ action: "click", x: 57, y: 257, effect: "none" }];
  let calls = 0,
    ran = 0;
  const client = makeClient(async () => {
    if (calls === 9)
      return Response.json({ choices: [{ message: { content: "Done." } }] });
    const reply = await toolResponse(JSON.stringify({ steps })).json();
    reply.choices[0].message.tool_calls[0].id = "call-" + calls++;
    return Response.json(reply);
  }, []);
  const done = [];
  client.done = (text) => done.push(text);
  client.bind = () => {
    const unsent = calls % 2 === 0;
    return Object.assign(async () => void (unsent || ran++), {
      unsent: () => unsent,
    });
  };
  await client.ask("Skip four songs");
  assert.equal(ran, 4);
  assert.deepEqual(done, ["Done."]);
});

test("history replays reasoning_content from thinking models between tasks", async () => {
  const sent = [],
    answers = [];
  const client = makeClient(async (_, { body }) => {
    sent.push(JSON.parse(body).messages);
    return Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            content: "Opened Notepad.",
            reasoning_content: "The user wants Notepad again.",
          },
        },
      ],
    });
  }, []);
  client.done = (text) => answers.push(text);
  await client.ask("Open Notepad.");
  await client.ask("Open the second task.");
  assert.deepEqual(answers, ["Opened Notepad.", "Opened Notepad."]);
  const replayed = sent[1].find(
    (message) =>
      message.role === "assistant" && message.content === "Opened Notepad.",
  );
  assert.ok(replayed, "the first answer is remembered");
  assert.equal(replayed.reasoning_content, "The user wants Notepad again.");
});

test("a stopped request keeps a thinking model's conversation complete", async () => {
  let asked = 0,
    sent;
  const client = makeClient(async (_, { body }) => {
    sent = JSON.parse(body).messages;
    if (++asked === 2) client.interrupt();
    return Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            content: "Done.",
            reasoning_content: "Thought " + asked,
          },
        },
      ],
    });
  }, []);
  client.done = client.cancel = () => {};
  for (const text of ["Open Notes.", "Close it.", "Open it again."])
    await client.ask(text);
  assert.deepEqual(
    sent
      .filter(({ role }) => role === "assistant")
      .map((message) => message.reasoning_content),
    ["Thought 1", ""],
  );
});

test("remembered history without reasoning_content keeps its exact shape", async () => {
  const sent = [];
  const client = makeClient(async (_, { body }) => {
    sent.push(JSON.parse(body).messages);
    return Response.json({
      choices: [{ message: { role: "assistant", content: "Done." } }],
    });
  }, []);
  client.done = () => {};
  await client.ask("Open Notepad.");
  await client.ask("Open the second task.");
  const remembered = sent[1].find(
    (message) => message.role === "assistant" && message.content === "Done.",
  );
  assert.ok(remembered, "the first answer is remembered");
  assert.deepEqual(remembered, { role: "assistant", content: "Done." });
});

// Ask with a list of replies. Each one is a message and how it finished.
async function answered(replies, { streamed, onRequest, text = "Click Save" }) {
  const log = { errors: [], acts: [], done: [], sent: [], frames: 0 };
  const client = makeClient(async (_, { body }) => {
    log.sent.push(JSON.parse(body).messages.at(-1).content);
    onRequest?.(client, log);
    const [message, finish_reason] = replies.shift();
    if (!streamed)
      return Response.json({ choices: [{ message, finish_reason }] });
    const tool_calls = message.tool_calls?.map((c, index) => ({ ...c, index }));
    const delta = { ...message, tool_calls };
    const event = { choices: [{ index: 0, delta, finish_reason }] };
    return new Response(`data: ${JSON.stringify(event)}\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  }, log.errors);
  client.frame = async () => "screen-" + ++log.frames;
  client.act = async ([{ x }]) => void log.acts.push(x);
  client.done = (answer) => log.done.push(answer);
  await client.ask(text);
  return log;
}
const clickAt = (x) =>
  JSON.stringify({ steps: [{ action: "click", x, y: 250, effect: "none" }] });
const planned = (id, args, name = "desktop") => [
  {
    tool_calls: [{ id, type: "function", function: { name, arguments: args } }],
  },
  "tool_calls",
];
const cutOff = ([message]) => [message, "length"];
const unusable = {
  "an answer that was cut off": () => cutOff([{ content: "private words" }]),
  "a plan that was cut off": (id) => cutOff(planned(id, clickAt(5))),
  "broken arguments": (id) => planned(id, '{"steps":[private words'),
  "arguments that are a list": (id) => planned(id, "[]"),
  "an unknown tool": (id) => planned(id, clickAt(5), "shell"),
  "a position outside the screen": (id) => planned(id, clickAt(1920)),
  // It would land wherever the person's mouse is.
  "a click that only names its target": (id) =>
    planned(id, '{"steps":[{"action":"click","text":"Save","effect":"none"}]}'),
  "an empty answer": () => [{ content: "" }, "stop"],
};
for (const streamed of [false, true]) {
  const way = streamed ? "as a stream" : "in one piece";
  test(`a request to replace steps sent as text also asks for each effect (${way})`, async () => {
    const steps = [
      { action: "open", text: "browser" },
      { action: "wait", seconds: 1.5 },
      { action: "press", key: "primary+l" },
      { action: "type", text: "private words" },
      { action: "press", key: "enter" },
      { action: "wait", seconds: 2 },
    ];
    const text = planned(
      "first",
      JSON.stringify({ steps: JSON.stringify(steps) }),
    );
    const log = await answered(
      [text, planned("second", JSON.stringify({ steps }))],
      { streamed },
    );
    assert.deepEqual(log.acts, []);
    assert.equal(log.sent.length, 2);
    assert.match(log.errors[0], /invalid response/);
    const hint = log.sent[1].at(-1).text;
    assert.match(hint, /JSON array/);
    assert.match(hint, /every step an effect/);
    assert.doesNotMatch(JSON.stringify(log.sent), /private words/);

    const fixed = await answered(
      [text, planned("new", clickAt(100)), [{ content: "Saved" }, "stop"]],
      { streamed },
    );
    assert.deepEqual(
      [fixed.acts, fixed.errors, fixed.done],
      [[100], [], ["Saved"]],
    );
  });

  test(`every unusable reply can be corrected, but not twice in a row (${way})`, async () => {
    for (const [why, wrong] of Object.entries(unusable)) {
      const right = [100, 300, 500];
      const replies = right.flatMap((x) => [
        wrong("wrong-" + x),
        planned("right-" + x, clickAt(x)),
      ]);
      const saved = [{ content: "Saved" }, "stop"];
      const log = await answered([...replies, saved], { streamed });
      const { errors, acts, done } = log;
      assert.deepEqual([errors, acts, done], [[], right, ["Saved"]], why);
      // It hears why, on the same screen, and never what it sent.
      assert.deepEqual(log.sent[1].slice(0, -1), log.sent[0], why);
      assert.match(
        log.sent[1].at(-1).text,
        /^Nothing ran in your last call\. ./,
      );
      assert.doesNotMatch(JSON.stringify(log.sent), /private words/);

      for (const before of [[], [planned("first", clickAt(100))]]) {
        const twice = await answered(
          [...before, wrong("a"), wrong("b"), saved],
          {
            streamed,
          },
        );
        assert.equal(twice.sent.length, before.length + 2, why);
        assert.deepEqual(twice.acts, before.length ? [100] : [], why);
        // Silence after a step that worked can mean that the AI is finished.
        if (before.length && why === "an empty answer") {
          assert.deepEqual([twice.errors, twice.done.length], [[], 1]);
          assert.match(twice.done[0], /can’t tell if it’s finished/);
          continue;
        }
        assert.equal(twice.errors.length, 1, why);
        assert.deepEqual(twice.done, [], why);
      }
    }
  });

  test(`a filtered reply, a used call ID and Stop end the request at once (${way})`, async () => {
    const first = () => planned("first", clickAt(100));
    for (const [bad, expected] of [
      [[{ content: "private words" }, "content_filter"], /invalid response/],
      [
        [planned("new", clickAt(5))[0], "content_filter"],
        /invalid response|Unsupported tool request/,
      ],
      [planned("first", clickAt(5)), /Duplicate tool request/],
      [planned("first", clickAt(1920)), /Duplicate tool request/],
    ]) {
      const log = await answered([first(), bad], { streamed });
      assert.deepEqual([log.sent.length, log.acts], [2, [100]]);
      assert.equal(log.errors.length, 1);
      assert.match(log.errors[0], expected);
    }
    for (const wrong of Object.values(unusable)) {
      const log = await answered([first(), wrong("late"), first()], {
        streamed,
        onRequest: (client, { sent }) =>
          sent.length === 2 && client.interrupt(),
      });
      assert.deepEqual([log.sent.length, log.acts], [2, [100]]);
      assert.deepEqual([log.errors, log.done], [[], []]);
    }
  });
}

test("corrections count toward the 20 rounds, however many there are", async () => {
  const replies = Array.from({ length: 21 }, (_, i) =>
    planned("call-" + i, clickAt(i % 2 ? i * 40 : 1920)),
  );
  const log = await answered(replies, { text: "Play the game" });
  assert.deepEqual([log.sent.length, log.acts.length], [20, 10]);
  assert.deepEqual(log.errors, [longPause]);
});
