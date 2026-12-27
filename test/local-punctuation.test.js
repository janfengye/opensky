const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { local, LocalCommands } = require("../app/commands");
const { numberCommand } = require("../app/controls/numbers");
const { transcribe } = require("../app/local-services");
const { isWorkflow, workflow } = require("../app/workflows");

function hear(text) {
  return transcribe(
    "data:audio/wav;base64,AA==",
    async () => Response.json({ text }),
    new AbortController().signal,
    "en",
  );
}

test("only sentence endings are ignored on complete local commands", () => {
  for (const [phrase, mark] of [
    ["open chrome", "。"],
    ["next tab", "。"],
    ["reset zoom", "！"],
    ["Take a screenshot", "？"],
  ]) {
    assert.ok(local(phrase));
    assert.deepEqual(local(phrase + mark + "  "), local(phrase));
  }
  const commands = new LocalCommands(() => 0);
  commands.completed({ action: "scroll", dy: -600 });
  assert.deepEqual(commands.match("a little more。"), {
    action: "scroll",
    dy: -200,
  });
  assert.equal(local("type  Hello？  ").text, " Hello？  ");
  assert.equal(local("label 继续？").text, "继续？");
  assert.equal(local("open chrome。then click！"), undefined);
  assert.equal(local("press ctrl+。"), undefined);
});

test("Spanish commands also accept the mark that opens an exclamation", () => {
  for (const phrase of [
    "Desplázate hacia abajo",
    "Desplázate hacia arriba",
    "Abre la calculadora",
    "Abre el navegador",
  ])
    for (const language of ["es", "auto"]) {
      assert.ok(local(phrase, language));
      assert.deepEqual(local(`¡${phrase}!`, language), local(phrase, language));
      // A transcript has already lost its last mark.
      assert.deepEqual(local("¡" + phrase, language), local(phrase, language));
    }
  assert.equal(
    local("¡Abre la calculadora y suma dos números!", "es"),
    undefined,
  );
  assert.equal(local("type ¡Hola!").text, "¡Hola!");
});

test("number commands accept final marks without guessing an invalid selection", () => {
  assert.equal(numberCommand("show numbers？"), "show");
  assert.equal(numberCommand("Click 7。"), 7);
  assert.equal(numberCommand("hide numbers！"), "hide");
  for (const phrase of ["click 49。", "click 7。8", "click 7 then click 2。"])
    assert.equal(numberCommand(phrase), 0);
});

test("Whisper keeps a period key on a valid chord and cleans ordinary sentences", async () => {
  assert.equal(
    await hear(" Please press primary+. "),
    "Please press primary+.",
  );
  assert.equal(await hear("Press enter."), "Press enter");
  assert.equal(
    await hear("Please don't press ctrl+."),
    "Please don't press ctrl+",
  );
  assert.equal(await hear("Thank you."), "");
});

test("the Chinese short scroll phrases require a whole local command", () => {
  for (const language of ["zh", "zh-Hans", "zh-Hant", "auto"]) {
    assert.deepEqual(local("往上滑", language, "win32"), {
      action: "scroll",
      dy: -600,
    });
    assert.deepEqual(local("往下滑。", language, "win32"), {
      action: "scroll",
      dy: 600,
    });
  }
  assert.equal(local("往上滑", "en", "win32"), undefined);
  for (const text of [
    "不要往上滑",
    "如何往上滑？",
    "往下滑然后点击",
    "再往上滑一点",
  ])
    assert.equal(local(text, "zh", "win32"), undefined);
});

function saved(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-marks-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const actions = [];
  const options = {
    directory,
    guard: { signal: new AbortController().signal },
    run: async (steps) => actions.push(...steps),
  };
  const run = (text, voice = false) => {
    assert.equal(isWorkflow(text), true);
    return workflow(text, { ...options, voice });
  };
  return { actions, run };
}

test("workflow punctuation is allowed after listing and a complete bare name", async (t) => {
  const { actions, run } = saved(t);
  assert.equal(await run("Please list workflows。"), "No saved workflows");
  await run('save workflow report 2 ["next tab"]');
  assert.equal(await run("list workflows."), "report-2");
  for (const input of ["report 2。", "report-2！"])
    assert.equal(await run("run workflow " + input), "Workflow complete");
  assert.equal(actions.length, 2);
  await assert.rejects(run("run workflow report。2！"), /name and arguments/);
  await assert.rejects(run("delete workflow report 2。", true), /Type changes/);
  assert.equal(await run("delete workflow report 2。"), "Deleted report-2");
});

test("punctuation in workflow arguments never switches workflows or labels", async (t) => {
  const { actions, run } = saved(t);
  await run('save workflow note ["type {{text}}"]');
  await run('save workflow note-with ["next tab"]');
  await run('save workflow probe ["expect {{label}}"]');
  await run("run workflow note with ...");
  await run(await hear("Please run workflow note with ..."), true);
  await run("run workflow note with Apples.");
  await run(await hear("Run workflow note with Apples."), true);
  await run("run workflow probe with 继续？");
  await run('run workflow probe {"label":"Continue?"}');
  await assert.rejects(run("run workflow note with..."), /name and arguments/);
  await assert.rejects(run('run workflow probe {"label":"Ready"}。'), /JSON/);
  await assert.rejects(
    run('run workflow probe {"label":"Ready"}\n。'),
    /name and arguments/,
  );
  await assert.rejects(
    run("run workflow note with sample\n。"),
    /name and arguments/,
  );
  assert.deepEqual(actions, [
    { action: "type", text: "..." },
    { action: "type", text: "..." },
    { action: "type", text: "Apples." },
    { action: "type", text: "Apples" },
    { action: "expect", text: "继续？" },
    { action: "expect", text: "Continue?" },
  ]);
});

test("please after a workflow name is politeness, not part of the name", async (t) => {
  const { actions, run } = saved(t);
  await run('save workflow find page ["address bar"]');
  for (const input of [
    "find page, please",
    "find page please",
    "find-page, please.",
    "Find Page Please!",
    "find page , please",
  ])
    for (const voice of [false, true])
      assert.equal(
        await run("run workflow " + input, voice),
        "Workflow complete",
        input,
      );
  assert.equal(actions.length, 10);
  // Two times please, a name that was joined on purpose and other words
  // stay a name that nobody saved.
  for (const input of ["find page please please", "find page-please", "please"])
    await assert.rejects(run("run workflow " + input), /not found/, input);
  for (const input of [
    ", please",
    "find page, please now",
    "find page, thanks",
  ])
    await assert.rejects(run("run workflow " + input), /name and arguments/);
  assert.equal(actions.length, 10);
});

test("a saved name that ends with please comes first", async (t) => {
  const { actions, run } = saved(t);
  await run('save workflow say ["next tab"]');
  await run('save workflow say please ["address bar"]');
  const pressed = async (text) => {
    actions.length = 0;
    await run(text);
    return actions.map((step) => step.text).join();
  };
  const plain = await pressed("run workflow say");
  const polite = await pressed("run workflow say-please");
  assert.notEqual(plain, polite);
  assert.equal(await pressed("run workflow say please"), polite);
  assert.equal(await pressed("run workflow say please, please"), polite);
  assert.equal(await pressed("run workflow say, please"), plain);
});

test("please never changes a typed value or deletes another workflow", async (t) => {
  const { actions, run } = saved(t);
  await run('save workflow note ["type {{text}}"]');
  await run("run workflow note with yes, please");
  await run("run workflow note with please");
  await run("run workflow note please with tea please");
  assert.deepEqual(
    actions.map((step) => step.text),
    ["yes, please", "please", "tea please"],
  );
  // Without the comma it could be the name of a workflow that isn't there.
  await assert.rejects(run("delete workflow note please"), /not found/);
  assert.equal(await run("list workflows"), "note");
  await assert.rejects(run("delete workflow note, please", true), /Type/);
  assert.equal(await run("delete workflow note, please."), "Deleted note");
  assert.equal(await run("list workflows, please"), "No saved workflows");
});
