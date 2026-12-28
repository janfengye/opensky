// How well does Opensky hear a request? This streams generated speech through
// the real voice pipeline and the packaged speech server at the speed a
// microphone would. Nothing is recorded, captured, clicked or sent anywhere.
//   npm run test:voice -- [path to the whisper folder] [room]
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { join, resolve } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { WhisperServer } = require("../app/whisper");
const { transcribe, usePackagedWhisper } = require("../app/local-services");
const { complete } = require("../app/complete");
const { LocalCommands } = require("../app/commands");
const { folder: builtFolder } = require("./native-build");
const say = require("./synthetic-speech");

const rate = 16000;
const block = rate / 50;
const voices = (process.env.OPENSKY_VOICES || "Samantha,Daniel").split(",");
const language = process.env.OPENSKY_LANGUAGE || "auto";
// Other builds of the pipeline can be compared with this one.
const { Speech } = require(
  resolve(process.env.OPENSKY_SPEECH || join(__dirname, "../app/speech.js")),
);
// What people ask a computer for, from short commands to whole tasks.
const requests = [
  "Scroll down",
  "Open Chrome",
  "New tab",
  "Undo",
  "Take a screenshot",
  "Close this window",
  "Format this spreadsheet and make the header row bold",
  "Teach me how to use layer masks",
  "Change the chart color to blue and relabel the axes",
  "Sort my downloads into folders",
  "Open Gmail and send an email to Deb saying the draft is ready for review",
  "Find pizza in Miami on Google Maps and compare the ratings",
  "Move the creative review to Thursday afternoon",
  "Add oat milk and bananas to my cart",
  "Click the blue button on the right",
  "Pause the video",
];

function generator(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
}
const random = generator(7);
// `level` is the RMS of the room. The voice stays at a normal speaking level.
const rooms = {
  quiet: (_, next) => next() * 60,
  fan: (_, next) => next() * 500 * Math.sqrt(3),
  "loud fan": (_, next) => next() * 900 * Math.sqrt(3),
  hum: (i) => Math.sin((i * 2 * Math.PI * 120) / rate) * 700 * Math.SQRT2,
};
// A concurrent request can finish early without changing another clip.
function roomFor(name, index) {
  const next = generator(7 + index);
  return (i) => rooms[name](i, next);
}
// Sounds that aren't a request, while Opensky works on an earlier one.
const burst = (seconds, level, tone) => (i) => {
  const t = i / rate;
  if (t > seconds) return 0;
  const fade = Math.exp((-4 * t) / seconds);
  return (
    level * fade * (tone ? Math.sin(2 * Math.PI * tone * t) : random() * 1.7)
  );
};
const sounds = {
  door: burst(0.35, 9000),
  "door, low": burst(0.6, 12000, 70),
  cutlery: burst(0.5, 7000, 3100),
  keyboard: (i) => (i % 2600 < 260 ? random() * 6000 : 0) * (i < rate * 1.5),
  cough: burst(0.3, 11000),
};

const clip = (text, voice) => {
  const cache = process.env.OPENSKY_VOICE_CACHE;
  const file =
    cache &&
    join(
      cache,
      createHash("md5")
        .update(voice + text)
        .digest("hex"),
    );
  if (file && fs.existsSync(file)) return fs.readFileSync(file);
  const pcm = say(rate, text, voice);
  if (file) fs.writeFileSync(file, pcm);
  return pcm;
};
function normal(pcm) {
  let sum = 0;
  const samples = pcm.length >> 1;
  for (let i = 0; i < samples; i++) sum += pcm.readInt16LE(i * 2) ** 2;
  const gain = 3000 / Math.sqrt(sum / samples);
  return Float64Array.from(
    { length: samples },
    (_, i) => pcm.readInt16LE(i * 2) * gain,
  );
}
const words = (text) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
function wordErrors(expected, heard) {
  const a = words(expected);
  const b = words(heard);
  let row = b.map((_, i) => i + 1);
  row.unshift(0);
  for (const [i, word] of a.entries()) {
    const next = [i + 1];
    for (const [j, other] of b.entries())
      next.push(
        Math.min(row[j + 1] + 1, next[j] + 1, row[j] + (word !== other)),
      );
    row = next;
  }
  return { edits: row.at(-1), count: a.length };
}
function mistakes(expected, heard) {
  const { edits, count } = wordErrors(expected, heard);
  return edits / count;
}

// Play one piece of audio to a pipeline that has already heard the room.
async function play({ sound, room, before = 0, after = 1.8, working }) {
  const shortcuts = new LocalCommands();
  const result = { started: 0, requests: [] };
  const hash = createHash("sha256");
  let at;
  let busy = working;
  const speech = new Speech(
    () => {
      speech.reset();
      result.started++;
      result.startedMs ??= performance.now() - at;
      busy = true;
    },
    async (audio, pending) => {
      const { signal } = pending?.controller ?? new AbortController();
      const text = await speech
        .transcript(audio, signal, pending)
        .catch((error) => (result.error = error.message) && "");
      result.requests.push({ text, ms: performance.now() - at });
      busy = false;
    },
    undefined,
    rate,
    () => busy,
  );
  speech.useLocalTranscription(
    (audio, signal, clip) =>
      transcribe(audio, fetch, signal, language, undefined, clip),
    () => {},
    (text) => complete(text, shortcuts, language),
  );
  const lead = Math.round(before * rate);
  const total = lead + sound.length + Math.round(after * rate);
  const begin = performance.now();
  at = begin + ((lead + sound.length) / rate) * 1000;
  for (let i = 0; i + block <= total; i += block) {
    const data = Buffer.alloc(block * 2);
    for (let j = 0; j < block; j++) {
      const value = room(i + j) + (sound[i + j - lead] || 0);
      data.writeInt16LE(
        Math.max(-32768, Math.min(32767, Math.round(value))),
        j * 2,
      );
    }
    hash.update(data);
    speech.push(data);
    await wait(
      Math.max(0, begin + ((i + block) / rate) * 1000 - performance.now()),
    );
  }
  await wait(250);
  speech.reset();
  result.hash = hash.digest("hex");
  return result;
}
// A few at a time keeps this short without crowding the speech server.
async function each(list, run) {
  const results = [];
  const queue = list.entries();
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (const [i, item] of queue) results[i] = await run(item, i);
    }),
  );
  return results;
}
const middle = (list) =>
  Math.round(list.toSorted((a, b) => a - b)[list.length >> 1] ?? NaN);

async function main() {
  const [folder, only] = process.argv.slice(2);
  const server = new WhisperServer(
    folder ? resolve(folder) : builtFolder("whisper"),
  );
  if (!server.available())
    throw Error("Run npm run whisper first, or give the folder it's in.");
  const spoken = voices.flatMap((voice) =>
    requests.map((text) => ({ text, sound: normal(clip(text, voice)) })),
  );
  usePackagedWhisper(server);
  await server.start();
  for (const name of Object.keys(rooms)) {
    if (only && only !== name) continue;
    // Three seconds of the room first, as when the bar has been open a while.
    const results = await each(spoken, async ({ text, sound }, i) => {
      const {
        requests: heard,
        error,
        hash,
      } = await play({
        sound,
        room: roomFor(name, i),
        before: 3.5,
      });
      const all = heard.map((request) => request.text).join(" ");
      if (process.env.OPENSKY_SHOW && mistakes(text, all))
        console.error(name, "|", text, "|", heard, error ?? "");
      return {
        hash,
        error,
        whole: heard.filter((request) => request.text).length === 1,
        wrong: mistakes(text, all),
        ms: heard.at(-1)?.ms,
      };
    });
    console.log(
      JSON.stringify({
        room: name,
        audioHash: createHash("sha256")
          .update(results.map((r) => r.hash).join(""))
          .digest("hex"),
        requests: results.length,
        errors: results.filter((r) => r.error).length,
        oneRequest: results.filter((r) => r.whole).length,
        exact: results.filter((r) => r.whole && !r.wrong).length,
        wordErrors: +(
          results.reduce((sum, r) => sum + Math.min(1, r.wrong), 0) /
          results.length
        ).toFixed(3),
        medianMs: middle(results.map((r) => r.ms).filter(Number.isFinite)),
      }),
    );
  }
  if (only) return server.close();
  const noise = Object.entries(sounds).flatMap(([name, make]) =>
    [1, 0.5, 0.25].map((gain) => ({
      name,
      sound: Float64Array.from({ length: rate }, (_, i) => gain * make(i)),
    })),
  );
  const kept = await each(noise, ({ sound }, i) =>
    play({ sound, room: roomFor("quiet", i), before: 0.5, working: true }),
  );
  console.log(
    JSON.stringify({
      sounds: kept.length,
      workInterrupted: kept.filter((r) => r.started).length,
      names: noise.filter((_, i) => kept[i].started).map(({ name }) => name),
    }),
  );
  const corrections = await each(spoken, ({ sound }, i) =>
    play({ sound, room: roomFor("quiet", i), before: 0.5, working: true }),
  );
  console.log(
    JSON.stringify({
      corrections: corrections.length,
      workInterrupted: corrections.filter((r) => r.started).length,
      medianMsAfterSpeech: middle(corrections.map((r) => r.startedMs ?? NaN)),
    }),
  );
  server.close();
}
if (require.main === module)
  main().then(
    () => process.exit(),
    (error) => {
      console.error(error.message);
      process.exit(1);
    },
  );
module.exports = {
  mistakes,
  requests,
  words,
  wordErrors,
  clip,
  normal,
  roomFor,
};
