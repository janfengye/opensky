const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { local, validate } = require("../app/commands");
const { foreground, typeWindowsText } = require("../app/input-guard");

// Only the two literal local commands below. No model, workflow or review.
async function typeInField({
  guard,
  driver,
  mode,
  target,
  focused,
  checkField,
  checkText,
  switchWindow,
  delay = wait,
}) {
  assert(["editor", "address", "switch", "stop"].includes(mode));
  const text =
    mode === "address" ? "https://example.invalid/" : "A harmless sentence.";
  const step = local("type " + text, "en", "win32");
  validate([step]);
  assert(step.action === "type" && step.text === text);
  const { signal } = guard;
  const stays = guard.stays();
  let sent = 0,
    switched = false;
  const quiet = () => {
    signal.throwIfAborted();
    stays();
    assert(
      !driver.typing() && !driver.pressing(),
      "Unexpected input in the Windows fixture.",
    );
  };
  const check = async () => {
    quiet();
    // After the planned switch let production's foreground comparison reject
    // the step. The independent last check in type() still protects the sink.
    if (!switched)
      assert(focused() && (await checkField()), "Lost the test field.");
    quiet();
  };
  await check();
  assert(
    target &&
      (await foreground(driver.active, check, delay, {
        passing: driver.passing,
      })) === target,
  );
  const seen = await guard.focusedIn();
  assert(seen?.field, "Windows did not identify the focused field.");
  const stable = async () => {
    const now = await guard.focusedIn();
    assert(
      now?.field &&
        seen.window === now.window &&
        seen.field.id === now.field.id &&
        ["x", "y", "w", "h"].every(
          (k) => Math.abs(now.field[k] - seen.field[k]) < 1,
        ),
      "The test field changed identity or bounds.",
    );
  };
  const delivery = {
    active: driver.active,
    passing: driver.passing,
    type(character) {
      quiet();
      assert(
        !switched && focused() && driver.active() === target,
        "Refused input outside the fixture.",
      );
      driver.type(character);
      sent++;
    },
  };
  let sampled = false;
  const pause = async (ms) => {
    await delay(ms);
    if (sent !== 4 || sampled) return;
    sampled = true;
    await checkText(text.slice(0, 4));
    await stable();
    await check();
    if (mode === "stop") guard.reset();
    if (mode === "switch") {
      await switchWindow();
      switched = true;
    }
  };
  const result = typeWindowsText(step.text, delivery, check, pause, target);
  if (mode === "stop") await assert.rejects(result, { name: "AbortError" });
  else if (mode === "switch")
    await assert.rejects(result, /The target changed/);
  else {
    await result;
    await stable();
  }
  assert.equal(sent, ["stop", "switch"].includes(mode) ? 4 : text.length);
  await delay(50);
  await checkText(text.slice(0, sent));
  return seen.field.id;
}

module.exports = { typeInField };
