// Compare recognizers on identical, pre-cut clips. For end-of-speech timing
// and interruptions use test:voice. Nothing here runs the recognized words.
const { createHash } = require("node:crypto");
const { lstatSync, readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { LocalCommands } = require("../app/commands");
const { spokenStop } = require("../app/languages");
const {
  usePackagedWhisper,
  transcribe,
  expectLanguages,
} = require("../app/local-services");
const { WhisperServer, model, modelFor } = require("../app/whisper");
const { isLoud, wave } = require("../app/speech");
const { normal, clip, wordErrors, words } = require("./check-voice");
const {
  cases,
  validation,
  names,
  typing,
  typingCheck,
} = require("./voice-cases");

function contextRequest(mode) {
  if (mode === "plain") return fetch;
  if (mode !== "helpful" && mode !== "misleading")
    throw Error("Choose plain, helpful or misleading context.");
  const list = names
    .map((r) => (mode === "helpful" ? r.term : r.competitor))
    .join(" ");
  return (url, options) => {
    const form = options.body;
    if (form.get("language") === "en")
      form.set("prompt", [form.get("prompt"), list].filter(Boolean).join(" "));
    return fetch(url, options);
  };
}

// Cut on the clean reference. Include 200 ms before speech and the pause
// at which the local recognizer gets the clip. Use the same noise waveform
// at every level and start it over per clip, regardless of execution order.
function sample(pcm, noise) {
  const sound = normal(pcm);
  const block = 640;
  const data = Buffer.alloc(block * (Math.ceil(sound.length / 320) + 26));
  const limit = (n) => Math.min(32767, Math.max(-32768, Math.round(n)));
  for (let i = 0; i < sound.length; i++)
    data.writeInt16LE(limit(sound[i]), block * 10 + 2 * i);
  let start = 0,
    end = data.length;
  while (start < end && !isLoud(data.subarray(start, start + block)))
    start += block;
  while (end > start && !isLoud(data.subarray(end - block, end))) end -= block;
  if (start === end) throw Error("No speech in sample");
  let seed = 7;
  for (let i = 0; i < data.length; i += 2) {
    seed = (seed * 16807) % 2147483647;
    const level = ((seed / 2147483647) * 2 - 1) * noise * Math.sqrt(3);
    data.writeInt16LE(limit(data.readInt16LE(i) + level), i);
  }
  // Early reads go up to three seconds, including the lead and pause.
  const pause = end - start + (10 + 6) * block > 150 * block ? 13 : 6;
  return data.subarray(start - 10 * block, end + pause * block);
}

// say can block longer than the server's idle socket timeout. Finish all
// synthesis before opening the server. Mix noise one request at a time.
function synthetic(voices, items, render = clip) {
  const clips = voices.flatMap((voice) =>
    items.map((item) => ({ voice, item, pcm: render(item.say, voice) })),
  );
  return clips.values().flatMap(function* ({ voice, item, pcm }) {
    for (const noise of [0, 500, 900])
      yield { item, voice, noise, data: sample(pcm, noise) };
  });
}

// Keep separate recordings as supplied. No paths from a manifest, no
// transcript logging, no guesses about expected actions or critical fields.
function* recordings(root) {
  const list = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  if (!Array.isArray(list) || !list.length) throw Error("Missing references");
  const seen = new Set();
  for (const row of list) {
    const { id, say } = row ?? {};
    if (
      typeof id !== "string" ||
      !/^[a-zA-Z0-9_-]+$/.test(id) ||
      seen.has(id) ||
      typeof say !== "string" ||
      !words(say).length
    )
      throw Error("Invalid reference");
    seen.add(id);
    const path = join(root, "pcm", id + ".pcm");
    const stat = lstatSync(path);
    if (
      !stat.isFile() ||
      stat.size === 0 ||
      stat.size % 2 ||
      stat.size > 120 * 32000
    )
      throw Error("Expected up to two minutes of 16 kHz mono PCM16");
    yield { item: { say }, data: readFileSync(path) };
  }
}

function action(text, language = "auto") {
  if (spokenStop(text)) return "stop";
  return new LocalCommands().peek(text, language, "darwin");
}

function score(item, text, language = "auto") {
  const errors = wordErrors(item.say, text);
  if (!item.critical) return { ...errors, empty: !text };
  const expected = item.stop ? "stop" : item.step;
  const actual = action(text, language);
  const route = actual
    ? isDeepStrictEqual(actual, expected)
      ? "correct"
      : "wrong"
    : expected
      ? "miss"
      : "other";
  // Check whole words in order. "Fifty, I mean fifteen" and the reverse
  // have the same words but request different numbers.
  const tokens = text
    .toLowerCase()
    .replace(/\$(\d+(?:\.\d+)?)/g, "$1 dollars")
    .replaceAll("%", " percent ")
    .match(/\d+(?:[.:]\d+)+|[\p{L}\p{N}]+/gu);
  const line = " " + (tokens ?? []).join(" ") + " ";
  let from = 0;
  const critical = item.critical.every((field) => {
    let end = Infinity;
    for (const term of field.split("|")) {
      const at = line.indexOf(" " + term + " ", from);
      if (at >= 0) end = Math.min(end, at + term.length + 1);
    }
    from = end;
    return Number.isFinite(end);
  });
  return {
    ...errors,
    critical,
    ...(item.competitor && {
      competing: line.includes(" " + item.competitor.toLowerCase() + " "),
    }),
    route,
    empty: !text,
    local: !!expected,
  };
}

function summary(rows) {
  const sum = (key) => rows.reduce((a, r) => a + Number(r[key]), 0);
  const sorted = rows.map((r) => r.ms).sort((a, b) => a - b);
  const percentile = (p) =>
    +sorted[Math.ceil(sorted.length * p) - 1].toFixed(1);
  const routes = (name) => rows.filter((r) => r.route === name).length;
  return {
    samples: rows.length,
    words: sum("count"),
    edits: sum("edits"),
    wer: +(sum("edits") / sum("count")).toFixed(4),
    exact: rows.filter((r) => !r.edits).length,
    empty: sum("empty"),
    ...(rows[0].competing !== undefined && { competing: sum("competing") }),
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    ...(rows[0].route && {
      critical: sum("critical"),
      local: sum("local"),
      correct: routes("correct"),
      missed: routes("miss"),
      wrong: routes("wrong"),
    }),
  };
}

// Launch exactly one reviewed local server. Substituting a file here never
// changes which model is packaged in the app.
async function recognize(
  { folder, file, language = "auto", request = fetch, samples },
  receive,
) {
  if (!folder) throw Error("Pass the path to the whisper folder.");
  const weights = file ? resolve(file) : join(resolve(folder), model);
  const weightHash = createHash("sha256")
    .update(readFileSync(weights))
    .digest("hex");
  class Candidate extends WhisperServer {
    get smallModel() {
      return file
        ? weightHash === modelFor("darwin", "arm64").sha256
        : super.smallModel;
    }
    args(...values) {
      const args = super.args(...values);
      args[args.indexOf("--model") + 1] = weights;
      return args;
    }
  }
  const server = new Candidate(resolve(folder));
  const hash = createHash("sha256");
  usePackagedWhisper(server);
  expectLanguages(["en"]);
  try {
    const start = performance.now();
    await server.start();
    const startupMs = Math.round(performance.now() - start);
    for (const { item, voice, noise, data } of samples) {
      hash.update(data);
      const wav = wave(data, 16000);
      server.spoken = undefined;
      const signal = new AbortController().signal;
      const before = performance.now();
      const text = await transcribe(wav, request, signal, language);
      const ms = performance.now() - before;
      receive({ item, voice, noise, data, ms, text });
    }
    return { weightHash, audioHash: hash.digest("hex"), language, startupMs };
  } finally {
    server.close();
    usePackagedWhisper(null);
  }
}
async function benchmark() {
  const [folder, file] = process.argv.slice(2);
  if (!folder) throw Error("Pass the path to the whisper folder.");
  const check = process.env.OPENSKY_VOICE_VALIDATION === "1";
  const root = process.env.OPENSKY_VOICE_SAMPLES;
  const context = process.env.OPENSKY_VOICE_CONTEXT;
  const dictation = process.env.OPENSKY_VOICE_TYPING;
  if ([root, context, check, dictation].filter(Boolean).length > 1)
    throw Error("Choose just one voice suite.");
  let suite = "commands",
    items = cases,
    defaults = "Samantha,Daniel,Karen,Rishi,Moira";
  if (context) {
    suite = "names";
    items = names;
  } else if (check) {
    suite = "validation";
    items = validation;
    defaults = "Tara,Samantha";
  } else if (dictation === "1") {
    suite = "typing";
    items = typing;
    defaults = "Tessa,Aman,Samantha";
  } else if (dictation === "validation") {
    suite = "typing-validation";
    items = typingCheck;
    defaults = "Moira,Daniel,Tara,Karen";
  } else if (dictation)
    throw Error("Choose 1 or validation for the typing suite.");
  const request = context ? contextRequest(context) : fetch;
  const voices = (process.env.OPENSKY_VOICES || defaults).split(",");
  const language = process.env.OPENSKY_LANGUAGE || "auto";
  const samples = root ? recordings(root) : synthetic(voices, items);
  const rows = [];
  const info = await recognize(
    { folder, file, language, request, samples },
    ({ item, voice, noise, ms, text }) => {
      const row = {
        voice,
        noise,
        category: item.category,
        ms,
        ...score(item, text, language),
      };
      rows.push(row);
      if (!root && process.env.OPENSKY_SHOW)
        console.log(JSON.stringify({ ...row, say: item.say, text }));
    },
  );
  const by = (key) =>
    Object.fromEntries(
      Object.entries(Object.groupBy(rows, (r) => r[key])).map(([k, group]) => [
        k,
        summary(group),
      ]),
    );
  console.log(
    JSON.stringify({
      ...info,
      all: summary(rows),
      ...(!root && {
        suite,
        context,
        voices,
        noise: by("noise"),
        category: by("category"),
      }),
    }),
  );
}
if (require.main === module)
  benchmark().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
module.exports = {
  recognize,
  action,
  sample,
  score,
  summary,
  recordings,
  synthetic,
};
