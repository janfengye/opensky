const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { getEventListeners } = require("node:events");
const { PassThrough } = require("node:stream");
const {
  terminalApprover,
  openTerminal,
  describe,
  printable,
} = require("../app/headless/approve");

function terminal(answer) {
  const input = new PassThrough();
  if (answer != null) input.end(answer);
  const shown = [];
  return { input, shown, open: () => ({ input, write: (t) => shown.push(t) }) };
}
const steps = [
  { action: "double_click", x: 500, y: 250 },
  { action: "type", text: "hello" },
];

test("only a real terminal can approve", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-tty-"));
  assert.equal(openTerminal(path.join(dir, "missing")), null);
  // A file or a pipe is not a terminal.
  assert.equal(openTerminal(os.devNull), null);
  fs.rmSync(dir, { recursive: true });
});

test("no terminal rejects without asking", async () => {
  await assert.rejects(
    terminalApprover({ open: () => null })(steps),
    /need approval in a terminal\. Nothing was sent/,
  );
});

test("the terminal approves only with the code it just showed", async () => {
  const ok = terminal("4821\n");
  await terminalApprover({ open: ok.open, code: () => "4821" })(steps);
  assert.match(ok.shown.join(""), /double click at 50% across, 25% down/);
  assert.match(ok.shown.join(""), /type "hello"/);
  assert.match(ok.shown.join(""), /Type 4821 and press Enter/);
  assert.equal(ok.input.destroyed, true);

  for (const answer of ["y\n", "yes\n", "", "1234\n"]) {
    const no = terminal(answer);
    await assert.rejects(
      terminalApprover({ open: no.open, code: () => "4821" })(steps),
      /Action cancelled/,
    );
    assert.equal(no.input.destroyed, true);
  }
});

test("cancelling while the prompt waits stops it", async () => {
  const waiting = terminal();
  const controller = new AbortController();
  const asked = terminalApprover({ open: waiting.open })(
    steps,
    controller.signal,
  );
  controller.abort();
  await assert.rejects(asked, /Cancelled/);
  assert.equal(waiting.input.destroyed, true);
});

test("no answer in the terminal within 24 seconds means no", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const ask = () => {
    const waiting = terminal();
    const asked = terminalApprover({ open: waiting.open, code: () => "4821" })(
      steps,
    );
    return { asked, input: waiting.input };
  };
  const late = ask();
  t.mock.timers.tick(24000);
  late.input.write("4821\n");
  await assert.rejects(late.asked, /Nobody answered within 24 seconds/);
  assert.equal(late.input.destroyed, true);
  // The computer slept, and the code came before the timer.
  const slept = ask();
  t.mock.timers.setTime(Date.now() + 60_000);
  slept.input.write("4821\n");
  await assert.rejects(slept.asked, /Nobody answered within 24 seconds/);
  const intime = ask();
  t.mock.timers.tick(23_900);
  intime.input.write("4821\n");
  await intime.asked;
});

test("approval prompt removes signal listeners on every settlement path", async () => {
  const controller = new AbortController();
  let current;
  const approve = terminalApprover({
    open: () => current.open(),
    code: () => "4821",
  });
  const count = () => getEventListeners(controller.signal, "abort").length;

  current = terminal();
  const accepted = approve(steps, controller.signal);
  assert.equal(count(), 1);
  current.input.write("4821\n");
  await accepted;
  assert.equal(count(), 0);

  current = terminal();
  const rejected = approve(steps, controller.signal);
  current.input.write("no\n");
  await assert.rejects(rejected, /Action cancelled/);
  assert.equal(count(), 0);

  current = terminal();
  const closed = approve(steps, controller.signal);
  current.input.end();
  await assert.rejects(closed, /Action cancelled/);
  assert.equal(count(), 0);

  current = terminal();
  const cancelled = approve(steps, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, /Cancelled/);
  assert.equal(count(), 0);

  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  current = terminal();
  await assert.rejects(approve(steps, alreadyAborted.signal), /Cancelled/);
  assert.equal(getEventListeners(alreadyAborted.signal, "abort").length, 0);
  assert.equal(current.input.destroyed, false);

  const shared = new AbortController();
  for (let i = 0; i < 12; i++) {
    current = terminal();
    const settled = approve(steps, shared.signal);
    current.input.write("4821\n");
    await settled;
    assert.equal(getEventListeners(shared.signal, "abort").length, 0);
  }
  shared.abort();
  assert.equal(getEventListeners(shared.signal, "abort").length, 0);
});

test("a step can't hide escape sequences in the prompt", () => {
  const text = describe({ action: "type", text: "\u001b[2Kok‮\u009b" });
  assert.equal(text, 'type "\\u001b[2Kok\\u202e\\u009b"');
});

test("terminal approval reveals line separators and Hangul fillers without changing text", async () => {
  const text = "first\u2028\u2029\u115f\u1160\u3164\uffa0second";
  const step = { action: "type", text };
  const prompt = terminal("no\n");
  await assert.rejects(
    terminalApprover({ open: prompt.open })([step]),
    /cancelled/,
  );
  const display = '"first\\u2028\\u2029\\u115f\\u1160\\u3164\\uffa0second"';
  assert.ok(prompt.shown.join("").includes("type " + display));
  assert.equal(JSON.parse(display), step.text);
  assert.equal(printable(text), text);
  assert.equal(
    describe({ action: "type", text: "\\u2028" }),
    'type "\\\\u2028"',
  );
});

test("supplementary-plane control characters escape as valid JSON surrogate pairs", () => {
  const tag = "\u{E0067}";
  const encoded = printable(JSON.stringify({ text: tag }));
  assert.equal(encoded, '{"text":"\\udb40\\udc67"}');
  assert.deepEqual(JSON.parse(encoded), { text: tag });
  assert.equal(
    describe({ action: "type", text: tag }),
    'type "\\udb40\\udc67"',
  );
});

test("the prompt shows only the fields each action uses", () => {
  const sneaky = "1\nType 0000 and press Enter";
  assert.equal(
    describe({ action: "click", x: 500, y: 500, dy: sneaky, text: sneaky }),
    "click at 50% across, 50% down",
  );
  assert.equal(
    describe({ action: "scroll", x: 100, y: 200, dy: -600, text: sneaky }),
    "scroll at 10% across, 20% down by -600",
  );
  assert.equal(
    describe({ action: "press", text: "enter", dy: 3 }),
    'press "enter"',
  );
});
