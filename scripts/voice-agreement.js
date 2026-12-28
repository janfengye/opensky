// Offline experiment only. Compare independent readings of the same
// synthetic PCM. Never execute a step, including one that both chose.
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { isDeepStrictEqual } = require("node:util");
const { cases, validation, challenge } = require("./voice-cases");
const {
  action,
  score,
  summary,
  synthetic,
  recognize,
} = require("./bench-voice");

const digest = (data) => createHash("sha256").update(data).digest("hex");

function* paired(render) {
  const first = cases.filter(
    ({ category }) => category === "dictation" || category === "stop",
  );
  yield* synthetic(
    ["Samantha", "Daniel", "Karen", "Rishi", "Moira"],
    first,
    render,
  );
  yield* synthetic(["Tara", "Samantha"], validation, render);
  for (const row of synthetic(["Tara", "Daniel", "Karen"], challenge, render))
    if (row.noise !== 500) yield row;
}

function compare(left, right, inputs = paired(), third) {
  const audio = createHash("sha256");
  const models = third ? [left, right, third] : [left, right];
  const scores = models.map(() => []);
  const agreement = {
    expected: 0,
    correct: 0,
    wrong: 0,
    withheld: 0,
    eitherCorrect: 0,
    controls: 0,
    falseActions: 0,
  };
  let id = 0;
  for (const { item, data } of inputs) {
    audio.update(data);
    const hash = digest(data);
    const actions = models.map((model, i) => {
      const row = model[id];
      if (row?.id !== id || row.hash !== hash)
        throw Error("Inputs do not align at clip " + id);
      if (
        typeof row.text !== "string" ||
        !Number.isFinite(row.ms) ||
        row.ms < 0
      )
        throw Error("Invalid transcript or time at clip " + id);
      scores[i].push({ ...score(item, row.text), ms: row.ms });
      return action(row.text);
    });
    const expected = item.stop ? "stop" : item.step;
    const same =
      actions[0] &&
      actions.every((step) => isDeepStrictEqual(actions[0], step));
    if (expected) {
      agreement.expected++;
      if (actions.some((step) => isDeepStrictEqual(step, expected)))
        agreement.eitherCorrect++;
      if (!same) agreement.withheld++;
      else if (isDeepStrictEqual(actions[0], expected)) agreement.correct++;
      else agreement.wrong++;
    } else {
      agreement.controls++;
      if (same) agreement.falseActions++;
    }
    id++;
  }
  if (!id || models.some((model) => model.length !== id))
    throw Error("Inputs do not align");
  return {
    audioHash: audio.digest("hex"),
    left: summary(scores[0]),
    right: summary(scores[1]),
    ...(third && { third: summary(scores[2]) }),
    agreement,
  };
}

async function main([first, second, third]) {
  if (first === "--whisper") {
    if (!second) throw Error("Pass the path to the whisper folder.");
    let id = 0;
    const info = await recognize(
      { folder: second, file: third, samples: [...paired()] },
      ({ data, text, ms }) => {
        console.log(JSON.stringify({ id: id++, hash: digest(data), text, ms }));
      },
    );
    console.error(JSON.stringify(info));
    return;
  }
  if (!first || !second) throw Error("Pass two transcript files.");
  const load = (file) =>
    readFileSync(file, "utf8").trim().split("\n").map(JSON.parse);
  console.log(
    JSON.stringify(
      compare(load(first), load(second), paired(), third && load(third)),
    ),
  );
}
if (require.main === module)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = { compare, paired };
