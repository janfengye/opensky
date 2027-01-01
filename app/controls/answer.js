// Hears “Allow 47” or the other button while a question is open. Speech becomes
// text on this computer, even when a live model was listening before.
const { Speech } = require("../speech");
const { measureAudio } = require("../wave");
const {
  cancels,
  once,
  quickCommand,
  spoken,
  spokenStop,
} = require("../languages");
const { examples } = require("./question");

const bare = (text) =>
  String(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const refusals = [
  ...["no", "cancel", "stop", "dont", "no thanks", "dont do it"],
  ...["아니", "아니요", "아니오", "안 돼", "하지 마", "취소"],
  ...["不", "不要", "不用", "不行", "否", "取消"],
];

// “Allow 47” counts only as the whole sentence, and without the number only for
// a question that isn't strict. Saying no is easier on purpose. “Scroll down” and
// “Scroll up” turn the pages of a long text.
function spokenAnswer(text, { yes, no, number, strict }) {
  const said = bare(text);
  if (!said) return null;
  const words = once(bare(spoken(text)));
  if ([said, words].some((s) => s === bare(no) || refusals.includes(s)))
    return false;
  if (spokenStop(text) || cancels(text)) return false;
  const { dy } = quickCommand(text, "auto") ?? {};
  if (dy) return dy > 0 ? "down" : "up";
  const allowed = numberSaid(said, yes);
  if (allowed === undefined) return null;
  return allowed === number || (allowed === null && !strict) ? true : null;
}
// The number in “Allow 47”, null for “Allow” and undefined for anything else.
// Whisper writes some languages without the space.
function numberSaid(said, yes) {
  const text = said.replaceAll(" ", "");
  for (const word of [bare(yes).replaceAll(" ", ""), "allow"]) {
    if (text === word) return null;
    if (text.startsWith(word) && /^\d+$/.test(text.slice(word.length)))
      return Number(text.slice(word.length));
  }
}
// Which button of a message somebody named. It has to be the whole sentence, as
// for “Allow”, or it's a new request.
function spokenButton(text, buttons) {
  const said = bare(spoken(text));
  return buttons.findIndex(
    ({ label, act }) =>
      said === bare(label) ||
      (act === "dismiss" && ["ok", "okay", "close"].includes(said)),
  );
}
// Somebody who tries one number after the other shouldn't get far.
const tries = 3;
const together = 3000;

class Answer {
  constructor({ rate, room, words, transcribe, answer, level }) {
    this.controller = new AbortController();
    let wrong = 0,
      joins = 0;
    // Whatever was being said when the question appeared isn't an answer to it.
    this.quiet = 0;
    const { signal } = this.controller;
    this.level = level;
    this.speech = new Speech(
      () => {},
      async (audio) => {
        if (words.hint) {
          // Whisper hears the number far better when it knows what may come.
          // “Allow” alone doesn't count here: after the hint, even “alarm” can
          // turn into it.
          const text = await transcribe(audio, signal, {
            hint: words.hint,
          }).catch(() => "");
          if (signal.aborted) return;
          const result = spokenAnswer(text, { ...words, strict: true });
          if (result !== null) return answer(result);
          const number = numberSaid(bare(text), words.yes);
          // A long pause can cut it in two. The first half is “Allow” then, and
          // Whisper may add a number from the hint.
          const half = number === null || examples.includes(number);
          if (performance.now() < joins && bare(text) === `${words.number}`)
            return answer(true);
          joins = half ? performance.now() + together : 0;
          // A noise can bring back the hint too, so that isn't a wrong number.
          if (number && !half && ++wrong >= tries) return answer(false);
        }
        // Automatic sometimes reads the same answer in two languages.
        // Either reading can refuse. Both must agree to allow.
        let first;
        const clip = {
          useFirstReading(text) {
            first = spokenAnswer(text, words);
            return first === false;
          },
        };
        const text = await transcribe(audio, signal, clip).catch(() => "");
        if (signal.aborted) return;
        const result = spokenAnswer(text, words);
        if (result === null) return;
        if (first === undefined || first === result) clip.rememberLanguage?.();
        else if (result) return;
        answer(result);
      },
      undefined,
      rate,
    );
    // A short approval answer keeps its own pause of 360 ms. Before a number,
    // people look at it, so they get 560.
    this.speech.pauseBlocks = words.number ? 28 : 18;
    // It takes three seconds to learn how loud a fan is. The bar knows it.
    if (room) this.speech.room = room;
  }
  audio(bytes) {
    if (this.controller.signal.aborted) return;
    // Only the same complete 20 ms blocks that Speech accepts can count
    // toward the quiet period or update the meter.
    if (bytes?.byteLength !== this.speech.rate / 25) return;
    if (!(bytes instanceof ArrayBuffer) && !ArrayBuffer.isView(bytes)) return;
    const data = Buffer.from(
      bytes.buffer ?? bytes,
      bytes.byteOffset,
      bytes.byteLength,
    );
    this.level?.(measureAudio(data).level);
    if (this.controller.signal.aborted) return;
    if (this.quiet < 8) {
      this.quiet = this.speech.room.loud(data) ? 0 : this.quiet + 1;
      return;
    }
    this.speech.push(data);
  }
  close() {
    this.controller.abort();
    this.speech.reset();
  }
}
module.exports = { Answer, spokenAnswer, spokenButton };
