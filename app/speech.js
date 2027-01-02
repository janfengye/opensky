const { canPreviewSpeech } = require("./local-services");

// The renderer sends 20 ms mono PCM16 blocks at the provider’s native rate.
function wave(data, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(data.length + 36, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return "data:audio/wav;base64," + Buffer.concat([h, data]).toString("base64");
}
const audible = 380 ** 2;
function power(data, ceiling = Infinity) {
  let sum = 0;
  for (let i = 0; i < data.length; i += 2)
    sum += Math.min(data.readInt16LE(i) ** 2, ceiling);
  return sum / (data.length / 2);
}
function isLoud(data) {
  return power(data) > audible;
}
// Compare the shape of the sound, independent of volume. Products at
// several short delays distinguish a steady hum or hiss from words mixed
// into it. Keep just the ratios, never samples from an earlier block.
function profile(data, level) {
  if (level < 100 ** 2 || data.length < 128) return;
  const count = data.length / 2;
  const ratios = [];
  for (const lag of [1, 3, 6, 10, 16, 24, 35, 48]) {
    let both = 0,
      energy = 0;
    for (let i = lag; i < count; i++) {
      const a = data.readInt16LE(i * 2),
        b = data.readInt16LE((i - lag) * 2);
      both += a * b;
      energy += a * a + b * b;
    }
    ratios.push(energy ? (2 * both) / energy : 0);
  }
  // A stuck sample or alternating extremes don't identify a room.
  if (ratios.every((r) => Math.abs(r) > 0.998)) return;
  return ratios;
}
function matches(profile, other, tolerance = 0.16) {
  return (
    profile &&
    other &&
    profile.reduce((sum, value, i) => sum + (value - other[i]) ** 2, 0) <
      tolerance
  );
}

// A fan or a hissing headset can stay above the fixed limit all day, and then
// no request ever seems to end. Speech always has gaps, so the quietest moments
// of the last three seconds are the room itself.
class Room {
  levels = [];
  floor = 0;
  limit = audible;
  history = [];
  repeating = 0;
  // A moving fan can change pitch at every turn. Only count a cycle
  // that recurs throughout three seconds. Compare to the sound expected
  // at this instant, never to a list of sounds heard during speech.
  repeats(shape) {
    const h = this.history;
    h.push(shape);
    if (h.length > 150) h.shift();
    if (this.cycle) {
      const expected = this.cycle[this.phase];
      this.phase = (this.phase + 1) % this.cycle.length;
      if (matches(shape, expected, 0.04)) {
        this.repeating++;
        this.misses = 0;
        return true;
      }
      this.repeating = 0;
      if (++this.misses >= 150) this.cycle = null;
    }
    if (!this.cycle && h.length === 150 && ++this.sinceCheck >= 25) {
      this.sinceCheck = 0;
      // A cycle can have brief dips. In a quiet room, louder blocks
      // must still count as words even if they have the same pitch.
      if (
        !h.every(Boolean) ||
        this.levels.filter((level) => level > audible).length < 120
      )
        return false;
      for (let period = 10; period <= 50; period++) {
        if (
          !h.slice(period).every((current, i) => matches(current, h[i], 0.04))
        )
          continue;
        this.cycle = h.slice(-period);
        this.repeating = h.length;
        this.phase = this.misses = 0;
        return true;
      }
    }
    return false;
  }
  sinceCheck = 24;
  // Only learn a sound that has stayed nearly the same for a second.
  // Compare to the last learned sound while somebody talks. Otherwise
  // the first pause in their sentence would have to teach it again.
  background(data, level) {
    const shape = profile(data, level);
    const periodic = this.repeats(shape);
    if (!shape) {
      this.candidate = null;
      return false;
    }
    if (!matches(shape, this.candidate)) {
      this.candidate = shape.slice();
      this.consistent = 1;
    } else {
      const n = ++this.consistent;
      for (let i = 0; i < shape.length; i++)
        this.candidate[i] += (shape[i] - this.candidate[i]) / n;
      if (n === 50) this.known = this.candidate.slice();
    }
    return periodic || (this.floor >= audible && matches(shape, this.known));
  }
  // A single hit on a key can carry more energy than a whole vowel. When
  // waiting for speech to begin, cap what its peak counts for. The audio itself
  // stays the same.
  loud(data, limitPeaks) {
    const level = power(data);
    this.levels.push(level);
    if (this.levels.length > 150) {
      this.levels.shift();
      this.floor = this.levels.toSorted((a, b) => a - b)[7];
      // Three times the room, but never more than clear speech, or nobody
      // could make a spoken “stop” heard. A room that is about as loud as
      // clear speech needs a little more than itself, or no request would end.
      this.limit = Math.max(
        audible,
        Math.min(
          this.floor * 3 ** 2,
          Math.max(4096 ** 2, this.floor * 1.7 ** 2),
        ),
      );
    }
    if (this.background(data, level)) return false;
    const { limit } = this;
    return (limitPeaks ? power(data, limit * 4 ** 2) : level) > limit;
  }
}
function noTranscript(client, pending) {
  // Clear any provisional words so they don't look like an accepted command.
  client.partial?.("");
  if (client.missed) return client.missed(!!pending?.brief);
  const message = "Whisper didn’t recognize a command. Try again or type it.";
  client.done(client.tr?.(message) ?? message);
}
// How long somebody can think in the middle of a sentence, in 20 ms blocks.
// Give a speaker a full second to pick up the sentence, plus a little room
// for the beginning of the next word to register.
const thinkingBlocks = 60;
const onsetBlocks = 4;
const previewBlocks = 15;
// Early guesses read a clip again after each short gap. Past half a minute,
// wait for the end instead. A room that never goes quiet can't record forever.
const guessBlocks = 1500;
const longestBlocks = 6000;
// Less sound than this, without any words in it, wasn't somebody speaking.
const briefBlocks = 15;
// A computer that needs this many milliseconds for a clip has none to spare for
// guesses that the next word throws away.
const slow = 600;
// Longer than a loud key. A sound like this needs an answer of its own, because
// “no words” was only about what had been read by then: the noise before “stop”,
// or the first half of it.
const wordBlocks = 8;
// Somebody who talks is mostly louder than the music or the people around them.
// The loudest 0.4 seconds of a clip are their voice. A door or a key is shorter.
// What stays below a third of it is the room, even if the room is never quiet.
const voiceBlocks = 20;
const besides = 0.3 ** 2;
// If the room was quiet before, it could also be somebody who goes on softly.
const softBlocks = 300;
// After this many answers without words, it's a noise that goes on.
const noiseAnswers = 3;
// What belongs to the clip being spoken now.
const clipState = [
  ...["parts", "active", "loud", "quiet", "attempts", "partialBlocks", "sound"],
  ...["limit", "overflow"],
  ...["pending", "partialRequest", "held", "late", "skipPreviews"],
  ...["blocks", "steady", "checked", "noises"],
  ...["voice", "below", "above"],
];
class Speech {
  // `working` says whether an earlier request is still under way.
  constructor(start, submit, prepare, rate = 24000, working = () => false) {
    this.working = working;
    this.room = new Room();
    this.rate = rate;
    // With direct audio there are no words yet to tell if this is a whole
    // command. Only a known local shortcut can take the shorter path.
    this.pauseBlocks = thinkingBlocks;
    this.prepare = prepare;
    this.start = start;
    this.submit = submit;
    this.late = [];
    // Whether the room made sounds before this clip. Without time to find out,
    // it may have.
    this.noisy = undefined;
    this.since = this.sounds = this.calm = this.hush = 0;
    this.reset();
  }
  // `complete` says whether these words are a whole built-in command. It must
  // not act on them.
  useLocalTranscription(recognize, onPartial, complete = () => false) {
    this.pauseBlocks = 13;
    this.recognize = recognize;
    this.onPartial = onPartial;
    this.complete = complete;
  }
  discardTranscript() {
    this.pending?.controller.abort();
    this.pending = null;
  }
  // Clips wait in the order they were spoken, even if the words come
  // back in a different order. Remove them before cancelling the reads.
  discardLate(count = this.late.length) {
    for (const { pending } of this.late.splice(0, count))
      pending.controller.abort();
  }
  discardPartial() {
    if (!this.partialRequest) return;
    // Cancelling the response doesn't guarantee the server stopped working.
    // Give the rest of this utterance to the final transcript.
    this.skipPreviews = true;
    this.partialRequest.controller.abort();
    this.partialRequest = null;
  }
  // Turn what was said so far into text, and note how long that took.
  async read(clip) {
    // Whisper can make up words for a clip that is only the room.
    if (!this.sound) return "";
    const started = performance.now();
    const audio = wave(Buffer.concat(this.parts), this.rate);
    const text = await this.recognize(audio, clip.controller.signal, clip);
    // A second reading of words that wait for the longer pause anyway says
    // nothing about the time for a preview.
    this.took = performance.now() - started - (clip.extraMs ?? 0);
    return text?.trim();
  }
  // Whether there's time to transcribe words while they're still being said.
  get quick() {
    const every = previewBlocks * 20;
    return !(this.took >= every) && canPreviewSpeech(every);
  }
  startPartial() {
    if (!this.onPartial || this.parts.length < 12) return;
    // The work under way waits for this one, so it's worth the time anywhere.
    if (
      !this.undecided &&
      (this.skipPreviews || this.parts.length > 150 || !this.quick)
    )
      return;
    const controller = new AbortController();
    // Nobody waits for these words, so they're read once.
    const request = { controller, preview: true };
    const { blocks } = this;
    this.partialRequest = request;
    this.read(request)
      .then((text) => {
        if (this.partialRequest !== request) return;
        this.heard(text || request.uncertain, blocks);
        if (text) this.onPartial(text);
      })
      .catch(() => {})
      .finally(() => {
        if (this.partialRequest === request) this.partialRequest = null;
      });
  }
  async transcript(audio, signal, pending) {
    if (signal.aborted) {
      pending?.controller.abort(signal.reason);
      signal.throwIfAborted();
    }
    if (pending) {
      // A voice trial owns its own signal. Once end() hands off the clip,
      // reset() can no longer stop that local request.
      const caller = signal === pending.controller.signal ? null : signal;
      const cancel = () => pending.controller.abort(signal.reason);
      caller?.addEventListener("abort", cancel, { once: true });
      let text;
      try {
        text = await pending.result;
      } finally {
        caller?.removeEventListener("abort", cancel);
      }
      signal.throwIfAborted();
      const { error, last } = pending;
      // A timed-out clip already used the full Whisper budget. Other failures
      // get one more try, unless the words were in doubt: another attempt
      // could hear a different instruction.
      if (
        error &&
        (last || pending.uncertain || error.cause?.name === "TimeoutError")
      )
        throw error;
      if (text) pending.rememberLanguage?.();
      if (text || last || pending.uncertain) return text;
    }
    return this.recognize(audio, signal);
  }
  // Turn what was said so far into text, on this computer only.
  hear(last) {
    const controller = new AbortController();
    const pending = { controller, last };
    const { blocks } = this;
    this.pending = pending;
    pending.result = this.read(pending)
      .then(
        (text) => (pending.text = text),
        (error) => (pending.error = error),
      )
      .then(() => {
        pending.settled = true;
        if (this.pending === pending) {
          if (!pending.error)
            this.heard(pending.text || pending.uncertain, blocks);
          this.decide();
        }
        const clip = this.late.find((late) => late.pending === pending);
        if (clip) this.arrive(clip);
        return pending.text;
      });
  }
  // A sound during a request could be a door or a new instruction. The work
  // goes on until there are words, but no new step starts before that.
  get unclear() {
    return this.undecided || this.late.some(({ wordless }) => !wordless);
  }
  get undecided() {
    return this.held && !this.wordless;
  }
  // No words in it so far, and nothing since then that could be one.
  get wordless() {
    return (
      this.noises >= noiseAnswers ||
      (this.noises > 0 && this.steady < this.checked)
    );
  }
  // `blocks` is how much of the clip was read.
  heard(speech, blocks) {
    if (!this.held) return;
    // A command withheld because its language was unclear is still speech.
    if (!speech) {
      if (this.undecided) this.noises++;
      this.checked = Math.max(this.checked, blocks);
      return;
    }
    this.held = false;
    this.interject();
  }
  // The new instruction takes over. start() forgets every clip, and the person
  // may still be speaking.
  interject(older) {
    this.discardLate(older);
    const { ...clip } = this;
    this.pending = this.partialRequest = null;
    this.late = [];
    this.start();
    for (const name of clipState) this[name] = clip[name];
  }
  // A clip that ended before it was turned into text. If that failed, nobody
  // knows what was said. It could have been “stop”.
  arrive(clip) {
    const index = this.late.indexOf(clip);
    if (index < 0) return;
    this.late.splice(index, 1);
    if (!clip.pending.text && !clip.pending.error && !clip.pending.uncertain)
      return;
    // Only earlier clips are superseded. The next one may still be Stop.
    this.interject(index);
    this.submit(clip.audio, clip.pending);
  }
  // The shortest pause is over. A whole command ends the request. Anything
  // else gives the speaker time to go on.
  decide() {
    if (this.quiet < this.pauseBlocks || this.loud) return;
    const { pending } = this;
    if (!pending)
      return this.parts.length > guessBlocks ? undefined : this.hear(true);
    if (!pending.settled || pending.stale) return;
    const { text, error, last } = pending;
    if (text) {
      if (this.complete(text)) this.end();
    } else if (last || error?.cause?.name === "TimeoutError") this.end();
    else if (!pending.uncertain) this.hear(true);
  }
  end() {
    if (this.pending?.stale) this.discardTranscript();
    const { held, wordless } = this;
    if (held && !this.pending) this.hear(true);
    // The submitted turn now owns cancellation of the local request.
    const { pending } = this;
    this.pending = null;
    const audio = wave(Buffer.concat(this.parts), this.rate);
    if (pending) pending.brief = this.sound < briefBlocks;
    this.clear();
    if (held) {
      const clip = { audio, pending, wordless };
      this.late.push(clip);
      if (pending.settled) this.arrive(clip);
      return;
    }
    // Local transcription may still be running and may never need a picture.
    // Leave Stop in reach until the request actually asks for the screen.
    if (!this.recognize) this.prepare?.();
    this.submit(audio, pending);
  }
  reset() {
    this.clear();
    this.discardLate();
    // Set when the longest clip was sent while somebody was still talking. What
    // they say until they pause belongs to it, so it can't replace it.
    this.overflow = false;
  }
  clear() {
    this.discardTranscript();
    this.discardPartial();
    this.held = false;
    // How long this clip is, where its last long sound was, how much of it was
    // read without finding words, and how often.
    this.blocks = this.steady = this.checked = this.noises = 0;
    this.partialBlocks = 0;
    this.sound = 0;
    this.skipPreviews = false;
    this.attempts = 0;
    this.parts = [];
    this.loud = 0;
    this.quiet = 0;
    this.active = false;
    this.voice = [];
    this.below = this.above = 0;
  }
  // Notes how loud the voice in this clip is. Returns whether the sound has been
  // well below it for so long that only the room is left.
  faded(level, loud, limit) {
    const { voice } = this;
    if (loud && !(voice.length === voiceBlocks && level <= voice.at(-1))) {
      const at = voice.findIndex((other) => other < level);
      voice.splice(at < 0 ? voice.length : at, 0, level);
      voice.splice(voiceBlocks);
    }
    if (voice.length < voiceBlocks) return false;
    this.above = loud && level >= voice.at(-1) * besides ? this.above + 1 : 0;
    this.below = this.above >= onsetBlocks ? 0 : this.below + 1;
    return (
      this.below >= (this.noisy === false ? Math.max(limit, softBlocks) : limit)
    );
  }
  // The noise of a room starts a clip before anyone knows that it's the room.
  // Then keep only what stands out from it, and a moment before that. Twice the
  // level of the room is enough here, so that a soft first word stays.
  settle() {
    const previous = this.limit;
    this.limit = this.room.limit;
    // If the room was too quiet to start the clip, keep its opening words.
    // A soft “do not” can be below twice the newly measured noise level.
    if (this.room.floor <= previous) return;
    const clear = this.parts.map((data) => power(data) > this.room.floor * 4);
    const first = clear.findIndex((loud, i) => loud && clear[i + 1]);
    this.parts = this.parts.slice(first < 0 ? -14 : Math.max(0, first - 14));
    this.sound = first < 0 ? 0 : clear.filter(Boolean).length;
  }
  push(bytes) {
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    const loud = this.room.loud(data, !this.active && !!this.recognize);
    const level = this.room.levels.at(-1);
    this.parts.push(data);
    if (this.overflow) {
      this.parts = this.parts.slice(-14);
      this.quiet = loud ? 0 : this.quiet + 1;
      if (this.quiet < thinkingBlocks) return;
      this.overflow = false;
      this.quiet = 0;
    } else if (!this.active) {
      this.calm = loud ? 0 : this.calm + 1;
      if (++this.since > 500 || this.calm >= 150) this.hush = 0;
      if (loud) this.sounds++;
      // The first word can be softer than the voice that starts the clip.
      this.parts.splice(0, this.parts.length - (this.hush ? 75 : 14));
      this.loud = loud && level >= this.hush ? this.loud + 1 : 0;
      if (this.loud >= onsetBlocks) {
        const prefix = this.parts;
        // The work can end while its last interruption is still being read.
        this.held =
          !!this.recognize && (this.working() || this.late.length > 0);
        if (!this.held) this.start();
        this.parts = prefix;
        this.active = true;
        if (this.since >= 25)
          this.noisy =
            this.sounds - onsetBlocks > (this.since - onsetBlocks) / 10;
        this.blocks = onsetBlocks;
        this.partialBlocks = 0;
        this.sound = onsetBlocks;
        this.limit = this.room.limit;
      }
    } else {
      if (this.room.limit > 2 * this.limit) this.settle();
      this.loud = loud ? this.loud + 1 : 0;
      this.blocks++;
      // At startup the whole clip can have been the pattern we just
      // learned. Keep the lead-in for any words about to follow. A
      // single earlier block outside the pattern preserves the clip.
      if (
        this.blocks >= 150 &&
        this.room.repeating >= this.blocks &&
        this.sound
      ) {
        this.sound = 0;
        this.parts = this.parts.slice(-14);
      }
      if (this.loud >= wordBlocks) this.steady = this.blocks;
      if (loud) this.sound++;
      const limit = this.recognize ? thinkingBlocks : this.pauseBlocks;
      // Ignore brief noises in the middle of a pause. Near the end there
      // isn't time to distinguish a noise from the start of the next word,
      // so give the speaker the full pause again.
      const talking =
        loud &&
        (this.quiet < this.pauseBlocks ||
          this.loud >= onsetBlocks ||
          this.quiet >= limit - onsetBlocks);
      if (talking) this.discardTranscript();
      else if (loud && this.pending) this.pending.stale = true;
      if (!loud && !this.undecided) this.discardPartial();
      if (talking && !this.partialRequest) {
        this.partialBlocks++;
        // Find out sooner whether to stop the work under way.
        const enough = this.undecided && this.quick ? 8 : previewBlocks;
        // Half a word often reads as none. A slow computer has no time for
        // that, and hears the whole sound sooner if it waits for its end.
        const cut = this.loud >= wordBlocks && this.took > slow;
        if (this.partialBlocks >= enough && !cut) {
          this.partialBlocks = 0;
          this.startPartial();
        }
      }
      this.quiet = talking ? 0 : this.quiet + 1;
      // Only Whisper can start early. Keep every action, screenshot and remote
      // request behind the end of speech. Limit repeat work on the local
      // server during longer dictation.
      if (
        this.recognize &&
        this.quiet === this.pauseBlocks - 7 &&
        (this.undecided || this.parts.length <= 150) &&
        this.attempts < (this.took > slow ? 1 : this.undecided ? Infinity : 2)
      ) {
        this.attempts++;
        this.hear(false);
      }
      const faded = this.faded(level, loud, limit);
      const paused = faded || (!loud && this.quiet >= limit);
      if (paused || this.parts.length >= longestBlocks) {
        // What's left of the room isn't the next request. For ten seconds, or
        // until it has been quiet for three, wait for a voice like this one.
        const sounds = this.noisy || (faded && this.quiet < limit);
        this.hush = sounds ? (this.voice.at(-1) ?? 0) * besides : 0;
        this.since = this.sounds = this.calm = 0;
        this.end();
        this.overflow = !paused;
      } else if (this.recognize) this.decide();
    }
  }
}
module.exports = { Speech, Room, wave, isLoud, noTranscript };
