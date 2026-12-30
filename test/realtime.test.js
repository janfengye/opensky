const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Readable } = require("node:stream");
const { setImmediate: tick } = require("node:timers/promises");
const Live = require("../app/realtime");

class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  close() {
    this.readyState = 3;
  }
  send(str) {
    this.sent.push(JSON.parse(str));
  }
}

function setup(overrides = {}) {
  const errors = [];
  const done = [];
  const acted = [];
  const client = new Live(
    "fake",
    {
      preferences: "",
      status: () => {},
      done: (s) => done.push(s),
      error: (s) => errors.push(s),
      cancel: () => {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async (steps) => {
        acted.push(steps);
      },
      ...overrides,
    },
    Socket,
  );
  return { client, ws: client.ws, errors, done, acted };
}

test("malformed WebSocket JSON calls error callback instead of throwing uncaught SyntaxError", () => {
  const { ws, errors } = setup();
  ws.open();
  assert.doesNotThrow(() => ws.emit("message", Buffer.from("{bad json")));
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Invalid OpenAI Realtime message/);
  assert.equal(ws.readyState, 3);
});

test("a closed or superseded Realtime request leaves the screen and callbacks alone", async () => {
  const calls = [];
  const { client, ws } = setup({
    arm: () => calls.push("arm"),
    cancel: () => calls.push("cancel"),
    status: () => calls.push("status"),
    frame: async () => calls.push("frame"),
  });
  await client.respond(client.generation - 1, "old request");
  client.close();
  await client.ask("late request");
  assert.deepEqual(calls, []);
  assert.deepEqual(ws.sent, []);
  assert.deepEqual(client.queue, []);
});

test("closing before socket open discards queued frames and sends nothing on late open", async () => {
  const { client, ws } = setup();
  await client.ask("Hello");
  assert.ok(client.queue.length > 0);
  client.close();
  ws.open();
  assert.deepEqual(ws.sent, []);
});

test("interrupting a queued request sends neither the old screen nor a cancellation on open", async () => {
  const { client, ws, errors } = setup();
  await client.ask("first");
  client.interrupt();
  ws.open();
  assert.deepEqual(
    ws.sent.map((event) => event.type),
    ["session.update"],
  );
  assert.deepEqual(errors, []);
});

test("replacing a queued request keeps live audio and only the latest prompt, image and controls", async () => {
  const frames = ["first", "latest"];
  const { client, ws, errors } = setup({
    frame: async () => frames.shift(),
    observe: async (frame) => "controls for " + frame,
  });
  client.audio(Uint8Array.of(1, 2));
  await client.ask("first request");
  client.audio(Uint8Array.of(3, 4));
  await client.ask("replacement");
  ws.open();
  assert.deepEqual(
    ws.sent.map((event) => event.type),
    [
      "session.update",
      "input_audio_buffer.append",
      "input_audio_buffer.append",
      "conversation.item.create",
      "response.create",
    ],
  );
  assert.deepEqual(
    ws.sent.slice(1, 3).map((event) => event.audio),
    ["AQI=", "AwQ="],
  );
  assert.deepEqual(ws.sent[3].item.content, [
    { type: "input_image", image_url: "latest" },
    { type: "input_text", text: "controls for latest" },
    { type: "input_text", text: "replacement" },
  ]);
  assert.equal(ws.sent[4].response.metadata.turn, "2");
  assert.deepEqual(errors, []);
});

test("a late capture failure cannot close a replacement voice turn", async () => {
  const capture = Promise.withResolvers();
  let frames = 0;
  const { ws, errors } = setup({
    frame: async () => (++frames === 2 ? capture.promise : "screen"),
  });
  ws.open();
  const speech = (event) =>
    ws.emit("message", JSON.stringify({ type: "input_audio_buffer." + event }));
  speech("speech_started");
  // Commit before the preview resolves, forcing a fresh capture.
  speech("committed");
  assert.equal(frames, 2);
  speech("speech_started");
  await tick();
  speech("committed");
  await tick();
  capture.reject(Error("Screen capture timed out."));
  await tick();
  assert.deepEqual(errors, []);
  assert.equal(ws.readyState, 1);
  assert.deepEqual(
    ws.sent
      .filter((e) => e.type === "response.create")
      .map((e) => e.response.metadata.turn),
    ["2"],
  );
});

test("a failed preview still closes the current voice turn", async () => {
  const { ws, errors } = setup({
    frame: async () => {
      throw Error("No screen");
    },
  });
  ws.open();
  ws.emit(
    "message",
    JSON.stringify({ type: "input_audio_buffer.speech_started" }),
  );
  await tick();
  assert.deepEqual(errors, ["No screen"]);
  assert.equal(ws.readyState, 3);
});

test("Realtime gives the same advice for service errors after the connection opens", async () => {
  const { translate } = require("../app/i18n");
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (text) => translate(locale, text);
    for (const [details, status] of [
      [{ code: 401 }, 401],
      [{ code: "402" }, 429],
      [{ code: "rate_limit_exceeded" }, 429],
      [{ code: "insufficient_quota" }, 429],
      [{ type: "server_error" }, 500],
      [{ code: "server_error" }, 500],
      [{ code: 503 }, 503],
      [{ code: "unknown" }, null],
      [{ code: { toString: "unknown" } }, null],
    ]) {
      let expected = tr("Response interrupted.");
      if (status) {
        const before = setup({ tr });
        before.ws.emit(
          "unexpected-response",
          {},
          { statusCode: status, resume() {} },
        );
        expected = before.errors[0];
      }
      const error = { ...details, message: "service details" };
      for (const event of [
        { type: "error", error },
        {
          type: "response.done",
          response: {
            metadata: { turn: "1" },
            status: "failed",
            status_details: { error },
          },
        },
      ]) {
        const { client, ws, errors, done, acted } = setup({ tr });
        ws.open();
        await client.ask("Hi");
        ws.emit("message", JSON.stringify(event));
        await tick();
        assert.deepEqual(errors, [expected]);
        assert.deepEqual([done, acted], [[], []]);
      }
    }
  }
});

test("a stale failure or an already cancelled response leaves the current turn alone", async () => {
  const { client, ws, errors } = setup();
  ws.open();
  await client.ask("Hi");
  await client.receive({
    type: "error",
    error: { code: "response_cancel_not_active" },
  });
  await client.receive({
    type: "response.done",
    response: {
      metadata: { turn: "0" },
      status: "failed",
      status_details: { error: { code: "server_error" } },
    },
  });
  assert.deepEqual(errors, []);
  assert.equal(ws.readyState, 1);
  client.close();
});

test("error event without nested error payload fails cleanly", async () => {
  const { client, ws, errors, done, acted } = setup();
  ws.open();
  await client.receive({ type: "error" });
  assert.equal(errors.length, 1);
  assert.ok(errors[0]);
  assert.deepEqual(done, []);
  assert.deepEqual(acted, []);
});

test("response.done rejects missing or non-array output without calling done or act", async () => {
  for (const response of [
    { metadata: { turn: "1" }, status: "completed" },
    { metadata: { turn: "1" }, status: "completed", output: null },
    { metadata: { turn: "1" }, status: "completed", output: {} },
    { metadata: { turn: "1" }, status: "completed", output: [null] },
  ]) {
    const { client, ws, done, acted } = setup();
    ws.open();
    await client.ask("Hi");
    await assert.rejects(
      client.receive({ type: "response.done", response }),
      /Invalid OpenAI Realtime response/,
    );
    assert.deepEqual(done, []);
    assert.deepEqual(acted, []);
  }

  const viaSocket = setup();
  viaSocket.ws.open();
  await viaSocket.client.ask("Hi");
  viaSocket.ws.emit(
    "message",
    Buffer.from(
      JSON.stringify({
        type: "response.done",
        response: { metadata: { turn: "1" }, status: "completed" },
      }),
    ),
  );
  await new Promise((r) => setImmediate(r));
  assert.equal(viaSocket.errors.length, 1);
  assert.match(viaSocket.errors[0], /Invalid OpenAI Realtime response/);
  assert.deepEqual(viaSocket.done, []);
  assert.deepEqual(viaSocket.acted, []);
});

test("response.done completes normally for valid text-only responses", async () => {
  const { client, ws, done, errors, acted } = setup();
  ws.open();
  await client.ask("Hi");
  await client.receive({
    type: "response.created",
    response: { id: "r1", metadata: { turn: "1" } },
  });
  await client.receive({
    type: "response.output_text.delta",
    response_id: "r1",
    delta: "All set.",
  });
  await client.receive({
    type: "response.done",
    response: {
      metadata: { turn: "1" },
      status: "completed",
      output: [{ type: "message", role: "assistant" }],
    },
  });
  assert.deepEqual(done, ["All set."]);
  assert.deepEqual(errors, []);
  assert.deepEqual(acted, []);
});

test("function_call arguments without any steps get a clean answer", async () => {
  const { client, ws, errors, acted } = setup();
  ws.open();
  await client.ask("Hi");
  await client.receive({
    type: "response.done",
    response: {
      metadata: { turn: "1" },
      status: "completed",
      output: [
        {
          type: "function_call",
          name: "desktop",
          arguments: "null",
          call_id: "c1",
        },
      ],
    },
  });
  const answer = ws.sent.find((m) => m.item?.type === "function_call_output");
  assert.match(answer.item.output, /^Nothing ran\. Expected 1–8 actions\./);
  assert.deepEqual([errors, acted], [[], []]);
  client.close();
});

test("an invalid later tool cannot leak its arguments or run a partial batch", async () => {
  const { client, ws, done, acted } = setup();
  ws.open();
  await client.ask("Go down");
  const call = {
    type: "function_call",
    name: "desktop",
    call_id: "one",
    arguments: JSON.stringify({
      steps: [{ action: "scroll", effect: "none", dy: 200 }],
    }),
  };
  await assert.rejects(
    client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          call,
          { ...call, call_id: "two", arguments: "private, broken JSON" },
        ],
      },
    }),
    { message: "Invalid tool arguments from OpenAI." },
  );
  assert.deepEqual(acted, []);
  assert.deepEqual(done, []);
});

// OpenAI answers before the live connection opens, and only its code says why.
test("Realtime tells a location that OpenAI doesn’t serve from a wrong key", async () => {
  const { translate } = require("../app/i18n");
  const other = "Check your OpenAI API key and access to this Realtime model.";
  const error = (code) =>
    JSON.stringify({ error: { code, message: "private" } });
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"])
    for (const [body, message] of [
      [
        error("unsupported_country_region_territory"),
        "OpenAI isn’t available in your location. Choose another AI.",
      ],
      [error("model_not_found"), other],
      ["{private", other],
      ["", other],
    ]) {
      const tr = (text) => translate(locale, text);
      const { ws, errors } = setup({ tr });
      const res = Readable.from(body ? [Buffer.from(body)] : []);
      ws.emit(
        "unexpected-response",
        {},
        Object.assign(res, { statusCode: 403 }),
      );
      for (let i = 0; i < 50 && !errors.length; i++) await tick();
      assert.deepEqual(errors, [tr(message)]);
    }
  // Stopped before the reason arrived: nothing more to say.
  const { client, ws, errors } = setup();
  const res = new Readable({ read() {} });
  ws.emit("unexpected-response", {}, Object.assign(res, { statusCode: 403 }));
  client.close();
  res.push(error("unsupported_country_region_territory"));
  res.push(null);
  for (let i = 0; i < 20; i++) await tick();
  assert.deepEqual(errors, []);
});

test("Realtime connection failures use fixed messages without upstream text", () => {
  const { translate } = require("../app/i18n");
  const unreachable =
    "Could not reach OpenAI Realtime. Check your network or proxy settings.";
  const certificate =
    "Could not verify the OpenAI Realtime server certificate. Check your device clock or contact your network administrator.";
  const failed = "OpenAI Realtime connection failed. Try again.";
  const unavailable =
    "OpenAI Realtime is temporarily unavailable. Try again shortly.";
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const tr = (text) => translate(locale, text);
    for (const [status, message] of [
      [401, "Check your OpenAI API key."],
      [
        429,
        "OpenAI rate limit or quota reached. Check your usage and try again.",
      ],
      [500, unavailable],
      [503, unavailable],
      [404, "OpenAI Realtime refused the connection."],
    ]) {
      const { ws, errors } = setup({ tr });
      let resumed = false;
      ws.emit(
        "unexpected-response",
        {},
        { statusCode: status, resume: () => (resumed = true) },
      );
      ws.emit("error", Error("Unexpected server response: " + status));
      ws.emit("close");
      assert.ok(resumed);
      assert.deepEqual(errors, [tr(message)]);
      if (locale !== "en") assert.notEqual(tr(message), message);
    }
    for (const [error, message] of [
      [
        { code: "ENOTFOUND" },
        "Could not resolve OpenAI Realtime. Check your network and DNS.",
      ],
      [{ code: "ECONNREFUSED" }, unreachable],
      [{ code: "ECONNRESET" }, unreachable],
      [{ code: "EHOSTUNREACH" }, unreachable],
      [{ code: "CERT_HAS_EXPIRED" }, certificate],
      [{ code: "ERR_TLS_CERT_ALTNAME_INVALID" }, certificate],
      [
        { message: "Opening handshake has timed out" },
        "OpenAI Realtime connection timed out. Try again.",
      ],
      [{ code: "CERT_UNKNOWN" }, failed],
      [{}, failed],
    ]) {
      const { ws, errors } = setup({ tr });
      ws.emit(
        "error",
        Object.assign(
          Error(error.message ?? "connect 192.0.2.1:443 api.openai.com"),
          error,
        ),
      );
      assert.deepEqual(errors, [tr(message)]);
      if (locale !== "en") assert.notEqual(tr(message), message);
    }
  }
});

test("Realtime validates the completed response before spending one screen", async () => {
  const sent = [];
  const { client, ws, acted } = setup({
    bind: (frame) => async (steps) => void sent.push({ frame, steps }),
  });
  ws.open();
  await client.ask("move down");
  const metadata = { turn: "1" };
  const response = { metadata, status: "completed", id: "r1" };
  const steps = [{ action: "scroll", effect: "none", dy: 200 }];
  const call = {
    type: "function_call",
    status: "completed",
    name: "desktop",
    call_id: "a",
    arguments: JSON.stringify({ steps }),
  };
  await client.receive({ type: "response.created", response });
  await client.receive({
    type: "response.output_item.done",
    response_id: "r1",
    item: call,
  });
  assert.deepEqual(sent, []);
  const frame = "data:image/jpeg;base64,AA==";
  await client.receive({
    type: "response.done",
    response: { ...response, output: [call, { ...call, call_id: "b" }] },
  });
  assert.deepEqual(sent.splice(0), [{ frame, steps }]);
  const outputs = ws.sent
    .map((m) => (typeof m === "string" ? JSON.parse(m) : m))
    .filter((m) => m.item?.type === "function_call_output")
    .map(({ item }) => [item.call_id, item.output]);
  assert.deepEqual(outputs[0], ["a", "Executed"]);
  assert.equal(outputs[1][0], "b");
  assert.match(outputs[1][1], /^Not sent\./);
  await client.ask("move down");
  await client.receive({
    type: "response.done",
    response: { metadata: { turn: "2" }, status: "completed", output: [call] },
  });
  assert.deepEqual(acted, []);
  assert.deepEqual(sent, [{ frame: "data:image/jpeg;base64,AA==", steps }]);
  client.close();
});

test("Realtime silence cannot confirm a click held for a new picture", async () => {
  const { upToNextLook } = require("../app/controls/guard");
  const ran = [];
  const { client, ws, done } = setup({
    bind: () => async (plan) => {
      const { steps, note } = upToNextLook(plan);
      ran.push(...steps);
      return note;
    },
  });
  ws.open();
  const first = { action: "open", effect: "none", text: "calculator" };
  const second = { action: "click", effect: "none", x: 800, y: 100 };
  let id = 0;
  const send = (turn, ...calls) =>
    client.receive({
      type: "response.done",
      response: {
        metadata: { turn: String(turn) },
        status: "completed",
        output: calls.map((steps) => ({
          type: "function_call",
          name: "desktop",
          call_id: "call" + ++id,
          arguments: JSON.stringify({ steps }),
        })),
      },
    });
  await client.ask("Open Calculator and click 8");
  await send(1, [first, second]);
  await send(1);
  assert.deepEqual(ran, [first]);
  assert.deepEqual(done, ["Paused. Ask to continue."]);
  await client.ask("Open Calculator and click 8");
  await send(2, [first], [second]);
  await send(2);
  assert.deepEqual(ran, [first, first]);
  assert.equal(done[1], "Paused. Ask to continue.");
  await client.ask("Open Calculator and click 8");
  await send(3, [first, second]);
  await send(3, [second]);
  await send(3);
  assert.equal(done[2], "Done");
  assert.deepEqual(ran, [first, first, first, second]);
  client.close();
});

test("Realtime hears why a plan can't run and plans again, but not twice in a row", async () => {
  const ran = [];
  const { client, ws, done, errors } = setup({
    bind:
      () =>
      async ([{ x }]) =>
        void ran.push(x),
  });
  ws.open();
  await client.ask("Click Save");
  let id = 0;
  const send = async (turn, ...plans) => {
    const from = ws.sent.length;
    await client.receive({
      type: "response.done",
      response: {
        metadata: { turn: String(turn) },
        status: "completed",
        output: plans.map((step) => ({
          type: "function_call",
          status: "completed",
          name: "desktop",
          call_id: "c" + ++id,
          arguments: JSON.stringify({ steps: [{ effect: "none", ...step }] }),
        })),
      },
    });
    return ws.sent
      .slice(from)
      .filter((m) => m.item?.type === "function_call_output")
      .map((m) => m.item.output);
  };
  const click = (x) => ({ action: "click", x, y: 5 });
  const wrong = { action: "open", text: "Blender" };
  for (const x of [100, 300]) {
    // A wrong second plan stops the first one too.
    const outputs = await send(1, click(x), wrong);
    assert.equal(outputs.length, 2);
    for (const output of outputs)
      assert.match(output, /^Nothing ran\. Unsupported app\. Use open only/);
    assert.equal(ws.sent.at(-1).type, "response.create");
    assert.deepEqual(await send(1, click(x)), ["Executed"]);
  }
  assert.deepEqual([ran, done, errors], [[100, 300], [], []]);
  await send(1, wrong);
  await assert.rejects(send(1, click(1920)), /Invalid position/);
  // A new request starts with its own chance.
  await client.ask("Click Save");
  assert.equal((await send(2, wrong)).length, 1);
  // Nothing ran, so silence doesn't mean that it's done.
  await send(2);
  assert.deepEqual([ran, done], [[100, 300], ["Paused. Ask to continue."]]);
  client.close();
});

test("instructions name the folder record saves to on each system", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const file = require.resolve("../app/realtime");
  const folder = (value) => {
    Object.defineProperty(process, "platform", { value });
    delete require.cache[file];
    try {
      return /record saves a WebM in (\w+)\./.exec(
        require("../app/realtime").instructions,
      )?.[1];
    } finally {
      Object.defineProperty(process, "platform", platform);
      delete require.cache[file];
    }
  };
  // The app saves to app.getPath("videos"), which is Movies on a Mac.
  assert.equal(folder("darwin"), "Movies");
  assert.equal(folder("win32"), "Videos");
  assert.equal(folder("linux"), "Videos");
});

test("Realtime restricts a control click to the opted-in screen binding", async () => {
  for (const shared of [true, false]) {
    const sent = [];
    const steps = [
      { action: "click_control", ref: "c111111111111-1", effect: "none" },
    ];
    const { client, ws, acted } = setup({
      controlRefs: shared,
      observe: async () => (shared ? "Latest control" : ""),
      bind: () => async (batch) => sent.push(batch),
      zoom: assert.fail,
    });
    ws.open();
    const schema = JSON.stringify(ws.sent[0].session.tools);
    assert.equal(schema.includes("click_control"), shared);
    assert.doesNotMatch(schema, /"zoom"/);
    await client.ask("Select the menu");
    const request = client.receive({
      type: "response.done",
      response: {
        metadata: { turn: "1" },
        status: "completed",
        output: [
          {
            type: "function_call",
            status: "completed",
            name: "desktop",
            call_id: "ref",
            arguments: JSON.stringify({ steps }),
          },
        ],
      },
    });
    if (shared) await request;
    else await assert.rejects(request, /Unsupported action/);
    assert.deepEqual(sent, shared ? [steps] : []);
    assert.deepEqual(acted, []);
    client.close();
  }
});
