const { whisperLanguage } = require("./languages");
const { cleanTranscript } = require("./commands");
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
let packaged = null;
function usePackagedWhisper(server) {
  packaged = server;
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
// Keep the whole clip plus at least 512 positions of padding on slower
// machines. Only shorten the bundled server's window for our mono PCM16.
function speechWindow(audio) {
  if (!ourSound(audio)) return;
  // One position per 20 ms at 16 kHz.
  const positions = Math.max(1024, Math.ceil((audio.length - 44) / 640) + 512);
  if (positions < fullWindow) return positions;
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
async function transcribe(wav, request, signal, language, tr) {
  const token = whisperLanguage(language);
  if (!token)
    throw Error(
      "Whisper has no speech model for this language. Type a command or choose another connection.",
    );
  // Start the server before the time limit for this clip begins.
  const server = packaged;
  const url = server
    ? await ready("whisper", request, signal)
    : endpoint("whisper");
  const audio = Buffer.from(wav.split(",")[1], "base64");
  const limit = whisperTimeout * parts(audio);
  const window = server?.inferenceMs >= 300 && speechWindow(audio);
  async function read(spoken, report, hint = hintFor(spoken, language)) {
    const form = new FormData();
    form.append(
      "file",
      new Blob([audio], { type: "audio/wav" }),
      "command.wav",
    );
    if (window) form.append("audio_ctx", window);
    form.append("response_format", report ? "verbose_json" : "json");
    form.append("temperature", "0");
    form.append("language", spoken);
    form.append("translate", "false");
    if (hint) form.append("prompt", hint);
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(limit)]);
    // Our own server got sound that it can read, so it is what's broken.
    const failed = (text) => {
      server?.restart(url);
      return Error(server ? "Voice stopped unexpectedly. Try again." : text);
    };
    const timeout = (error) => {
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
      if (error.message === "fetch failed")
        throw Error(
          !server
            ? "Local Whisper disconnected. Restart whisper-server and try again."
            : server.crowded
              ? memoryFull
              : "Voice stopped unexpectedly. Try again.",
        );
      throw timeout(error);
    });
    if (requestSignal.aborted) throw timeout(requestSignal.reason);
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
    // A longer request can come back in several lines.
    const line = data.text.replace(/\s+/g, " ");
    const trimmed = cleanTranscript(line, language);
    return {
      text: wordless(trimmed, hint) ? "" : trimmed,
      odds: data.language_probabilities,
    };
  }
  const started = performance.now();
  let text,
    heard = token;
  if (server && token === "auto") {
    // Whisper can write one language and say how likely each one is, for the
    // same work as finding the language first. Start with the one that was
    // spoken last, and read again only if it was another.
    const guess = server.spoken ?? own[0] ?? "en";
    const first = await read(guess, true);
    heard = likeliest(first.odds) ?? token;
    ({ text } = heard === guess ? first : await read(heard, false));
  } else ({ text } = await read(token, false));
  if (server) {
    // Estimate the cost of the next full window. Otherwise a 290 ms read
    // with less padding can queue a much slower preview ahead of the command.
    const elapsed = performance.now() - started;
    server.inferenceMs = window ? (elapsed * fullWindow) / window : elapsed;
  }
  // A sound without a voice may still be a whisper, so it has to be heard twice.
  const script = Object.hasOwn(misled, heard) && misled[heard];
  if (
    text &&
    script &&
    hintFor(heard, language) &&
    ourSound(audio) &&
    !voiced(audio.subarray(44)) &&
    !heardAgain(text, (await read(heard, false, null)).text, script)
  )
    text = "";
  if (server && text && token === "auto" && heard !== token)
    server.spoken = heard;
  return text;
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
  timeoutError,
};
