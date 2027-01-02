const test = require("node:test");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");
const { bindScreen } = require("../app/controls/detail");
const { controlMap, findLabel, hints, hit } = require("../app/controls/map");
const { gridPoint } = require("../app/pointer");
const { validate } = require("../app/commands");
const { View, desktopTool } = require("../app/zoom");
const { CustomGateway } = require("../app/vercel");

const frame = "data:image/jpeg;base64,YQ==";
const button = {
  id: "private-control",
  role: "button",
  name: "Delete",
  x: 300,
  y: 50,
  width: 80,
  height: 40,
};
const choose = (ref) => ({ action: "click_control", ref, effect: "none" });
const rows = (hint) => (hint ? JSON.parse(hint.slice(hint.indexOf("[["))) : []);
const noop = async () => {};
function setup({
  controls = [button],
  matches = () => true,
  press = () => true,
  approve = () => true,
  reviewMode = () => "all",
  read = () => frame,
  bounds = { x: 0, y: 0, width: 1000, height: 1000 },
  place,
} = {}) {
  const events = [];
  const guard = new Guard({
    bounds: () => bounds,
    access: {
      close() {},
      async run(method, target) {
        if (method === "snapshot")
          return { window: "private-window", controls };
        events.push({ method, target });
        if (method === "matches") return matches(target);
        if (method === "press") {
          await target.check();
          return press(target);
        }
        assert.fail(method);
      },
    },
    read,
    patchMatches: (a, b) => a === b,
    delay: noop,
    reviewMode,
    approve: (proposal) => {
      events.push({ method: "review", proposal });
      return approve(proposal);
    },
  });
  const bind = (image) =>
    guard.bind(image, async (steps, check) => {
      events.push({ method: "dispatch", steps });
      const [step] = validate(steps);
      const before = await guard.before(step, check);
      if (!before.pressed) {
        await guard.recheck(before, step);
        await check();
        await before.confirm?.(place ?? { x: step.x, y: step.y });
        events.push({ method: "pointer", step });
      }
    });
  return {
    guard,
    events,
    bind,
    async observe() {
      const hint = await guard.observe(frame, true);
      return { hint, run: bind(frame), step: choose(rows(hint)[0]?.[4]) };
    },
  };
}

test("a reference resolves to the exact button, keeps local cost review and expires after one click", async () => {
  const { observe, events } = setup({ reviewMode: () => "matters" });
  const { hint, run, step } = await observe();
  assert.doesNotMatch(hint, /private-control|private-window/);
  assert.match(hint, /click_control/);
  assert.ok(step.ref);
  assert.deepEqual(rows(hint), [["button", "Delete", 340, 70, step.ref]]);
  await run([step]);
  assert.equal(
    events.find((event) => event.method === "review").proposal.kind,
    "delete",
  );
  assert.deepEqual(events.find((e) => e.method === "dispatch").steps, [
    { action: "click", effect: "none", x: 340, y: 70 },
  ]);
  await assert.rejects(run([step]), /target changed/);
  assert.deepEqual(
    events.filter((e) => e.method === "press").map((e) => e.target.control),
    [button],
  );
  assert.ok(!events.some((e) => e.method === "pointer"));
});

test("the declared effect can add a review, and moving the shared view during that review cancels input", async () => {
  const display = {
    id: "test",
    scaleFactor: 1,
    rotation: 0,
    bounds: { x: 0, y: 0, width: 1000, height: 1000 },
  };
  const { guard, events, observe } = setup({
    controls: [{ ...button, name: "Continue" }],
    reviewMode: () => "matters",
    approve({ kind }) {
      assert.equal(kind, "pay");
      display.bounds.x++;
      return true;
    },
  });
  const { step } = await observe();
  const run = bindScreen(frame, {
    guard,
    shared: () => display,
    reviewCount: () => 0,
    act: ([click], local, check) => {
      assert.equal(local, false);
      return guard.before(click, check);
    },
  });
  await assert.rejects(run([{ ...step, effect: "pay" }]), /target changed/);
  assert.deepEqual(
    events.map((e) => e.method),
    ["matches", "review"],
  );
});

test("one-use refs cannot cross identical frames, a close-up, unshared names or Stop", async () => {
  const { guard, events, bind, observe } = setup();
  const first = await observe();
  const second = await observe();
  assert.notEqual(first.step.ref, second.step.ref);
  await assert.rejects(first.run([first.step]), /target changed/);
  await assert.rejects(second.run([first.step]), /target changed/);
  const full = await observe();
  await assert.rejects(
    full.run([full.step], { x: 0, y: 0, w: 100, h: 100 }),
    /target changed/,
  );
  for (const share of [false, 1, "true"]) {
    assert.equal(await guard.observe(frame, share), "");
    await assert.rejects(bind(frame)([full.step]), /target changed/);
  }
  const last = await observe();
  guard.reset();
  await assert.rejects(last.run([last.step]), { name: "AbortError" });
  assert.deepEqual(events, []);
});

test("no controls are offered with overlapping centers, duplicate ids or filtered labels", async () => {
  for (const controls of [
    [button, { ...button, id: "other" }],
    [button, { ...button, x: 90 }],
    [{ ...button, name: "example@example.com" }],
  ]) {
    assert.equal((await setup({ controls }).observe()).hint, "");
  }
});

test("an entry in a list can be chosen, but gives way to a button inside of it", async () => {
  // As Windows Settings and File Explorer report them.
  const entry = (name, y, id = name) => ({
    id,
    role: "listitem",
    name,
    x: 100,
    y,
    width: 300,
    height: 40,
  });
  const more = {
    id: "more",
    role: "button",
    name: "More",
    x: 340,
    y: 105,
    width: 40,
    height: 30,
  };
  const items = controlMap(
    { window: "local", controls: [entry("Bluetooth", 100), more] },
    { x: 0, y: 0, width: 1000, height: 1000 },
  );
  const refs = new Map();
  hints(items, refs);
  assert.deepEqual(
    [...refs.values()].map((item) => item.name),
    ["Bluetooth", "More"],
  );
  assert.equal(hit(items, 150, 120).name, "Bluetooth");
  assert.equal(hit(items, 360, 120).name, "More");
  // A name still has to be the only one, and a real button comes first.
  const named = (controls, label) =>
    findLabel(
      controlMap(
        { window: "local", controls },
        { x: 0, y: 0, width: 1000, height: 1000 },
      ),
      { label },
    );
  const [one, two] = [entry("System", 300, "1"), entry("System", 400, "2")];
  assert.equal(named([one], "System").role, "listitem");
  assert.equal(named([one, two], "System"), null);
  assert.equal(
    named([one, { ...more, name: "System" }], "System").role,
    "button",
  );
});

test("one-window mode offers only buttons and still checks overlapping links", async () => {
  const controls = [
    button,
    { ...button, id: "link", name: "Details", role: "link", x: 500 },
  ];
  const { guard, observe } = setup({ controls });
  guard.scope = { active: true, verify: noop, snapshot: async () => true };
  const { hint } = await observe();
  assert.match(hint, /Delete/);
  assert.doesNotMatch(hint, /Details/);
  controls[1].x = button.x;
  assert.equal((await observe()).hint, "");
});

test("a background window cannot offer a control that would need the pointer", async () => {
  const { guard, observe } = setup({
    controls: [button, { ...button, role: "link", id: "link", x: 400 }],
  });
  guard.backgroundAnchor = { x: 100, y: 100 };
  const { hint } = await observe();
  assert.deepEqual(
    rows(hint).map(([role]) => role),
    ["button"],
  );
});

test("mixed plans and embellished, missing or invented references are rejected before any dispatch", async () => {
  const { observe, events } = setup();
  for (const batch of [
    (s) => s,
    (s) => [s, { action: "wait" }],
    (s) => [{ action: "type", text: "hello" }, s],
    (s) => [{ ...s, x: 10, y: 20 }],
    (s) => [{ ...s, action: "click" }],
    (s) => [{ ...s, approved: true }],
    (s) => [{ ...s, effect: "evil" }],
    (s) => [{ ...s, ref: 4 }],
    (s) => [{ ...s, ref: undefined }],
    (s) => [{ ...s, ref: "c000000000000-1" }],
  ]) {
    const { run, step } = await observe();
    assert.throws(() => validate(batch(step)));
    await assert.rejects(run(batch(step)), /Unsupported action|target changed/);
  }
  assert.deepEqual(events, []);
});

test("only opted-in, bound clients advertise refs and cropped views reject them", async () => {
  const enabled = {
    controlRefs: true,
    bind: () => noop,
    observe: noop,
    frame: async () => frame,
  };
  const request = [choose("c000000000000-1")];
  assert.match(JSON.stringify(desktopTool(enabled)), /click_control/);
  assert.throws(() => new View(enabled).resolve(request), /Unsupported/);
  for (const client of [
    {},
    { ...enabled, controlRefs: false },
    { ...enabled, bind: null },
    { ...enabled, observe: null },
  ]) {
    assert.doesNotMatch(JSON.stringify(desktopTool(client)), /click_control/);
    assert.throws(() => new View(client).resolve(request), /Unsupported/);
  }
  const zoomed = new View(enabled);
  await zoomed.read(() => true);
  zoomed.region = { x: 0, y: 0, w: 200, h: 200 };
  assert.throws(() => zoomed.resolve(request), /Unsupported/);
  assert.throws(() => validate(request), /Unsupported/);
  assert.throws(
    () => validate([{ action: "click", ref: request[0].ref }]),
    /Unsupported/,
  );
  const { guard, events } = setup();
  await assert.rejects(guard.before(request[0], noop), /target changed/);
  assert.deepEqual(events, []);
});

test("a missing control, denial, Stop or stale screen cannot dispatch input", async () => {
  let guard,
    still = true;
  for (const options of [
    { matches: () => false },
    { matches: () => "late" },
    { approve: () => false },
    {
      approve: () => {
        still = false;
        return true;
      },
      matches: () => still,
    },
    {
      matches: () => {
        guard.reset();
        return true;
      },
    },
    {
      approve: () => {
        guard.reset();
        return true;
      },
    },
    { read: () => "changed" },
  ]) {
    const fixture = setup(options);
    guard = fixture.guard;
    const { run, step } = await fixture.observe();
    await assert.rejects(run([step]), /target changed|cancelled|aborted/);
    assert.ok(
      !fixture.events.some((e) => ["press", "pointer"].includes(e.method)),
    );
  }
});

test("an unsupported native button press never turns into a pointer click", async () => {
  // Not even if the same button is there again. The AI chose exactly this one.
  for (const result of ["changed", "unsent", "pointer", "late", false]) {
    const { observe, events } = setup({ press: () => result });
    const { run, step } = await observe();
    await assert.rejects(run([step]), /target changed|confirm/);
    assert.equal(events.filter((e) => e.method === "press").length, 1);
    assert.ok(!events.some((e) => e.method === "pointer"));
  }
});

test("a link requires an exact match again after pointer movement, including on a scaled display", async () => {
  const link = { ...button, role: "link" };
  for (const [answers, place, ok] of [
    [[true, true, true], { x: 340, y: 70 }, true],
    [[true, "late"], { x: 340, y: 70 }, false],
    [[true, true, false], { x: 340, y: 70 }, false],
    [[true, true, "late"], { x: 340, y: 70 }, false],
    [[true, true, true], { x: 380, y: 70 }, false],
  ]) {
    const { observe, events } = setup({
      bounds: { x: -100, y: 0, width: 2000, height: 1500 },
      place,
      controls: [link],
      matches: (target) => {
        assert.equal(target.control, link);
        return answers.shift();
      },
    });
    const { run, step } = await observe();
    if (ok) await run([step]);
    else await assert.rejects(run([step]), /target changed/);
    assert.equal(
      events.filter((e) => e.method === "pointer").length,
      Number(ok),
    );
    assert.ok(!events.some((e) => e.method === "press"));
  }
});

test("a replacement view while native matching is pending cannot revive an old target", async () => {
  const pending = Promise.withResolvers();
  const { observe, events } = setup({ matches: () => pending.promise });
  const { run, step } = await observe();
  const attempt = run([step]);
  await observe();
  pending.resolve(true);
  await assert.rejects(attempt, /target changed/);
  assert.deepEqual(
    events.map((e) => e.method),
    ["matches"],
  );
});

test("a shared list row center does not round up into its Edit button", async () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  const row = {
    ...button,
    role: "listitem",
    name: "Draft",
    y: 100,
    height: 32,
  };
  const edit = { ...row, id: "edit", role: "button", name: "Edit", height: 16 };
  const controls = [row, edit];
  const { hint } = await setup({ bounds, controls }).observe();
  const [[, , x, y]] = rows(hint);
  const items = controlMap({ window: "sample", controls }, bounds);
  assert.equal(hit(items, Math.round(x), Math.round(y))?.target.control, edit);
  assert.equal(hit(items, x, y)?.target.control, row);
  assert.equal(gridPoint(bounds, { x, y }).y, 116);
});

test("a shared center stays on a thin control when copied into a coordinate click", async () => {
  const bounds = { x: -2160, y: 0, width: 2160, height: 3840 };
  const thin = { ...button, x: -1800, y: 100, height: 3 };
  const above = { ...thin, id: "above", name: "Undo", y: 70, height: 30 };
  const { hint } = await setup({ bounds, controls: [thin, above] }).observe();
  const [[, , x, y]] = rows(hint);
  // The center is on row 101. Rounding y to 26 lands on row 99 in Undo.
  assert.equal(gridPoint(bounds, { x, y }).y, 101);
  const items = controlMap(
    { window: "sample", controls: [thin, above] },
    bounds,
  );
  assert.equal(hit(items, x, y)?.target.control, thin);
});

test("tiny controls use the exact center and indistinguishable labels receive no refs", async () => {
  const first = { ...button, x: 100, width: 3 };
  const second = { ...first, x: 104, id: "second", name: "Rename" };
  const bounds = { x: 0, y: 0, width: 8000, height: 1000 };
  const ambiguous = setup({
    bounds,
    controls: [first, { ...second, name: first.name }],
  });
  assert.equal((await ambiguous.observe()).hint, "");
  const { observe, events } = setup({
    bounds,
    controls: [first, second],
  });
  const { hint, run } = await observe();
  const [a, b] = rows(hint);
  assert.equal(Math.round(a[2]), Math.round(b[2]));
  assert.equal(gridPoint(bounds, { x: a[2], y: a[3] }).x, 101);
  assert.equal(b[2], 13); // The rounded point still hits the second control.
  assert.notEqual(a[4], b[4]);
  await run([choose(b[4])]);
  assert.equal(events.find((e) => e.method === "press").target.control, second);
});

test("the 48-control sharing limit and overlap checks include controls outside the visible list", async () => {
  const controls = Array.from({ length: 55 }, (_, i) => ({
    ...button,
    id: "native-" + i,
    name: "Control " + i,
    width: 10,
    x: 15 * i,
  }));
  controls.push({ ...controls[0], id: "other" });
  const { hint } = await setup({ controls }).observe();
  const list = rows(hint);
  assert.equal(list.length, 48);
  assert.equal(list[0][1], "Control 1");
  assert.equal(new Set(list.map((row) => row[4])).size, 48);
  assert.doesNotMatch(hint, /native-|private-window|Control 49/);
});

test("an uncertain result blocks a retry even with a new ref for the same control", async () => {
  const { guard, observe, events } = setup();
  const first = await observe();
  const comparison = first.run.forComparison([first.step]);
  await first.run([first.step]);
  await guard.after(events.find((e) => e.method === "dispatch").steps[0]);
  const next = await observe();
  assert.notEqual(first.step.ref, next.step.ref);
  assert.deepEqual(next.run.forComparison([next.step]), comparison);
  await assert.rejects(next.run([next.step]), /repeat|changed|check|visible/i);
  assert.equal(events.filter((e) => e.method === "press").length, 1);
});

test("the chat tool receives opaque refs and can use a fresh ref end to end", async () => {
  const { guard, bind, events } = setup();
  const turns = [],
    failures = [],
    replies = [];
  const client = new CustomGateway(
    "",
    {
      model: "vision",
      baseUrl: "https://example.invalid/v1",
      controlRefs: true,
      arm() {},
      cancel() {},
      status() {},
      frame: async () => frame,
      observe: (image, share) => guard.observe(image, share),
      bind,
      act: assert.fail,
      error: (message) => failures.push(message),
      done: (answer) => replies.push(answer),
    },
    async (_, init) => {
      const request = JSON.parse(init.body);
      turns.push(request);
      if (turns.length > 1)
        return Response.json({
          choices: [{ message: { role: "assistant", content: "Finished" } }],
        });
      const hint = request.messages
        .at(-1)
        .content.find(
          (part) => part.type === "text" && part.text.includes("[["),
        ).text;
      const ref = rows(hint)[0][4];
      const call = {
        id: "one",
        type: "function",
        function: {
          name: "desktop",
          arguments: JSON.stringify({ steps: [choose(ref)] }),
        },
      };
      return Response.json({
        choices: [{ message: { role: "assistant", tool_calls: [call] } }],
      });
    },
  );
  await client.ask("Click Delete");
  assert.deepEqual(failures, []);
  assert.deepEqual(replies, ["Finished"]);
  assert.match(JSON.stringify(turns[0].tools), /click_control/);
  assert.doesNotMatch(JSON.stringify(turns), /private-control|private-window/);
  assert.equal(events.filter((e) => e.method === "press").length, 1);
});
