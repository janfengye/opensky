const test = require("node:test");
const assert = require("node:assert/strict");
const LocalVision = require("../app/local-vision");
const { trouble } = require("../app/trouble");
const { longPause } = require("../app/commands");
const { translate } = require("../app/i18n");

const ok = (data) => ({ ok: true, json: async () => data });
const studioInfo = () =>
  ok({
    data: [
      {
        id: "Qwen 4+test",
        owned_by: "monstarx-studio",
        capabilities: { vision: true },
      },
    ],
  });

function setup(overrides = {}, request) {
  const errors = [];
  const done = [];
  const client = new LocalVision(
    null,
    {
      provider: "studio",
      model: "Qwen 4+test",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,YWJj",
      act: async () => {},
      done: (text) => done.push(text),
      error: (text) => errors.push(text),
      ...overrides,
    },
    request,
  );
  return { client, errors, done };
}

test("LocalVision surfaces clean errors for JSON null and non-JSON 200 responses", async () => {
  for (const [label, response, expected] of [
    ["null json", ok(null), /Missing local model response/],
    [
      "invalid json",
      {
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      },
      /Invalid local model response/,
    ],
  ]) {
    const { client, errors, done } = setup({}, async (url) =>
      url.endsWith("/v1/models") ? studioInfo() : response,
    );
    await client.ask("describe");
    assert.equal(errors.length, 1, label);
    assert.match(errors[0], expected, label);
    assert.deepEqual(done, []);
  }
});

test("the bar explains when Ollama answered but the model cannot see", async () => {
  const { client, errors } = setup(
    { provider: "ollama", model: "test", frame: assert.fail },
    async () => ok({ capabilities: ["completion"] }),
  );
  await client.ask("Describe this window");
  assert.match(errors[0], /vision support/);
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (text, values) => translate(locale, text, values);
    const options = { connection: "ollama", platform: "win32", tr };
    const page = trouble(errors[0], options);
    assert.equal(page.text, tr(errors[0]));
    if (locale !== "en") assert.notEqual(page.text, errors[0]);
    assert.equal(page.right.act, "setup:ai");
    const other = trouble(errors[0] + " Extra details", options);
    assert.equal(other.id, "server");
    assert.doesNotMatch(other.text, /Extra details/);
  }
});

test("LocalVision explains a local model timeout instead of the abort message", async () => {
  const { client, errors, done } = setup({}, async (url) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  });
  await client.ask("describe");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /local model took more than 120 seconds/);
  assert.deepEqual(done, []);
});

for (const provider of ["ollama", "studio"]) {
  test(
    provider + " reports a timeout while reading a typed reply",
    async (t) => {
      const deadline = new AbortController();
      const timeout = AbortSignal.timeout;
      t.mock.method(AbortSignal, "timeout", (ms) =>
        ms === 120000 ? deadline.signal : timeout(ms),
      );
      let requestSignal;
      const { client, errors, done } = setup(
        { provider, model: provider === "studio" ? "Qwen 4+test" : "test" },
        async (url, options) => {
          if (url.endsWith("/v1/models")) return studioInfo();
          if (url.endsWith("/api/show"))
            return ok({ capabilities: ["vision"] });
          requestSignal = options.signal;
          return {
            ok: true,
            async json() {
              // The body reader can throw AbortError even when the combined
              // request signal still carries the original timeout reason.
              deadline.abort(new DOMException("deadline", "TimeoutError"));
              throw new DOMException("aborted", "AbortError");
            },
          };
        },
      );
      await client.ask("Describe this page");
      assert.equal(requestSignal.reason, deadline.signal.reason);
      assert.equal(errors.length, 1);
      assert.match(errors[0], /local model took more than 120 seconds/);
      const tr = (text, values) => translate("en", text, values);
      const options = { connection: provider, platform: "win32", tr };
      const page = trouble(errors[0], options);
      assert.equal(page.text, errors[0]);
      assert.equal(page.left.act, "setup:ai");
      assert.equal(page.right.act, "retry");
      // The main process remembers the untranslated template for localized errors.
      const original = errors[0].replace("120", "{seconds}");
      const translated = translate("ko", original, { seconds: 120 });
      const localized = trouble(translated, {
        ...options,
        original,
        tr: (text, values) => translate("ko", text, values),
      });
      assert.equal(localized.text, translated);
      assert.equal(trouble(errors[0] + " Extra details", options).id, "server");
      assert.equal(trouble("fetch failed", options).id, "server");
      assert.deepEqual(done, []);
    },
  );
}

for (const phase of ["headers", "body"]) {
  test(
    "an expired local model reply cannot move the pointer after late " + phase,
    async (t) => {
      const deadline = new AbortController();
      const timeout = AbortSignal.timeout;
      t.mock.method(AbortSignal, "timeout", (ms) =>
        ms === 120000 ? deadline.signal : timeout(ms),
      );
      const expire = () =>
        deadline.abort(new DOMException("deadline", "TimeoutError"));
      const actions = [];
      let calls = 0,
        reads = 0;
      const { client, errors, done } = setup(
        {
          provider: "ollama",
          model: "test",
          act: (steps) => actions.push(...steps),
        },
        async (url) => {
          if (url.endsWith("/api/show"))
            return ok({ capabilities: ["vision"] });
          assert.equal(++calls, 1);
          if (phase === "headers") expire();
          return {
            ok: true,
            async json() {
              reads++;
              if (phase === "body") expire();
              const steps = [
                { action: "move", x: 200, y: 300, effect: "none" },
              ];
              return {
                message: { content: JSON.stringify({ answer: "", steps }) },
              };
            },
          };
        },
      );
      await client.ask("Move the mouse");
      assert.deepEqual(actions, []);
      assert.equal(calls, 1);
      assert.equal(reads, phase === "headers" ? 0 : 1);
      assert.deepEqual(done, []);
      assert.match(errors[0], /local model took more than 120 seconds/);
    },
  );
}

test("LocalVision accepts completed replies with or without a stop reason", async () => {
  const message = { content: "[120,190]" };
  for (const reply of [
    { message, done: true, done_reason: "stop" },
    { message, done: true },
    { choices: [{ message, finish_reason: "stop" }] },
    { choices: [{ message }] },
    { error: null, choices: [{ message: { ...message, refusal: null } }] },
  ]) {
    const provider = reply.choices ? "studio" : "ollama";
    const { client } = setup({ provider }, async () => ok(reply));
    const result = await client.complete(
      [],
      true,
      new AbortController().signal,
    );
    assert.equal(result, message.content);
  }
});

test("LocalVision never runs a click from a failed or refused reply", async () => {
  const steps = [{ action: "click", x: 560, y: 420, effect: "none" }];
  const message = { content: JSON.stringify({ answer: "", steps }) };
  const error = "Private server details";
  for (const reply of [
    { error, message, done: true, done_reason: "stop" },
    { message: { ...message, error } },
    { type: "error", choices: [{ message }] },
    { error: { message: error }, choices: [{ message }] },
    { choices: [{ error, message, finish_reason: "stop" }] },
    { choices: [{ message: { ...message, refusal: error } }] },
  ]) {
    const actions = [];
    let calls = 0;
    const { client, errors, done } = setup(
      {
        ...(reply.choices ? {} : { provider: "ollama", model: "test" }),
        act: (steps) => actions.push(...steps),
      },
      async (url) => {
        if (url.endsWith("/v1/models")) return studioInfo();
        if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
        return ++calls === 1 ? ok(reply) : ok(null);
      },
    );
    await client.ask("Click 8 in Calculator");
    assert.deepEqual(actions, []);
    assert.equal(calls, 1);
    assert.deepEqual(done, []);
    assert.deepEqual(errors, ["Invalid local model response."]);
  }
});

test("LocalVision ignores parseable steps when generation stopped early", async () => {
  const message = {
    content: JSON.stringify({
      answer: "",
      steps: [{ action: "scroll", effect: "none", dy: 90 }],
    }),
  };
  for (const reply of [
    { message, done: false },
    { message, done: true, done_reason: "length" },
    { choices: [{ message, finish_reason: "length" }] },
    { choices: [{ message, finish_reason: null }] },
    { choices: [{ message, finish_reason: "content_filter" }] },
  ]) {
    const actions = [];
    let frames = 0;
    const { client, errors, done } = setup(
      {
        ...(reply.choices ? {} : { provider: "ollama", model: "test" }),
        frame: async () => {
          frames++;
          return "data:image/jpeg;base64,YWJj";
        },
        act: async (steps) => actions.push(steps),
      },
      async (url) => {
        if (url.endsWith("/v1/models")) return studioInfo();
        if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
        return frames === 1 ? ok(reply) : ok(null);
      },
    );
    await client.ask("show more");
    assert.deepEqual(actions, []);
    assert.equal(frames, 1);
    assert.deepEqual(done, []);
    assert.deepEqual(errors, [
      "The local model stopped before finishing its reply.",
    ]);
    // The server is on, so nobody has to check that.
    for (const connection of ["ollama", "studio", "here"])
      assert.equal(
        trouble(errors[0], { connection, tr: (text) => text }).id,
        "unusable",
      );
  }
});

test("LocalVision rejects missing or malformed screen frames cleanly", async () => {
  for (const badFrame of [null, "", "not-a-data-url"]) {
    const { client, errors } = setup(
      {
        provider: "ollama",
        model: "qwen3-vl:2b-instruct",
        frame: async () => badFrame,
      },
      async (url) => {
        if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
        assert.fail("should not call /api/chat without a valid screen image");
      },
    );
    await client.ask("describe");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Missing screen image/);
  }
});

test("closed LocalVision client ignores ask, audio, and repeated fail calls", async () => {
  let requests = 0;
  const { client, errors } = setup({}, async () => {
    requests++;
    return studioInfo();
  });
  client.close();
  await client.ask("describe");
  for (let i = 0; i < 20; i++) client.audio(Buffer.alloc(640, 20));
  client.fail("late error");
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
});

test("LocalVision gives the model one retry when Opensky rejects its steps", async () => {
  const replies = [
    {
      answer: "",
      steps: [{ action: "open", effect: "none", text: "YouTube" }],
    },
    { answer: "", steps: [{ action: "open", effect: "none", text: "Safari" }] },
    { answer: "Opened", steps: [] },
  ];
  const prompts = [];
  const acted = [];
  const { client, errors, done } = setup(
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      act: async (steps) => acted.push(steps),
    },
    async (url, init) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      const { messages } = JSON.parse(init.body);
      prompts.push(messages.at(-1).content);
      return ok({ message: { content: JSON.stringify(replies.shift()) } });
    },
  );
  await client.ask("open youtube");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, ["Opened"]);
  assert.deepEqual(acted, [
    [{ action: "open", effect: "none", text: "browser" }],
  ]);
  assert.match(
    prompts[1],
    /rejected those steps before running them: Unsupported app/,
  );
});

test("LocalVision gets a new retry after every batch that can run", async () => {
  const open = (text) => ({
    answer: "",
    steps: [{ action: "open", effect: "none", text }],
  });
  const names = ["YouTube", "Safari", "YouTube", "Calculator"];
  const replies = [...names.map(open), { answer: "Opened", steps: [] }];
  const acted = [];
  const { client, errors, done } = setup(
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      act: async (steps) => acted.push(steps[0].text),
    },
    async (url) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      return ok({ message: { content: JSON.stringify(replies.shift()) } });
    },
  );
  await client.ask("open youtube and the calculator");
  assert.deepEqual([errors, done], [[], ["Opened"]]);
  assert.deepEqual(acted, ["browser", "calculator"]);
});

test("LocalVision stops after a second rejected batch without acting", async () => {
  const acted = [];
  const { client, errors } = setup(
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      act: async (steps) => acted.push(steps),
    },
    async (url) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      return ok({
        message: {
          content: JSON.stringify({
            answer: "",
            steps: [{ action: "open", effect: "none", text: "YouTube" }],
          }),
        },
      });
    },
  );
  await client.ask("open youtube");
  assert.deepEqual(acted, []);
  assert.deepEqual(errors, ["Unsupported app"]);
});

test("LocalVision keeps a cancelled turn silent and translates timeouts", async () => {
  const timedOut = async (url) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  };
  const { translate } = require("../app/i18n");
  const zh = setup(
    { tr: (text, values) => translate("zh-Hans", text, values) },
    timedOut,
  );
  await zh.client.ask("describe");
  assert.deepEqual(zh.errors, [
    "本地模型超过 120 秒未回复。请换用更小的模型或缩短请求。",
  ]);

  const { client, errors, done } = setup({}, async (url, options) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    client.interrupt();
    assert.equal(options.signal.aborted, true);
    return timedOut(url);
  });
  await client.ask("describe");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, []);
});

// The private model on this computer, with scripted replies and no server.
function onDevice(replies, overrides) {
  const requests = [];
  const actions = [];
  const { client, errors, done } = setup(
    {
      provider: "here",
      model: "qwen3-vl-2b",
      server: async () => "http://127.0.0.1:1/secret",
      act: async (steps) => void actions.push(...steps),
      ...overrides,
    },
    async (url, options) => {
      requests.push({ url, ...JSON.parse(options.body) });
      const content = replies.shift();
      assert.notEqual(content, undefined, "One request too many");
      return ok({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                typeof content === "string" ? content : JSON.stringify(content),
            },
          },
        ],
      });
    },
  );
  return { client, errors, done, requests, actions };
}

test("a question to the private model is answered and can never click", async () => {
  // Even a reply that looks like an action stays words on the screen.
  const click = '{"steps":[{"action":"click","x":500,"y":500}]}';
  const { client, errors, done, requests, actions } = onDevice([
    { kind: "answer" },
    click,
  ]);
  await client.ask("Where did I go over budget?");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, [click]);
  assert.deepEqual(actions, []);
  // Sorting the words doesn't need a picture. Answering does.
  const pictures = requests.map((r) =>
    JSON.stringify(r.messages).includes("image_url"),
  );
  assert.deepEqual(pictures, [false, true]);
  assert(requests.every((r) => r.url.startsWith("http://127.0.0.1:1/secret/")));
});

test("the private model learns from examples what it should do and what it should explain", async () => {
  const { client, errors, requests, actions } = onDevice([
    { kind: "do" },
    { steps: [{ action: "click", x: 155, y: 927, effect: "none" }] },
    { answer: "Done" },
  ]);
  await client.ask("Pause the video");
  assert.deepEqual(errors, []);
  assert.equal(actions.length, 1);
  const [sorting, task] = requests;
  const { kind } = sorting.response_format.json_schema.schema.properties;
  // Only the last message is what the person said.
  const [rules, ...examples] = sorting.messages.slice(0, -1);
  assert.deepEqual(sorting.messages.at(-1), {
    role: "user",
    content: "Pause the video",
  });
  assert.equal(rules.role, "system");
  const shown = examples.filter(({ role }) => role === "assistant");
  assert.equal(shown.length, examples.length / 2);
  assert.deepEqual(
    new Set(shown.map(({ content }) => JSON.parse(content).kind)),
    new Set(kind.enum),
  );
  // The examples must not look like earlier requests once it acts.
  assert(!JSON.stringify(task.messages).includes(examples[0].content));
});

test("a computer that reads a picture slowly gets smaller ones from then on", async (t) => {
  const frame = "data:image/jpeg;base64,b2s=";
  const less = "data:image/jpeg;base64,bGVzcw==";
  let clock = 0;
  let pause;
  t.mock.method(performance, "now", () => (clock += pause));
  // The connection closes when nobody uses it. The computer stays the same.
  const pace = {};
  const ask = async (seconds, replies, overrides) => {
    pause = seconds * 1000;
    const { client, requests, errors } = onDevice(replies, {
      frame: async () => frame,
      pace,
      smaller: (picture) => {
        assert.equal(picture, frame);
        return less;
      },
      ...overrides,
    });
    await client.ask("Where did I go over budget?");
    client.close();
    const pictures = requests.flatMap(({ messages }) =>
      messages.flatMap(({ content }) =>
        Array.isArray(content) ? [content[0].image_url.url] : [],
      ),
    );
    return { pictures, errors };
  };
  const question = [{ kind: "answer" }, "In December."];
  const scroll = { steps: [{ action: "scroll", dy: 600, effect: "none" }] };
  const task = [{ kind: "do" }, scroll, { answer: "Done" }];
  assert.deepEqual((await ask(29, question.slice())).pictures, [frame]);
  assert.deepEqual((await ask(29, task.slice())).pictures, [frame, frame]);
  // Sorting the words takes just as long here, but has no picture.
  assert.deepEqual((await ask(31, question.slice())).pictures, [frame]);
  assert.deepEqual((await ask(1, question.slice())).pictures, [less]);
  assert.deepEqual((await ask(1, task.slice())).pictures, [less, less]);
  delete pace.slow;
  assert.deepEqual((await ask(31, task.slice())).pictures, [frame, less]);
});

test("the private model’s program is replaced once it’s stuck", async () => {
  const late = async () => {
    throw new DOMException("The operation timed out", "TimeoutError");
  };
  const ask = async (reply, pace) => {
    const restarted = [];
    const { client, errors } = setup(
      {
        provider: "here",
        model: "qwen3-vl-2b",
        server: async () => "http://127.0.0.1:1/secret",
        restart: (url) => restarted.push(url),
        pace,
      },
      reply,
    );
    await client.ask("Where did I go over budget?");
    assert.equal(errors.length, 1);
    return restarted;
  };
  const own = ["http://127.0.0.1:1/secret"];
  const broken = async () => ({ ok: false, status: 500 });
  assert.deepEqual(await ask(broken, {}), own);
  // A picture that's too long for it says nothing about the program.
  const refused = async () => ({ ok: false, status: 400 });
  assert.deepEqual(await ask(refused, {}), []);
  // A slow computer can run out of time once.
  const pace = {};
  assert.deepEqual(await ask(late, pace), []);
  assert.deepEqual(await ask(late, pace), own);
});

test("the next picture is smaller after the private model ran out of time", async (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => (clock += 120000));
  const pace = {};
  const { client } = setup(
    {
      provider: "here",
      model: "qwen3-vl-2b",
      server: async () => "http://127.0.0.1:1",
      pace,
      smaller: (picture) => picture,
    },
    async (_, options) => {
      if (options.body.includes("image_url"))
        throw new DOMException("The operation timed out", "TimeoutError");
      const message = { content: '{"kind":"answer"}' };
      return ok({ choices: [{ finish_reason: "stop", message }] });
    },
  );
  await client.ask("Where did I go over budget?");
  assert.equal(pace.slow, true);
});

test("the private model never repeats a click, or claims that it worked", async () => {
  const step = {
    steps: [{ action: "click", x: 500, y: 500, effect: "none" }],
  };
  const { client, errors, done, actions } = onDevice([
    { kind: "do" },
    step,
    { steps: [{ ...step.steps[0], x: 510, y: 495 }] },
  ]);
  await client.ask("Open the Share menu");
  assert.deepEqual(errors, []);
  assert.equal(actions.length, 1);
  assert.match(done[0], /can’t tell if it’s finished/);
});

test("the private model looks again after every step", async () => {
  const add = { action: "click", x: 64, y: 252, effect: "none" };
  const { client, requests } = onDevice([
    { kind: "task" },
    { steps: [add] },
    { answer: "Done" },
  ]);
  await client.ask("Add bananas to my cart");
  // Its server only accepts one step, so a list can't hold the same click twice.
  const [, steps] = requests[1].response_format.json_schema.schema.anyOf;
  assert.equal(steps.properties.steps.maxItems, 1);
});

test("the private model stops when it goes back and forth", async () => {
  const click = (x) => ({ action: "click", x, y: 225, effect: "none" });
  const say = { action: "type", text: "The draft is ready.", effect: "none" };
  for (const [one, two] of [
    [click(938), click(905)],
    [say, click(957)],
  ]) {
    const near = two.x ? { ...two, x: two.x + 9 } : two;
    const { client, errors, done, actions } = onDevice([
      { kind: "task" },
      ...[one, two, one, near].map((step) => ({ steps: [step] })),
    ]);
    await client.ask("Make Chrome my default browser");
    assert.deepEqual(errors, []);
    assert.deepEqual(actions, [one, two, one]);
    assert.match(done[0], /can’t tell if it’s finished/);
  }
});

test("the private model can press a key or scroll a few times", async () => {
  const tab = { action: "press", text: "tab", effect: "none" };
  const down = { action: "scroll", dy: 600, effect: "none" };
  for (const step of [tab, down])
    for (const [times, end] of [
      [3, /^Done$/],
      [5, /^Done$/],
      [6, /can’t tell if it’s finished/],
    ]) {
      const { client, errors, done, actions } = onDevice([
        { kind: "task" },
        ...Array(times).fill({ steps: [step] }),
        { answer: "Done" },
      ]);
      await client.ask("Go on");
      assert.deepEqual(errors, []);
      assert.deepEqual(actions, Array(Math.min(times, 5)).fill(step));
      assert.match(done[0], end);
    }
});

test("waiting doesn't let the private model repeat a click", async () => {
  const add = { action: "click", x: 64, y: 252, effect: "none" };
  const wait = { action: "wait", effect: "none" };
  const { client, errors, done, actions } = onDevice([
    { kind: "task" },
    ...[add, wait, wait, add].map((step) => ({ steps: [step] })),
  ]);
  await client.ask("Add bananas to my cart");
  assert.deepEqual(errors, []);
  assert.deepEqual(
    actions.map(({ action }) => action),
    ["click", "wait", "wait"],
  );
  assert.match(done[0], /can’t tell if it’s finished/);
});

test("the private model may come back to a button when something else changed", async () => {
  const step = (x) => ({ action: "click", x, y: 225, effect: "none" });
  const path = [100, 500, 100, 800].map(step);
  const { client, errors, done, actions } = onDevice([
    { kind: "task" },
    ...path.map((step) => ({ steps: [step] })),
    { answer: "Done" },
  ]);
  await client.ask("Turn on both options");
  assert.deepEqual(errors, []);
  assert.deepEqual(actions, path);
  assert.deepEqual(done, ["Done"]);
});

test("the private model may choose a click again that wasn't sent", async () => {
  const reply = {
    steps: [{ action: "click", x: 500, y: 500, effect: "none" }],
  };
  const sent = [];
  let calls = 0;
  const { client, errors, done } = onDevice(
    [{ kind: "do" }, reply, reply, reply],
    {
      observe: async () => "",
      bind: () => {
        const unsent = ++calls === 1;
        return Object.assign(
          async (steps) => {
            if (unsent) return "It was not sent.";
            sent.push(steps);
          },
          { unsent: () => unsent },
        );
      },
    },
  );
  await client.ask("Open the Share menu");
  assert.deepEqual(errors, []);
  assert.equal(sent.length, 1);
  assert.match(done[0], /can’t tell if it’s finished/);
});

test("a rejected plan cannot erase the private model's last click", async () => {
  const step = { action: "click", x: 510, y: 312, effect: "none" };
  const { client, actions, done, errors } = onDevice([
    { kind: "do" },
    { steps: [step] },
    { steps: [{ action: "open", text: "unlisted-app", effect: "none" }] },
    { steps: [step] },
  ]);
  await client.ask("Show the sharing panel");
  assert.deepEqual(errors, []);
  assert.deepEqual(actions, [step]);
  assert.match(done[0], /can’t tell if it’s finished/);
});

test("the private model finishes when it says so", async () => {
  const { client, done, actions } = onDevice([
    { kind: "do" },
    { steps: [{ action: "scroll", dy: 600, effect: "none" }] },
    { answer: "Done" },
  ]);
  await client.ask("Go down a bit on this page");
  assert.equal(actions.length, 1);
  assert.deepEqual(done, ["Done"]);
});

test("Stop during private model startup skips sorting and leaves the next turn alone", async () => {
  const startup = Promise.withResolvers();
  let starts = 0;
  const { client, requests, actions, done, errors } = onDevice(
    [{ kind: "answer" }, "A blank editor."],
    {
      server: () => {
        starts++;
        return startup.promise;
      },
    },
  );
  const first = client.ask("Open the Share menu");
  client.interrupt();
  startup.resolve("http://127.0.0.1:1/secret");
  await first;
  assert.equal(starts, 1);
  assert.deepEqual(requests, []);
  await client.ask("Describe this window");
  assert.deepEqual(done, ["A blank editor."]);
  assert.deepEqual(actions, []);
  assert.deepEqual(errors, []);
});

test("stopping the private model while it sorts prevents everything after it", async () => {
  const { client, requests, actions, done, errors } = onDevice([
    { kind: "do" },
  ]);
  const request = client.request;
  client.request = (...args) => {
    const reply = request(...args);
    client.close();
    return reply;
  };
  await client.ask("Open the Share menu");
  assert.equal(requests.length, 1);
  assert.deepEqual(actions, []);
  assert.deepEqual(done, []);
  assert.deepEqual(errors, []);
});

test("the on-device schema allows references only with sharing, and compares fresh refs by position", async () => {
  const select = (ref) => [{ action: "click_control", ref, effect: "none" }];
  for (const shared of [true, false]) {
    const sent = [];
    const { client, requests, actions, done, errors } = onDevice(
      [
        { kind: "do" },
        { steps: select("c111111111111-1") },
        { steps: select("c222222222222-1") },
      ],
      {
        controlRefs: shared,
        observe: async () => (shared ? "Latest control" : ""),
        bind: () =>
          Object.assign(async (steps) => sent.push(steps), {
            forComparison: () => [
              { action: "click", effect: "none", x: 50, y: 200 },
            ],
          }),
      },
    );
    await client.ask("Open the Share menu");
    const schema = requests[1].response_format.json_schema.schema;
    assert.equal(JSON.stringify(schema).includes("click_control"), shared);
    assert.deepEqual(actions, []);
    assert.deepEqual(sent, shared ? [select("c111111111111-1")] : []);
    if (shared) {
      assert.deepEqual(errors, []);
      assert.match(done[0], /can’t tell if it’s finished/);
    } else {
      assert.deepEqual(errors, ["Unsupported action"]);
      assert.equal(
        requests.length,
        2,
        "a rejected ref cannot trigger a replan",
      );
    }
  }
});

test("a model in Studio pauses after 20 rounds instead of calling it a failure", async () => {
  let calls = 0;
  const acted = [];
  const { client, errors } = setup(
    { act: async (steps) => void acted.push(steps) },
    async (url) => {
      if (url.endsWith("/v1/models")) return studioInfo();
      const steps = [{ action: "click", effect: "none", x: ++calls, y: 5 }];
      return ok({
        choices: [
          { message: { content: JSON.stringify({ answer: "", steps }) } },
        ],
      });
    },
  );
  await client.ask("Play the game");
  assert.equal(acted.length, 20);
  assert.deepEqual(errors, [longPause]);
});
