const { isDeepStrictEqual } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const {
  validate,
  local,
  modelTool,
  modelSteps,
  planAgain,
  InvalidPlan,
  oneAtATime,
  maxRounds,
  longPause,
} = require("./commands");
const { matchLabel, readWords } = require("./pointing");
const { isLoud } = require("./speech");
const {
  google,
  router,
  usedUp,
  nextStep,
  spokenAgain,
} = require("./gemini-wire");
const { liveModels } = require("./providers");
const { untrusted } = require("./certificates");
const { googleLocationError } = require("./trouble");
const { ProxiedSocket } = require("./proxy");

const jpeg = "data:image/jpeg;base64,";
const frameInterval = 1000;
// Google can split a word as easily as it splits two words. Only restore
// a space at a transcript boundary if the visible text for this same turn
// agrees character for character. Never use it to interpret a command.
const spacingLimit = 16384;
function finalReply({ reply, written, splits }) {
  if (!written || !splits?.size || written.length <= reply.length) return reply;
  let at = 0;
  for (let i = 0; i < written.length; i++) {
    if (written[i] === reply[at]) at++;
    else if (written[i] !== " " || written[i - 1] === " " || !splits.has(at))
      return reply;
  }
  return at === reply.length ? written : reply;
}
// The key that a request such as “Press the Windows key” or “Press Ctrl C” names.
// “Press 5”, “Press Home” or “Press Next” can also mean a button on the screen,
// and then the AI decides.
const maybeButton = /^(?:.|delete|home|end|left|right|up|down)$/;
function namedKey(words, language, platform) {
  const text = words?.trim() ?? "";
  if (!/\bpress (?!next\b|prior\b)/i.test(text)) return;
  const step = local(text, language, platform);
  if (step?.action !== "press") return;
  if (maybeButton.test(step.text) && !/\b(?:key|arrow)\b/i.test(text)) return;
  return step.text;
}
// Ctrl and primary are the same key unless it's a Mac, in any order.
function sameKey(one, other, platform) {
  const keys = (text) =>
    text
      .toLowerCase()
      .replaceAll(/\s/g, "")
      .split("+")
      .map((key) => (key === "ctrl" && platform !== "darwin" ? "primary" : key))
      .sort()
      .join();
  return keys(one) === keys(other);
}
// These don't click or type anything.
const looks = ["wait", "move", "label", "box", "line", "copy_region", "zoom"];

// Before the socket opens, a transport error says nothing about the API key.
// Match only known codes. The error text can contain a credential or URL.
function openingFailure(code) {
  if (untrusted(code))
    return "Could not verify the Gemini Live server certificate. Check your device clock or contact your network administrator.";
  switch (code) {
    case "ECONNREFUSED":
      return "The Gemini Live connection was refused. Check your network or proxy settings.";
    case "ENETUNREACH":
    case "EHOSTUNREACH":
    case "ENETDOWN":
      return "Could not reach Gemini Live. Check your network or proxy settings.";
    default:
      return "Gemini Live connection failed. Try again.";
  }
}

const limitReached = "Gemini Live rate limit reached. Try again shortly.";
const stopped = "Gemini Live stopped. Try again soon.";
// Why a conversation ended. A used-up quota comes with the same code as any
// other failure at Google, so only the reason tells them apart.
function ending(code, reason, model) {
  if (usedUp(reason)) return limitReached;
  const refused = code === 1007 || code === 1008;
  if (refused && !/invalid argument|not implemented|session not/i.test(reason))
    return "Check your API key and access to " + model + ".";
  // 1006 means that the connection broke off without a word.
  return code && code !== 1006
    ? stopped
    : "Gemini Live disconnected. Start again to reconnect.";
}

// One capture at a time. Skip unchanged background frames.
// A tool result must never be paired with a frame taken before the action.
class ScreenStream {
  constructor(frame, send, error, displayVersion = () => 0) {
    this.frame = frame;
    this.displayVersion = displayVersion;
    this.send = send;
    this.error = error;
    this.lastSent = -Infinity;
    this.controller = new AbortController();
  }
  close() {
    clearTimeout(this.timer);
    this.controller.abort();
    this.previous = null;
  }
  async update(inline = false) {
    const { signal } = this.controller;
    while (this.reading) await this.reading;
    if (signal.aborted) return;
    clearTimeout(this.timer);
    this.reading = this.capture(signal, inline);
    try {
      return await this.reading;
    } finally {
      this.reading = null;
      if (!signal.aborted && this.continuous)
        this.timer = setTimeout(
          () => this.update().catch(this.error),
          frameInterval,
        );
    }
  }
  async capture(signal, inline) {
    let frame = await this.frame(this.continuous);
    // Matching pixels on two screens don't make them the same target.
    const unchanged = () =>
      this.previous === frame && this.version === this.displayVersion();
    // Gemini's ordered content and tool responses accept an inline image.
    // This keeps a new observation tied to the exact request that needs it.
    if (inline && !signal.aborted) {
      if (!frame?.startsWith(jpeg))
        throw Error("Missing Gemini Live screen frame.");
      this.previous = frame;
      this.version = this.displayVersion();
      return frame.slice(jpeg.length);
    }
    if (signal.aborted || !frame || unchanged()) return;
    const wait = this.lastSent + frameInterval - performance.now();
    if (wait > 0) {
      // A just-completed action may still have the same view. In that case
      // we already returned above, without holding up the tool response.
      await delay(Math.ceil(wait), null, { signal }).catch(() => {});
      if (signal.aborted) return;
      frame = await this.frame(this.continuous);
    }
    if (signal.aborted || !frame || unchanged()) return;
    if (!frame.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.send(frame.slice(jpeg.length));
    this.lastSent = performance.now();
    this.previous = frame;
    this.version = this.displayVersion();
  }
}

class Gemini {
  constructor(key, callbacks, Socket = ProxiedSocket) {
    Object.assign(this, callbacks);
    this.Socket = Socket;
    this.direct = this.provider === "gemini";
    if (!liveModels[this.provider]?.includes(this.model))
      throw Error("Choose a Gemini Live model in Settings.");
    if (
      !key ||
      (!this.direct && !key.startsWith("sk-or-")) ||
      (this.direct && key.startsWith("sk-"))
    )
      throw Error(
        this.direct
          ? "Add a Google Gemini API key in Settings."
          : "Add an OpenRouter API key in Settings.",
      );
    this.wire = (this.direct ? google : router)(
      key,
      this.model,
      this.preferences,
      modelTool(this),
    );
    this.rate = this.wire.rate;
    this.seen = new Set();
  }
  async voiceReady() {
    await this.connect();
  }
  connect() {
    if (this.closed) return Promise.resolve();
    return (this.connection ??= this.open());
  }
  open(retry = true) {
    return new Promise((resolve, reject) => {
      const { url, headers } = this.wire;
      const ws = (this.ws = new this.Socket(url, {
        headers,
        perMessageDeflate: false,
        handshakeTimeout: 10000,
      }));
      const current = () => !this.closed && ws === this.ws;
      const fail = (message) => {
        if (!current()) return;
        if (this.ready) this.fail(message);
        else {
          reject(Error(message));
          this.disconnect();
        }
      };
      const setup = () => this.send(this.wire.setup(this.handle));
      this.finishConnect = resolve;
      this.timeout = setTimeout(
        () => fail("Gemini Live connection timed out."),
        15000,
      );
      const retryHandshake = () => {
        // No session was established, so no input or action is replayed.
        this.finishConnect = null;
        this.disconnect({ keepDeadline: true });
        const retrying = delay(400).then(() =>
          this.closed || this.connection !== retrying
            ? undefined
            : this.open(false),
        );
        this.connection = retrying;
        resolve(retrying);
      };
      let opened = false;
      ws.on("open", () => {
        opened = true;
        if (current() && this.direct) setup();
      });
      ws.on("error", (error) => {
        if (!current()) return;
        // The socket URL may contain a key. Never display the raw error.
        // ws emits a code-less handshake timeout before the setup timer fires.
        if (
          !opened &&
          (error?.code === "ETIMEDOUT" ||
            error?.message === "Opening handshake has timed out")
        )
          return fail("Gemini Live connection timed out.");
        switch (error?.code) {
          case "ECONNRESET":
            if (retry && !opened) return retryHandshake();
            return fail(
              "Gemini Live connection was reset. Check your network and try again.",
            );
          case "ENOTFOUND":
          case "EAI_AGAIN":
            return fail(
              "Could not resolve the Gemini Live server. Check your network and DNS.",
            );
          default:
            if (!opened) {
              const message = openingFailure(error?.code);
              return fail(this.tr?.(message) ?? message);
            }
            fail(
              "Gemini Live connection failed. Check your network and API key.",
            );
        }
      });
      ws.on("unexpected-response", (_, res) => {
        res.resume();
        if (!current()) return;
        if (retry && res.statusCode === 503) return retryHandshake();
        fail(
          {
            401: "Check your Gemini Live provider key.",
            402: "OpenRouter needs more credits.",
            403: "Check your API key and access to this Live model.",
            429: limitReached,
            503: "Gemini Live is temporarily unavailable. Try again shortly.",
          }[res.statusCode] ||
            "Gemini Live refused the connection (" + res.statusCode + ").",
        );
      });
      ws.on("close", (code, reason) => {
        if (!current()) return;
        // Google doesn't know that conversation any more. Start a new one.
        if (opened && !this.ready && this.handle) {
          this.handle = this.before = null;
          return retryHandshake();
        }
        if (this.direct && code === 1007) {
          const message = googleLocationError(reason?.toString());
          if (message) return fail(this.tr?.(message) ?? message);
        }
        fail(ending(code, String(reason ?? ""), this.model));
      });
      ws.on("message", (data) => {
        if (!current()) return;
        let event;
        try {
          event = this.wire.read(JSON.parse(data));
        } catch {
          return fail("Invalid Gemini Live message.");
        }
        if (event.error) return fail(event.limit ? limitReached : stopped);
        if (event.setup) return setup();
        if (event.ready && !this.ready) {
          clearTimeout(this.timeout);
          this.ready = true;
          this.finishConnect = null;
          if (this.handle && this.cut) this.send(this.wire.cutOff);
          this.screen = new ScreenStream(
            // Whether somebody asked for something, or it's only listening.
            (background) => this.frame(background, !!this.turn),
            (data) => this.send(this.wire.image(data)),
            (e) => fail(e.message),
            this.displayVersion,
          );
          if (this.streaming) this.startVideo();
          resolve();
          return;
        }
        if (this.ready) this.receive(event).catch((e) => fail(e.message));
      });
    });
  }
  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }
  startVideo() {
    const screen = this.screen;
    screen.continuous = true;
    screen.update().catch((e) => {
      if (screen === this.screen) this.fail(e.message);
    });
  }
  audio(bytes) {
    if (this.closed || !this.ready) return;
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    if (!this.streaming) {
      this.streaming = true;
      this.startVideo();
    }
    // Bound the backlog on a slow uplink. Acting on seconds-old input is unsafe.
    if (this.ws.bufferedAmount > 1024 * 1024)
      return this.fail("Gemini Live upload stalled. Check your connection.");
    this.send(this.wire.audio(data.toString("base64")));
    // OpenRouter can deliver speech_stopped without a speech_started event.
    // Cancel a running batch locally while the provider detects the new turn.
    if (!this.direct && this.turn) {
      this.loud = isLoud(data) ? this.loud + 1 : 0;
      if (this.loud >= 4) this.barge();
    }
  }
  // What they asked for, typed or as Google heard it so far.
  get words() {
    return this.turn?.words;
  }
  begin() {
    this.turn?.controller.abort();
    // Google gives out no new handle during a request. After a pause, this one
    // still leads back to the conversation, with this request in it.
    this.before = this.handle ?? this.before;
    const turn = (this.turn = {
      rounds: 0,
      again: 0,
      reply: "",
      controller: new AbortController(),
    });
    this.loud = 0;
    this.arm();
    this.prepare?.();
    this.status("Thinking…");
    this.deadline(turn);
    return turn;
  }
  // Count only pauses after delivered characters. Reserving time for the
  // whole string would also extend approval waits and stalled actions.
  typingPause(ms) {
    if (this.turn?.pending) this.turn.pacing += ms;
  }
  deadline(turn) {
    clearTimeout(this.timer);
    turn.pacing = 0;
    const expire = () => {
      if (this.turn !== turn) return;
      if (turn.pacing) {
        this.timer = setTimeout(expire, turn.pacing);
        turn.pacing = 0;
        return;
      }
      this.fail("Gemini Live timed out. Start again to retry.");
    };
    this.timer = setTimeout(expire, 30000);
  }
  async ask(text) {
    if (this.closed) return;
    const turn = this.begin();
    turn.preparing = true;
    await this.connect();
    if (this.turn !== turn) return;
    const data = await this.screen.update(this.direct);
    if (this.turn !== turn) return;
    if (!this.screen.previous?.startsWith(jpeg))
      throw Error("Gemini Live needs a JPEG screen frame.");
    this.expect(turn, text);
    const frame = this.screen.previous;
    const hint = this.observe && (await this.observe(frame));
    if (this.turn !== turn) return;
    turn.invoke = this.bind?.(frame);
    turn.observed = true;
    turn.preparing = false;
    turn.asked = turn.words = text;
    for (const message of this.wire.text(
      hint ? hint + "\n" + text : text,
      data,
    ))
      this.send(message);
  }
  // Only constrain the next tool call. A transcript never triggers input by itself.
  expect(turn, raw) {
    if (turn.rounds || typeof raw !== "string") return;
    const text = raw
      .trim()
      .replace(/[.!?]+$/, "")
      .trim();
    const step = local(text, this.language);
    const newTab = step?.action === "press" && step.text === "primary+t";
    turn.builtin =
      step?.action === "scroll" || newTab || /^press space$/i.test(text)
        ? step
        : null;
    turn.target = /^(?:point (?:at|to)|highlight) (?:the )?(.{1,120})$/i.exec(
      text,
    )?.[1];
    const frame = turn.requestFrame ?? this.screen?.previous;
    if (turn.target && frame) {
      turn.reading = this.findLabel(
        frame,
        turn.target,
        turn.controller.signal,
        turn,
      );
    }
  }
  // Transcript fragments refine the target on one frame. Read its words once
  // per turn, so the cache ends with the turn.
  findLabel(frame, text, signal, turn = {}) {
    if (turn.ocr?.frame !== frame)
      turn.ocr = { frame, words: this.readWords(frame, signal) };
    return turn.ocr.words.then(
      (r) => r && matchLabel(r.words, text, r.width, r.height),
    );
  }
  readWords(frame, signal) {
    return readWords(frame, signal);
  }
  async receive(e) {
    if (e.resume) this.handle = e.resume.resumable ? e.resume.newHandle : null;
    if (e.renew) {
      this.renew = true;
      return this.renewIfIdle();
    }
    if (e.cost != null) this.cost?.(e.cost);
    if (e.started) this.speaking = true;
    // The picture after a step can cut Google off in the middle of a sentence.
    // Nobody spoke then, and the answer to that picture is still to come.
    const cut = this.turn;
    if (e.interrupted && !e.started && cut?.handed) {
      cut.reply = "";
      cut.written = cut.splits = undefined;
      // The end of that sentence can come along with it.
      if (e.done) cut.toolTurn = cut.handed = cut.answered = false;
      return;
    }
    if (
      e.started ||
      e.interrupted ||
      e.cancelled?.some((id) => this.turn?.pending?.has(id))
    ) {
      this.barge();
      return;
    }
    if (e.spoken && this.streaming) {
      this.speaking = false;
      if (!this.turn) {
        // Video keeps arriving during recognition and planning. A newer
        // layout cannot confirm the target of the first spoken action.
        const turn = this.begin();
        turn.requestFrame = this.screen?.previous;
        turn.requestVersion = this.screen?.version;
      }
    }
    const turn = this.turn;
    // Never let a frame, a greeting or a late response initiate desktop input.
    if (!turn || turn.preparing) return;
    if (e.transcript && this.streaming) {
      // Google streams input transcription in fragments; OpenRouter sends it whole.
      turn.heard = this.direct
        ? (turn.heard || "") + e.transcript
        : e.transcript;
      turn.words = turn.heard;
      this.expect(turn, turn.heard);
    }
    if (e.delta || e.visible || e.calls?.length) turn.answered = true;
    if (e.visible && turn.written !== null) {
      const text = (turn.written ?? "") + e.visible;
      turn.written = text.length <= spacingLimit ? text : null;
    }
    if (e.delta) {
      if (this.direct && turn.reply && turn.reply.length < spacingLimit)
        (turn.splits ??= new Set()).add(turn.reply.length);
      turn.reply += e.delta;
      this.status(turn.reply);
      // Audio playback can outlast the transcript by more than a second.
      if (!turn.previewed && !turn.rounds && turn.reply.trim()) {
        turn.previewed = true;
        this.preview?.(turn.reply);
      }
      this.deadline(turn);
    }
    if (e.calls?.length) return this.execute(turn, e.calls);
    if (e.done) {
      // Native NON_BLOCKING tools close the originating model turn before
      // generating a follow-up. The router folds the calls into response.done.
      if (turn.toolTurn) {
        turn.toolTurn = turn.handed = turn.answered = false;
        return;
      }
      if (turn.pending) return;
      // Google sometimes loses a whole answer, even one with a step in it.
      // It sent nothing to do then, so it can decide again on a new picture.
      const lost = this.direct && !turn.answered;
      if (turn.heard?.trim()) turn.asked ??= spokenAgain;
      if (lost && turn.asked && turn.again < 2) return this.again(turn);
      turn.controller.abort();
      this.turn = null;
      if (!lost) this.cut = false;
      clearTimeout(this.timer);
      const reply = finalReply(turn).trim();
      // A rejected plan or a click held for a new picture is still missing.
      const unfinished = turn.corrected || turn.partly;
      if (!lost && (reply || !unfinished)) this.done(reply || "Done");
      else if (turn.rounds) this.done("Paused. Ask to continue.");
      // Without any words it was only a noise.
      else this.missed(!turn.asked);
      this.renewIfIdle();
    }
  }
  // A new picture for the AI, with what may be shared about it.
  async look(turn) {
    const data = await this.screen.update(this.direct);
    if (this.turn !== turn) return;
    const frame = this.screen.previous;
    const hint = this.observe && (await this.observe(frame));
    if (this.turn !== turn) return;
    turn.invoke = this.bind?.(frame);
    return { data, hint };
  }
  async again(turn) {
    turn.again++;
    this.deadline(turn);
    const view = await this.look(turn);
    if (!view) return;
    // The next answer is about this picture, not about the one at the start.
    turn.observed = true;
    turn.requestFrame = turn.requestVersion = undefined;
    this.expect(turn, turn.heard ?? turn.asked);
    const { hint, data } = view;
    const text = hint ? hint + "\n" + turn.asked : turn.asked;
    for (const message of this.wire.text(text, data)) this.send(message);
  }
  renewIfIdle() {
    if (!this.renew || this.turn || this.speaking || this.closed) return;
    this.renew = false;
    this.disconnect();
    this.connect().catch((err) => this.fail(err.message));
  }
  async execute(turn, calls) {
    if (calls.every((c) => this.seen.has(c.id))) return;
    const single = !!(turn.builtin || turn.target);
    if (single && turn.pending) return;
    // It can also send the next call while the first one still runs. The result
    // of the first one brings the new picture.
    if (turn.pending && this.bind && turn.rounds + calls.length <= maxRounds) {
      const early = calls.filter(({ id }) => id && !this.seen.has(id));
      turn.rounds += early.length;
      for (const { id } of early) this.seen.add(id);
      const results = early.map(({ id, name }) => ({
        id,
        name,
        response: { output: oneAtATime },
      }));
      for (const message of this.wire.results(results, null, true))
        this.send(message);
      return;
    }
    if (turn.pending) throw Error("Paused. Ask to continue.");
    if (turn.rounds + calls.length > maxRounds) throw Error(longPause);
    const ids = new Set();
    let wrong;
    // All of its words have usually arrived by now.
    let key =
      !single && !turn.acted
        ? namedKey(turn.words, this.language, this.platform)
        : null;
    const batches = calls.map((c) => {
      if (
        c.name !== "desktop" ||
        typeof c.id !== "string" ||
        !c.id ||
        ids.has(c.id) ||
        this.seen.has(c.id)
      )
        throw Error("Invalid Gemini Live tool call.");
      ids.add(c.id);
      try {
        const steps = modelSteps(
          c.args?.steps,
          this,
          single ? null : turn.invoke,
        );
        const first = steps.find((s) => !looks.includes(s.action));
        if (key && first) {
          if (
            first.action !== "press" ||
            !sameKey(first.text, key, this.platform)
          )
            throw new InvalidPlan("Action did not match the spoken command.");
          // The next call comes after that key.
          key = null;
        }
        return steps;
      } catch (e) {
        // Nothing ran yet, so it can hear why and plan again, not twice in a row.
        if (single || turn.corrected || !(e instanceof InvalidPlan)) throw e;
        if (key)
          e.hint = `The user asked for a key. Start with press ${key}, and don't click anything instead.`;
        wrong ??= e;
        return [];
      }
    });
    if (!this.screen.previous)
      throw Error("Waiting for a screen image. Retry your request.");
    if (
      turn.requestFrame &&
      turn.requestVersion !== this.screen.displayVersion()
    )
      throw Error("Paused · The target changed. Ask again.");
    if (single) {
      const first = batches[0][0];
      if (turn.builtin) {
        if (first.action !== turn.builtin.action)
          throw Error("Action did not match the spoken command.");
        // Correct the command without dropping a reason to ask for review.
        const step = { ...turn.builtin };
        if (first.effect !== "none") step.effect = first.effect;
        batches[0] = validate([step]);
      } else if (!["label", "box"].includes(first.action)) {
        throw Error("A pointing request can only draw a marker.");
      } else batches[0] = [first];
    }
    // Live providers can retry an action with a new call ID before the
    // updated screen arrives. Don't apply an identical input twice.
    // Parallel calls held for another picture can't make the first call new.
    const eligible = single || this.bind ? batches.slice(0, 1) : batches;
    const comparison = eligible.map(
      (steps) => turn.invoke?.forComparison?.(steps) ?? steps,
    );
    const repeat =
      !wrong &&
      eligible.flat().some((s) => s.action !== "wait") &&
      isDeepStrictEqual(turn.previous, comparison);
    if (repeat && turn.skipped) {
      this.turn = null;
      clearTimeout(this.timer);
      this.done("Paused a repeated action. Ask to continue.");
      this.renewIfIdle();
      return;
    }
    turn.corrected = !!wrong;
    if (!wrong) {
      turn.previous = comparison;
      turn.skipped = repeat;
    }
    turn.pending = ids;
    turn.toolTurn = this.direct;
    turn.rounds += calls.length;
    for (const id of ids) this.seen.add(id);
    const results = [];
    try {
      // Live audio has no initial text turn. Keep the first lookup local.
      if (!turn.observed && this.observe) {
        const frame = turn.requestFrame ?? this.screen.previous;
        turn.requestFrame = null;
        await this.observe(frame, false);
        if (this.turn !== turn) return;
        turn.invoke = this.bind?.(frame);
        turn.observed = true;
      }
      for (const [i, steps] of batches.entries()) {
        const later = !repeat && !single && this.bind && i > 0;
        const skip = wrong || repeat || later || (i > 0 && single);
        let input = steps;
        if (!skip && turn.target && turn.reading) {
          const point = await turn.reading;
          if (this.turn !== turn) return;
          if (point)
            input = validate([
              { action: "label", text: turn.target, ...point },
            ]);
        }
        const already = turn.partly
          ? "The first part of this already ran, so nothing was sent now. Send only the rest."
          : "This action already ran. The duplicate was skipped. Stop and wait for a new request.";
        const output = wrong
          ? planAgain(wrong)
          : later
            ? oneAtATime
            : skip
              ? already
              : await (this.bind ? turn.invoke(input) : this.act(input));
        if (this.turn !== turn) return;
        if (!wrong && turn.invoke?.unsent?.()) {
          // Nothing ran, so it isn't done, and the same call isn't a repeat.
          if (single) throw Error("Paused · The target changed. Ask again.");
          turn.previous = null;
        } else if (!skip && input.some((s) => !looks.includes(s.action)))
          turn.acted = true;
        results.push({
          id: calls[i].id,
          name: "desktop",
          response: { output: output || "Executed" },
        });
      }
      // It can send the same again because it heard that the rest is missing.
      if (!wrong && !repeat)
        turn.partly = results.some(({ response }) =>
          /\bnot sent\b/i.test(response.output),
        );
      // The app already knows when an exact one-step request is complete.
      // Acknowledge it without asking the model to act or narrate again.
      if (single) {
        for (const message of this.wire.results(results, null, true))
          this.send(message);
        this.turn = null;
        this.cut = false;
        turn.controller.abort();
        clearTimeout(this.timer);
        this.done(turn.target ? "Marked · " + turn.target : "Done");
        this.renewIfIdle();
        return;
      }
      this.arm();
      const view = await this.look(turn);
      if (!view) return;
      if (view.hint) results.at(-1).response.output += "\n" + view.hint;
      turn.pending = null;
      this.deadline(turn);
      turn.answered = false;
      turn.again = 0;
      turn.asked = nextStep;
      // The answer that asked for these steps may still be going on.
      turn.handed = turn.toolTurn;
      for (const message of this.wire.results(results, view.data))
        this.send(message);
    } catch (e) {
      if (this.turn === turn) throw e;
    }
  }
  barge() {
    if (!this.turn) return;
    this.turn.controller.abort();
    this.turn = null;
    this.cut = true;
    clearTimeout(this.timer);
    this.cancel();
    this.done("Listening…");
  }
  interrupt() {
    this.turn?.controller.abort();
    this.cancel();
    if (this.turn || this.speaking) {
      const { handle = null, cut = false } = this.past() ?? {};
      Object.assign(this, { handle, cut });
      this.turn = null;
      this.speaking = false;
      this.disconnect();
      if (this.streaming) this.connect().catch((e) => this.fail(e.message));
    }
  }
  disconnect({ keepDeadline = false } = {}) {
    clearTimeout(this.timeout);
    if (!keepDeadline) clearTimeout(this.timer);
    this.screen?.close();
    this.screen = null;
    this.ready = false;
    this.connection = null;
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.finishConnect?.();
    this.finishConnect = null;
  }
  // Google keeps the conversation for a while. This only says where to go on,
  // and whether its last request never got an answer.
  past() {
    const handle = (!this.turn && this.handle) || this.before;
    return handle ? { handle, cut: !!(this.turn || this.cut) } : null;
  }
  close() {
    this.turn?.controller.abort();
    this.before = (!this.turn && this.handle) || this.before;
    this.cut ||= !!this.turn;
    this.closed = true;
    this.turn = null;
    this.disconnect();
    this.handle = null;
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}
module.exports = { Gemini };
