const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { translate } = require("../app/i18n");

// The real Settings pages. A row is what its builder was asked to draw.
function settingsPages(prefs, catalog) {
  const sent = [];
  const asked = [];
  const row = (kind) => (title, detail, _, props) => ({
    kind,
    title,
    detail: detail || "",
    ...props,
  });
  const page = vm.createContext({
    window: { addEventListener() {} },
    panel: { addEventListener() {} },
    fail: assert.fail,
    choices: (_, rows) => ({ rows }),
    $: () => ({ querySelector() {} }),
    h: () => ({
      value: "",
      replaceChildren(content) {
        this.content = content;
      },
    }),
    tr: (text, values) => translate("en", text, values),
    tip: (text) => ({ kind: "tip", title: text, detail: "" }),
    row: row("row"),
    opens: row("opens"),
    toggles: (title, detail, on, change, props) => ({
      ...row("toggles")(title, detail, on, props),
      on,
      change,
    }),
    sky: {
      invoke: (...args) => {
        asked.push(JSON.parse(JSON.stringify(args)));
        if (args[0] === "models") return Promise.resolve(catalog);
        return new Promise(() => {});
      },
      send: (...args) => sent.push(args),
    },
    saved: {
      platform: "linux",
      provider: "chatgpt",
      configured: true,
      model: "gpt-6.1-terra",
      voice: true,
      autoListen: false,
      language: "auto",
      languages: [],
      permissions: {},
      shortcutKeys: [],
      hears: "ai",
      deaf: false,
      hearers: [],
      ...prefs,
    },
  });
  for (const file of ["ai.js", "settings.js"])
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, "../app", file), "utf8"),
      page,
    );
  vm.runInContext("var prefs = saved", page);
  const open = (name) =>
    vm.runInContext(`pages.${name}()`, page).filter((r) => r?.title);
  const models = () => vm.runInContext("pages.models()", page);
  return { open, sent, asked, models };
}

test("More models finds the displayed name and the server ID beyond the first 60 rows", async () => {
  const id = "anthropic/claude-haiku-5.5";
  const { models, asked } = settingsPages({ provider: "openrouter" }, [
    ...Array.from({ length: 60 }, (_, i) => ({ id: "other/" + i })),
    { id },
  ]);
  const [find, list] = models();
  await Promise.resolve();
  assert.equal(list.content.rows.length, 60);
  for (const query of [id, "Claude Haiku 5.5", "  HAIKU 5  "]) {
    find.value = query;
    find.oninput();
    assert.equal(list.content.rows?.length, 1, query);
    assert.equal(list.content.rows[0].title, "Claude Haiku 5.5");
    assert.equal(list.content.rows[0].value, id);
  }
  find.value = "something else";
  find.oninput();
  assert.equal(list.content.kind, "tip");
  assert.deepEqual(asked, [["settings"], ["models"]]);
});

const speech = (rows) =>
  rows.find((r) => r.title === "Turn speech into text on this computer");

test("the Voice page doesn't say ChatGPT hears you when the chosen model can't", () => {
  const { open } = settingsPages({
    deaf: true,
    hearers: ["gpt-6.9-nova", "gpt-6.3-astra"],
  });
  const rows = open("voice");
  assert.equal(speech(rows).detail, "Off. This ChatGPT model can’t hear you.");
  assert.equal(speech(rows).warn, true);
  // It names a model people know from the list of models.
  const other = rows.at(-1);
  assert.equal(other.title, "Choose another model");
  assert.equal(other.detail, "GPT-6.3 Astra can hear you");
  assert.equal(other["data-page"], "ai");
  // Nothing goes to ChatGPT then, so the page doesn't say so either.
  assert(!rows.some((r) => /ChatGPT until|hears you/.test(r.detail)));
  const voice = open("main").find((r) => r["data-page"] === "voice");
  assert.equal(voice.detail, "This ChatGPT model can’t hear you");
  assert.equal(voice.warn, true);
});

test("without a ChatGPT model that can hear, the Voice page offers only the switch", () => {
  const rows = settingsPages({ deaf: true }).open("voice");
  assert.equal(rows.at(-1), speech(rows));
});

test("a ChatGPT model that can hear keeps the Voice page as it was", () => {
  const { open, sent } = settingsPages({ hearers: ["gpt-6.1-terra"] });
  const rows = open("voice");
  assert.equal(speech(rows).detail, "Off. ChatGPT hears you directly.");
  assert(!speech(rows).warn);
  assert.equal(rows.at(-1), speech(rows));
  assert.deepEqual(sent, []);
});

test("the Voice page asks ChatGPT only while the answer matters and isn't known", () => {
  // Starting the connector is enough. It reads which models can hear.
  const { open, sent } = settingsPages({ deaf: null });
  const rows = open("voice");
  assert.equal(speech(rows).detail, "Off. ChatGPT hears you directly.");
  assert.deepEqual(sent, [["warm"]]);
  for (const prefs of [
    { deaf: null, voice: false },
    { hears: "here" },
    { provider: "google", hears: "here" },
    { provider: "gemini" },
  ]) {
    const { open, sent } = settingsPages(prefs);
    open("voice");
    assert.deepEqual(sent, [], JSON.stringify(prefs));
  }
});

test("turning a live conversation on or off keeps both models somebody chose", () => {
  const models = {
    openai: "gpt-6.2-sol",
    api: "gpt-realtime-2.1",
    google: "gemini-4-neon",
    gemini: "gemini-3.8-live",
    openrouter: "x/some-model",
    routerlive: "google/gemini-3.8-live",
  };
  for (const [provider, on, next] of [
    ["openai", true, "api"],
    ["api", false, "openai"],
    ["google", true, "gemini"],
    ["gemini", false, "google"],
    ["openrouter", true, "routerlive"],
    ["routerlive", false, "openrouter"],
  ]) {
    const { open, asked } = settingsPages({
      provider,
      model: models[provider],
      models,
      credentials: {},
    });
    const row = open("ai").find((r) => r.title === "Live conversation");
    assert.equal(row.on, !on);
    row.change(on);
    assert.deepEqual(asked.at(-1), [
      "connect",
      { connection: next, model: models[next] },
    ]);
  }
});

// Somebody speaks while Settings is open. A button is what `say` looks at.
function spokenPage({ names, page = "main", field, prefs, stops }) {
  const pressed = [];
  const events = [];
  const buttons = Object.entries(names).map(([title, more = {}]) => ({
    disabled: false,
    role: more.on === undefined ? null : "switch",
    getAttribute: (name) =>
      name === "aria-checked" && more.on !== undefined ? String(more.on) : null,
    querySelector: (selector) =>
      selector === "small"
        ? { textContent: more.small }
        : { firstChild: { textContent: title } },
    onclick: async () => {
      pressed.push(title);
      if (stops) context.voice = false;
      if (more.fails) throw Error("That didn’t work");
    },
  }));
  const settings = {
    hidden: false,
    scrollTop: 0,
    clientHeight: 100,
    querySelector: (selector) =>
      selector === "input.find, textarea" ? field : null,
    querySelectorAll: () => buttons,
    replaceChildren() {},
  };
  const context = vm.createContext({
    window: { addEventListener() {} },
    panel: { addEventListener() {}, classList: { remove() {}, toggle() {} } },
    input: { focus() {} },
    $: () => settings,
    fail: assert.fail,
    refresh() {},
    tr: (text) => text,
    finish: (data) => events.push(data),
    beginVoice: (mode) => events.push(mode),
    sky: { invoke: () => new Promise(() => {}), send() {} },
    voice: true,
    prefs: { voice: true, hears: "here", ...prefs },
  });
  for (const file of ["ai.js", "settings.js"])
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, "../app", file), "utf8"),
      context,
    );
  vm.runInContext(`page = ${JSON.stringify(page)}`, context);
  return {
    pressed,
    events,
    settings,
    say: (text, dy) => context.say({ text, dy }),
  };
}

test("only the whole name of a row presses it", async () => {
  const { say, pressed, events } = spokenPage({
    names: { "Your AI": {}, Voice: {}, "Open at login": { on: false } },
  });
  for (const text of ["Voice.", "Open Voice", "Your A.I.", "open at log in"])
    await say(text);
  assert.deepEqual(pressed, ["Voice", "Voice", "Your AI", "Open at login"]);
  events.length = 0;
  for (const text of ["Voice over there", "What’s the weather?", "Log in"])
    await say(text);
  assert.equal(pressed.length, 4);
  assert.equal(events.length, 3);
  assert.equal(events[0].text, "Say a name you see, or “Close”.");
});

test("a misheard name is the closest one on the page, if no other is near", async () => {
  const names = {
    "Slower mouse": {},
    Updates: {},
    "Set up again": {},
    Dock: {},
  };
  const { say, pressed, events } = spokenPage({ page: "more", names });
  for (const text of ["Slow mouse.", "Update", "Doc"]) await say(text);
  assert.deepEqual(pressed, ["Slower mouse", "Updates", "Dock"]);
  // It opens another window, where nobody hears them.
  await say("Setup again");
  await say("Set of again");
  assert.deepEqual(pressed.slice(3), ["Set up again"]);
  assert.equal(events.length, 1);
  // Two that are equally near aren't a name.
  const two = spokenPage({ names: { "Screen 1": {}, "Screen 2": {} } });
  await two.say("Screen 3");
  assert.deepEqual(two.pressed, []);
  await two.say("Screen 2");
  assert.deepEqual(two.pressed, ["Screen 2"]);
});

test("never asking, a language or an AI needs the exact name", async () => {
  for (const [page, name, heard] of [
    ["ask", "Never", "Never mind"],
    ["ask", "Never", "Neve"],
    ["language", "Slovenian", "Slovenia"],
    ["switch", "ChatGPT", "Chat GP"],
  ]) {
    const { say, pressed } = spokenPage({ page, names: { [name]: {} } });
    await say(heard);
    assert.deepEqual(pressed, [], heard);
    await say(name);
    assert.deepEqual(pressed, [name]);
  }
});

test("saying “Voice” twice doesn't end listening for good", async () => {
  const names = { Voice: { on: true } };
  const { say, pressed, events } = spokenPage({ page: "voice", names });
  await say("Voice");
  assert.deepEqual(pressed, []);
  assert.equal(events[0].text, "Say “Turn off” and the name.");
  await say("Turn off Voice");
  assert.deepEqual(pressed, ["Voice"]);
});

test("“Turn on” never turns a setting off", async () => {
  const names = {
    "Slower mouse": { on: true },
    "Open at login": { on: false },
  };
  const { say, pressed } = spokenPage({ names });
  await say("Turn on Slower mouse");
  await say("Turn off open at login");
  assert.deepEqual(pressed, []);
  await say("Turn off the Slower mouse");
  await say("Switch on Open at login");
  assert.deepEqual(pressed, ["Slower mouse", "Open at login"]);
});

test("languages go by both names, and other words go into the search", async () => {
  const seen = [];
  const field = {
    localName: "input",
    value: "",
    oninput: () => seen.push(field.value),
  };
  const { say, pressed } = spokenPage({
    page: "language",
    field,
    names: { 한국어: { small: "Korean" } },
  });
  await say("Kling on!");
  assert.deepEqual(seen, ["Kling on"]);
  await say("Korean");
  await say("한국어");
  assert.deepEqual(pressed, ["한국어", "한국어"]);
});

test("instructions grow with what somebody says, up to the limit", async () => {
  const field = { localName: "textarea", value: "", maxLength: 40 };
  const { say, pressed } = spokenPage({ field, names: { Save: {} } });
  await say("Use metric units.");
  await say("Keep my emails very short.");
  assert.equal(field.value, "Use metric units. Keep my emails very sh");
  await say("Save");
  assert.deepEqual(pressed, ["Save"]);
});

test("listening goes on after a change that ended it, but not with an AI that hears directly", async () => {
  for (const [prefs, again] of [
    [{}, ["again"]],
    [{ hears: "ai" }, []],
    [{ voice: false }, []],
  ]) {
    const { say, events } = spokenPage({
      names: { Voice: { on: true, fails: true } },
      stops: true,
      prefs,
    });
    await say("Voice");
    assert.deepEqual(events, again);
  }
});

test("a long page scrolls by voice", async () => {
  const { say, settings } = spokenPage({ names: {} });
  await say("Scroll down", 600);
  assert.equal(settings.scrollTop, 80);
  await say("Scroll up", -600);
  assert.equal(settings.scrollTop, 0);
});
