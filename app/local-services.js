const {
  afterName,
  almostName,
  maybeStop,
  spokenStop,
  whisperLanguage,
} = require("./languages");
const { cleanTranscript, local } = require("./commands");
const { numberCommand } = require("./controls/numbers");
const { translate, language: interfaceLanguage } = require("./i18n");
const { voiced } = require("./voiced");
// The only configurable part of a local endpoint is its TCP port. Never follow
// redirects, send API credentials or route local requests through a hosted fallback.
const ports = { studio: 8080, whisper: 8178, minicpm: 9060, ollama: 11434 };
function endpoint(name, env = process.env) {
  if (!Object.hasOwn(ports, name)) throw Error("Unknown local service.");
  const port =
    env["OPENSKY_" + name.toUpperCase() + "_PORT"] || String(ports[name]);
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw Error("Invalid local port for " + name + ".");
  return "http://127.0.0.1:" + port;
}
// The speech server packaged with Opensky. Without it, people run their own.
let packaged = null,
  // Whether somebody set up Opensky when their download had none.
  earlier = null;
function usePackagedWhisper(server, before) {
  packaged = server;
  earlier = before;
}
// Somebody who added their own then can have a better model in it, so it goes
// on for as long as it runs.
async function ownWhisper(request, signal) {
  if (!earlier?.()) return false;
  const limit = AbortSignal.any([
    AbortSignal.timeout(500),
    ...(signal ? [signal] : []),
  ]);
  const health = await get("whisper", "/health", request, limit).catch(
    () => null,
  );
  signal?.throwIfAborted();
  return health?.status === "ok";
}
function canPreviewSpeech(intervalMs) {
  // The packaged server transcribes silence at startup. Use its time until
  // a real clip gives us a better estimate. Keep neither clip.
  return (packaged?.inferenceMs ?? 0) < intervalMs;
}
class WhisperUnavailable extends Error {
  constructor(
    text = "The service at {url} did not report ready. Check the whisper-server port and model.",
  ) {
    super(translate("en", text, { url: endpoint("whisper") }));
    this.text = text;
  }
}
const probeTimeout = 3000;
async function get(service, path, request = fetch, signal, data) {
  const url = endpoint(service) + path;
  const res = await request(url, {
    ...(data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {}),
    redirect: "error",
    signal: AbortSignal.any([
      AbortSignal.timeout(probeTimeout),
      ...(signal ? [signal] : []),
    ]),
  });
  if (!res.ok) {
    if (service === "whisper") throw new WhisperUnavailable();
    throw Error(service + " returned " + res.status);
  }
  return res.json();
}
function localModel(model) {
  return (
    typeof model === "string" &&
    /^[\w][\w.:/-]{0,159}$/.test(model) &&
    !/(?:^|[-:/.])cloud(?:$|[:/.-])/i.test(model)
  );
}
function studioId(id) {
  return (
    typeof id === "string" &&
    /^[\p{L}\p{N}][\p{L}\p{N} ._+:()/-]{0,159}$/u.test(id)
  );
}
async function studioModel(request = fetch, signal) {
  const fail =
    "Load a vision model in MonstarX Studio and check its local API on " +
    endpoint("studio") +
    ".";
  const data = await get("studio", "/v1/models", request, signal).catch(() => {
    throw Error(fail);
  });
  const entry = Array.isArray(data?.data) ? data.data[0] : null;
  if (entry?.owned_by !== "monstarx-studio" || !studioId(entry.id))
    throw Error(fail);
  if (entry.capabilities?.vision === false)
    throw Error(
      "This Studio model can’t see the screen. For Qwen4, choose 10 GB Memory Saver or turn it off.",
    );
  return entry.id;
}
async function verifyOllama(model, request = fetch, signal) {
  if (!localModel(model))
    throw Error("Choose a locally installed Ollama model.");
  const info = await get("ollama", "/api/show", request, signal, {
    model,
  }).catch(() => {
    throw Error(
      "Start Ollama and install " + model + " before sending a screenshot.",
    );
  });
  if (info?.remote_host || info?.remote_model)
    throw Error("Ollama cloud models are disabled in local mode.");
  if (
    !Array.isArray(info?.capabilities) ||
    !info.capabilities.includes("vision")
  )
    throw Error("Choose an installed Ollama model with vision support.");
}
async function ready(name, request = fetch, signal) {
  if (name === "whisper" && packaged) {
    if (await ownWhisper(request, signal)) return;
    // Never look for another speech server when this installation is damaged.
    if (packaged.incomplete)
      throw new WhisperUnavailable(
        "Part of Opensky’s voice is missing. Install Opensky again to use it. You can still type.",
      );
    const url = await packaged.start().catch(() => {
      throw new WhisperUnavailable(
        "Voice couldn’t start. Try again, or reopen Opensky. You can still type.",
      );
    });
    signal?.throwIfAborted();
    return url;
  }
  const health = await get(name, "/health", request, signal).catch((error) => {
    if (name !== "whisper") return null;
    signal?.throwIfAborted();
    if (error instanceof WhisperUnavailable) throw error;
    if (error instanceof SyntaxError) throw new WhisperUnavailable();
    throw new WhisperUnavailable(
      error.name === "TimeoutError"
        ? "whisper-server at {url} timed out. Wait for the model to load, then refresh."
        : "Cannot reach whisper-server at {url}. Start it on this computer. You can still type.",
    );
  });
  if (name === "whisper") {
    if (health?.status !== "ok") throw new WhisperUnavailable();
    return;
  }
  if (
    health?.status !== "ok" ||
    (name === "minicpm" &&
      (health.engine !== "comni" || health.opensky_local !== true))
  ) {
    throw Error(
      "Start Studio’s loopback-only MiniCPM server on " +
        endpoint(name) +
        " first. See the local setup guide.",
    );
  }
}
// Only probe metadata when someone asks for a local recommendation. Listing
// tags alone cannot tell us whether a model is installed and vision-capable.
async function localSetup(request = fetch) {
  const [ollama, studio, speech] = await Promise.all([
    discover("ollama", request, false),
    discover("studio", request, false),
    whisperReady(request),
  ]);
  const preferred = ["qwen3-vl:2b-instruct", "qwen3-vl:4b-instruct"];
  const tags = [
    ...new Set([
      ...preferred.filter((id) => ollama.models.includes(id)),
      ...ollama.models,
    ]),
  ];
  // Keep the original concurrency and time budget across all batches.
  const deadline = AbortSignal.timeout(probeTimeout);
  const batchSize = 4;
  let model;
  for (let i = 0; i < tags.length && !deadline.aborted; i += batchSize) {
    const batch = tags.slice(i, i + batchSize);
    const checked = await Promise.allSettled(
      batch.map((id) => verifyOllama(id, request, deadline)),
    );
    model = batch.find((_, i) => checked[i].status === "fulfilled");
    if (model) break;
  }
  return {
    speech,
    ollama: model || "",
    studio: studio.models[0] || "",
  };
}
function whisperReady(request) {
  return ready("whisper", request).then(
    () => true,
    () => false,
  );
}
async function discover(provider, request = fetch, checkSpeech = true) {
  if (!["ollama", "studio", "minicpm"].includes(provider))
    throw Error("Unknown local provider.");
  const speech = provider !== "minicpm" && checkSpeech && whisperReady(request);
  const result = { models: [], error: "" };
  try {
    if (provider === "studio") result.models = [await studioModel(request)];
    else if (provider === "ollama") {
      const list = await get("ollama", "/api/tags", request);
      const models = Array.isArray(list?.models) ? list.models : [];
      result.models = models
        .filter(
          (m) =>
            m &&
            typeof m === "object" &&
            localModel(m.name) &&
            !m.remote_host &&
            !m.remote_model,
        )
        .map((m) => m.name);
      if (!result.models.length)
        result.error = "Install a local vision model in Ollama.";
    } else await ready("minicpm", request);
  } catch (e) {
    result.error =
      provider === "ollama"
        ? "Start Ollama to list installed models."
        : e.message;
  }
  return {
    ...result,
    speech: provider === "minicpm" ? !result.error : await speech,
  };
}
// Short utterances in these scripts are prone to homophones and romanization.
// Use nouns only. An echoed hint must never be an executable command. Words of
// one language pull a clip towards it, so they only go with that language.
const vocabulary = {
  en: "Chrome, Gmail, Google Docs, Excel, Slack, YouTube, Spotify, browser, tab, window, folder, desktop, spreadsheet, document, calendar, settings, button, workflow.",
  ar: "الحاسوب، الآلة الحاسبة، المتصفح، البريد، الإعدادات، التقويم.",
  fr: "navigateur, onglet, fenêtre, dossier, bureau, paramètres, bouton.",
  hi: "डेस्कटॉप, कैलकुलेटर, ब्राउज़र, ईमेल, सेटिंग्स, कैलेंडर।",
  ja: "デスクトップ、電卓、ブラウザ、メール、設定、カレンダー。",
  ko: "데스크톱, 계산기, 브라우저, 메일, 설정, 달력.",
  "zh-Hans":
    "浏览器、标签页、窗口、文件夹、桌面、设置、按钮、邮件、消息、会议、计算器、日历、视频、网页、链接、图标、键盘、鼠标、应用。",
  "zh-Hant": "瀏覽器、分頁、視窗、資料夾、桌面、設定、按鈕。",
};
// Small tends to put quotation marks around dictated text after a
// punctuated prompt. A plain list keeps those marks out of the hint.
// For a single word a shorter list is less likely to take over.
const names = [
  ...["Chrome", "Gmail", "Google Docs", "Excel", "Slack", "GitHub", "Figma"],
  ...["Notion", "YouTube", "Spotify", "Opensky", "browser", "tab", "window"],
  ...["folder", "desktop", "spreadsheet", "document", "calendar", "settings"],
  ...["button", "workflow", "Command", "Shift", "Option", "Control"],
  ...["keyboard shortcuts", "selected text", "address bar", "clipboard"],
];
const smallEnglish = names.join(" ");
// After the plain list, Small carries on with words of its own when it hears
// a hum, a knock or an alert sound: “click”, “button”, “click on the icon to
// select the page”. After the same names with commas and a full stop it
// writes what it hears. This one is for a second look at a clip in doubt.
const punctuated = names.join(", ") + ".";
const shortEnglish =
  "Chrome, browser, tab, window, keyboard, mouse, button, workflow.";
// Whisper has one Chinese for both kinds of characters. Without words in
// simplified ones, it writes almost everything in traditional ones.
let chinese;
const hintFor = (token, language) =>
  token === "zh"
    ? (vocabulary[language] ?? vocabulary[chinese])
    : vocabulary[token];
// In these, the hint words can turn a cough into words, most often in Japanese.
// Each with the script it's written in.
const misled = {
  ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
  ko: /\p{Script=Hangul}/u,
  zh: /\p{Script=Han}/u,
  hi: /\p{Script=Devanagari}/u,
  ar: /\p{Script=Arabic}/u,
};
// In noise, Whisper describes sounds, repeats the hint words with one missing
// or thanks people for watching.
const listed = (text) =>
  text
    .replace(/[「」.。।]/gu, "")
    .split(/[,、，،]/u)
    .map((item) => item.trim());
const noise =
  /^(?:\[.*\]|\(.*\)|\*.*\*|♪.*|字幕\S*[:：].*|you|thank you|thanks for watching)$/i;
function wordless(text, hint) {
  if (noise.test(text)) return true;
  const items = listed(text);
  const words = hint ? listed(hint) : [];
  return items.length > 2 && items.every((item) => words.includes(item));
}
// Whether a second reading, without the hint words, heard the same. A whisper
// is spelled differently each time, but a noise shares next to nothing, or has
// no words at all then. Whispered Hindi can come back in Urdu's letters.
function heardAgain(text, again, script) {
  if (!again || !script.test(again)) return Boolean(again);
  const letters = (text) => text.toLowerCase().match(/[\p{L}\p{N}]/gu) ?? [];
  const rest = letters(again);
  const most = Math.max(letters(text).length, rest.length);
  let same = 0;
  for (const letter of letters(text)) {
    const at = rest.indexOf(letter);
    if (at < 0) continue;
    rest.splice(at, 1);
    same++;
  }
  return same > most * 0.2;
}
// A request that hit its own deadline, not a turn the person cancelled.
// The message reports the limit, so it can't drift from the timer.
function timeoutError(error, signal, ms, text, tr) {
  if (error?.name !== "TimeoutError" || signal?.aborted) return error;
  const values = { seconds: ms / 1000 };
  return Error(tr ? tr(text, values) : translate("en", text, values), {
    cause: error,
  });
}
const memoryFull =
  "Your computer’s memory is full. Close some apps or browser tabs, then try again.";
// Whisper reads speech in parts of 30 seconds. Each part gets this long.
const whisperTimeout = 30000;
const parts = (audio) =>
  audio.length > 44
    ? Math.ceil((audio.length - 44) / (audio.readUInt32LE(28) * 30)) || 1
    : 1;
const fullWindow = 1500; // 30 seconds at 20 ms per position.
// Mono PCM16 at 16 kHz, as our own microphone code sends it.
const ourSound = (audio) =>
  audio.length > 44 &&
  audio.toString("latin1", 0, 4) === "RIFF" &&
  audio.toString("latin1", 8, 16) === "WAVEfmt " &&
  audio.readUInt32LE(16) === 16 &&
  audio.readUInt16LE(20) === 1 &&
  audio.readUInt16LE(22) === 1 &&
  audio.readUInt32LE(24) === 16000 &&
  audio.readUInt16LE(34) === 16 &&
  audio.toString("latin1", 36, 40) === "data" &&
  audio.readUInt32LE(40) === audio.length - 44;
// Whisper normally encodes up to 30 seconds, even for a short command.
// Only shorten the bundled server's window for our mono PCM16.
function speechPositions(audio) {
  if (!ourSound(audio)) return;
  // One position per 20 ms at 16 kHz.
  return Math.ceil((audio.length - 44) / 640);
}
// Small can invent instructions from uncorrelated noise, including short
// bursts between silences. In speech, neighboring samples usually move
// together. Keep the entire clip if even one 40 ms window has appreciable
// lag-one correlation. Normalizing by energy also keeps quiet words.
function onlyHiss(audio) {
  const bytes = 2 * 640;
  if (audio.length < 44 + bytes || audio.length % 2) return false;
  for (let start = 44; start < audio.length; start += bytes) {
    const end = Math.min(start + bytes, audio.length);
    let energy = 0,
      product = 0,
      previous = 0;
    for (let i = end - bytes; i < end; i += 2) {
      const sample = audio.readInt16LE(i);
      energy += sample * sample;
      product += previous * sample;
      previous = sample;
    }
    if (Math.abs(product) > 0.3 * energy) return false;
  }
  return true;
}
// The short window of Small: 10.24 seconds.
const shortWindow = 512;
function speechWindow(server, frames) {
  if (!frames) return;
  // Small fits short commands in 10.24 s with at least half the window
  // left for padding. Very short words like Stop need more context.
  if (server.smallModel && frames >= 40 && frames <= 256) return shortWindow;
  if (!(server.inferenceMs >= 300)) return;
  const positions = Math.max(1024, frames + 512);
  if (positions < fullWindow) return positions;
}
// A longer request can come back in several lines.
const plain = (text) => text.replace(/\s+/g, " ").trim();
// Whisper's "words" can be pieces of words. Check the entire transcript
// before using the scores. Punctuation alone often has a very low score.
function doubtfulTyping({ text, segments }) {
  if (!Array.isArray(segments)) return false;
  const tokens = segments.flatMap((part) => part?.words);
  if (
    tokens.some(
      (t) =>
        typeof t?.word !== "string" ||
        !Number.isFinite(t.probability) ||
        t.probability < 0 ||
        t.probability > 1,
    ) ||
    plain(tokens.map((t) => t.word).join("")) !== plain(text)
  )
    return false;
  const words = tokens.filter((t) => /[\p{L}\p{N}]/u.test(t.word));
  if (words.length < 2 || !/^type$/i.test(words[0].word.trim())) return false;
  // These are triggers to check again, not estimates of action accuracy.
  return words.some((t, i) => t.probability < (i ? 0.3 : 0.1));
}
// How sure Small was of what it wrote: the mean log probability of its
// pieces. It says which of two readings of one clip to keep, and nothing
// about whether a name or a number is right.
function sureness({ segments }) {
  if (!Array.isArray(segments)) return;
  const tokens = segments.flatMap((part) => part?.words);
  if (
    !tokens.length ||
    tokens.some((t) => !(t?.probability >= 0 && t.probability <= 1))
  )
    return;
  let sum = 0;
  for (const { probability } of tokens)
    sum += Math.log(Math.max(probability, 1e-4));
  return sum / tokens.length;
}
// The languages this computer is set to, as Whisper names them.
let own = [];
function expectLanguages(tags) {
  const known = tags.map((tag) => whisperLanguage(tag.split("-")[0]));
  own = [...new Set(known)].filter((token) => token && token !== "auto");
  const tag = tags.find((tag) => /^zh\b/i.test(tag));
  chinese = tag && interfaceLanguage(tag);
}
// The small model easily takes a short request for another language: it hears
// Polish in "Abre Chrome", and Hindi in English with an Indian accent. So this
// computer's own languages count for ten times as much, and English for three
// times, since most apps have English names. On an English computer it doesn't
// get more than that, or it would drown out short requests in other languages.
function likeliest(odds) {
  const weight = (token) => (token === "en" ? 3 : own.includes(token) ? 10 : 1);
  let best = null,
    most = 0;
  for (const [token, odd] of Object.entries(odds ?? {}))
    if (odd * weight(token) > most) {
      best = token;
      most = odd * weight(token);
    }
  return best;
}
// Words that Opensky carries out by itself: Stop, a built-in command or a
// numbered button. They need no second reading.
function builtIn(text, language) {
  return (
    spokenStop(text) ||
    !!local(text, language) ||
    numberCommand(text, false, language) !== undefined
  );
}
// The short window answers a command sooner, and loses about one word in a
// hundred. A full window that fits before a preview is worth a second reading.
// It gets that long and no longer: one clip in two hundred sends Small into
// seconds of guessing, and the words it has are worth more than the wait.
const secondReading = 300;
// With this share of the vote, English words stay English. An accent or a
// noise is enough for Small to name another language.
const englishShare = 0.2;
// Whisper says how likely it is that nobody spoke. For English speech read
// after the plain list that is under this in 98 of 100 requests. For every
// sound that became words it was above. From here on the clip is read once
// more, after the punctuated list, and has to be speech there too.
const noSpeech = 0.05;
// Base writes a label for one request in ten that is spoken in another
// language, so a label alone says little. From this probability that nobody
// spoke it was a sound: of 1,032 such requests none came that high without
// being Stop, and 14 of 18 sounds that became words did.
const surelySilent = 0.9;
async function transcribe(wav, request, signal, language, tr, clip) {
  const token = whisperLanguage(language);
  if (!token)
    throw Error(
      "Whisper has no speech model for this language. Type a command or choose another connection.",
    );
  // Start the server before the time limit for this clip begins.
  let server = packaged;
  let url = server && (await ready("whisper", request, signal));
  if (!url) {
    server = null;
    url = endpoint("whisper");
  }
  const audio = Buffer.from(wav.split(",")[1], "base64");
  const limit = whisperTimeout * parts(audio);
  const frames = server && speechPositions(audio);
  if (frames && server.smallModel && onlyHiss(audio)) return "";
  let window = speechWindow(server, frames);
  const short = window === shortWindow;
  // `report` asks how likely each language is. `whole` reads with the full
  // window, whatever this clip started with. `source` marks a reading that the
  // request can come from, and `like` repeats one in its own window after the
  // punctuated list. `bare` reads without any list.
  async function read(spoken, { report, whole, source, like, bare } = {}) {
    const size = like ? like.size : whole ? undefined : window;
    const form = new FormData();
    form.append(
      "file",
      new Blob([audio], { type: "audio/wav" }),
      "command.wav",
    );
    if (size) form.append("audio_ctx", size);
    // In the short window, aligning one second or less of English can
    // send Small into repeated timestamp guesses. Keep normal decoding
    // for the longer window used by very short words such as “Stop”.
    const untimed = like
      ? like.untimed
      : server?.smallModel &&
        spoken === "en" &&
        frames >= 40 &&
        frames <= 50 &&
        !whole;
    if (untimed) form.append("no_timestamps", "true");
    // English in the short window or the full one comes with its scores.
    const scores = !like && spoken === "en" && (whole || size === shortWindow);
    const hint = like
      ? punctuated
      : bare
        ? null
        : (clip?.hint ??
          (server?.smallModel && spoken === "en"
            ? frames < 40
              ? shortEnglish
              : smallEnglish
            : hintFor(spoken, language)));
    // Words read after the plain list come with Small's probability that
    // nobody spoke.
    const figure = !!source && hint === smallEnglish;
    const detailed = report || scores || figure;
    form.append("response_format", detailed ? "verbose_json" : "json");
    if (detailed && !report) {
      form.append("no_language_probabilities", "true");
      form.append("token_timestamps", "false");
    }
    form.append("temperature", "0");
    form.append("language", spoken);
    form.append("translate", "false");
    // Whisper can drop a clip as silence on its probability that nobody
    // spoke. As published, the library takes that figure from the request
    // before this one, and a request after a noisy clip vanished. Our build
    // takes it from this clip. Above 1 Whisper's own check is off: what the
    // figure means is decided below, with a second look.
    if (server) form.append("no_speech_thold", "2");
    if (hint) form.append("prompt", hint);
    // The server stops working on a clip when its request is cancelled.
    const patience = whole ? AbortSignal.timeout(secondReading) : signal;
    const requestSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(limit),
      patience,
    ]);
    // Our own server got sound that it can read, so it is what's broken.
    const failed = (text) => {
      server?.restart(url);
      return Error(server ? "Voice stopped unexpectedly. Try again." : text);
    };
    const timeout = (error) => {
      // Its own limit says nothing about how fast this computer reads a clip.
      if (whole) return error;
      if (server && !signal.aborted && error?.name === "TimeoutError") {
        // On a slow computer, or while memory is full, a clip can take too long
        // once. The next one gets a shorter window. One that was quick before,
        // or takes too long again, is stuck.
        const { crowded, inferenceMs } = server;
        const slow = crowded || inferenceMs >= limit / 4;
        if (!slow || inferenceMs >= limit) return failed();
        server.inferenceMs = limit;
        // Starting it again would take even longer.
        if (crowded) return Error(memoryFull);
      }
      return timeoutError(
        error,
        signal,
        limit,
        "Local Whisper took more than {seconds} seconds. Try a shorter command or a smaller Whisper model.",
        tr,
      );
    };
    const res = await request(url + "/inference", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: requestSignal,
    }).catch((error) => {
      if (error.message !== "fetch failed") throw timeout(error);
      if (requestSignal.aborted) throw timeout(requestSignal.reason);
      // While memory is full, it may only need a moment. The second time in a
      // row it takes no connections any more, and a new one has to.
      if (server?.crowded && server.lost !== url) {
        server.lost = url;
        throw Error(memoryFull);
      }
      // Our own program can still be running when nobody answers there.
      throw failed(
        "Local Whisper disconnected. Restart whisper-server and try again.",
      );
    });
    if (requestSignal.aborted) throw timeout(requestSignal.reason);
    if (server) server.lost = null;
    if (!res.ok)
      throw failed("Local speech recognition failed. Check whisper-server.");
    const data = await res.json().catch((error) => {
      if (requestSignal.aborted || error?.name === "TimeoutError")
        throw timeout(requestSignal.reason ?? error);
      throw failed("Local speech recognition failed. Check whisper-server.");
    });
    if (requestSignal.aborted) throw timeout(requestSignal.reason);
    if (typeof data?.text !== "string")
      throw failed("Missing local transcript.");
    const trimmed = cleanTranscript(plain(data.text), language);
    // The plain list has no commas, so its echo is a single item.
    const empty =
      (hint && hint.replace(/[.。]+$/u, "") === trimmed) ||
      wordless(trimmed, hint);
    // A long clip has a figure for every half minute. Speech in one is enough.
    const silent = Array.isArray(data.segments)
      ? data.segments
          .map((part) => part?.no_speech_prob)
          .filter((odd) => typeof odd === "number" && odd >= 0 && odd <= 1)
      : [];
    const silence = silent.length ? Math.min(...silent) : undefined;
    return {
      text: empty ? "" : trimmed,
      odds: data.language_probabilities,
      check:
        scores && !empty && /^type /i.test(trimmed) && doubtfulTyping(data),
      sure: scores ? sureness(data) : undefined,
      // How likely Whisper found it that nobody spoke, if it said so, and
      // the same for words that Small read after the plain list.
      silence,
      doubt: figure ? silence : undefined,
      // What it takes to ask for the same reading again.
      size,
      untimed,
    };
  }
  const started = performance.now();
  // Whether the words of an English reading are only what the plain list put
  // there: in doubt, and gone after the punctuated list. Asked once for a
  // reading, and never for Stop.
  let checked = 0;
  const invented = (reading) =>
    (reading.invented ??= (async () => {
      if (!(reading.doubt >= noSpeech) || spokenStop(reading.text))
        return false;
      // A preview has no time for the check, and never shows words in doubt.
      if (clip?.preview) return true;
      const before = performance.now();
      try {
        return !(await read("en", { like: reading })).text;
      } finally {
        checked += performance.now() - before;
      }
    })());
  const automatic = server && token === "auto";
  // Whisper can write one language and say how likely each one is, for the
  // same work as finding the language first. Start with the one spoken last.
  const guess = automatic ? (server.spoken ?? own[0] ?? "en") : token;
  const first = await read(guess, { report: automatic, source: true });
  // The reading that the words come from.
  let heard = first;
  let spoken = guess;
  // Nobody waits for the words shown while somebody speaks, and an answer to
  // “Allow?” has rules and a hint of its own. Everything else can be read once
  // more, on a computer that is fast enough for it.
  const patient =
    short &&
    !clip?.preview &&
    !clip?.useFirstReading &&
    !clip?.hint &&
    ((performance.now() - started) * fullWindow) / shortWindow < secondReading;
  // The same clip in English with the full window, once at most, and how
  // long that took. Without an answer in time, or with a failure, the words
  // stay as they were first heard. Stopping the request still ends it.
  let again;
  let extra;
  const whole = async (report) => {
    const before = performance.now();
    try {
      again = await read("en", { report, whole: true });
    } catch (error) {
      if (signal.aborted) throw error;
    } finally {
      extra = performance.now() - before;
    }
  };
  if (automatic) {
    spoken = likeliest(first.odds);
    if (spoken !== guess) {
      // A spoken refusal doesn't wait for a second reading.
      if (clip?.useFirstReading?.(first.text)) spoken = guess;
      else {
        // The short English window costs words on a clear switch, including
        // Korean Stop. Restore normal padding only for that second reading.
        if (short && guess === "en" && first.odds?.[spoken] > 0.5)
          window = undefined;
        heard = await read(spoken ?? "auto", { source: true });
        // A knock or an alert sound has no language. Whisper names one all
        // the same, often Korean, and has words in it. For Small, somebody
        // who speaks another language has English words of some kind: of 950
        // such requests, two had none. So without English words, or with
        // words that only the plain list put there, nothing was said. Base
        // has to be nearly sure of silence as well. Stop in any language is
        // never held back.
        if (
          guess === "en" &&
          heard.text &&
          !clip?.useFirstReading &&
          !spokenStop(heard.text) &&
          (first.text
            ? await invented(first)
            : server.smallModel || first.silence >= surelySilent)
        )
          heard = { text: "" };
        // In the short window Small takes one English request in forty for
        // Malay, Hindi or another language, mostly with an accent or a noise.
        // A command or Stop in that language is taken at once, and so is a
        // language of this computer. Otherwise English keeps its words with a
        // fifth of the vote, or when the full window hears English.
        else if (
          short &&
          guess === "en" &&
          spoken &&
          first.text &&
          !own.includes(spoken) &&
          !clip?.useFirstReading &&
          !builtIn(heard.text, language)
        ) {
          let english = first.odds?.en >= englishShare;
          if (!english && patient) {
            await whole(true);
            english = !!again && likeliest(again.odds) === "en";
          }
          if (english) {
            spoken = "en";
            heard = first;
          }
        }
      }
    }
  }
  let { text } = heard;
  // Words that only the plain list put there aren't a request. An answer to
  // “Allow?” keeps its own rules.
  if (text && !clip?.useFirstReading && (await invented(heard))) text = "";
  const step = server?.smallModel && spoken === "en" && local(text, language);
  if (step?.action === "type") {
    // English can lead with a minority of the language probability.
    // Small has mistaken other languages for "type" plus arbitrary words.
    let uncertain = automatic && first.odds?.en < 0.5;
    if (!uncertain && first.check) {
      // A preview has no time for the check, and never shows words in doubt.
      // If the check itself fails, the clip stays in doubt: another attempt
      // could hear a different instruction.
      uncertain = true;
      if (clip) clip.uncertain = true;
      if (!clip?.preview) {
        // Check only the first English reading. Never substitute the other
        // reading or let it turn a typing request into a different action.
        window = undefined;
        const other = local((await read("en")).text, language);
        uncertain = other?.action !== "type" || other.text !== step.text;
        if (clip) delete clip.uncertain;
      }
    }
    if (uncertain) {
      if (clip) clip.uncertain = true;
      text = "";
    }
  } else if (patient && spoken === "en" && text && !builtIn(text, language)) {
    // These words go to the AI after the longer pause for thinking, so the
    // full window costs no time. A command that only the full window hears
    // is taken. Other words are, if Small was surer of them: either reading
    // can be the better one. It never types, and never takes the words away.
    if (extra === undefined) await whole(false);
    const other = again && local(again.text, language)?.action;
    if (
      again?.text &&
      other !== "type" &&
      other !== "label" &&
      (builtIn(again.text, language) || again.sure > heard.sure)
    )
      text = again.text;
  }
  // “Fill that in stop” or “Go to the bus stop”? The punctuated list brings back
  // the comma of somebody who takes a request back. Only that can change.
  const final = !clip?.preview && !clip?.hint && !clip?.useFirstReading;
  if (server?.smallModel && spoken === "en" && final && maybeStop(text)) {
    const before = performance.now();
    const other = await read("en", { like: heard }).catch(() => {
      signal.throwIfAborted();
    });
    if (other && spokenStop(other.text)) text = other.text;
    checked += performance.now() - before;
  }
  // A sound without a voice may still be a whisper, so it has to be heard twice.
  // The number of a question is proof enough.
  const script = Object.hasOwn(misled, spoken) && misled[spoken];
  if (
    text &&
    script &&
    !clip?.hint &&
    hintFor(spoken, language) &&
    ourSound(audio) &&
    !voiced(audio.subarray(44))
  ) {
    const before = performance.now();
    try {
      if (!heardAgain(text, (await read(spoken, { bare: true })).text, script))
        text = "";
    } finally {
      checked += performance.now() - before;
    }
  }
  if (automatic && text && spoken) {
    // A preview or an early guess may be discarded when speech continues.
    const remember = () => (server.spoken = spoken);
    if (clip) clip.rememberLanguage = remember;
    else remember();
  }
  if (server) {
    // Estimate the cost of the next full window. Otherwise a 290 ms read
    // with less padding can queue a much slower preview ahead of the command.
    // The second reading is left out: it had the full window already. So is
    // the reading after the punctuated list, which few clips need.
    const elapsed = performance.now() - started - (extra ?? 0) - checked;
    server.inferenceMs = window ? (elapsed * fullWindow) / window : elapsed;
  }
  if (clip && (extra !== undefined || checked))
    clip.extraMs = (extra ?? 0) + checked;
  return text;
}
// Reads the first two seconds of what somebody says, only to find out if it's
// “Hey Opensky”. Returns the words after it, or undefined for anything else.
// The text goes nowhere. Without a list of names Whisper writes what it hears.
// With “Hey Opensky” in mind it understands the phrase in a noisy room, but also
// hears it in “Hey, open Skype”, so that only settles what was close already.
async function heardName(wav, request, signal) {
  if (!packaged) return;
  const audio = Buffer.from(wav.split(",")[1], "base64");
  if (onlyHiss(audio)) return;
  // Never a server that people run themselves. It could keep what's said in the
  // room.
  const url = await packaged.start();
  signal.throwIfAborted();
  async function read(prompt) {
    const form = new FormData();
    form.append("file", new Blob([audio], { type: "audio/wav" }), "name.wav");
    const fields = {
      // Room for five seconds. One guess, whatever it says.
      audio_ctx: 256,
      temperature: "0",
      temperature_inc: "0",
      language: "en",
      translate: "false",
      no_timestamps: "true",
      no_speech_thold: "2",
      response_format: "json",
      ...(prompt && { prompt }),
    };
    for (const [name, value] of Object.entries(fields))
      form.append(name, value);
    const res = await request(url + "/inference", {
      method: "POST",
      body: form,
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    // Whoever said it will say it again.
    const text = res.ok && (await res.json())?.text;
    return typeof text === "string" ? plain(text) : "";
  }
  const text = await read();
  const words = afterName(text);
  if (words !== undefined || !almostName(text)) return words;
  return afterName(await read("Hey Opensky."));
}
module.exports = {
  WhisperUnavailable,
  usePackagedWhisper,
  expectLanguages,
  canPreviewSpeech,
  studioId,
  endpoint,
  localModel,
  ready,
  whisperReady,
  discover,
  localSetup,
  studioModel,
  verifyOllama,
  transcribe,
  heardName,
  timeoutError,
};
