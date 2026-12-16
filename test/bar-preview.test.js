const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const { translate } = require("../app/i18n");

function loadBar(options = {}) {
  const elements = new Map();
  const sent = [];
  const processors = [];
  let emit;
  function element(id, extra = {}) {
    const classes = new Set();
    return {
      id,
      value: "",
      placeholder: "",
      textContent: "",
      hidden: false,
      children: [],
      style: {},
      offsetHeight: 0,
      scrollHeight: 0,
      clientHeight: 0,
      scrollTop: 0,
      classList: {
        toggle(name, on) {
          if (on) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      setAttribute() {},
      focus() {},
      ...extra,
    };
  }
  const prompt = element("prompt", { placeholder: "Ask Opensky…" });
  elements.set("prompt", prompt);
  const locale = options.locale || "en";
  const html = fs.readFileSync(require.resolve("../app/bar.html"), "utf8");
  const label = html.match(/<option value="all">([^<]+)<\/option>/)[1];
  elements.set(
    "reviewMode",
    element("reviewMode", {
      selectedOptions: [{ textContent: translate(locale, label) }],
    }),
  );
  for (const id of [
    "answer",
    "go",
    "stop",
    "state",
    "identity",
    "approval",
    "response",
    "dismiss",
    "command",
    "settings",
    "back",
  ]) {
    elements.set(
      id,
      element(id, {
        hidden: [
          "identity",
          "approval",
          "response",
          "stop",
          "settings",
        ].includes(id),
      }),
    );
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element(id));
      return elements.get(id);
    },
    querySelector: () => element("main"),
    createElement: (tag) => element(tag, { muted: false }),
    onkeydown: null,
  };
  const stream = {
    getAudioTracks: () => [{ onended: null }],
    getTracks: () => [],
  };
  class AudioContext {
    constructor() {
      this.audioWorklet = { addModule: async () => {} };
      this.destination = {};
    }
    createMediaStreamSource() {
      return { connect: () => ({ connect: () => ({}) }) };
    }
    async resume() {}
    async close() {}
  }
  class AudioWorkletNode {
    constructor() {
      this.port = {};
      processors.push(this);
    }
  }
  const sandbox = {
    document,
    setTimeout,
    clearTimeout,
    performance: { now: () => Date.now() },
    ResizeObserver: class {
      observe() {}
    },
    navigator: {
      mediaDevices: {
        getUserMedia: options.getUserMedia || (async () => stream),
        getDisplayMedia: async () => stream,
      },
    },
    AudioContext,
    AudioWorkletNode,
    sky: {
      send: (name, data) => sent.push([name, data]),
      invoke:
        options.invoke ||
        (async (name) =>
          name === "voice" ? { rate: 24000, capture: false } : {}),
      on: (name, fn) => {
        if (name === "ui") emit = fn;
      },
    },
    prefs: { onboarded: true, wayland: false, provider: "chatgpt" },
    tr: (text, values) => translate(locale, text, values),
    displayModel() {},
    openSettings() {},
  };
  const source = fs.readFileSync(
    path.join(__dirname, "..", "app", "bar.js"),
    "utf8",
  );
  vm.runInNewContext(source, sandbox, { filename: "bar.js" });
  return {
    elements,
    sent,
    processors,
    ui: (name, data) => emit(name, data),
    showApprovalReset: sandbox.showApprovalReset,
    submit: () => elements.get("command").onsubmit({ preventDefault() {} }),
  };
}

test("a late Whisper refresh cannot reopen a dismissed message or overwrite a new turn", async () => {
  for (const dismiss of [false, true]) {
    const check = Promise.withResolvers();
    const { elements, ui } = loadBar({ invoke: () => check.promise });
    await ui("whisperUnavailable", "Offline");
    const pending = elements.get("whisperCheck").onclick();
    if (dismiss) elements.get("dismiss").onclick();
    else await ui("status", "New reply");
    check.resolve("Still offline");
    await pending;
    assert.equal(
      elements.get("answer").textContent,
      dismiss ? "" : "New reply",
    );
    assert(elements.get("whisperHelp").hidden);
  }
});

test("a pending Whisper check cannot replace the approval reset notice", async () => {
  const check = Promise.withResolvers();
  const { elements, ui, showApprovalReset } = loadBar({
    invoke: () => check.promise,
  });
  await ui("whisperUnavailable", "Offline");
  const pending = elements.get("whisperCheck").onclick();
  showApprovalReset("never", "all");
  check.resolve("Still offline");
  await pending;
  assert.match(elements.get("answer").textContent, /Connection changed/);
  assert(elements.get("whisperHelp").hidden);
});

test("tell the user when a connection change resets their approval choice", () => {
  for (const locale of ["en", "ko", "zh-Hans", "zh-Hant"]) {
    const { elements, showApprovalReset } = loadBar({ locale });
    const answer = elements.get("answer");
    for (const mode of ["all", "clicks", "never"])
      showApprovalReset(mode, mode);
    assert.equal(answer.textContent, "");
    const label = elements.get("reviewMode").selectedOptions[0].textContent;
    for (const mode of ["clicks", "never"]) {
      answer.textContent = "";
      showApprovalReset(mode, "all");
      assert.ok(answer.textContent.includes(label), locale);
      assert.equal(elements.get("response").hidden, false);
    }
  }
});

test("the approval notice survives voice updates and clears on dismissal or Stop", async () => {
  const { elements, ui, submit } = loadBar();
  const approval = elements.get("approval");
  const response = elements.get("response");
  elements.get("identity").hidden = false;
  await submit();
  await ui("status", "click…");
  assert.equal(response.hidden, false);
  await ui("review", true);
  await ui("status", "Listening…");
  await ui("busy", false);
  assert.equal(approval.hidden, false);
  assert.equal(response.hidden, true);
  assert.equal(elements.get("stop").hidden, false);
  await ui("review", false);
  assert.equal(approval.hidden, true);
  assert.equal(response.hidden, true);
  await ui("status", "Done");
  assert.equal(response.hidden, false);
  await ui("review", true);
  await ui("reset");
  assert.equal(approval.hidden, true);
});

test("spoken preview stays out of the input draft and submitting it ends voice", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  const go = elements.get("go");
  await submit();
  assert.equal(go.title, "End voice");
  await ui("partial", "open discord");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord");
  assert.equal(go.title, "End voice");
  assert(!go.classList.contains("text"));
  await ui("partial", "open discord please");
  assert.equal(input.value, "");
  assert.equal(input.placeholder, "open discord please");
  await submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "stop");
  await ui("reset");
});

test("a typed draft survives partial and final previews and submits as typed", async () => {
  const { elements, sent, ui, submit } = loadBar();
  const input = elements.get("prompt");
  await submit();
  input.value = "my draft";
  input.oninput?.();
  await ui("partial", "click save");
  await ui("partial", "click save now");
  assert.equal(input.placeholder, "click save now");
  await ui("partial", "");
  assert.equal(input.placeholder, "Ask Opensky…");
  assert.equal(input.value, "my draft");
  assert(elements.get("go").classList.contains("text"));
  await submit();
  assert.deepEqual(sent, [["command", "my draft"]]);
  assert.equal(input.placeholder, "Ask Opensky…");
  await ui("reset");
});

test("voice stops if a microphone opens but never delivers audio", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const permission = Promise.withResolvers();
  const requested = Promise.withResolvers();
  let stopped = 0;
  const track = { stop: () => stopped++ };
  const { submit, sent, ui, elements } = loadBar({
    getUserMedia: () => {
      requested.resolve();
      return permission.promise;
    },
  });
  const opening = submit();
  await requested.promise;
  t.mock.timers.tick(10000);
  assert.equal(elements.get("state").textContent, "Starting mic…");
  assert.equal(elements.get("stop").hidden, false);
  assert.deepEqual(sent, []);
  permission.resolve({
    getTracks: () => [track],
    getAudioTracks: () => [track],
  });
  await opening;
  t.mock.timers.tick(5000);
  assert.deepEqual(sent, [["stop", "microphone"]]);
  await ui("reset");
  assert.equal(stopped, 1);
  assert.equal(elements.get("state").textContent, "");
});

test("silent PCM keeps voice active until the audio stream stalls", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui, elements } = loadBar({
    invoke: async () => ({ rate: 16000, capture: false }),
  });
  await submit();
  const data = new ArrayBuffer(640);
  t.mock.timers.tick(4000);
  assert.equal(elements.get("state").textContent, "Starting mic…");
  processors[0].port.onmessage({ data });
  assert.equal(elements.get("state").textContent, "Listening");
  t.mock.timers.tick(4999);
  assert.deepEqual(sent, [["audio", data]]);
  t.mock.timers.tick(1);
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
  await ui("reset");
  t.mock.timers.tick(10000);
  assert.equal(sent.length, 2);
});

test("only the current worklet can report audio or stop a restarted session", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { submit, processors, sent, ui } = loadBar();
  await submit();
  t.mock.timers.tick(3000);
  await ui("reset");
  await submit();
  const data = new ArrayBuffer(960);
  processors[0].onprocessorerror?.();
  processors[0].port.onmessage({ data });
  t.mock.timers.tick(2000);
  processors[1].port.onmessage({ data });
  assert.deepEqual(sent, [["audio", data]]);
  processors[1].onprocessorerror?.();
  processors[1].port.onmessage({ data });
  await ui("reset");
  assert.deepEqual(sent, [
    ["audio", data],
    ["stop", "microphone"],
  ]);
});

test("voice reports a lost track or mismatched PCM without forwarding it", async () => {
  for (const reason of ["ended", "wrongRate"]) {
    const track = { stop() {} };
    const { submit, processors, sent, ui } = loadBar({
      getUserMedia: async () => ({
        getTracks: () => [track],
        getAudioTracks: () => [track],
      }),
    });
    await submit();
    if (reason === "ended") track.onended();
    else processors[0].port.onmessage({ data: new ArrayBuffer(640) });
    await ui("reset");
    assert.deepEqual(sent, [["stop", "microphone"]]);
  }
});

test("only the current voice startup error reaches the bar after reset", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [next, expected] of [
    ["none", "Failed to start"],
    ["retry", ""],
    ["typed", ""],
    ["reply", "New reply"],
  ]) {
    let starts = 0;
    const { elements, sent, submit, ui, processors } = loadBar({
      invoke: async () => {
        if (++starts === 1) throw Error("Failed to start");
        return { rate: 24000, capture: false };
      },
    });
    await submit();
    assert.deepEqual(sent, [["stop", undefined]]);
    await ui("reset");
    await ui("status", "");
    if (next === "retry") {
      await submit();
      processors[0].port.onmessage({ data: new ArrayBuffer(960) });
    }
    if (next === "typed") {
      elements.get("prompt").value = "List workflows";
      await submit();
    }
    if (next === "reply") await ui("status", "New reply");
    t.mock.timers.tick(60);
    assert.equal(elements.get("answer").textContent, expected);
    if (next === "retry")
      assert.equal(elements.get("state").textContent, "Listening");
    await ui("reset");
  }
});

test("a second press while voice connects opens no extra microphone", async () => {
  let resolveVoice;
  const connecting = new Promise((resolve) => (resolveVoice = resolve));
  let opened = 0;
  let stopped = 0;
  const { sent, ui, submit } = loadBar({
    invoke: (name) => (name === "voice" ? connecting : Promise.resolve({})),
    getUserMedia: async () => {
      opened++;
      const track = { stop: () => stopped++ };
      return { getAudioTracks: () => [track], getTracks: () => [track] };
    },
  });
  const first = submit();
  const second = submit();
  resolveVoice({ rate: 24000, capture: false });
  await Promise.all([first, second]);
  assert.equal(opened, 1);
  assert.deepEqual(sent, []);
  await ui("reset");
  assert.equal(stopped, 1);
});
