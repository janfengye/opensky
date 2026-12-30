const test = require("node:test");
const assert = require("node:assert/strict");
const { Guard } = require("../app/controls/guard");
const { validate } = require("../app/commands");
const { Numbers, numberCommand } = require("../app/controls/numbers");
const { Vercel } = require("../app/vercel");
const LocalVision = require("../app/local-vision");

const bounds = { x: 0, y: 0, width: 1000, height: 800 };
const save = {
  id: "a",
  role: "button",
  name: "Save",
  x: 100,
  y: 50,
  width: 60,
  height: 30,
};
const other = { ...save, id: "b", x: 400 };
function setup(t, controls = [other, save], reviewMode) {
  const events = [];
  const state = { valid: true, allow: true };
  const guard = new Guard({
    access: {
      close() {
        events.push("close");
      },
      async run(method, target) {
        if (method === "snapshot") return { window: "local", controls };
        events.push([method, target.control.id]);
        return state.valid;
      },
    },
    bounds: () => bounds,
    read: async () => "same",
    patchMatches: (a, b) => a === b,
    approve: async ({ item }) => {
      events.push(["review", item.target.control.id, item.number]);
      state.onReview?.();
      return state.allow;
    },
    delay: async () => {},
    reviewMode: () => reviewMode || "all",
  });
  const numbers = new Numbers({
    guard,
    size: () => bounds,
    show: (points) => events.push(points),
    hide: () => events.push("hide"),
    click: async (step) => {
      const before = await guard.before(step, async () => {});
      if (!before.pressed) await guard.recheck(before, step);
    },
  });
  events.length = 0;
  t.after(() => numbers.clear());
  return { numbers, guard, state, events };
}

test("numbers accept exact commands, digits and spoken numbers, never model steps", () => {
  assert.equal(numberCommand("Hey Opensky, please show numbers."), "show");
  assert.equal(numberCommand("Hey Opensky. Show numbers."), "show");
  assert.equal(numberCommand("Hide the numbers!"), "hide");
  assert.equal(numberCommand("Click 7."), 7);
  assert.equal(numberCommand("Click number twenty-one, please."), 21);
  assert.equal(numberCommand("click forty eight"), 48);
  assert.equal(numberCommand("click", true), 0);
  assert.equal(numberCommand("click fifty"), 0);
  for (const text of [
    "click",
    "type click 7",
    "label show numbers",
    "click the Save button",
    "show page numbers",
  ])
    assert.equal(numberCommand(text), undefined);
  for (const text of [
    "click 7 and scroll",
    "click 0",
    "click 07",
    "click 4.5",
    "click 999",
    "click number five twice",
  ])
    assert.equal(numberCommand(text), 0);
  assert.throws(() => validate([{ action: "numbers" }]), /Unsupported action/);
});

test("an ordinary request that starts with a number isn't a selection", () => {
  for (const text of [
    "Click three dots.",
    "Click Three.js.",
    "click 3 dots menu",
    "click one of the results",
    "click one more time",
    "click 5 stars",
    "click twenty-four hours",
    "click 100 results",
    "click 2-factor authentication",
    "click 3D view",
    "click 2nd result",
    "Click 10:30.",
    "Click 10:30 AM.",
    "Click 9:00 a.m.",
    "Click 2 p.m.",
    "click 5:00 pm slot",
    "click 16:9",
    "Click 100%.",
    "click 50% off",
  ]) {
    assert.equal(numberCommand(text), undefined, text);
    // With numbers on the screen, it could be a misheard one.
    assert.equal(numberCommand(text, true), 0, text);
  }
  // These still sound like a choice, so they never reach an AI.
  for (const text of [
    "click 7 then scroll",
    "click seven and nine",
    "click 5 or 6",
    "click seven twice",
    "click 7 again",
    "click 7 button",
    "click number three dots",
    "click 7, 8",
    "click seventy one",
    "click number 10:30",
    "click 7 and 10:30",
    "click 7 then. scroll",
    "click 7: 8",
    "click 7.5",
  ])
    assert.equal(numberCommand(text), 0, text);
});

test("unclear number choices stay local even after the badges expire", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { numbers, events } = setup(t);
  for (const text of [
    "Click two, twice.",
    "Click two. Then scroll.",
    "Click one, two.",
    "click # 2",
    "click number2",
    "click fifty, then scroll",
    "click ２",
    "click ٢",
  ]) {
    await numbers.run("show");
    assert.equal(numberCommand(text, numbers.active), 0, text);
    t.mock.timers.tick(20000);
    assert.equal(numbers.active, false);
    const command = numberCommand(text, numbers.active);
    assert.equal(command, 0, text);
    assert.match(await numbers.run(command), /No matching number/);
  }
  assert(!events.some((e) => e[0] === "review" || e[0] === "press"));
});

test("Chinese number commands require a precise selection in either script", () => {
  for (const language of ["auto", "zh", "zh-Hans", "zh-Hant"]) {
    const parse = (text) => numberCommand(text, false, language);
    assert.equal(parse("显示编号。"), "show");
    assert.equal(parse("顯示編號"), "show");
    assert.equal(parse("隐藏编号"), "hide");
    assert.equal(parse("隱藏編號！"), "hide");
    assert.equal(parse("点击编号 2"), 2);
    assert.equal(parse("點擊編號十。"), 10);
    assert.equal(parse("点击编号二十一"), 21);
    assert.equal(parse("點擊編號四十八"), 48);
    assert.equal(parse("click 7"), 7);
  }
  for (const text of [
    "点击编号",
    "點擊編號零",
    "点击编号02",
    "點擊編號四十九",
    "点击编号49",
    "点击编号2.5",
    "點擊編號二再捲動",
  ])
    assert.equal(numberCommand(text), 0, text);
  for (const text of [
    "不要点击编号二",
    "点击保存",
    "显示编号并点击二",
    "type 显示编号",
  ])
    assert.equal(numberCommand(text), undefined, text);
  assert.equal(numberCommand("点击编号二", true, "en"), undefined);
  assert.equal(numberCommand("顯示編號", false, "ko"), undefined);
  assert.equal(numberCommand("点击保存", true, "zh"), 0);
  assert.equal(numberCommand("點擊二", true, "auto"), 0);
});

test("numbering keeps duplicate names distinct, hides private data and consumes one selection", async (t) => {
  const { numbers, guard, events } = setup(t);
  await numbers.run("show");
  assert.equal(events[0].length, 2);
  assert(events[0][0].x < events[0][1].x);
  // The badge sits beside the control, so its name can be read. Clicking
  // still targets the real center.
  // Its name stays behind.
  assert.deepEqual(events[0][0], { x: save.x - 19, y: save.y + 15, number: 1 });
  guard.reset(numbers.active);
  guard.reset(numbers.active);
  assert(!events.includes("close"));
  await numbers.run(2);
  assert.deepEqual(events.slice(1), [
    "hide",
    ["matches", "b"],
    ["review", "b", 2],
    ["press", "b"],
  ]);
  assert(!numbers.active);
  await numbers.run(2);
  assert.equal(events.filter((e) => e[0] === "press").length, 1);
});

// Which number each button gets, by its name and place.
async function looks(t, ...lists) {
  const { numbers, guard } = setup(t);
  const seen = [];
  for (const controls of lists) {
    // A Mac names the window and its buttons anew after every request.
    guard.access.run = async () => ({
      window: "window" + seen.length,
      controls: controls.map((c, i) => ({ ...c, id: seen.length + "-" + i })),
    });
    await numbers.run("show");
    seen.push(
      Object.fromEntries(
        [...numbers.targets].map(([number, { target }]) => {
          const { name, y } = target.control;
          return [name + " " + y, number];
        }),
      ),
    );
  }
  return seen;
}
const at = (name, y) => ({ ...save, name, y });

test("a button keeps its number when somebody asks again", async (t) => {
  const page = [at("Back", 50), at("Reply", 150), at("Archive", 250)];
  const [first, again, more, scrolled, fewer] = await looks(
    t,
    page,
    page,
    // A new button above the others takes the next free number.
    [at("Undo", 10), ...page],
    [at("Back", 50), at("Reply", 100), at("Archive", 200)],
    [at("Archive", 200), at("Print", 300)],
  );
  assert.deepEqual(first, { "Back 50": 1, "Reply 150": 2, "Archive 250": 3 });
  assert.deepEqual(again, first);
  assert.deepEqual(more, { "Undo 10": 4, ...first });
  assert.deepEqual(scrolled, {
    "Back 50": 1,
    "Reply 100": 2,
    "Archive 200": 3,
  });
  assert.deepEqual(fewer, { "Archive 200": 3, "Print 300": 1 });
});

test("buttons with the same name keep their numbers by their place", async (t) => {
  const row = [at("Open", 100), at("Open", 200), at("Open", 300)];
  const [, gone, back] = await looks(t, row, [row[0], row[2]], row);
  assert.deepEqual(gone, { "Open 100": 1, "Open 300": 3 });
  assert.deepEqual(back, { "Open 100": 1, "Open 200": 2, "Open 300": 3 });
});

test("another page is numbered from the top, even with a button in common", async (t) => {
  const [, next] = await looks(
    t,
    [at("Search", 50), at("News", 150), at("Back", 250)],
    [at("Home", 50), at("Prices", 150), at("Back", 250)],
  );
  assert.deepEqual(next, { "Home 50": 1, "Prices 150": 2, "Back 250": 3 });
});

test("a kept number selects the button that carries it", async (t) => {
  const { numbers, guard, events } = setup(t);
  await numbers.run("show");
  const read = guard.access.run;
  const added = { ...save, id: "new", name: "Undo", y: 5 };
  guard.access.run = (method, target) =>
    method === "snapshot"
      ? { window: "local", controls: [added, other, save] }
      : read(method, target);
  await numbers.run("show");
  events.length = 0;
  await numbers.run(2);
  assert.deepEqual(events.slice(1), [
    ["matches", "b"],
    ["review", "b", 2],
    ["press", "b"],
  ]);
  await numbers.run("show");
  await numbers.run(3);
  assert.deepEqual(events.at(-1), ["press", "new"]);
});

test("skip ambiguous hits, private labels and colliding badges; keep edge badges on screen", async (t) => {
  const { numbers, events } = setup(t, [
    save,
    { ...save, id: "overlap" },
    { ...save, id: "secret", x: 800, name: "password" },
    { ...other, x: 0, y: 0, width: 10, height: 10 },
    { ...other, id: "c", x: 12, y: 0, width: 10, height: 10 },
    { ...other, id: "d", x: 990, y: 790, width: 10, height: 10 },
  ]);
  await numbers.run("show");
  assert.equal(events[0].length, 2);
  for (const { x, y } of events[0])
    assert(x >= 16 && x <= 984 && y >= 14 && y <= 786);
});

test("badges never cover another control while there is room", async (t) => {
  const row = [0, 1, 2].map((i) => ({
    ...save,
    id: "row" + i,
    name: "Item " + i,
    x: 100 + i * 66,
  }));
  const { numbers, events } = setup(t, row);
  await numbers.run("show");
  assert.equal(events[0].length, 3);
  for (const { x, y } of events[0])
    for (const c of row)
      assert(
        x + 14 <= c.x ||
          x - 14 >= c.x + c.width ||
          y + 14 <= c.y ||
          y - 14 >= c.y + c.height,
      );
});

test("expired, hidden and invalid numbers cannot reach review", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { numbers, events } = setup(t);
  for (const action of ["hide", 0, 3, "expire"]) {
    await numbers.run("show");
    if (action === "expire") t.mock.timers.tick(30000);
    else await numbers.run(action);
    assert(!numbers.active);
    await numbers.run(1);
  }
  assert(!events.some((e) => e[0] === "review"));
});

test("a suspended timer cannot extend a selection beyond twenty seconds", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 100 });
  const { numbers, events } = setup(t);
  await numbers.run("show");
  t.mock.timers.setTime(20101);
  await numbers.run(1);
  assert(!events.some((e) => e[0] === "review"));
});

test("changed or declined targets never activate or fall back to coordinates", async (t) => {
  const { numbers, state, events } = setup(t);
  await numbers.run("show");
  state.valid = false;
  await assert.rejects(numbers.run(1), /target changed/);
  assert(!events.some((e) => e[0] === "review"));
  state.valid = true;
  state.allow = false;
  await numbers.run("show");
  await assert.rejects(numbers.run(1), /cancelled/);
  assert(!events.some((e) => e[0] === "press"));
});

test("numbered selections always show review, and declining prevents activation", async (t) => {
  for (const mode of ["all", "matters", "never"]) {
    const declined = setup(t, undefined, mode);
    await declined.numbers.run("show");
    declined.state.allow = false;
    await assert.rejects(declined.numbers.run(2), /cancelled/);
    assert(
      declined.events.some((e) => e[0] === "review" && e[2] === 2),
      mode,
    );
    assert(!declined.events.some((e) => e[0] === "press"), mode);

    const allowed = setup(t, undefined, mode);
    await allowed.numbers.run("show");
    await allowed.numbers.run(2);
    assert(
      allowed.events.some((e) => e[0] === "review" && e[2] === 2),
      mode,
    );
    assert(
      allowed.events.some((e) => e[0] === "press"),
      mode,
    );
  }
});

test("a cancelled snapshot cannot show late badges", async (t) => {
  const { numbers, guard, events } = setup(t);
  const pending = numbers.run("show");
  guard.reset();
  await pending;
  assert(!numbers.active);
  assert(!events.some(Array.isArray));
});

test("clearing or hiding numbers while controls load discards the snapshot", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const action of ["clear", "hide"]) {
    const { numbers, guard, events } = setup(t);
    const read = Promise.withResolvers();
    guard.access.run = () => read.promise;
    numbers.expire = assert.fail;
    const pending = numbers.run("show");
    if (action === "clear") numbers.clear();
    else assert.equal(await numbers.run(action), "Numbers hidden.");
    read.resolve({ window: "local", controls: [save] });
    assert.equal(await pending, undefined);
    t.mock.timers.tick(20000);
    assert.equal(numbers.active, false);
    assert.deepEqual(events, []);
  }
});

test("only the newest number list can be shown and expire", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { numbers, guard, events } = setup(t);
  const slow = Promise.withResolvers();
  const read = guard.access.run;
  let expired = 0;
  numbers.expire = () => expired++;
  guard.access.run = () => slow.promise;
  const pending = numbers.run("show");
  guard.access.run = read;
  await numbers.run("show");
  t.mock.timers.tick(10000);
  slow.resolve({ window: "old", controls: [save] });
  assert.equal(await pending, undefined);
  assert.equal(numbers.targets.size, 2);
  assert.equal(events.filter(Array.isArray).length, 1);
  t.mock.timers.tick(10000);
  assert.equal(numbers.active, false);
  t.mock.timers.tick(10000);
  assert.equal(expired, 1);
});

test("hiding numbers while the preview loads prevents a late review", async (t) => {
  const { numbers, guard, events } = setup(t);
  await numbers.run("show");
  const picture = Promise.withResolvers();
  guard.read = () => picture.promise;
  const choosing = numbers.run(1);
  await new Promise(setImmediate);
  await numbers.run("hide");
  picture.resolve("same");
  assert.equal(await choosing, undefined);
  assert.ok(!events.some((e) => e[0] === "review" || e[0] === "press"));
});

test("a link that changes during review fails the final native check", async (t) => {
  const { numbers, state, events } = setup(t, [{ ...save, role: "link" }]);
  await numbers.run("show");
  state.onReview = () => {
    state.valid = false;
  };
  await assert.rejects(numbers.run(1), /target changed/);
  assert.deepEqual(events.slice(1), [
    "hide",
    ["matches", "a"],
    ["review", "a", 1],
    ["matches", "a"],
  ]);
});

test("Stop while capturing a numbered review cannot open a late prompt", async (t) => {
  const { numbers, guard, events } = setup(t);
  await numbers.run("show");
  guard.read = async () => {
    guard.reset();
    return "same";
  };
  await assert.rejects(numbers.run(1), { name: "AbortError" });
  assert(!events.some((e) => e[0] === "review"));
});

test("an empty or unsupported window never starts a session", async (t) => {
  const { numbers, events } = setup(t, []);
  // GNOME has no display to measure until it shares one.
  numbers.size = () => {
    throw Error("Can't verify the display selected in GNOME.");
  };
  assert.match(await numbers.run("show"), /No supported controls/);
  assert(!numbers.active);
  assert.deepEqual(events, []);
});

for (const Client of [Vercel, LocalVision]) {
  test(
    Client.name + " keeps Chinese Whisper selections local and reviewed",
    async (t) => {
      const { numbers, events } = setup(t);
      const phrases = ["顯示編號。", "点击编号二。", "點擊編號二。"];
      const client = new Client(
        null,
        {
          language: "zh-Hant",
          arm() {},
          status() {},
          frame: assert.fail,
          act: assert.fail,
          error: assert.fail,
          numbers(text) {
            const command = numberCommand(text, numbers.active, this.language);
            if (command !== undefined) return numbers.run(command);
          },
          done() {},
        },
        async (url) => {
          assert(url.endsWith("/inference"));
          return Response.json({ text: phrases.shift() });
        },
      );
      t.after(() => client.close());
      for (let i = 0; i < 3; i++)
        await client.ask(null, "data:audio/wav;base64,AA==");
      assert.deepEqual(events.slice(1), [
        "hide",
        ["matches", "b"],
        ["review", "b", 2],
        ["press", "b"],
      ]);
    },
  );

  test(
    Client.name +
      " handles a whispered numbered selection without asking a model",
    async () => {
      const answers = [];
      const client = new Client(
        null,
        {
          language: "en",
          arm() {},
          status() {},
          frame: assert.fail,
          act: assert.fail,
          error: assert.fail,
          numbers: (text) => Promise.resolve(numberCommand(text)),
          done: (message) => answers.push(message),
        },
        async (url) => {
          assert(url.endsWith("/inference"));
          return Response.json({ text: "Click seven." });
        },
      );
      await client.ask(null, "data:audio/wav;base64,AA==");
      assert.deepEqual(answers, [7]);
      client.close();
    },
  );
}

test("a restricted window only numbers native buttons, keeping ambiguous controls excluded", async (t) => {
  const link = { ...save, role: "link" };
  const { numbers, guard } = setup(t, [link, other]);
  guard.scope = {
    active: true,
    verify: async () => true,
    snapshot: async () => true,
  };
  await numbers.run("show");
  assert.deepEqual(
    [...numbers.targets.values()].map((item) => item.target.control.id),
    ["b"],
  );
  const covered = setup(t, [link, { ...save, id: "c" }]);
  covered.guard.scope = guard.scope;
  assert.match(await covered.numbers.run("show"), /No supported controls/);
});
