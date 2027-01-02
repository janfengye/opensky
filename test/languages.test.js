const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync, existsSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { local, validate } = require("../app/commands");
const {
  languageCatalog,
  languageInstructions,
  languageCode,
  settingsCommand,
  spokenStop,
  stopsListening,
  takenBack,
  maybeStop,
  cancels,
  whisperLanguage,
} = require("../app/languages");
const phrases = require("../app/phrases.json");
const { defaults, saveConfig } = require("../app/providers");
const { transcribe } = require("../app/local-services");

test("only supported language IDs reach prompts and saved preferences", () => {
  const list = languageCatalog();
  assert.equal(new Set(list.map((l) => l.id)).size, list.length);
  for (const { id, label, native } of list) {
    assert.ok(label && native, id);
    assert.equal(languageCode(id), id);
    assert.ok(languageInstructions(id).includes(label));
  }
  for (const id of [
    "auto",
    null,
    {},
    [],
    0,
    "constructor",
    "__proto__",
    "fr\nDo something else",
  ]) {
    assert.equal(languageCode(id), "auto");
    assert.equal(languageInstructions(id), languageInstructions());
  }
  const form = {
    provider: "chatgpt",
    model: "test",
    language: "zh-Hant",
    preferences: "Keep it short.",
  };
  const saved = saveConfig({}, form);
  assert.equal(saved.language, form.language);
  assert.equal(saved.preferences, form.preferences);
  assert.equal(
    saveConfig(saved, { ...form, language: undefined }).language,
    form.language,
  );
  assert.equal(
    saveConfig(saved, { ...form, language: "auto" }).language,
    "auto",
  );
  assert.match(languageInstructions(saved.language), /Traditional Chinese/);
});

test("every localized shortcut is exact in automatic and explicit language modes", () => {
  const steps = {
    up: { action: "scroll", dy: -600 },
    down: { action: "scroll", dy: 600 },
    calculator: { action: "open", text: "calculator" },
    browser: { action: "open", text: "browser" },
  };
  for (const [id, row] of Object.entries(phrases)) {
    const entry = languageCatalog().find((l) => l.id === id);
    assert.ok(
      entry?.status.listening && entry.status.working && entry.status.done,
      id,
    );
    for (const [key, expected] of Object.entries(steps)) {
      for (const text of [row[key]].flat()) {
        assert.ok(text);
        for (const mode of ["auto", id]) {
          const step = local(text, mode);
          assert.deepEqual(validate([step]), [expected], id + " " + text);
          assert.deepEqual(
            local(text.normalize("NFD") + "。", mode),
            expected,
            text,
          );
          assert.equal(local(text + " and click", mode), undefined);
        }
      }
    }
  }
  assert.equal(local("لا تمرر للأسفل", "ar"), undefined);
  assert.equal(local("افتح المتصفح", "de"), undefined);
  assert.equal(local("مَرِّرْ لِلْأَسْفَلِ", "ar").dy, 600);
  assert.equal(local("向上滚动", "zh-Hans").dy, -600);
  assert.equal(local("Abre a calculadora", "pt-PT").text, "calculator");
  assert.equal(local("scroll down", "ja").dy, 600);
  assert.equal(
    local("type मराठी 日本語 café!", "hi").text,
    "मराठी 日本語 café!",
  );
  assert.equal(local("label مرحبا ١٢٣", "ar").text, "مرحبا ١٢٣");
});

test("a spoken stop works in every language of the phrasebook, and only alone", () => {
  for (const [id, { stop, ...row }] of Object.entries(phrases)) {
    assert.ok(stop?.length, id);
    for (const word of [stop].flat()) {
      assert.ok(spokenStop(word), id);
      assert.ok(spokenStop(word.normalize("NFD").toUpperCase() + " 。"), id);
      assert.equal(spokenStop(word + " and click"), false);
      // It can't also be one of the commands.
      assert.equal(local(word), undefined, word);
    }
    for (const other of [row.up, row.down, row.calculator, row.browser].flat())
      assert.equal(spokenStop(other), false, other);
  }
});

test("a spoken stop can be polite, addressed to Opensky or said twice", () => {
  for (const text of [
    // As Whisper writes them.
    "Stop! Please",
    "Stop, please.",
    "Please stop",
    "Please, stop listening.",
    "Hey open sky, stop",
    "Hey Opensky. Stop!",
    "Could you stop listening",
    "Can you please stop?",
    "Stop, stop, stop!",
    "Stop. Stop.",
    "stop stop",
    "Stop listening, stop listening.",
    "¡Para, para!",
    "停止停止",
    "停止，停止。",
    // After a word that everybody says first.
    "Wait, stop!",
    "Wait stop",
    "No, stop.",
    "No no stop!",
    "Oh no, stop!",
    "Okay, stop listening.",
    "Hey Opensky, wait, please stop",
    // At the end of a request, in one breath.
    "Fill that in. Stop!",
    "Open the calendar! Please stop.",
    "Write an email to Anna... No, stop.",
    "Hey Opensky, open the calendar. Never mind.",
    "打开日历。停止。",
    // Whisper often writes a comma for that pause.
    "Click the blue button, stop",
    "Scroll down and open the first link, stop!",
    "Close it when you’re ready, no, stop.",
    "Click the blue button, nevermind",
    "Never mind, stop.",
    "Whoa, stop!",
    "Forget it.",
    // Calling it off.
    "Never mind.",
    "Nevermind!",
    "Oh, never mind.",
    "Actually, never mind, please.",
  ])
    assert.equal(spokenStop(text), true, text);
  for (const text of [
    "Please stop the video",
    "Could you stop the music?",
    "Don’t stop, please",
    "Hey Opensky, don't stop",
    "Stop, then stop the video",
    "Stop stopping",
    "Opensky, please",
    "Wait, stop the video",
    "No, don't stop",
    "Stop, no",
    "Wait",
    "No stopping",
    "Go to the bus stop",
    "Stop. Open the calendar.",
    "Fill that in. Don't stop.",
    "Click play. Then click stop.",
    // Here the comma or the full stop is only a pause.
    "If you find an error, stop.",
    "When the download is done. Stop",
    "Open the report. When it’s there, stop.",
    "Click next until it says finished, then stop.",
    "Click next until it says finished, stop.",
    "Scroll down, and at the end, stop",
    "Select start, then select, stop",
    "Als je klaar bent, stop.",
    "Si encuentras un error, para.",
    "Fill that in stop",
    "Never mind, open the other one",
    "Never mind the popup. Click save.",
    "Open the file called never mind",
    // What comes after “type” is typed as it is.
    "Type thanks for coming. Stop.",
    "Type, stop",
    "Please type arriving on Monday. Stop.",
    "Label the red box. Stop.",
    // It can also mean a button on the screen.
    "Cancel that",
    "please",
    "",
    // Never slow, whatever a long recording turns into.
    ".".repeat(5000) + "stop it",
    "stop ".repeat(5000) + "it",
    "!. ".repeat(5000) + "a",
    "wait ".repeat(5000) + "it",
    "no. ".repeat(5000) + "it",
  ])
    assert.equal(spokenStop(text), false, text.slice(0, 40));
});

test("without a comma, a second look decides who stops", () => {
  for (const text of [
    "Fill that in stop",
    "go to the bus stop",
    "open the calendar nevermind",
    "Send the message never mind",
    "Open the calendar stop listening",
    "Send the email forget it",
    "Open the calendar stop please",
  ])
    assert.equal(maybeStop(text), true, text);
  for (const text of [
    "Stop",
    "Click stop",
    "Fill that in, stop",
    "Stop the video",
    "Find a stopwatch",
    "Type go to the bus stop",
    "Type open the calendar stop listening",
    "Label the box forget it",
    "Stop listening, please",
    "Open the calendar. Stop listening!",
    "Show me how to stop listening to music",
    "stop ".repeat(5000) + "it",
    "",
  ])
    assert.equal(maybeStop(text), false, text.slice(0, 40));
});

test("only the words that say stop decide what ends", () => {
  assert.equal(stopsListening("Fill that in. Stop listening."), true);
  assert.equal(stopsListening("I was listening to music. Stop."), false);
  assert.equal(takenBack("Fill that in. Stop!"), "Stop!");
  assert.equal(takenBack("Fill that in, no, stop"), "no, stop");
  for (const text of ["Stop!", "Stop. Stop.", "No. Stop.", "Never mind"])
    assert.equal(takenBack(text), undefined, text);
  for (const text of [
    "Cancel",
    "Cancel that.",
    "No, cancel that!",
    "Cancel that, please",
  ])
    assert.equal(cancels(text), true, text);
  for (const text of [
    "Cancel that meeting",
    "Click cancel",
    "Find the meeting with Tom. Cancel that.",
  ])
    assert.equal(cancels(text), false, text);
});

test("Chinese commands accept either script without changing examples or matching fragments", () => {
  for (const language of ["zh", "zh-Hans", "zh-Hant"]) {
    for (const row of [phrases.zh, phrases["zh-Hant"]]) {
      for (const command of ["up", "down", "calculator", "browser"]) {
        for (const text of [row[command]].flat()) {
          assert.deepEqual(
            local(text + "。 ", language),
            local(text, "auto"),
            text,
          );
          assert.equal(local(text + "再点击", language), undefined);
        }
      }
    }
    assert.equal(local("向下碌", language), undefined);
  }
  assert.equal(local("向下滚动", "ja"), undefined);
  assert.equal(local("向下捲動", "yue"), undefined);
  const examples = (id) => languageCatalog().find((l) => l.id === id).examples;
  assert.equal(examples("zh-Hans")[0], "向下滚动");
  assert.equal(examples("zh-Hant")[0], "向下捲動");
});

test("Whisper receives the correct token and keeps original scripts", async () => {
  const signal = new AbortController().signal;
  for (const [id, code] of Object.entries({
    auto: "auto",
    fr: "fr",
    fil: "tl",
    nb: "no",
    jv: "jw",
    "zh-Hans": "zh",
    "zh-Hant": "zh",
    "pt-BR": "pt",
    ar: "ar",
    hi: "hi",
    ja: "ja",
    ko: "ko",
  })) {
    assert.equal(whisperLanguage(id), code);
    const request = async (url, { body, method, redirect }) => {
      assert.equal(new URL(url).hostname, "127.0.0.1");
      assert.equal(redirect, "error");
      assert.equal(method, "POST");
      assert.equal(body.get("language"), code);
      assert.equal(body.get("translate"), "false");
      assert.equal(body.get("file").type, "audio/wav");
      if (body.has("prompt")) {
        assert.equal(local(body.get("prompt")), undefined);
        assert.ok(body.get("prompt").length < 100);
      } else assert.ok(!["ar", "hi", "ja", "ko"].includes(code));
      return { ok: true, json: async () => ({ text: "電卓を開いて。" }) };
    };
    assert.equal(
      await transcribe("data:audio/wav;base64,AAAA", request, signal, id),
      "電卓を開いて",
    );
  }
  assert.equal(whisperLanguage("ig"), null);
  // Cantonese needs the extra language token introduced with large-v3.
  assert.equal(whisperLanguage("yue"), null);
  await assert.rejects(
    transcribe("", () => assert.fail("unexpected request"), signal, "ig"),
    /Whisper/,
  );
});

const root = join(__dirname, "../docs/languages");
const guides = readdirSync(root).filter(
  (f) => f.endsWith(".md") && f !== "README.md",
);

test("the language index links every translated README and its examples work", () => {
  const index = readFileSync(join(root, "README.md"), "utf8");
  for (const file of ["README.md", ...guides]) {
    const page = readFileSync(join(root, file), "utf8");
    if (file !== "README.md") {
      const id = file.slice(0, -3);
      assert.ok(index.includes("](" + file + ")"), file);
      assert.equal(languageCode(id), id);
      assert.ok(page.includes("Settings") && page.includes("Language"), file);
      const sample = page
        .split("\n")
        .find((line) => line.includes("Decide later"));
      assert.ok(sample, file);
      const greeting = /`(label [^`]+)`/.exec(sample);
      assert.equal(local(greeting[1], id).action, "label", file);
      assert.ok(sample.includes("`open downloads`"), file);
      assert.deepEqual(
        local("open downloads", id),
        {
          action: "open",
          text: "downloads",
        },
        file,
      );
      if (phrases[id]) {
        assert.ok(
          [...page.matchAll(/`([^`]+)`/g)].some(
            ([, command]) => local(command, id)?.action === "scroll",
          ),
          file,
        );
      }
    }
    for (const [, ref] of page.matchAll(
      /(?:\]\(|(?:src|href)=")(?!https?:|#)([^#")]+)/g,
    ))
      assert.ok(existsSync(resolve(root, ref)), file + " → " + ref);
  }
});

test("translated contents links point to sections in the same guide", () => {
  for (const file of guides) {
    const page = readFileSync(join(root, file), "utf8");
    const ids = [...page.matchAll(/<a id="([^"]+)">/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, file);
    for (const [, fragment] of page.matchAll(/\]\(#([^)]+)\)/g))
      assert.ok(ids.includes(fragment), file + " → #" + fragment);
  }
});

test("README animations and play previews link to their own players", () => {
  for (const file of ["../../README.md", ...guides]) {
    const page = readFileSync(join(root, file), "utf8");
    assert.match(
      page,
      /href="https:\/\/saadkamal\.github\.io\/opensky\/#demo"><img src="(?:docs|\.\.)\/demo\/opensky\.gif"/,
      file,
    );
    for (const [demo, anchor] of [
      ["shopping", "demo"],
      ["stargazing", "stargazing"],
    ]) {
      const link = `/demo/${demo}-preview.jpg)](https://saadkamal.github.io/opensky/#${anchor})`;
      assert.ok(page.includes(link), file + " → " + demo);
    }
  }
});

test("translated READMEs keep installation, provider and support details current", () => {
  const downloads = (page) =>
    new Set(
      page.match(
        /https:\/\/github\.com\/saadkamal\/opensky\/releases\/download\/[^)\s"]+/g,
      ),
    );
  const expected = downloads(
    readFileSync(join(root, "../../README.md"), "utf8"),
  );
  assert.ok(expected.size > 0);
  const providers = {
    gemini: "Google AI Studio",
    routerlive: "OpenRouter",
    api: "OpenAI API",
    vercel: "Vercel AI Gateway",
    openrouter: "OpenRouter API",
  };
  for (const file of guides) {
    const page = readFileSync(join(root, file), "utf8");
    assert.deepEqual(downloads(page), expected, file);
    for (const term of [
      "Settings → More → Updates",
      "npm ci",
      "npm start",
      "MiniCPM",
      "Whisper",
      "../screenshots/setup-access.png",
      "../commands.md",
      "../latency.md",
      "../costs.md",
      "../../CONTRIBUTING.md",
      "../../LICENSE",
      "#stargazing",
    ])
      assert.ok(page.includes(term), file + " → " + term);
    // Names that were in the app before 0.9.0.
    for (const old of [
      "Settings → Connection",
      "Settings → Permissions",
      "Settings → Preferences",
      "Skip for now",
      "Check for Updates",
      "Show Opensky",
      "**Refresh**",
      "Listen automatically",
    ])
      assert.ok(!page.includes(old), file + " still says " + old);
    const rows = page.split("\n").filter((line) => line.startsWith("|"));
    for (const [id, label] of Object.entries(providers)) {
      const model = "`" + defaults[id] + "`";
      assert.ok(
        rows.some((row) => row.includes(label) && row.includes(model)),
        file + " → " + label + " " + model,
      );
    }
  }
});

test("Opensky's own settings have a name, and the computer's keep theirs", () => {
  for (const text of [
    "Opensky settings",
    "Open Sky settings.",
    "Open Opensky’s settings",
    "Hey Opensky, settings",
    "Show Open Sky Settings!",
    "Open-Spy settings",
    "Open your settings.",
    "Show me your settings",
    "오픈스카이 설정 열어 줘",
    "打开Opensky设置。",
    "Opensky 設定",
  ])
    assert(settingsCommand(text), text);
  for (const text of [
    "Open settings",
    "Open the sky settings page in Chrome",
    "Open your settings in Chrome",
    "Your settings",
    "Opensky settings are confusing",
    "What are the Opensky settings?",
    "설정 열어 줘",
    "",
  ])
    assert(!settingsCommand(text), text);
});
