const assert = require("node:assert/strict");
const test = require("node:test");
const { cleanTranscript, local } = require("../app/commands");
const { spokenStop } = require("../app/languages");
const { roomFor } = require("../scripts/check-voice");
const {
  cases: commands,
  validation,
  challenge,
  names,
  typing,
  typingCheck,
} = require("../scripts/voice-cases");
const cases = [
  ...commands,
  ...validation,
  ...challenge,
  ...typing,
  ...typingCheck,
];
const {
  sample,
  score,
  summary,
  recordings,
  synthetic,
} = require("../scripts/bench-voice");

test("streaming clips get the same noise even when other requests finish early", () => {
  for (const name of ["quiet", "fan", "loud fan", "hum"]) {
    const original = roomFor(name, 1);
    const expected = Array.from({ length: 5 }, (_, i) => original(i));
    const other = roomFor(name, 2);
    const repeat = roomFor(name, 1);
    assert.deepEqual(
      expected.map((_, i) => {
        if (i < 3) other(i);
        return repeat(i);
      }),
      expected,
    );
  }
});

test("slow voice synthesis finishes before the first recognition request", () => {
  const rendered = [];
  const samples = synthetic(["a", "b"], commands.slice(0, 2), (text, voice) => {
    rendered.push([text, voice]);
    return Buffer.alloc(640 * 20, 12);
  });
  assert.deepEqual(rendered, [
    ["Scroll down", "a"],
    ["Scroll up a little", "a"],
    ["Scroll down", "b"],
    ["Scroll up a little", "b"],
  ]);
  assert.deepEqual(
    [...samples].map((s) => s.noise),
    [0, 500, 900, 0, 500, 900, 0, 500, 900, 0, 500, 900],
  );
  assert.equal(rendered.length, 4);
});

test("the context test counts competing names only as whole terms", () => {
  for (const item of names) {
    const { say, term, competitor } = item;
    assert(say.includes(term), say);
    assert.equal(score(item, say).competing, false);
    const wrong = say.replace(term, competitor);
    assert.equal(score(item, wrong.toUpperCase()).competing, true);
    assert.equal(
      score(item, wrong.replace(competitor, competitor + "s")).competing,
      false,
    );
    assert.equal(score(item, wrong).critical, false);
  }
});

test("a separate listening test uses only named PCM clips and reports word scores", (t) => {
  const fs = require("node:fs");
  const { join } = require("node:path");
  const root = fs.mkdtempSync(join(require("node:os").tmpdir(), "commands-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(join(root, "pcm"));
  const data = Buffer.alloc(32000, 1);
  const clip = join(root, "pcm", "take-1.pcm");
  fs.writeFileSync(clip, data);
  const read = (id, say = "Stop") => {
    fs.writeFileSync(
      join(root, "manifest.json"),
      JSON.stringify([{ id, say }]),
    );
    return [...recordings(root)];
  };
  assert.deepEqual(read("take-1"), [{ item: { say: "Stop" }, data }]);
  assert.throws(() => read("../take-1"), /reference/);
  assert.throws(() => read("take-1", "?!"), /reference/);
  for (const size of [0, 1, 120 * 32000 + 2]) {
    fs.writeFileSync(clip, Buffer.alloc(size));
    assert.throws(() => read("take-1"), /PCM/);
  }
  const report = summary([{ count: 1, edits: 1, empty: true, ms: 42 }]);
  assert.equal(report.wer, 1);
  assert.equal(report.empty, 1);
  assert.equal(report.correct, undefined);
});

test("English speech cases have distinct requests and audible critical words", () => {
  const seen = new Set();
  for (const item of cases) {
    const { say, category, critical } = item;
    assert.match(category, /^[a-z]+(?:-[a-z]+)*$/);
    const words = say
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    assert(words && !seen.has(words), say);
    seen.add(words);
    assert(Array.isArray(critical) && critical.length, say);
    for (const field of critical)
      for (const term of field.split("|"))
        for (const token of term.split(" "))
          assert.match(token, /^(?:[a-z0-9]+|\d+[.:]\d+)$/, say);
    assert(score(item, say).critical, say);
  }
});

test("each reference predicts the exact shortcut, standalone Stop or neither", () => {
  for (const { say, step, stop } of cases) {
    assert(!(step && stop), say);
    for (const text of [say, cleanTranscript(say, "en")]) {
      assert.deepEqual(local(text, "en", "darwin"), step, say);
      assert.equal(spokenStop(text), stop ?? false, say);
    }
  }
});

test("the corpus distinguishes a stop request from a target or literal text", () => {
  const byText = new Map(cases.map((item) => [item.say, item]));
  for (const say of ["Stop", "Stop listening"])
    assert.equal(byText.get(say).stop, true);
  const video = byText.get("Stop the video");
  assert(!video.stop && !video.step);
  assert.deepEqual(byText.get("Type stop").step, {
    action: "type",
    text: "stop",
  });
});

const grade = (say, heard) =>
  score(
    cases.find((c) => c.say === say),
    heard,
  );

test("the benchmark checks the action, the target and the literal payload", () => {
  assert.equal(grade("New tab", "New time").route, "miss");
  assert.equal(grade("New tab", "New tab.").route, "correct");
  assert.equal(grade("Stop the video", "Stop").route, "wrong");
  assert.equal(grade("Type stop", "Type Stop").route, "wrong");
  assert.equal(
    grade("Jump to slide fifteen", "Jump to slide 15").critical,
    true,
  );
  assert.equal(
    grade("Jump to slide fifteen", "Jump to slide 50").critical,
    false,
  );
  assert.equal(
    grade("Do not close this window", "Close this window").critical,
    false,
  );
  assert.equal(grade("Scroll down", "Scroll down to the map").route, "miss");
});

test("critical numbers preserve units, decimals, clock times and leading zeros", () => {
  for (const [say, equivalent, different] of [
    [
      "Set the zoom to eighty percent",
      "Set zoom to 80%",
      "Set zoom to 80 pixels",
    ],
    [
      "Set the zoom to eighty percent",
      "Set zoom to 80 percent",
      "Set zoom to 80.4%",
    ],
    [
      "Schedule the call for four thirty on Friday",
      "Call at 4:30 on Friday",
      "Call at 4:13 on Friday",
    ],
    ["Jump to slide fifteen", "Jump to slide 15", "Jump to slide 15.9"],
    [
      "Put twelve dollars and sixty cents in the total field",
      "Put $12.60 in the total field",
      "Put $12.06 in the total field",
    ],
    [
      "Put twelve dollars and sixty cents in the total field",
      "Put 12 dollars and 60 cents in the total field",
      "Put 12 euros and 60 cents in the total field",
    ],
    [
      "The postal code is zero six nine one one eight",
      "Postal code 0 6 9 1 1 8",
      "Postal code 69118",
    ],
    [
      "The postal code is zero six nine one one eight",
      "Postal code 069 118",
      "Postal code 069119",
    ],
  ]) {
    assert(grade(say, equivalent).critical, equivalent);
    assert(!grade(say, different).critical, different);
  }
});

test("alternative spellings preserve the order of spoken corrections", () => {
  const say = "Set a timer for fifty, I mean fifteen minutes";
  assert(
    grade(say, "Set a timer for 50, I mean 15 minutes, not fifty").critical,
  );
  assert(!grade(say, "Set a timer for 15, I mean 50 minutes").critical);
});

test("recognition failures count and insertions are not capped", () => {
  const rows = [
    { ...score(cases[0], ""), ms: 50 },
    { ...score(cases[0], "Scroll down and open my downloads"), ms: 120 },
  ];
  const result = summary(rows);
  assert.equal(result.wer, 1.5);
  assert.equal(result.empty, 1);
  assert.equal(result.missed, 2);
  assert.equal(result.p95Ms, 120);
});

test("each replay has identical room noise independent of the previous case", () => {
  const pcm = Buffer.alloc(640 * 20, 12);
  const first = sample(pcm, 500);
  assert.notDeepEqual(first, sample(pcm, 900));
  assert.deepEqual(first, sample(pcm, 500));
  assert.throws(() => sample(Buffer.alloc(32000), 500), /speech/);
});

test("benchmark routing uses the selected language and the same exclusions as voice", () => {
  const target = { say: "Stop the video", critical: ["stop", "video"] };
  assert.equal(score(target, "Baja la página").route, "wrong");
  assert.equal(score(target, "Baja la página", "en").route, "other");
  for (const line of ["Press next", "Press prior"])
    assert.equal(score(target, line).route, "other");
});

test("model agreement counts shared mistakes and rejected commands separately", () => {
  const { compare } = require("../scripts/voice-agreement");
  const data = Buffer.from("same");
  const inputs = [
    "Type stop",
    "Type stop",
    "Type stop",
    "Type stop",
    "Stop the video",
    "Stop the video",
    "Stop",
  ].map((say) => ({ item: cases.find((c) => c.say === say), data }));
  const hash = require("node:crypto")
    .createHash("sha256")
    .update(data)
    .digest("hex");
  const rows = (...texts) =>
    texts.map((text, id) => ({ text, id, hash, ms: 1 }));
  const a = rows(
    "Type stop",
    "Type stock",
    "Type stop",
    "Type Stop",
    "Stop",
    "other",
    "stop",
  );
  const b = rows(
    "type stop",
    "Type stock",
    "Type Stop",
    "unheard",
    "Stop",
    "other",
    "STOP!",
  );
  const result = compare(a, b, inputs);
  assert.deepEqual(result.agreement, {
    expected: 5,
    correct: 2,
    wrong: 1,
    withheld: 2,
    eitherCorrect: 3,
    controls: 2,
    falseActions: 1,
  });
  assert.equal(result.left.wrong, 3);
  assert.equal(result.right.wrong, 3);
  const triple = compare(
    a,
    b,
    inputs,
    a.with(1, { ...a[1], text: "Type stop" }),
  );
  assert.equal(triple.agreement.wrong, 0);
  assert.equal(triple.agreement.withheld, 3);
  assert.equal(triple.agreement.eitherCorrect, 4);
  assert.throws(() => compare(a, b.slice(1), inputs), /align/);
  assert.throws(() => compare(a, b.toReversed(), inputs), /align/);
  assert.throws(
    () => compare(a, b.with(0, { ...b[0], hash: "wrong" }), inputs),
    /align/,
  );
});
