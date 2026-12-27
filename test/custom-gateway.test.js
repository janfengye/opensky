const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { normalizeBaseUrl } = require("../app/gateway-url");
const { saveConfig, credentials, readKey } = require("../app/providers");
const { CustomGateway } = require("../app/vercel");
const { endpoint } = require("../app/local-services");

const root = "https://gateway.example.com/team/v1";
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
const save = (config, changes = {}, env = {}) =>
  saveConfig(
    config,
    {
      provider: "custom",
      model: "@org/vision+local",
      baseUrl: root,
      autoListen: true,
      preferences: "",
      ...changes,
    },
    storage,
    env,
  );
const key = (config, env = {}) => readKey("custom", config, storage, env);

test("Azure OpenAI resource roots use v1 without changing explicit gateway paths", () => {
  const azure = "https://example.openai.azure.com";
  for (const [baseUrl, expected] of [
    [azure + "/", azure + "/openai/v1"],
    [azure + "/openai/v1/chat/completions", azure + "/openai/v1"],
    [azure + "/team/v1", azure + "/team/v1"],
    [azure + ".example.org", azure + ".example.org"],
    ["https://gateway.example.com", "https://gateway.example.com"],
  ]) {
    const client = new CustomGateway("", { baseUrl });
    assert.equal(client.endpoint, expected + "/chat/completions");
  }
});

test("custom API roots accept HTTPS and loopback HTTP, never URL credentials or queries", () => {
  for (const base of [
    root,
    "http://127.0.0.1:8000",
    "http://[::1]:8080/v1",
    "http://localhost:3000/api",
  ]) {
    assert.equal(normalizeBaseUrl(base + "///"), base);
    assert.equal(normalizeBaseUrl(base + "/chat/completions/"), base);
  }
  for (const baseUrl of [
    undefined,
    "",
    "example.com",
    "file:///tmp/a",
    "https:gateway.example.com",
    "https://user:pass@gateway.example.com",
    root + "?key=example",
    root + "#token",
    root + "/chat/completions/chat/completions",
    "http://localhost.example.com",
    "http://127.0.0.1.example.org",
    "http://203.0.113.9:8000",
    "http://[::]",
  ])
    assert.throws(() => save({}, { baseUrl }), /base URL|https/);
  assert.throws(() => save({}, { model: "  " }), /model/);
});

test("a gateway change clears saved credentials and auto-listening, even on the same host", () => {
  const initial = save({}, { key: "saved-key" });
  const same = save(initial, {
    baseUrl: "https://GATEWAY.example.com:443/team/v1/",
  });
  assert.equal(key(same), "saved-key");
  assert.equal(same.autoListen, true);
  assert.equal(key(save(initial, { remove: true })), "");
  for (const baseUrl of [
    "https://other.example.com/team/v1",
    root + "/other",
    "http://localhost:3000/v1",
  ]) {
    const next = save(initial, { baseUrl });
    assert.equal(next.autoListen, false);
    assert.equal(next.customSecret, undefined);
    assert.equal(key(next), "");
    assert.equal(key({ ...initial, customBaseUrl: baseUrl }), "");
    assert.equal(
      key(save(initial, { baseUrl, key: "replacement" })),
      "replacement",
    );
    assert.equal(save(next, { baseUrl }).autoListen, true);
  }
});

test("a custom environment key only works with its matching API root", () => {
  const env = {
    OPENSKY_CUSTOM_API_KEY: "only-for-team",
    OPENSKY_CUSTOM_BASE_URL: root + "/",
    OPENAI_API_KEY: "other-provider",
  };
  const config = save({}, {}, env);
  assert.equal(key(config, env), "only-for-team");
  assert.equal(credentials(config, env).custom.env, "OPENSKY_CUSTOM_API_KEY");
  assert(!JSON.stringify(credentials(config, env)).includes("only-for-team"));
  // Entering a key for this address is a choice too.
  assert.equal(key(save(config, { key: "override" }, env), env), "override");
  for (const baseUrl of [root + "/other", "https://another.example.com/v1"]) {
    const other = save(config, { baseUrl }, env);
    assert.equal(key(other, env), "");
    assert.equal(credentials(other, env).custom.env, null);
    assert.equal(
      key(save(other, { baseUrl, key: "own-key" }, env), env),
      "own-key",
    );
  }
  for (const base of [
    undefined,
    "invalid",
    "http://gateway.example.com/team/v1",
  ])
    assert.equal(key(config, { ...env, OPENSKY_CUSTOM_BASE_URL: base }), "");
});

test("a local gateway gets the transcript, tools and updated image, and cannot redirect the request", async (t) => {
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({
      path: req.url,
      auth: req.headers.authorization,
      body: JSON.parse(body),
    });
    if (req.url === "/redirect/chat/completions") {
      res.writeHead(307, { Location: "/unexpected" });
      return res.end();
    }
    const message =
      requests.length === 1
        ? {
            role: "assistant",
            tool_calls: [
              {
                id: "move",
                type: "function",
                function: {
                  name: "desktop",
                  arguments: JSON.stringify({
                    steps: [{ action: "scroll", effect: "none", dy: 90 }],
                  }),
                },
              },
            ],
          }
        : { role: "assistant", content: "Done" };
    res.end(JSON.stringify({ choices: [{ message }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const events = [];
  let frames = 0;
  const client = (baseUrl) =>
    new CustomGateway(
      "sample",
      {
        baseUrl,
        model: "@org/vision+local",
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "image-" + ++frames,
        act: async (steps) => {
          events.push(steps);
        },
        done: (text) => events.push(text),
        error: (text) => events.push({ error: text }),
      },
      async (url, init) => {
        if (url === endpoint("whisper") + "/inference") {
          assert.equal(init.headers, undefined);
          assert.equal(await init.body.get("file").text(), "audio");
          return Response.json({ text: "Next page please." });
        }
        assert.equal(new URL(url).origin, origin);
        return fetch(url, init);
      },
    );
  await client(origin + "/v1/").ask(null, "data:audio/wav;base64,YXVkaW8=");
  assert.deepEqual(events, [
    [{ action: "scroll", effect: "none", dy: 90 }],
    "Done",
  ]);
  assert.equal(requests.length, 2);
  for (const [i, { path, auth, body }] of requests.entries()) {
    assert.equal(path, "/v1/chat/completions");
    assert.equal(auth, "Bearer sample");
    assert.equal(body.model, "@org/vision+local");
    assert.equal(body.tools[0].function.name, "desktop");
    assert.equal(
      body.messages.at(-1).content[1].image_url.url,
      "image-" + (i + 1),
    );
    assert.doesNotMatch(JSON.stringify(body), /input_audio|YXVkaW8=/);
  }
  assert.equal(
    requests[0].body.messages.at(-1).content[0].text,
    "Next page please",
  );
  assert.equal(requests[1].body.messages.at(-2).tool_call_id, "move");
  await client(origin + "/redirect").ask("What is on screen?");
  assert.ok(events.at(-1).error);
  assert.equal(requests.length, 3);
  assert.equal(requests.at(-1).path, "/redirect/chat/completions");
});

const chat = (message) => Response.json({ choices: [{ message }] });
const desktop = (id, steps) =>
  chat({
    tool_calls: [
      {
        id,
        function: { name: "desktop", arguments: JSON.stringify({ steps }) },
      },
    ],
  });
const gateway = (request, callbacks) =>
  new CustomGateway(
    "",
    {
      baseUrl: root,
      model: "vision/model",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "frame",
      act: assert.fail,
      done: assert.fail,
      error: assert.fail,
      ...callbacks,
    },
    request,
  );
const press = { action: "click", x: 30, y: 300 };
const open = { ...press, action: "double_click", effect: "none" };

test("your own server can correct a plan once on the original screen", async () => {
  for (const [invalid, hint] of [
    [
      [{ action: "open", text: "YouTube", effect: "none" }],
      /Unsupported app\. Use open only for listed.*For a website, open browser/,
    ],
    [[press], /every step an effect/],
    // The valid first step must not run on its own.
    [[open, { action: "open", effect: "none" }], /Invalid text\. open, type/],
    [[{ ...open, x: 4000 }], /Invalid position\. Give x and y from 0 to 1000/],
    [[{ action: "left_click", effect: "none" }], /only the actions/],
    [[], /last call\. Do not repeat.*1 to 8/],
  ]) {
    const requests = [],
      actions = [],
      answers = [];
    let frames = 0,
      arms = 0;
    await gateway(
      async (_, init) => {
        requests.push(JSON.parse(init.body).messages.at(-1).content);
        if (requests.length === 1) return desktop("bad", invalid);
        if (requests.length === 2) return desktop("fixed", [open]);
        return chat({ content: "YouTube is open." });
      },
      {
        arm: () => ++arms,
        frame: async () => "frame-" + ++frames,
        bind: (frame) => (steps) => void actions.push({ frame, steps }),
        done: (answer) => answers.push(answer),
      },
    ).ask("Open a YouTube");
    assert.deepEqual(actions, [{ frame: "frame-1", steps: [open] }]);
    assert.deepEqual(answers, ["YouTube is open."]);
    assert.equal(arms, 2);
    assert.deepEqual(requests[1].slice(0, -1), requests[0]);
    assert.match(requests[1].at(-1).text, /^Nothing ran in your last call\./);
    assert.match(requests[1].at(-1).text, hint);
    assert.equal(requests[2].at(-1).image_url.url, "frame-2");
  }
});

test("your own server gets no second correction, and none for a control it can’t name", async () => {
  const app = { action: "open", text: "YouTube", effect: "none" };
  for (const [steps, id, expected, count] of [
    [[app], "new", /Unsupported app/, 2],
    [[app], "first", /Duplicate tool request/, 2],
    [
      [{ action: "click_control", ref: "c1", effect: "none" }],
      "new",
      /Unsupported action/,
      1,
    ],
  ]) {
    const errors = [];
    let calls = 0;
    await gateway(async () => desktop(calls++ ? id : "first", steps), {
      error: (message) => errors.push(message),
    }).ask("Open a YouTube");
    assert.equal(calls, count);
    assert.equal(errors.length, 1);
    assert.match(errors[0], expected);
  }
});

test("your own server that repeats an ID is named as the cause in every language", async () => {
  const { tables, translate } = require("../app/i18n");
  const { trouble } = require("../app/trouble");
  const errors = [],
    actions = [];
  // The second step is another one. Only its ID is the same.
  await gateway(
    async () =>
      desktop("same", [
        { action: "scroll", dy: 100 + actions.length, effect: "none" },
      ]),
    {
      error: (message) => errors.push(message),
      act: async (steps) => void actions.push(steps),
    },
  ).ask("Scroll down");
  assert.equal(actions.length, 1);
  assert.equal(errors.length, 1);
  const shown = ["en", ...Object.keys(tables)].map((locale) => {
    const tr = (text, values) => translate(locale, text, values);
    const page = trouble(errors[0], { connection: "custom", tr });
    assert.match(page.text, /ID/);
    assert.doesNotMatch(page.title + page.text, /Duplicate|Paused/);
    assert.equal(page.left.act, "setup:ai");
    return page.text;
  });
  assert.match(shown[0], /same ID for two tool calls.*Check your server/);
  assert.equal(new Set(shown).size, shown.length);
});

test("Stop or a changed target discards your own server’s correction", async () => {
  for (const stop of [true, false]) {
    let calls = 0;
    const errors = [];
    const bot = gateway(
      async () => {
        if (++calls === 1) return desktop("bad", [press]);
        if (stop) bot.interrupt();
        return desktop("late", [open]);
      },
      {
        bind: () => () => {
          throw Error("Paused · The target changed. Ask again.");
        },
        error: (message) => errors.push(message),
      },
    );
    await bot.ask("Open a YouTube");
    assert.equal(calls, 2);
    assert.deepEqual(
      errors,
      stop ? [] : ["Paused · The target changed. Ask again."],
    );
  }
});
