const test = require("node:test");
const assert = require("node:assert/strict");
const { language, translate, translateDocument } = require("../app/i18n");
const { longPause } = require("../app/commands");

test("Korean regional variants select Korean and unsupported UI locales fall back to English", () => {
  for (const locale of ["ko", "ko-KR", "ko_KR", "KO-kp"])
    assert.equal(language(locale), "ko");
  for (const locale of ["en", "ja-JP", "kok", undefined])
    assert.equal(language(locale), "en");
  assert.equal(translate("en", "Start listening"), "Start listening");
  assert.equal(translate("ko", "Start listening"), "듣기 시작");
  assert.equal(translate("ko", "External diagnostic"), "External diagnostic");
});

test("setup translates server and key errors without changing the examples", () => {
  const { normalizeBaseUrl } = require("../app/gateway-url");
  const { defaults, saveConfig } = require("../app/providers");
  // Setup passes the validator's message to tr() at runtime.
  function check(run, example) {
    assert.throws(run, ({ message }) => {
      for (const [locale, script] of [
        ["ko", /[가-힣]/],
        ["zh-Hans", /\p{Script=Han}/u],
        ["zh-Hant", /\p{Script=Han}/u],
      ]) {
        const shown = translate(locale, message);
        assert.match(shown, script, message);
        assert.ok(shown.includes(example), shown);
      }
      return true;
    });
  }
  const base = "https://gateway.example.com/v1";
  check(() => normalizeBaseUrl(base + "?sample=1"), base);
  check(() => normalizeBaseUrl("http://gateway.example.com"), "https://");
  const path = "/chat/completions";
  check(() => normalizeBaseUrl(base + path + path), path);
  for (const [provider, key, example] of [
    ["openrouter", "sample", "sk-or-"],
    ["openai", "sk-or-sample", "OpenRouter"],
    ["deepseek", "sk-proj-sample", "OpenAI"],
    ["openai", "AIza-sample", "Google"],
    ["openai", "vck_sample", "Vercel AI Gateway"],
    ["google", "sk-sample", "Google AI Studio"],
  ]) {
    const prefs = { provider, model: defaults[provider], key, preferences: "" };
    check(() => saveConfig({}, prefs, {}, {}), example);
  }
});

test("Chinese UI honors the script before the region and survives a second lookup", () => {
  for (const locale of [
    "zh",
    "zh-CN",
    "zh_SG",
    "zh-MY",
    "ZH-hans-TW",
    "zh-Hans-HK",
  ])
    assert.equal(language(locale), "zh-Hans");
  for (const locale of ["zh-TW", "zh_hk", "ZH-MO", "zh_Hant_CN", "zh-Hant-TW"])
    assert.equal(language(locale), "zh-Hant");
  for (const locale of ["zh-Hans", "zh-Hant"])
    assert.equal(language(language(locale)), locale);
  for (const locale of ["zhx", "en-ZH", "en-HK", "ja-TW", null])
    assert.equal(language(locale), "en");
});

test("Traditional Chinese distinguishes live participation from a later follow-up", () => {
  const live = translate(
    language("zh-TW"),
    "Follows along live. Your voice and screen go to Google.",
  );
  assert.match(live, /即時跟上.*聲音和螢幕.*Google/);
  assert.match(
    translate("zh-Hant", "Follows along as you talk. Costs more."),
    /同步跟上.*費用較高/,
  );
  for (const folder of ["Saved to Movies", "Saved to Videos"])
    assert.match(translate("zh-Hant", folder), /資料夾/);
});

test("the local model privacy label uses the selected Chinese script", () => {
  const label = "Private on {computer}";
  assert.equal(translate("zh-Hans", label), "在{computer}上保持私密");
  assert.equal(translate("zh-Hant", label), "在{computer}上執行，保有隱私");
});

test("a missing GNOME keyboard layout explains the pause in each language", () => {
  const message = "Paused · GNOME couldn’t confirm your keyboard layout.";
  for (const [locale, label] of [
    ["ko", "키보드"],
    ["zh-Hans", "键盘布局"],
    ["zh-Hant", "鍵盤配置"],
  ]) {
    const translated = translate(locale, message);
    assert(translated.includes(label));
    assert(translated.includes(" · GNOME"));
  }
});

test("a long task and a repeated action explain the pause in each language", () => {
  for (const [locale, carry] of [
    ["ko", "계속하"],
    ["zh-Hans", "继续"],
    ["zh-Hant", "繼續"],
  ]) {
    const message = translate(locale, longPause);
    // Only the part after the dot is shown below “Paused”.
    assert.match(message, /^\S+(?: \S+)? · /);
    assert(message.includes(carry), message);
    const repeated = "Paused a repeated action. Ask to continue.";
    assert.notEqual(translate(locale, repeated), repeated);
  }
});

test("privacy notices name who receives what, and keep a diagnostic as it is", () => {
  const notice =
    "Your voice and screen go to {service} until you stop. This can cost money.";
  for (const [locale, privacy, allow] of [
    ["ko", /중지할 때까지 음성과 화면.*Google.*요금/, "허용"],
    ["zh-Hans", /停止之前，声音和屏幕.*Google.*费用/, "允许"],
    ["zh-Hant", /停止之前，聲音和螢幕.*Google.*費用/, "允許"],
  ]) {
    assert.match(translate(locale, notice, { service: "Google" }), privacy);
    assert.equal(translate(locale, "Allow"), allow);
    // A value is never read as another gap to fill in.
    assert.match(
      translate(locale, "{service} didn’t accept your key", {
        service: "NotAllowedError {service}",
      }),
      /NotAllowedError \{service\}/,
    );
    assert.equal(
      translate(locale, "External diagnostic"),
      "External diagnostic",
    );
  }
});

test("static localization updates text and ARIA, but not option values or scripts", () => {
  const label = { parentElement: { closest: () => null } };
  const script = { data: "Stop", parentElement: { closest: () => true } };
  const attrs = new Map([["value", "Settings"]]);
  const element = {
    hasAttribute: (name) => attrs.has(name),
    setAttribute: (name, value) => attrs.set(name, value),
    getAttribute: (name) => attrs.get(name),
  };
  const doc = {
    documentElement: {},
    body: {},
    createTreeWalker: () => {
      const nodes = [label, script];
      return { nextNode: () => nodes.shift() };
    },
    querySelectorAll: () => [element],
  };
  for (const [locale, settings, voice, closeSetup] of [
    ["ko", "설정", "듣기 시작", "설정 닫기"],
    ["zh-Hans", "设置", "开始聆听", "关闭设置"],
    ["zh-Hant", "設定", "開始聆聽", "關閉設定"],
  ]) {
    label.data = "  Settings\n";
    attrs.set("aria-label", "Start listening");
    attrs.set("title", "Settings");
    attrs.set("placeholder", "Settings");
    translateDocument(doc, locale);
    assert.equal(doc.documentElement.lang, locale);
    assert.equal(label.data, settings);
    assert.equal(script.data, "Stop");
    assert.equal(attrs.get("aria-label"), voice);
    assert.equal(attrs.get("title"), settings);
    assert.equal(attrs.get("placeholder"), settings);
    assert.equal(attrs.get("value"), "Settings");

    attrs.set("aria-label", "Close setup");
    attrs.set("title", "Close setup");
    translateDocument(doc, locale);
    assert.equal(attrs.get("aria-label"), closeSetup);
    assert.equal(attrs.get("title"), closeSetup);
  }
});

// Words that stay the same in every language.
const names = /^(?:Opensky|Dock|ChatGPT|[^\p{L}]*)$/u;
test("everything the app says is translated, and nothing else is kept", () => {
  const { translated, written } = require("./fixtures/ui-strings");
  const { tables } = require("../app/i18n");
  const used = written();
  for (const [locale, table] of Object.entries(tables)) {
    const missing = [...translated()]
      .filter(([text]) => !Object.hasOwn(table, text) && !names.test(text))
      .map(([text, file]) => file + ": " + text);
    assert.deepEqual(missing, [], locale + " is missing these");
    assert.deepEqual(
      Object.keys(table).filter((text) => !used.has(text)),
      [],
      locale + " has translations the app no longer uses",
    );
  }
});
// Errors are translated where they are shown, not where they are thrown.
test("an error somebody can read as written is translated", () => {
  const { tree, walk, text, scripts } = require("./fixtures/ui-strings");
  const { tables } = require("../app/i18n");
  const { kind } = require("../app/trouble");
  // These stay inside the app. Something else is shown, or nothing.
  const internal = new Set([
    "AX cancelled",
    "AX late",
    "Action cancelled",
    "Cannot reach GitHub Releases.",
    "Choose on or off.",
    "Choose true or false for start at login.",
    "Clipboard contents are unreadable",
    "Couldn’t read a Windows setting.",
    "Empty preview",
    "Incomplete AX search",
    "Invalid pointer coordinates.",
    "Missing AX result",
    "Opensky is closing.",
    "Opensky only opens secure web addresses.",
    "Pointer outside the shared display.",
    "Recording failed",
    "The X server can't tell.",
    "The X server closed the connection.",
    "The server stopped.",
    "The update manifest does not match the release.",
    "Too slow",
    "Typing only.",
    "Unexpected release data.",
    "Unknown Linux application",
    "Unknown local provider.",
    "Unknown local service.",
    "Unknown window.",
    "Unknown windows",
    "Unsupported character in the login path.",
    "Update unavailable",
  ]);
  const seen = new Set();
  const missing = [];
  for (const name of scripts)
    walk(tree(name), (node) => {
      if (!["CallExpression", "NewExpression"].includes(node.type)) return;
      if (node.callee.name !== "Error") return;
      // ChatGPT’s sign-in has a page of its own. Elsewhere it can’t happen.
      const connection = name === "codex.js" ? "chatgpt" : undefined;
      // Setup and Settings show what these say, whatever went wrong.
      const direct = ["gateway-url.js", "providers.js"].includes(name);
      for (const message of text(node.arguments[0])) {
        if (!message) continue;
        if (!direct && kind(message, connection) !== "other") continue;
        if (internal.has(message)) seen.add(message);
        else
          for (const [locale, table] of Object.entries(tables))
            if (!Object.hasOwn(table, message))
              missing.push(locale + " " + name + ": " + message);
      }
    });
  assert.deepEqual(missing, [], "translate these, or list them above");
  assert.deepEqual(
    [...internal].filter((message) => !seen.has(message)),
    [],
  );
});
test("translations keep the same gaps to fill in", () => {
  const { tables } = require("../app/i18n");
  const gaps = (text) => (text.match(/\{\w+\}/g) || []).sort();
  for (const table of Object.values(tables))
    for (const [text, translation] of Object.entries(table))
      assert.deepEqual(gaps(translation), gaps(text), text);
});
test("data that is shown later is translated too", () => {
  const { tables } = require("../app/i18n");
  const { services, chatModels } = require("../app/ai");
  const { trouble } = require("../app/trouble");
  const { examples } = require("../app/examples");
  const { permissions } = require("../app/permissions");
  const wayland = { WAYLAND_DISPLAY: "wayland-0" };
  const gnome = permissions("linux", {}, false, wayland, () => true, true);
  const other = permissions("linux", {}, false, wayland, () => true);
  const shown = [
    gnome.detail,
    gnome.screenDetail,
    other.detail,
    ...[...services.flatMap((s) => s.models), ...chatModels].map(
      (m) => m.detail,
    ),
    ...examples.flatMap(([title, text]) => [title, text]),
  ];
  const messages = [];
  const tr = (text) => (messages.includes(text) || shown.push(text), text);
  for (const message of [
    "microphone",
    "Allow Accessibility in Settings to control apps.",
    "Windows blocked input",
    "Sign in with ChatGPT",
    "This model needs a newer Codex CLI.",
    "usage limit",
    "Check your API key.",
    "fetch failed",
    "Invalid region",
    "Duplicate tool request.",
    "Unsupported app",
    "Missing screen image.",
  ])
    for (const connection of ["chatgpt", "openai", "custom", "ollama"])
      trouble((messages.push(message), message), {
        connection,
        platform: "darwin",
        tr,
      });
  for (const message of ["local server", "still downloading"])
    trouble((messages.push(message), message), {
      connection: "here",
      platform: "win32",
      tr,
    });
  for (const [locale, table] of Object.entries(tables))
    for (const text of shown)
      assert.ok(Object.hasOwn(table, text), locale + ": " + text);
});
