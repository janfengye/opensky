const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setImmediate: tick } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function withFakeCodex(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-codex-proto-"));
  const cli = path.join(
    dir,
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  fs.writeFileSync(cli, "");
  const savedPath = process.env.PATH;
  process.env.PATH = dir + path.delimiter + (savedPath || "");
  let child;
  const origSpawn = childProcess.spawn;
  childProcess.spawn = () => {
    child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => (child.killed = true);
    return child;
  };
  const modPath = require.resolve("../app/codex");
  delete require.cache[modPath];
  t.after(() => {
    childProcess.spawn = origSpawn;
    process.env.PATH = savedPath;
    delete require.cache[modPath];
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { Server, inspect } = require("../app/codex");
  const server = new Server();
  return { server, child, inspect, current: () => child };
}

test("Codex Server ignores non-object JSON lines and handles missing error messages or null account results", async (t) => {
  const { server, child } = withFakeCodex(t);
  try {
    const req = server.request("demo/call");
    assert.doesNotThrow(() => {
      child.stdout.write("null\n");
      child.stdout.write("123\n");
      child.stdout.write('{"id":1,"error":{"code":-32000}}\n');
    });
    await assert.rejects(req, /Codex request failed/);

    const accountCheck = server.account();
    await tick();
    child.stdout.write('{"id":2,"result":{}}\n');
    await tick();
    child.stdout.write('{"id":3,"result":null}\n');
    assert.equal(await accountCheck, false);
  } finally {
    server.close();
  }
});

// The names are what Codex 0.138.0 and later really send.
test("an old Codex is recognized by its own answer", async (t) => {
  for (const [version, old] of [
    ["0.138.0", true],
    ["0.176.1", true],
    ["0.177.0", false],
    ["0.178.0-alpha.3", false],
    ["1.2.0", false],
  ]) {
    const { server, child } = withFakeCodex(t);
    const open = server.open();
    const userAgent = `opensky/${version} (Mac OS 26.7.3; arm64) unknown (opensky; 0.9.14)`;
    child.stdout.write(JSON.stringify({ id: 1, result: { userAgent } }) + "\n");
    await open;
    assert.equal(server.outdated, old, version);
    server.close();
  }
});

test("Opensky's own Codex is new enough for the models it suggests", async (t) => {
  const { version } = require("../app/connector");
  const { server, child } = withFakeCodex(t);
  const open = server.open();
  const userAgent = `opensky/${version} (Windows 11)`;
  child.stdout.write(JSON.stringify({ id: 1, result: { userAgent } }) + "\n");
  await open;
  assert.equal(server.outdated, false);
  server.close();
});

test("setup can tell a working, an old and a broken Codex apart", async (t) => {
  const { inspect, current } = withFakeCodex(t);
  for (const [answer, expected] of [
    ["opensky/0.178.0 (Ubuntu)", { works: true, outdated: false }],
    ["opensky/0.138.0 (Ubuntu)", { works: true, outdated: true }],
    // One that doesn't say stays in use.
    [undefined, { works: true, outdated: false }],
  ]) {
    const result = inspect();
    current().stdout.write(
      JSON.stringify({ id: 1, result: { userAgent: answer } }) + "\n",
    );
    assert.deepEqual(await result, expected);
    assert.ok(current().killed);
  }
  for (const event of ["error", "exit"]) {
    const result = inspect();
    current().emit(event, Error("spawn ENOENT"));
    assert.deepEqual(await result, { works: false, outdated: false });
  }
});

// The reasons are what Codex 0.178.0 really sends. It still lists the account
// afterwards, so only a new sign-in helps.
test("a sign-in that ChatGPT no longer takes can be replaced", async (t) => {
  const { trouble } = require("../app/trouble");
  const { server, child } = withFakeCodex(t);
  const { Subscription } = require("../app/codex");
  const listed = async (...signingIn) => {
    const account = server.account(...signingIn);
    for (let i = 0; i < 2; i++) {
      child.stdout.write(
        JSON.stringify({
          id: server.seq,
          result: { account: { type: "chatgpt" } },
        }) + "\n",
      );
      await tick();
    }
    return account;
  };
  let bot;
  const end = async (turn) => {
    const errors = [];
    bot = new Subscription(
      null,
      {
        arm() {},
        cancel() {},
        status() {},
        done() {},
        error: (message) => errors.push(message),
        frame: async () => "data:image/jpeg;base64,YWJj",
      },
      class {
        account = () => true;
        close() {}
        async request(method) {
          return {
            "config/read": { config: {} },
            "model/list": {
              data: [{ model: "mock", inputModalities: ["image"] }],
            },
            "thread/start": { thread: { id: "t1" } },
            "turn/start": { turn: { id: "turn1" } },
          }[method];
        }
      },
    );
    await bot.ask("hello");
    bot.server.onEvent({
      method: "turn/completed",
      params: { threadId: "t1", turn: { id: "turn1", ...turn } },
    });
    await tick();
    bot.close();
    return errors;
  };
  const lost = [
    {
      message:
        "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.",
      codexErrorInfo: "unauthorized",
    },
    {
      message:
        "unexpected status 401 Unauthorized: Your session has ended., url: https://chatgpt.com/backend-api/codex/responses, request id: sample",
      codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 401 } },
    },
  ];
  const signedIn = {
    method: "account/login/completed",
    params: { loginId: "1", success: true },
  };
  for (const error of lost) {
    assert.equal(await listed(true), true);
    const [message, ...more] = await end({ status: "failed", error });
    assert.deepEqual(more, []);
    const page = trouble(message, {
      connection: "chatgpt",
      tr: (text) => text,
    });
    assert.equal(page.id, "signedOut");
    assert.equal(page.right.act, "setup:chatgpt");
    // Setup asks for a new sign-in. A request may try the old one again: the
    // person can have signed in with their own Codex in the meantime.
    assert.equal(await listed(true), false);
    assert.equal(await listed(), true);
    child.stdout.write(
      JSON.stringify({ ...signedIn, params: { success: false } }) + "\n",
    );
    await tick();
    assert.equal(await listed(true), false);
    child.stdout.write(JSON.stringify(signedIn) + "\n");
    await tick();
    assert.equal(await listed(true), true);
  }
  await end({ status: "failed", error: lost[0] });
  assert.deepEqual(await end({ status: "completed" }), []);
  assert.equal(await listed(true), true);
  // Another failure says nothing about the sign-in.
  await end({
    status: "failed",
    error: {
      message: "exceeded retry limit, last status: 503 Service Unavailable",
      codexErrorInfo: {
        responseTooManyFailedAttempts: { httpStatusCode: 503 },
      },
    },
  });
  assert.equal(await listed(true), true);
  server.close();
});

// Codex 0.178.0 can already fail at its first question then. For company and
// school accounts it always does, because it loads their rules first.
test("a sign-in that is lost before the first request can be replaced too", async (t) => {
  const { trouble } = require("../app/trouble");
  const answer = async (child, id, reply) => {
    child.stdout.write(JSON.stringify({ id, ...reply }) + "\n");
    await tick();
  };
  for (const error of [
    {
      code: -32603,
      message:
        "failed to load workspace requirements: cloud config: authentication failed (HTTP 401)",
    },
    {
      code: -32603,
      message:
        "Your access token could not be refreshed because your refresh token was revoked. Please log out and sign in again.",
    },
    {
      code: -32603,
      message: "workspace routing discovery unauthorized (401)",
    },
    // They no longer belong to the company they signed in with.
    {
      code: -32603,
      message: "selected workspace missing from routing discovery",
    },
    {
      code: -32600,
      message: "failed to load configuration: private",
      data: { reason: "cloudConfigBundle", action: "relogin" },
    },
    {
      code: -32600,
      message: "failed to load configuration: private",
      data: { reason: "cloudConfigBundle", statusCode: 401 },
    },
  ]) {
    const { server, child } = withFakeCodex(t);
    const refused = assert.rejects(server.account(), ({ message }) => {
      const page = trouble(message, {
        connection: "chatgpt",
        tr: (text) => text,
      });
      assert.equal(page.id, "signedOut", error.message);
      return true;
    });
    await answer(child, 1, { result: {} });
    await answer(child, 2, { error });
    await refused;
    // Codex can start a new sign-in although it can't say who is signed in.
    const signingIn = server.account(true);
    await answer(child, 3, { result: {} });
    await answer(child, 4, { error });
    assert.equal(await signingIn, false);
    server.close();
  }
  // Without an answer from ChatGPT, nobody knows whether the sign-in is lost.
  for (const message of [
    "workspace routing discovery failed",
    "failed to load workspace requirements: cloud config: request failed (HTTP 500)",
  ]) {
    const { server, child } = withFakeCodex(t);
    const unknown = assert.rejects(server.account(true), (error) => {
      assert.doesNotMatch(error.message, /sign in/i);
      return true;
    });
    await answer(child, 1, { result: {} });
    await answer(child, 2, { error: { code: -32603, message } });
    await unknown;
    server.close();
  }
});

const lostOutput = {
  "a read error": (child) =>
    child.stdout.emit("error", Error("read ECONNRESET")),
  "the end of output": (child) => child.stdout.end(),
  "a closed pipe": (child) => child.stdout.destroy(),
};

for (const [name, stop] of Object.entries(lostOutput))
  test("the connector closes once after " + name, async (t) => {
    for (const state of ["active", "idle", "closed"]) {
      const { server, child } = withFakeCodex(t);
      const errors = [];
      server.onError = (message) => errors.push(message);
      const open = server.open();
      child.stdout.write('{"id":1,"result":{}}\n');
      await open;
      if (state === "active") {
        // The start reply arrived. No request timer watches the rest of the turn.
        const start = server.request("turn/start");
        child.stdout.write('{"id":2,"result":{"turn":{"id":"t"}}}\n');
        await start;
      } else if (state === "closed") server.close();
      stop(child);
      await tick();
      assert.ok(child.killed, state);
      child.emit("exit", 1);
      assert.deepEqual(
        errors,
        state === "closed" ? [] : ["Codex disconnected."],
        state,
      );
    }
  });

test("a ChatGPT connector that stops doesn’t ask anyone to sign in again", async (t) => {
  const { trouble } = require("../app/trouble");
  const shown = (message) =>
    trouble(message, { connection: "chatgpt", tr: (text) => text });
  const stops = {
    exit: (child) => child.emit("exit", 1),
    pipe: (child) => child.stdin.emit("error", Error("write EPIPE")),
    ...lostOutput,
  };
  for (const [name, stop] of Object.entries(stops)) {
    const { server, child } = withFakeCodex(t);
    const errors = [];
    server.onError = (message) => errors.push(message);
    const open = server.open();
    child.stdout.write('{"id":1,"result":{}}\n');
    await open;
    const asking = server.request("turn/start");
    stop(child);
    await assert.rejects(asking);
    assert.deepEqual(
      errors.map((e) => shown(e).id),
      ["failed"],
      name,
    );
    assert.equal(shown(errors[0]).right.act, "retry");
    await assert.rejects(server.request("turn/start"), (error) => {
      return shown(error.message).id === "failed";
    });
  }
  // One that can’t even start needs setup, which can add a working one.
  for (const stop of Object.values(stops)) {
    const { server, child } = withFakeCodex(t);
    const open = server.open();
    stop(child);
    await assert.rejects(
      open,
      (error) => shown(error.message).right.act === "setup:chatgpt",
    );
  }
});

test("Subscription guards malformed delta, completed item, and missing turn payload", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  const done = [];
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "config/read") return { config: {} };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async () => {},
      done: (s) => done.push(s),
      error() {},
    },
    Mock,
  );
  await bot.ask("hello");
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1", delta: "Ready." },
  });
  await bot.receive({
    method: "item/completed",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/completed",
    params: {
      threadId: "t1",
      turnId: "turn1",
      item: { type: "agentMessage" },
    },
  });
  await bot.receive({
    method: "turn/completed",
    params: {
      threadId: "t1",
      turn: { id: "turn1", status: "completed" },
    },
  });
  assert.deepEqual(done, ["Ready."]);
  assert.ok(!statuses.some((s) => String(s).includes("undefined")));

  await bot.ask("second");
  await assert.rejects(
    bot.receive({
      method: "turn/completed",
      params: { threadId: "t1", turnId: "turn1" },
    }),
    /ChatGPT request interrupted/,
  );
  bot.close();
});

test("Codex can start and finish a turn or call the desktop in one read", async (t) => {
  const { server, child } = withFakeCodex(t);
  const { Subscription } = require("../app/codex");
  const replies = [],
    actions = [],
    errors = [],
    responses = [];
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/png;base64,AA==",
      act: async (steps) => actions.push(steps),
      done: (text) => replies.push(text),
      error: (message) => errors.push(message),
    },
    class {
      constructor() {
        return server;
      }
    },
  );
  t.after(() => bot.close());
  const send = (...lines) =>
    child.stdout.write(
      lines.map((line) => JSON.stringify(line) + "\n").join(""),
    );
  child.stdin.on("data", (line) => {
    const msg = JSON.parse(line);
    if (msg.result) responses.push(msg);
  });
  for (const [i, result] of [
    {},
    { account: { type: "chatgpt" } },
    { data: [{ model: "mock", inputModalities: ["image"] }] },
    { config: {} },
    { thread: { id: "t" } },
  ].entries()) {
    send({ id: i + 1, result });
    await tick();
  }
  const start = (id) => ({ id, result: { turn: { id: String(id) } } });
  const call = (id, turnId) => ({
    id,
    method: "item/tool/call",
    params: {
      threadId: "t",
      turnId,
      tool: "desktop",
      arguments: { steps: [{ action: "wait", effect: "none" }] },
    },
  });
  const done = (id) => ({
    method: "turn/completed",
    params: { threadId: "t", turn: { id, status: "completed" } },
  });
  let asking = bot.ask("First sample");
  await tick();
  send(
    start(6),
    {
      method: "item/agentMessage/delta",
      params: { threadId: "t", turnId: "6", delta: "Hello" },
    },
    done("6"),
  );
  await asking;
  await tick();
  assert.deepEqual(replies, ["Hello"]);
  assert.equal(bot.current, null);
  asking = bot.ask("Second sample");
  await tick();
  send(start(7), call(11, "6"), call(12, "7"));
  await asking;
  await tick();
  assert.deepEqual(actions, [[{ action: "wait", effect: "none" }]]);
  assert.deepEqual(
    responses.map((m) => [m.id, m.result.success]),
    [
      [11, false],
      [12, true],
    ],
  );
  send(done("7"));
  await tick();
  asking = bot.ask("Cancelled sample");
  await tick();
  send(start(8), call(13, "8"), done("8"));
  bot.interrupt();
  await asking;
  await tick();
  assert.equal(actions.length, 1);
  assert.deepEqual(replies, ["Hello", "Done"]);
  assert.deepEqual(errors, []);
});

test("closed Subscription ignores late ask and audio calls", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  let frames = 0;
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "config/read") return { config: {} };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => {
        frames++;
        return "data:image/jpeg;base64,AA==";
      },
      act: async () => {},
      done() {},
      error() {},
    },
    Mock,
  );
  await bot.ready;
  bot.close();
  statuses.length = 0;
  await bot.ask("after close");
  for (let i = 0; i < 10; i++) bot.audio(Buffer.alloc(960, 20));
  assert.equal(frames, 0);
  assert.deepEqual(statuses, []);
});
