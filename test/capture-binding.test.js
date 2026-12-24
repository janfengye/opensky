const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");

const click = { action: "click", x: 200, y: 600 };
const noop = async () => {};
function setup() {
  let destination = "original";
  const sent = [];
  const guard = new Guard({
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    read: async () => "same pixels",
    front: () => null,
    approve: async () => true,
    delay: noop,
    patchMatches: (a, b) => a === b,
    access: {
      close() {},
      focus: async () => ({
        window: destination,
        frame: { x: 0, y: 0, width: 1000, height: 1000 },
      }),
      run: async () => ({ window: destination, controls: [] }),
    },
  });
  function bind(frame = "same pixels") {
    return guard.bind(frame, async (steps, check) => {
      check();
      sent.push(steps);
    });
  }
  return {
    guard,
    sent,
    bind,
    change: () => {
      destination = "other";
    },
  };
}
test("a model cannot spend the same observation twice, even concurrently", async () => {
  const { guard, bind, sent } = setup();
  await guard.observe("same pixels");
  const first = bind(),
    second = bind();
  const attempts = await Promise.allSettled([first([click]), second([click])]);
  assert.deepEqual(
    attempts.map((a) => a.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(sent.length, 1);
  await assert.rejects(first([click]), /target changed/);
});
test("a new capture with identical pixels, a mismatched frame and Stop invalidate a delayed click", async () => {
  const { guard, bind, sent } = setup();
  await guard.observe("same pixels");
  const old = bind();
  await guard.observe("same pixels");
  await assert.rejects(old([click]), /target changed/);
  assert.throws(() => bind("wrong"), /target changed/);
  const pending = bind();
  guard.reset();
  await assert.rejects(pending([click]));
  assert.equal(sent.length, 0);
});
test("a second click in one plan waits for another image, and the steps before it still run", async () => {
  const type = { action: "type", text: "hello" };
  const wait = { action: "wait" };
  const later = { ...click, x: 700 };
  for (const [first, rest] of [
    [[click], [later]],
    [[{ action: "open", text: "browser" }], [click, type]],
    [[{ action: "scroll", dy: 2 }, wait], [click]],
    [
      [click, { action: "press", text: "tab" }, type],
      [later, later],
    ],
  ]) {
    const { guard, bind, sent } = setup();
    await guard.observe("same pixels");
    const run = bind();
    assert.match(
      await run([...first, ...rest]),
      new RegExp(`^Step ${first.length + 1} and later were not sent\\.`),
    );
    assert.deepEqual(sent, [first]);
    // The picture is spent. Only a new one lets the rest follow.
    await assert.rejects(run(rest), /target changed/);
    await guard.observe("same pixels");
    await bind()(rest.slice(0, 1));
    assert.deepEqual(sent, [first, rest.slice(0, 1)]);
  }
  const { guard, bind, sent } = setup();
  await guard.observe("same pixels");
  assert.equal(await bind()([wait, click, type]), undefined);
  assert.deepEqual(sent, [[wait, click, type]]);
});
test("what happened to the first steps is still said when a later click waits", async () => {
  const { guard } = setup();
  await guard.observe("same pixels");
  const run = guard.bind("same pixels", async () => "No visible change.");
  assert.match(
    await run([click, { ...click, x: 700 }]),
    /^No visible change\. Step 2 and later were not sent\./,
  );
});
test("a stored check runs again at delivery and never transfers to a newer observation", async () => {
  const { guard } = setup();
  await guard.observe("same pixels");
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const act = guard.bind("same pixels", async (_, check) => {
    await waiting;
    check();
  });
  const pending = act([click]);
  await guard.observe("same pixels");
  release();
  await assert.rejects(pending, /target changed/);
});
test("even an unlabelled click cannot change windows while the picture stays identical", async () => {
  const { guard, change } = setup();
  guard.saw("same pixels", {});
  await guard.observe("same pixels");
  await guard.observation.focus;
  const before = await guard.before(click, noop);
  change();
  await assert.rejects(guard.recheck(before, click), /target changed/);
});

test("a desktop reporting only a stable window ID can still verify native clicks", async () => {
  const { guard } = setup();
  guard.access.focus = async () => ({ window: "stable" });
  guard.saw("same pixels", {});
  await guard.observe("same pixels");
  const before = await guard.before(click, noop);
  await guard.recheck(before, click);
  guard.access.focus = async () => null;
  await assert.rejects(guard.recheck(before, click), /target changed/);
});
