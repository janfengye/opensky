const test = require("node:test");
const assert = require("node:assert/strict");
const { CustomGateway } = require("../app/vercel");
const { OpenAI } = require("../app/openai");
const { View, validRegion } = require("../app/zoom");
const LocalVision = require("../app/local-vision");
const { tool, validate } = require("../app/commands");

const picture = (text) =>
  "data:image/jpeg;base64," + Buffer.from(text).toString("base64");
const full = picture("full");
const updated = picture("same sample as the close-up");
const closeup = picture("close-up");
const region = { x: 600, y: 250, w: 200, h: 150 };
const zoom = { action: "zoom", ...region, effect: "none" };
const click = { action: "click", x: 500, y: 200, effect: "none" };
const mapped = { ...click, x: 700, y: 280 };

function setup() {
  const log = {
    frames: 0,
    actions: [],
    zooms: [],
    done: [],
    errors: [],
    observed: [],
  };
  return {
    log,
    callbacks: {
      model: "vision",
      baseUrl: "https://example.com/v1",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => {
        log.frames++;
        return full;
      },
      zoom: async (box, source) => {
        log.zooms.push({ box, source });
        return { image: closeup, frame: updated, region };
      },
      observe: async (frame, share = true) => {
        log.observed.push({ frame, share });
        // A close-up must never include hints in another coordinate space.
        return "Full-screen hints";
      },
      bind: (frame) => (steps) => {
        log.actions.push({ frame, steps });
      },
      act: assert.fail,
      error: (message) => log.errors.push(message),
      done: (answer) => log.done.push(answer),
    },
  };
}

function chat(steps, id) {
  const message = steps
    ? {
        role: "assistant",
        tool_calls: [
          {
            id: String(id),
            type: "function",
            function: { name: "desktop", arguments: JSON.stringify({ steps }) },
          },
        ],
      }
    : { role: "assistant", content: "Finished" };
  return Response.json({ choices: [{ message }] });
}

test("model tools need a known effect on every step before the first action", async () => {
  for (const effect of [undefined, null, "unknown", 0]) {
    const { callbacks, log } = setup();
    let calls = 0;
    const client = new CustomGateway("", callbacks, async () =>
      chat([click, { action: "press", text: "Enter", effect }], ++calls),
    );
    await client.ask("Select the item and continue");
    assert.deepEqual(log.actions, []);
    assert.deepEqual(log.errors, ["The model sent an invalid response."]);
    assert.equal(calls, 2);
    client.close();
  }
  // A built-in command does not come from the model's tool protocol.
  assert.doesNotThrow(() => validate([{ action: "scroll", dy: 300 }]));
});

test("only a close-up is sent while the desktop stays bound to the matching full frame", async () => {
  const { callbacks, log } = setup();
  const requests = [];
  const client = new CustomGateway("", callbacks, async (_, init) => {
    requests.push(JSON.parse(init.body));
    return chat([[zoom], [click]][requests.length - 1], requests.length);
  });
  await client.ask("Check the small icon");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.done, ["Finished"]);
  assert.deepEqual(log.zooms, [{ box: region, source: full }]);
  assert.deepEqual(log.actions, [{ frame: updated, steps: [mapped] }]);
  assert.equal(log.frames, 2);
  assert.deepEqual(log.observed[1], { frame: updated, share: false });
  const [start, detail, end] = requests;
  assert.match(JSON.stringify(start.tools), /"zoom"/);
  assert.deepEqual(detail.messages.at(-1).content.at(-1).image_url, {
    url: closeup,
  });
  assert.match(detail.messages.at(-1).content[0].text, /close-up/i);
  assert(!JSON.stringify(detail).includes(updated));
  assert(!JSON.stringify(detail).includes("Full-screen hints"));
  assert(!JSON.stringify(detail).includes(full));
  assert.equal(end.messages.at(-1).content.at(-1).image_url.url, full);
  assert(!JSON.stringify(end).includes(closeup));
  assert(!JSON.stringify(client.history).includes(closeup));
  assert(!JSON.stringify(tool).includes('"zoom"'));
  assert.throws(() => validate([zoom]), /Unsupported action/);
  client.close();
});

test("a Responses turn can answer after a zoom without dispatching any actions", async () => {
  const { callbacks, log } = setup();
  const requests = [];
  const client = new OpenAI("", callbacks, async (_, init) => {
    requests.push(JSON.parse(init.body));
    const item =
      requests.length === 1
        ? {
            type: "function_call",
            name: "desktop",
            call_id: "one",
            arguments: JSON.stringify({ steps: [zoom] }),
          }
        : { type: "message", content: [{ type: "output_text", text: "Save" }] };
    const event = {
      type: "response.completed",
      response: { status: "completed", output: [item] },
    };
    return new Response("data: " + JSON.stringify(event) + "\n\n");
  });
  await client.ask("Read the tiny button");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.done, ["Save"]);
  assert.deepEqual(log.actions, []);
  assert.match(JSON.stringify(requests[0].tools), /"zoom"/);
  assert.equal(requests[1].store, false);
  assert.deepEqual(requests[1].input.at(-1).content.at(-1), {
    type: "input_image",
    image_url: closeup,
  });
  assert(!JSON.stringify(requests[1]).includes(updated));
  assert(!JSON.stringify(requests[1]).includes(full));
  client.close();
});

test("zoom is opt-in, bounded, read-only and always a separate request", async () => {
  const { callbacks, log } = setup();
  const unsupported = { ...callbacks, zoom: undefined };
  assert.equal(
    new CustomGateway("", unsupported).payload([]).tools[0].function
      .description,
    tool.description,
  );
  const view = new View(unsupported);
  await view.read(() => true);
  assert.throws(() => view.resolve([zoom]), /Invalid region/);
  assert.equal(validRegion(null), false);
  assert.equal(validRegion({ x: 990, y: 500, w: 10, h: 500 }), true);
  for (const steps of [
    [click, zoom],
    [zoom, click],
    [zoom, zoom],
    ...[
      { x: -1 },
      { x: 1.5 },
      { y: "1" },
      { x: 801 },
      { y: 851 },
      { w: 9 },
      { h: 501 },
      { w: null },
      { x: NaN },
      { effect: undefined },
      { effect: "send" },
      { text: "hidden" },
    ].map((patch) => [{ ...zoom, ...patch }]),
  ]) {
    let requests = 0;
    const client = new CustomGateway("", callbacks, async () =>
      chat(steps, ++requests),
    );
    await client.ask("Find the icon");
    assert.equal(requests, 2);
    assert.deepEqual(log.errors.splice(0), ["Invalid region"]);
  }
  assert.deepEqual([log.zooms, log.actions], [[], []]);
});

test("the AI can correct a close-up that isn’t possible once", async () => {
  const wide = { ...zoom, w: 700 };
  const ask = async (...plans) => {
    const { callbacks, log } = setup();
    const requests = [];
    const client = new CustomGateway("", callbacks, async (_, init) => {
      requests.push(JSON.parse(init.body));
      return chat(plans[requests.length - 1], requests.length);
    });
    await client.ask("Click the small icon");
    client.close();
    const told = requests.map(({ messages }) =>
      messages
        .at(-1)
        .content.map(({ text }) => text)
        .join(" "),
    );
    return { log, told };
  };
  // Nothing ran, and the same picture goes with the explanation.
  const wrong = await ask([wide], [zoom], [click]);
  assert.match(wrong.told[1], /Nothing ran.*w and h between 10 and 500/s);
  assert.deepEqual(wrong.log.errors, []);
  assert.deepEqual(wrong.log.zooms, [{ box: region, source: full }]);
  assert.deepEqual(wrong.log.actions, [{ frame: updated, steps: [mapped] }]);

  // A close-up of a close-up. The correction is still about the first one.
  const nested = await ask([zoom], [zoom], [click]);
  assert.match(nested.told[2], /already is a close-up/);
  assert.equal(nested.log.zooms.length, 1);
  assert.deepEqual(nested.log.actions, [{ frame: updated, steps: [mapped] }]);

  // One too many.
  const back = [{ action: "wait", effect: "none" }];
  const fourth = await ask(
    ...[1, 2, 3].flatMap(() => [[zoom], back]),
    [zoom],
    [click],
  );
  assert.match(fourth.told[7], /no close-ups left/);
  assert.equal(fourth.log.zooms.length, 3);
  assert.deepEqual(fourth.log.actions.at(-1), { frame: full, steps: [click] });
  assert.deepEqual(fourth.log.errors, []);

  // Only once.
  const twice = await ask([wide], [wide], [click]);
  assert.deepEqual(twice.log.errors, ["Invalid region"]);
  assert.deepEqual(twice.log.actions, []);
});

test("a model on this computer can correct a close-up too", async () => {
  for (const provider of ["here", "studio", "ollama"]) {
    const { callbacks, log } = setup();
    const told = [];
    const replies = [
      ...(provider === "here" ? [{ kind: "task" }] : []),
      { answer: "", steps: [{ ...zoom, w: 450 }] },
      { answer: "", steps: [zoom] },
      { answer: "", steps: [click] },
      provider === "here"
        ? { steps: [mapped] }
        : { answer: "Finished", steps: [] },
    ];
    const client = new LocalVision(
      null,
      {
        ...callbacks,
        provider,
        model: "qwen3-vl:2b-instruct",
        server: async () => "http://127.0.0.1:1/private",
      },
      async (url, init) => {
        if (url.endsWith("/api/show"))
          return Response.json({ capabilities: ["vision"] });
        if (url.endsWith("/v1/models"))
          return Response.json({
            data: [{ id: "qwen3-vl:2b-instruct", owned_by: "monstarx-studio" }],
          });
        told.push(init.body);
        const content = JSON.stringify(replies.shift());
        return Response.json(
          provider === "ollama"
            ? { message: { content } }
            : { choices: [{ message: { content } }] },
        );
      },
    );
    await client.ask("Click the small icon");
    assert.deepEqual(log.errors, [], provider);
    assert.equal(log.zooms.length, 1, provider);
    assert.deepEqual(log.actions[0].steps, [mapped], provider);
    assert(
      told.some((body) => /rejected those steps.*w and h between/s.test(body)),
      provider,
    );
    client.close();
  }
});

test("only one point on the close-up can be acted upon and bindings are single use", async () => {
  const { callbacks, log } = setup();
  const view = new View(callbacks);
  const current = () => true;
  await view.read(current);
  await view.read(current, view.resolve([zoom]).box);
  for (const steps of [
    [zoom],
    [click, click],
    [{ action: "click", effect: "none" }],
    [{ action: "type", effect: "none", text: "word" }],
    [{ action: "copy_region", effect: "none", ...region }],
    [{ ...click, x: 1000 }],
    [{ ...click, y: 1001 }],
  ])
    assert.throws(() => view.resolve(steps));
  const label = { ...click, action: "label", text: "Find" };
  assert.deepEqual(view.resolve([label]).steps, [{ ...label, x: 700, y: 280 }]);
  const box = { action: "box", effect: "none", x: 0, y: 200, w: 500, h: 300 };
  assert.deepEqual(view.resolve([box]).steps, [
    { action: "box", effect: "none", x: 600, y: 280, w: 100, h: 45 },
  ]);
  const sensitive = { ...click, effect: "delete" };
  const { steps } = view.resolve([sensitive]);
  await view.act(steps);
  assert.throws(() => view.act(steps), /target changed/);
  assert.deepEqual(log.actions, [
    { frame: updated, steps: [{ ...mapped, effect: "delete" }] },
  ]);
  assert(!JSON.stringify(view).includes(full));
});

test("pixel rounding is accounted for and a wait restores the whole view", async () => {
  const { callbacks, log } = setup();
  const view = new View({
    ...callbacks,
    zoom: async () => ({
      frame: updated,
      image: closeup,
      region: { ...region, x: 600.5, w: 199.5 },
    }),
  });
  const current = () => true;
  await view.read(current);
  const wait = [{ action: "wait", effect: "none" }];
  for (let i = 0; i < 3; i++) {
    await view.read(current, view.resolve([zoom]).box);
    assert.equal(view.resolve([click]).steps[0].x, 700.25);
    await view.act(view.resolve(wait).steps);
    assert.match((await view.read(current)).prompt, /full screen/i);
    assert.deepEqual(view.resolve([click]).steps, [click]);
  }
  assert.throws(() => view.resolve([zoom]), /Invalid region/);
  assert.deepEqual(log.actions, Array(3).fill({ frame: updated, steps: wait }));
});

test("the crop consumes the original binding, even if two observations use identical images", async () => {
  const { callbacks, log } = setup();
  const bound = callbacks.bind(full);
  let current = true;
  bound.zoom = () => {
    if (!current) throw Error("Paused · The target changed. Ask again.");
    assert.fail("stale observation");
  };
  callbacks.bind = () => bound;
  callbacks.zoom = (box, source, original) => {
    assert.equal(source, full);
    assert.equal(original, bound);
    return original.zoom(box);
  };
  const client = new CustomGateway("", callbacks, async () => {
    current = false;
    return chat([zoom], 1);
  });
  await client.ask("Find the icon");
  assert.deepEqual(log.errors, ["Paused · The target changed. Ask again."]);
  assert.deepEqual(log.actions, []);
});

test("points rounding outside the inspected logical pixels are refused", async () => {
  const { callbacks } = setup();
  const view = new View({
    ...callbacks,
    zoom: async () => ({
      image: closeup,
      frame: updated,
      region,
      bounds: { width: 1280, height: 720 },
    }),
  });
  await view.read(() => true);
  await view.read(() => true, view.resolve([zoom]).box);
  assert.throws(() => view.resolve([{ ...click, x: 999 }]), /Invalid position/);
  assert.throws(() => view.resolve([{ ...click, y: 999 }]), /Invalid position/);
  assert.deepEqual(view.resolve([click]).steps, [mapped]);
});

test("a missing, stale or misaligned close-up ends the turn before sending any more data", async () => {
  for (const invalid of [
    null,
    { image: "" },
    { frame: "" },
    { image: "https://example.org/image" },
    { image: updated },
    { image: full },
    { region: { ...region, x: 575 } },
    { region: { ...region, h: Infinity } },
  ]) {
    const { callbacks, log } = setup();
    callbacks.zoom = async () =>
      invalid && { image: closeup, frame: updated, region, ...invalid };
    let requests = 0;
    const client = new CustomGateway("", callbacks, async () =>
      chat([zoom], ++requests),
    );
    await client.ask("Find the icon");
    assert.equal(requests, 1);
    assert.equal(log.errors.length, 1);
    assert.equal(log.observed.length, 1);
    assert.deepEqual(log.actions, []);
  }
});

test("the AI gets the whole screen again if a close-up is out of date", async () => {
  const { callbacks, log } = setup();
  callbacks.zoom = async () => {
    throw Object.assign(Error("Paused · The target changed. Ask again."), {
      outdated: true,
    });
  };
  const requests = [];
  const client = new CustomGateway("", callbacks, async (_, init) => {
    requests.push(JSON.parse(init.body));
    return chat([[zoom], [click]][requests.length - 1], requests.length);
  });
  await client.ask("Check the small icon");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.done, ["Finished"]);
  assert.equal(log.frames, 3);
  const { content } = requests[1].messages.at(-1);
  assert.match(content[0].text, /no close-up.*full-screen coordinates/is);
  assert.equal(content.at(-1).image_url.url, full);
  // Positions are on the whole screen again.
  assert.deepEqual(log.actions, [{ frame: full, steps: [click] }]);
  client.close();
});

test("Stop during a close-up that is out of date takes no other picture", async () => {
  const { callbacks, log } = setup();
  const client = new CustomGateway(
    "",
    {
      ...callbacks,
      zoom: async () => {
        client.interrupt();
        throw Object.assign(Error("Changed"), { outdated: true });
      },
    },
    async () => chat([zoom], 1),
  );
  await client.ask("Check the small icon");
  assert.equal(log.frames, 1);
  assert.deepEqual([log.done, log.errors, log.actions], [[], [], []]);
  client.close();
});

test("Stop during capture or inspection discards the crop and the pending action", async () => {
  for (const phase of ["zoom", "observe", "reply"]) {
    const { callbacks, log } = setup();
    let requests = 0;
    const client = new CustomGateway(
      "",
      {
        ...callbacks,
        zoom: async (...args) => {
          if (phase === "zoom") client.interrupt();
          return callbacks.zoom(...args);
        },
        observe: async (...args) => {
          if (phase === "observe" && args[0] === updated) client.interrupt();
          return callbacks.observe(...args);
        },
      },
      async () => {
        requests++;
        if (requests === 2) client.interrupt();
        return chat(requests === 1 ? [zoom] : [click], requests);
      },
    );
    await client.ask("Find the icon");
    assert.equal(requests, phase === "reply" ? 2 : 1);
    assert.deepEqual([log.done, log.errors, log.actions], [[], [], []]);
    client.close();
  }
});

for (const provider of ["here", "studio", "ollama"]) {
  test(
    provider +
      " zoom stays local, removes the old image and uses full-screen coordinates",
    async () => {
      const { callbacks, log } = setup();
      const requests = [];
      const replies = [
        ...(provider === "here" ? [{ kind: "task" }] : []),
        { answer: "", steps: [zoom] },
        { answer: "", steps: [click] },
        provider === "here"
          ? { steps: [mapped] }
          : { answer: "Finished", steps: [] },
      ];
      const client = new LocalVision(
        null,
        {
          ...callbacks,
          provider,
          model: "qwen3-vl:2b-instruct",
          server: async () => "http://127.0.0.1:1/private",
        },
        async (url, init) => {
          assert.equal(new URL(url).hostname, "127.0.0.1");
          if (url.endsWith("/api/show"))
            return Response.json({ capabilities: ["vision"] });
          if (url.endsWith("/v1/models"))
            return Response.json({
              data: [
                { id: "qwen3-vl:2b-instruct", owned_by: "monstarx-studio" },
              ],
            });
          requests.push(JSON.parse(init.body));
          const message = { content: JSON.stringify(replies.shift()) };
          return Response.json(
            provider === "ollama" ? { message } : { choices: [{ message }] },
          );
        },
      );
      await client.ask("Click the small icon");
      assert.deepEqual(log.errors, []);
      assert.equal(log.done.length, 1);
      if (provider === "here") assert.match(log.done[0], /can’t tell/);
      assert.deepEqual(log.zooms, [{ box: region, source: full }]);
      assert.deepEqual(log.actions, [{ frame: updated, steps: [mapped] }]);
      const [start, detail, end] = requests
        .slice(-3)
        .map((x) => JSON.stringify(x));
      assert.match(start, /zoom/);
      assert(detail.includes(closeup.split(",")[1]));
      assert(!detail.includes(updated.split(",")[1]));
      assert(!detail.includes(full.split(",")[1]));
      assert(!detail.includes("Full-screen hints"));
      assert(!end.includes(closeup.split(",")[1]));
      client.close();
    },
  );
}

test("a corrected plan keeps the close-up and the screen it came from", async () => {
  const { callbacks, log } = setup();
  const requests = [];
  const { effect: _, ...unfinished } = click;
  const plans = [[zoom], [unfinished], [{ ...click, effect: "send" }]];
  const client = new CustomGateway("", callbacks, async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return chat(plans[requests.length - 1], requests.length);
  });
  await client.ask("Check the small icon");
  assert.equal(requests.length, 4);
  assert.equal(log.zooms.length, 1, "It looks closely only once");
  // The first screen and the one after the click. The correction needs none.
  assert.equal(log.frames, 2);
  assert.deepEqual(log.actions, [
    { frame: updated, steps: [{ ...mapped, effect: "send" }] },
  ]);
  const before = requests[1].messages.at(-1).content;
  const corrected = requests[2].messages.at(-1).content;
  assert.deepEqual(corrected.slice(0, -1), before);
  assert.match(corrected.at(-1).text, /Nothing ran.*one step/s);
  assert.deepEqual([log.errors, log.done], [[], ["Finished"]]);
});
