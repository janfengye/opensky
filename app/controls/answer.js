// Hears “Allow” or the other button while a question is open. Speech becomes
// text on this computer, even when a live model was listening before.
const { Speech } = require("../speech");
const { measureAudio } = require("../wave");
const { once, spoken, spokenStop } = require("../languages");

const bare = (text) =>
  String(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const refusals = ["no", "cancel", "stop", "dont", "no thanks", "dont do it"];

// “Allow” counts only as the whole sentence. Saying no is easier on purpose.
function spokenAnswer(text, { yes, no }) {
  const said = bare(text);
  if (!said) return null;
  const words = once(bare(spoken(text)));
  if ([said, words].some((s) => s === bare(no) || refusals.includes(s)))
    return false;
  if (spokenStop(text)) return false;
  return said === bare(yes) || said === "allow" ? true : null;
}

class Answer {
  constructor({ rate, words, transcribe, answer, level }) {
    this.controller = new AbortController();
    // Whatever was being said when the question appeared isn't an answer to it.
    this.quiet = 0;
    const { signal } = this.controller;
    this.level = level;
    this.speech = new Speech(
      () => {},
      async (audio) => {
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
    // A short approval answer keeps its own 360 ms pause.
    this.speech.pauseBlocks = 18;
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
    const { mean, level } = measureAudio(data);
    this.level?.(level);
    if (this.controller.signal.aborted) return;
    if (this.quiet < 8) {
      this.quiet = mean < 380 ** 2 ? this.quiet + 1 : 0;
      return;
    }
    this.speech.push(data);
  }
  close() {
    this.controller.abort();
    this.speech.reset();
  }
}
module.exports = { Answer, spokenAnswer };
