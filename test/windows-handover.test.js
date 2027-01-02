const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const guard = require("../app/input-guard");
const { Access } = require("../app/controls/platform");
const { createKeys } = require("../app/controls/windows");
const visibility = require("../app/visibility");
const { Subscription } = require("../app/codex");
const { Gemini } = require("../app/gemini");
const { windowsApps, openWindowsApp } = require("../app/windows-apps");

// Run the real request, review and input code on a simulated Windows desktop.
// Time only passes while Opensky waits, so every race here happens every time.
const [ENTER, SHIFT, CTRL, A, N] = [13, 16, 17, 65, 78];
function desktop(t, { locale = "en", gap = 8, access } = {}) {
  const state = {
    now: 0,
    gap, // How long Windows names no window while another one takes over.
    front: "bar",
    barFocused: true,
    down: new Set(),
    strokes: 0,
    clicks: 0, // How often the person pressed a mouse button.
    frame: 1,
    sent: [],
    opened: [],
    shortcuts: new Map(),
    ended: [],
    marks: [],
  };
  const events = [];
  // Something that happens on the desktop, `ms` from now.
  state.later = (ms, run) => {
    events.push({ at: state.now + ms, run });
    events.sort((a, b) => a.at - b.at);
  };
  const pass = async (ms = 0) => {
    const until = state.now + ms;
    while (events[0]?.at <= until) {
      const { at, run } = events.shift();
      state.now = Math.max(state.now, at);
      run();
    }
    state.now = Math.max(state.now, until);
  };
  t.mock.method(performance, "now", () => state.now);
  // Windows names no window until the new one has taken the keyboard, except
  // for the taskbar, which has it for a moment in between.
  state.switchTo = (window) => {
    state.front = null;
    state.barFocused = false;
    const turn = (state.turn = {});
    const passes = (window, ms) =>
      state.later(ms, () => {
        if (state.turn === turn) state.front = window;
      });
    if (state.gap < Infinity) {
      passes("taskbar", state.gap / 3);
      passes(null, (state.gap * 2) / 3);
    }
    state.later(state.gap, () => {
      if (state.turn === turn) state.front = window;
    });
    return 1;
  };
  const held = guard.windowsKeyboard((key) =>
    state.down.has(key) ? -32768 : 0,
  );
  const time = { delay: pass, now: () => state.now };
  const driver = {
    active: () => state.front,
    passing: (window) => window === "taskbar",
    standing: (window) => !!window && !state.closed?.includes(window),
    cloaked: (window) => !!state.cloaked?.includes(window),
    latest: () => state.latest ?? null,
    // A press that brought another window to the front shows only while it's down.
    clicks: () => {
      if (state.down.has(1) && !state.counted) state.clicks++;
      state.counted = state.down.has(1);
      return state.clicks;
    },
    strokes: () => state.strokes,
    focus: (window) => state.switchTo(state.lands ?? window),
    typing: () => guard.windowsTyping(held),
    beginInput: held.begin,
    keyStuck: held.stuck,
    pressing: () => [1, 2, 4].some((button) => held(button) < 0),
    enterHeld: () => held(ENTER) < 0,
    heldKeys: () => [...guard.windowsKeys(held)],
    waitForEnterRelease: (options) =>
      guard.waitForEnterRelease(held, { ...time, ...options }),
    waitForApprovalRelease: (options) =>
      guard.waitForApprovalRelease(held, { ...time, ...options }),
    press: (key) => state.sent.push([state.front, key]),
    type: (text) => {
      state.sent.push([state.front, text]);
      state.onType?.(text);
    },
    // Where each window is, in pixels. Unset, Windows doesn't say.
    frameOf: (window) => state.places?.[window] ?? null,
    desktop: (window) => window === "desktop",
    cursorPixels: () => state.at ?? { x: 500, y: 500 },
    monitorPixels: (estimate) => state.pixels ?? estimate,
    letForward() {},
    move() {},
    click: () => {
      state.sent.push(["click"]);
      state.clicks++; // Windows counts Opensky's own presses too.
      state.onClick?.();
    },
  };
  const bar = {
    isDestroyed: () => false,
    isFocused: () => state.barFocused,
    isVisible: () => state.barVisible ?? true,
    getBounds: () => state.barAt ?? { x: 380, y: 7, width: 240, height: 42 },
    setBounds: (place) => (state.barAt = place),
    blur() {
      // Windows can leave the bar focused after this.
      if (!state.stubborn) state.switchTo("next");
    },
    hide: () => state.switchTo("next"),
    showInactive() {},
    webContents: {
      send(_, name, data) {
        if (name === "end") {
          state.ended.push({ ...data.notice, ...data });
          state.onEnd?.();
        }
        if (name === "media" && state.picture)
          ipcMain.emit(
            "result",
            { sender: bar.webContents },
            data.id,
            state.picture(data),
          );
      },
    },
  };
  const ipcMain = new EventEmitter();
  ipcMain.handle = (name, handler) => {
    if (name === "voice")
      state.startVoice = (automatic) =>
        handler({ sender: bar.webContents }, automatic);
    if (name === "openSetup")
      state.openSetup = (step) => handler({ sender: bar.webContents }, step);
  };
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  const mocks = {
    electron: {
      app: {
        commandLine: { appendSwitch() {} },
        requestSingleInstanceLock: () => false,
        quit() {},
        on() {},
      },
      shell: {
        async openExternal(url) {
          state.opened.push(url);
          await state.onOpen?.();
        },
      },
      ipcMain,
      systemPreferences: {
        getMediaAccessStatus: () => state.microphone ?? "granted",
      },
      globalShortcut: {
        register: (key, run) => state.shortcuts.set(key, run),
        unregister: (key) => state.shortcuts.delete(key),
        isRegistered: (key) => state.shortcuts.has(key),
      },
      screen: {
        getPrimaryDisplay: () => state.display ?? { id: 1, bounds },
        getAllDisplays: () => state.displays ?? [{ id: 1, bounds }],
        getCursorScreenPoint: () => state.cursor ?? { x: 500, y: 500 },
        getDisplayMatching: (rect) => nearest(state.displays, rect),
        getDisplayNearestPoint: ({ x, y }) =>
          nearest(state.displays, { x, y, width: 1, height: 1 }),
        screenToDipRect: (_, rect) => rect,
        screenToDipPoint: (p) => ({
          x: Math.round(p.x / (state.display?.scaleFactor || 1)),
          y: Math.round(p.y / (state.display?.scaleFactor || 1)),
        }),
        dipToScreenPoint: (point) => ({
          x: Math.round(point.x * (state.display?.scaleFactor || 1)),
          y: Math.round(point.y * (state.display?.scaleFactor || 1)),
        }),
        dipToScreenRect: (_, rect) =>
          state.toPixels?.(rect) ??
          (state.display ? { ...rect, width: 2561, height: 1440 } : rect),
      },
    },
    // Nothing really opens.
    "node:child_process": {
      ...require("node:child_process"),
      spawn(file) {
        state.opened.push(file);
        const child = new EventEmitter();
        child.unref = () => {};
        queueMicrotask(() => child.emit("spawn"));
        return child;
      },
    },
    "./native": driver,
    "./setup-window": {},
    "./presence": {},
    "./windows-apps": {
      windowsApps,
      // Exercise the installed-app launcher without touching the real disk.
      openWindowsApp: (name) =>
        openWindowsApp(name, {
          env: { LOCALAPPDATA: "D:\\Profile" },
          exists: (file) =>
            file === "D:\\Profile\\Google\\Chrome\\Application\\chrome.exe",
          installed: () => false,
          run: mocks["node:child_process"].spawn,
        }),
    },
    "./visibility": {
      ...visibility,
      letGo: (...args) => visibility.letGo(...args, "win32"),
    },
    "./updates": { Updates: class {} },
    "./codex": {
      Subscription: class {
        async ask(text) {
          state.question = text;
        }
      },
    },
    "./controls/platform": {
      platformAccess: () =>
        access ?? {
          close: (options) => state.onClose?.(options),
          warm: () => state.onWarm?.(),
          run: async (op, args) => state[op]?.(args) ?? null,
        },
    },
    "./controls/forward-mac": { bringForward: async () => false },
    "./controls/front": {
      ...require("../app/controls/front"),
      frontApp: () =>
        state.front && {
          id: state.app ?? state.front,
          name: state.front,
        },
    },
    "./controls/review": {
      reviewing: () => false,
      reviewCount: () => 0,
      patchMatches: (a, b, step) => state.patchMatches?.(a, b, step) ?? a === b,
      async approve(proposal, __, { onShortcut }) {
        state.proposal = proposal;
        state.asked = true;
        if (state.answer === "keys") onShortcut();
        state.onAnswer?.();
        return true;
      },
    },
    "node:timers/promises": { setTimeout: pass },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  const boot = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = { provider: "google", reviewMode: "all" };
      bar = state.bar;
      locale = state.locale;
      previous = "editor";
      visibility = { park: () => false, restore() {} };
      overlay = { isDestroyed: () => false, isVisible: () => true, hide() {},
        setBounds() {}, showInactive() {}, setContentProtection() {},
        webContents: { send: (_, mark, pixel) => {
          if (!mark) return;
          state.marks.push(mark.text);
          state.onMark?.(mark,pixel);
        } } };
      guard.read = async () => String(state.frame);
      guard.delay = delay;
      live = { rate: 16000, interrupt: cancel, close() {},
        async ask(text) { state.question = text; arm(); } };
      return {
        run, act, stop, arm, finish, rested, choose,
        selectScreen(id) {
          settings = () => ({ screens: workScreen.options() });
          return change("workScreen", id);
        },
        command: text => ipcMain.listeners("command")[0]({ sender: bar.webContents }, text),
        carry: () => ipcMain.listeners("next")[0]({ sender: bar.webContents }, "carry"),
        next: (act) => ipcMain.listeners("next")[0]({ sender: bar.webContents }, act),
        set setup(value) { setup = value; },
        set presence(value) { presence = value; },
        hide: () => ipcMain.listeners("hide")[0](),
        point: (text) => guard.point(text),
        shared: () => shared().id,
        cancel: () => cancel(),
        place: () => followScreen(),
        reads() {
          guard.access.focus = async () => state.focused?.();
        },
        // Like an AI's answer to the picture it was just given.
        async bound(steps) {
          await this.look();
          return bindScreen(await guard.read(), {
            guard, act, shared, reviewing, reviewCount, media, patchMatches,
          })(steps);
        },
        see(background, working) {
          live = null;
          config.provider = "here";
          return connect().frame(background, working);
        },
        // What a live conversation does once it hears a whole request.
        async answer(frame, steps) {
          guard.saw(frame, guard.hands());
          await guard.observe(frame, false);
          return live.bind(frame)(steps);
        },
        workOn(id) {
          workScreen.choose(id);
          guard.access.focus = async () => state.focused?.();
        },
        runDisconnected(text) {
          live = null;
          config.provider = "chatgpt";
          return run(text);
        },
        // The AI gets a picture first.
        async look() {
          const frame = await guard.read();
          guard.saw(frame, guard.hands());
          await guard.observe(frame);
        },
        listen: (automatic = false) => startListening(epoch, automatic),
        chatVoice(client) {
          config.provider = "chatgpt";
          Object.assign(live, client);
          return state.startVoice();
        },
        localVoice() {
          live = null;
          config.provider = "here";
          visibility = new Visibility(bar);
          return connect();
        },
        liveVideo() {
          live = null;
          config.provider = "gemini";
          providerEnv.GEMINI_API_KEY = "synthetic";
          return connect();
        },
        open: () => show({ listen: false }),
        hang: () => bar.setBounds(layout.place(primary().workArea, null)),
        typing: () => ipcMain.listeners("warm")[0]({}),
        barFocused: () => barFocused(),
        barTyped: (input) => barTyped(input),
        set busy(value) { busy = value; },
        set asks(value) { config.reviewMode = value; },
        set previous(value) { previous = value; },
        get voice() { return voice; },
        get connected() { return !!live; },
      };`,
    [
      "require",
      "process",
      "state",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
    ],
    { filename },
  );
  const api = boot(
    (name) => mocks[name] ?? load(name),
    { platform: "win32", env: {}, argv: [] },
    Object.assign(state, { bar, locale }),
    (run, ms) => {
      if (ms !== 600) return;
      const timer = {};
      state.later(ms, () => !timer.over && run());
      return timer;
    },
    (timer) => timer && (timer.over = true),
    (tick, ms) => {
      const timer = {};
      // The slow ones only run when a test says so.
      if (ms > 10) state.tick = tick;
      else
        (function next() {
          state.later(ms, () => timer.over || (tick(), next()));
        })();
      return timer;
    },
    (timer) => timer && (timer.over = true),
  );
  // The window that had the keyboard before the bar took it.
  state.previousWindow = (window) => {
    api.previous = window;
    bar.blur = () => state.switchTo(window);
    bar.hide = () => state.switchTo(window);
  };
  return Object.assign(state, { driver, api, pass });
}
// The display that shows most of a rectangle, like Electron.
function nearest(displays, { x, y, width, height }) {
  const shared = ({ bounds: b }) =>
    Math.max(0, Math.min(x + width, b.x + b.width) - Math.max(x, b.x)) *
    Math.max(0, Math.min(y + height, b.y + b.height) - Math.max(y, b.y));
  return displays.toSorted((a, b) => shared(b) - shared(a))[0];
}
// Press Enter in the bar and hold it as long as people do.
function submit(desk, text, { hold = 90, keys = [ENTER] } = {}) {
  for (const key of keys) desk.down.add(key);
  desk.later(hold, () => desk.down.delete(ENTER));
  return desk.api.run(text);
}
const ends = (desk) => desk.ended.map(({ kind }) => kind);

test("Windows distinguishes listening from a Live request on the same screen stream", async (t) => {
  const desk = desktop(t);
  const phases = [];
  desk.picture = ({ kind, arg }) => {
    phases.push([kind, arg]);
    return "data:image/jpeg;base64,YWJj";
  };
  const client = desk.api.liveVideo();
  await client.frame(true, false);
  await client.frame(true, true);
  await client.frame(false, true);
  assert.deepEqual(phases, [
    ["frame", "listening"],
    ["frame", "request"],
    ["frame", undefined],
  ]);
});

const lost = "Gemini Live disconnected. Start again to reconnect.";
test("a connection that drops after the answer doesn’t replace it with a problem", async (t) => {
  const desk = desktop(t);
  const connected = () => {
    const client = desk.api.liveVideo();
    client.voiceReady = async () => {};
    return client;
  };
  connected().fail(lost);
  assert.deepEqual(desk.ended, []);
  assert.equal(desk.api.connected, false, "the next request connects again");
  // During a request or a conversation, people have to know.
  const working = connected();
  working.ask = async () => working.fail(lost);
  await submit(desk, "What is on my screen?");
  assert.deepEqual(ends(desk), ["notice"]);
  const listening = connected();
  await desk.api.listen();
  assert.equal(desk.api.voice, true);
  listening.fail(lost);
  assert.equal(desk.api.voice, false);
  assert.deepEqual(ends(desk), ["notice", "notice"]);
});

test("a connection that drops just after Enter doesn’t take the new request along", async (t) => {
  const asked = [];
  t.mock.method(Gemini.prototype, "ask", async (text) => asked.push(text));
  for (const text of ["What is on my screen?", "scroll down"]) {
    const desk = desktop(t);
    const client = desk.api.liveVideo();
    desk.driver.scroll = (dy) => desk.sent.push(["scroll", dy]);
    desk.later(40, () => client.fail(lost));
    await submit(desk, text);
    assert(!ends(desk).includes("notice"), text);
    // Quick commands need no AI. Everything else connects again.
    if (text === "scroll down") assert.equal(desk.sent[0]?.[0], "scroll");
    else assert.equal(desk.api.connected, true);
  }
  assert.deepEqual(asked, ["What is on my screen?"]);
});

test("a connection that drops while Opensky looks for a late result keeps the answer", async (t) => {
  const desk = working(t);
  const client = desk.api.localVoice();
  await desk.api.look();
  await desk.api.act([{ ...click, action: "double_click" }]);
  await desk.api.look();
  desk.api.busy = true;
  desk.later(300, () => client.fail(lost));
  desk.later(500, () => desk.frame++);
  await client.done("Opened it");
  assert.deepEqual(ends(desk), ["done"]);
});

test("voice doesn’t start listening on a connection that just dropped", async (t) => {
  const desk = desktop(t);
  const client = desk.api.liveVideo();
  client.voiceReady = async () => {};
  // It connects, and drops while the window underneath gets the keyboard back.
  desk.driver.cloaked = () => client.fail("Gemini Live connection timed out.");
  await desk.api.listen();
  assert.equal(desk.api.voice, false);
  assert.deepEqual(ends(desk), ["notice"]);
});

test("a paused local lookup cannot start a new AI request", async (t) => {
  const text = "point to Save";
  for (const pause of [false, true]) {
    const desk = desktop(t);
    desk.snapshot = async () => {
      if (pause) desk.barFocused = true;
      await desk.tick();
      return null;
    };
    await desk.api.runDisconnected(text);
    assert.deepEqual(ends(desk), pause ? ["paused"] : []);
    assert.equal(desk.question, pause ? undefined : text);
  }
});

for (const [name, key] of [
  ["Hangul", 0x15],
  ["Kanji", 0x19],
  ["Caps Lock", 0x14],
  ["F13", 0x7c],
  ["Play/Pause", 0xb3],
]) {
  test(`a latched ${name} key allows a typed request, a fresh press pauses it`, async (t) => {
    const desk = desktop(t);
    desk.down.add(key);
    const question = "Describe this window. Do not click or type.";
    await submit(desk, question);
    assert.deepEqual(desk.ended, []);
    assert.equal(desk.question, question);
    await desk.tick();
    desk.down.delete(key);
    await desk.tick();
    assert.deepEqual(desk.ended, []);
    desk.down.add(key);
    await desk.tick();
    assert.deepEqual(ends(desk), ["paused"]);
    assert.deepEqual(desk.sent, []);
  });

  test(`a latched ${name} key does not hide typing during voice requests`, async (t) => {
    for (const pressed of [A, SHIFT, 27]) {
      const desk = desktop(t);
      desk.down.add(key);
      await desk.api.listen();
      await desk.pass(50);
      desk.api.arm();
      await desk.tick();
      assert.deepEqual(desk.ended, []);
      desk.down.add(pressed);
      await desk.tick();
      assert.deepEqual(ends(desk), ["paused"]);
      assert.deepEqual(desk.sent, []);
    }
  });
}

for (const gap of [0, 8, 60, 250])
  test(`a typed command survives ${gap} ms without a foreground window`, async (t) => {
    const desk = desktop(t, { gap });
    await submit(desk, "label test");
    assert.deepEqual(ends(desk), ["done"]);
    assert.deepEqual(desk.marks, ["test"]);
    const keys = desktop(t, { gap });
    await submit(keys, "zoom in");
    assert.deepEqual(ends(keys), ["done"]);
    assert.deepEqual(keys.sent, [["editor", "primary+="]]);
  });

test("a key command sent with the arrow waits for its window too", async (t) => {
  const desk = desktop(t, { gap: 60 });
  await desk.api.run("zoom in");
  assert.deepEqual(ends(desk), ["done"]);
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
  // Any other window than the one people came from still stops it.
  const other = desktop(t, { gap: 60 });
  other.lands = "chat";
  await other.api.run("zoom in");
  assert.equal(other.ended.length, 1);
  assert.notEqual(other.ended[0].kind, "done");
  assert.deepEqual(other.sent, []);
});

test("a bar that Windows won’t let go of still hands over", async (t) => {
  const desk = desktop(t);
  desk.stubborn = true;
  desk.driver.focus = () => {
    if (!desk.barFocused) return desk.switchTo("editor");
    return 0;
  };
  await submit(desk, "zoom in");
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
});

// Windows accepted SetForegroundWindow, but Electron can take a little
// longer to report the bar losing focus, even after hide/showInactive.
function slowBlur(t, until) {
  const desk = desktop(t);
  const focused = desk.bar.isFocused;
  desk.bar.isFocused = () => desk.now < until || focused();
  return desk;
}

test("a slow bar blur does not cancel an untouched Windows description request", async (t) => {
  const text = "Describe this window. Do not click or type.";
  for (const [until, hold] of [
    [20, 90],
    [80, 20],
    [80, 0],
  ]) {
    const desk = slowBlur(t, until);
    if (hold) await submit(desk, text, { hold });
    else await desk.api.run(text);
    assert.equal(desk.question, text);
    assert.ok(desk.now >= until);
    assert.equal(desk.front, "editor");
    await desk.tick();
    assert.deepEqual(desk.ended, []);
    assert.deepEqual(desk.sent, []);
  }
});

test("a stuck Ctrl key still pauses, and the pause says what to do", async (t) => {
  const desk = desktop(t);
  desk.down.add(CTRL);
  await desk.api.command("Describe this window.");
  await desk.tick();
  assert.deepEqual(ends(desk), ["notice"]);
  assert.match(desk.ended[0].text, /still held down.*Ctrl, Shift and Alt/);
  assert.equal(desk.ended[0].right.act, "carry");
  // Pressing it once lets go of it. Then the request goes on.
  desk.down.delete(CTRL);
  desk.question = undefined;
  await desk.api.carry();
  await desk.tick();
  assert.match(desk.question, /Describe this window/);
  assert.equal(desk.ended.length, 1);
  // A key pressed during the request is still the person taking over.
  desk.down.add(CTRL);
  await desk.tick();
  assert.deepEqual(ends(desk), ["notice", "paused"]);
  assert.deepEqual(desk.sent, []);
});

test("a bar opened from an empty desktop can hand over before speech", async (t) => {
  const desk = desktop(t);
  desk.api.previous = undefined;
  await desk.api.listen();
  await desk.pass(50);
  desk.stubborn = true;
  desk.front = "bar";
  desk.barFocused = true;
  desk.api.barFocused();
  // Windows takes a moment to say that the bar let go.
  const focused = desk.bar.isFocused;
  const until = desk.now + 60;
  desk.bar.isFocused = () => desk.now < until || focused();
  desk.api.arm();
  await desk.pass(45);
  await desk.tick();
  assert.deepEqual(desk.ended, []);
  // One that never lets go still pauses.
  desk.bar.isFocused = () => true;
  desk.api.barFocused();
  desk.api.arm();
  await desk.tick();
  assert.deepEqual(ends(desk), ["paused"]);
});

test("a slow bar blur never excuses new input, refocus, Stop or a different window", async (t) => {
  for (const interrupt of [
    (d) => d.down.add(A),
    (d) => d.down.add(1),
    (d) => d.api.stop(),
    (d) => d.api.barFocused(),
    (d) => d.switchTo("chat"),
  ]) {
    const desk = slowBlur(t, 80);
    desk.later(15, () => interrupt(desk));
    await submit(desk, "Describe this window.", { hold: 20 });
    assert.equal(desk.question, undefined);
    assert.deepEqual(desk.sent, []);
  }
  const stuck = slowBlur(t, Infinity);
  await submit(stuck, "Describe this window.");
  assert.equal(stuck.question, undefined);
  assert.deepEqual(ends(stuck), ["paused"]);
  assert.ok(stuck.now <= 1000);
});

test("a late Windows blur lets voice start and the first spoken request run", async (t) => {
  const manual = slowBlur(t, 85);
  assert.ok(await manual.api.listen());
  assert.ok(manual.now >= 85);
  assert.deepEqual(manual.ended, []);
  for (const immediate of [false, true]) {
    const desk = slowBlur(t, 85);
    assert.ok(await desk.api.listen(true));
    desk.api.arm();
    if (immediate) {
      await desk.api.act([{ action: "press", text: "primary+=" }], true);
      assert.deepEqual(desk.sent, [["editor", "primary+="]]);
    } else {
      await desk.pass(45);
      await desk.tick();
      assert.deepEqual(desk.sent, []);
    }
    assert.ok(desk.now >= 85);
    assert.deepEqual(desk.ended, []);
  }
});

test("changing focus or stopping during the first spoken request prevents input", async (t) => {
  for (const interrupt of [
    (d) => d.api.stop(),
    (d) => d.api.barFocused(),
    (d) => d.switchTo("chat"),
    () => {},
  ]) {
    const desk = slowBlur(t, Infinity);
    await desk.api.listen(true);
    desk.later(25, () => interrupt(desk));
    desk.api.arm();
    await assert.rejects(
      desk.api.act([{ action: "press", text: "primary+=" }], true),
    );
    assert.deepEqual(desk.sent, []);
    assert.ok(desk.now <= 500);
  }
});

test("Opensky's own Escape never stops it, even if another app looks at each key first", async (t) => {
  const escape = { action: "press", text: "escape" };
  // How long a text expander or a keyboard remapper keeps the key.
  for (const kept of [0, 10, 100]) {
    const desk = slowBlur(t, 1);
    const arrive = (key) => {
      const own = desk.shortcuts.get("Escape");
      if (own) own();
      else desk.sent.push([desk.front, key]);
    };
    desk.driver.press = (key) => desk.later(kept, () => arrive(key));
    assert.ok(await desk.api.listen(true));
    desk.api.arm();
    assert(desk.shortcuts.has("Escape"));
    await desk.api.act([escape], true);
    await desk.api.act([escape], true);
    assert.deepEqual(desk.sent, [
      ["editor", "escape"],
      ["editor", "escape"],
    ]);
    assert.deepEqual(desk.ended, []);
    // Then the person's own Escape stops it as before.
    arrive("escape");
    assert.deepEqual(ends(desk), ["note"]);
    assert.equal(desk.sent.length, 2);
  }
});

test("Stop still counts while Opensky's own Escape is on its way", async (t) => {
  const desk = slowBlur(t, 1);
  assert.ok(await desk.api.listen(true));
  desk.api.arm();
  desk.driver.press = () => desk.later(50, () => desk.api.stop());
  const steps = [
    { action: "press", text: "escape" },
    { action: "press", text: "tab" },
  ];
  await assert.rejects(desk.api.act(steps, true));
  assert.equal(desk.shortcuts.has("Escape"), false);
});

// What really is a takeover, during the moment without a window and after it.
for (const [name, happen] of Object.entries({
  "another window": (desk) => desk.switchTo("chat"),
  "another key": (desk) => desk.down.add(A),
  "a mouse button": (desk) => desk.down.add(1),
  "opening the bar": (desk) => {
    desk.turn = null;
    desk.front = "bar";
    desk.barFocused = true;
  },
  Stop: (desk) => desk.api.stop(),
}))
  for (const [at, hold] of [
    [4, 90],
    [30, 90],
    [60, 20], // Enter is up already, but no window has arrived.
  ])
    test(`${name} after ${at} ms stops a typed command`, async (t) => {
      const desk = desktop(t, { gap: hold === 20 ? 200 : 20 });
      desk.later(at, () => happen(desk));
      await submit(desk, "zoom in", { hold });
      assert.deepEqual(desk.sent, []);
      assert(!ends(desk).includes("done"));
      assert.equal(desk.ended.length, name === "Stop" ? 0 : 1);
    });

test("the taskbar only gets keys that were meant for it", async (t) => {
  // It keeps the keyboard, such as after the last window closed.
  const stays = desktop(t);
  stays.lands = "taskbar";
  await submit(stays, "zoom in");
  assert.deepEqual(stays.sent, []);
  assert.equal(stays.ended.length, 1);
  // People really were there. Then nobody has to wait for another window.
  const meant = working(t);
  meant.front = "taskbar";
  await meant.api.act([type], true);
  assert.deepEqual(
    meant.sent.map(([window]) => window).join(),
    "taskbar,taskbar",
  );
  assert(meant.now < 900, "waited " + meant.now + " ms");
});

test("a window that never arrives stops a typed command in time", async (t) => {
  const desk = desktop(t, { gap: Infinity });
  await submit(desk, "zoom in");
  assert.deepEqual(desk.sent, []);
  assert.equal(desk.ended[0].title, "Paused");
  assert(desk.now <= 1000, "waited " + desk.now + " ms");
});

test("the last letter may still be lifting when Enter is pressed", async (t) => {
  const desk = desktop(t);
  desk.later(40, () => desk.down.delete(N));
  await submit(desk, "zoom in", { keys: [N, ENTER] });
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
  // Pressing it again, or never letting go, isn't.
  const again = desktop(t);
  again.later(40, () => again.down.delete(N));
  again.later(60, () => again.down.add(N));
  await submit(again, "zoom in", { keys: [N, ENTER] });
  const stuck = desktop(t);
  await submit(stuck, "zoom in", { keys: [N, ENTER] });
  assert.deepEqual([...again.sent, ...stuck.sent], []);
});

const type = { action: "type", text: "hi" };
const press = { action: "press", text: "enter" };
const click = { action: "click", x: 500, y: 500 };

test("Windows keeps the keyboard reader warm between requests and releases it on Stop", async (t) => {
  const desk = working(t);
  const closes = [];
  desk.onClose = (options) => closes.push(!!options?.keepWarm);
  await desk.api.run("label Here");
  assert.deepEqual(closes, [true, true]);
  desk.api.stop();
  assert.equal(closes.at(-1), false);
  // The bar can still be open. Listening again gets a new one ready, before the
  // first picture needs it.
  let warmed = 0;
  desk.onWarm = () => void warmed++;
  desk.api.localVoice().voiceReady = async () => {};
  assert(await desk.api.listen());
  assert.equal(warmed, 1);
  // So does typing.
  desk.api.stop();
  desk.api.typing();
  assert.equal(warmed, 2);
});

// A request whose answer arrives long after the bar let go of the keyboard.
function working(t, options) {
  const desk = desktop(t, options);
  desk.front = "editor";
  desk.barFocused = false;
  return desk;
}

// Use the real Windows reader and its startup handshake with a synthetic
// desktop. Selecting a screen ends the session and closes the previous reader.
function extended(t, id = 2) {
  const children = [];
  const reader = createKeys(() => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      exitCode: null,
      kill() {
        this.killed = true;
      },
    });
    children.push(child);
    child.stdin.on("data", (data) => {
      const { id, self } = JSON.parse(data);
      setImmediate(() => {
        if (child.killed) return;
        if (!self) desk.onStartup?.(child);
        const focus = self ? desk.focused() : null;
        child.stdout.write(JSON.stringify({ id, focus }) + "\n");
      });
    });
    return child;
  });
  const access = new Access(null, undefined, new Access(reader, 2000));
  t.after(() => access.close());
  const desk = desktop(t, { access });
  desk.children = children;
  desk.displays = [0, -2048].map((x, index) => ({
    id: index + 1,
    scaleFactor: 1.25,
    bounds: { x, y: 0, width: 2048, height: 1152 },
  }));
  desk.display = desk.displays[0];
  desk.toPixels = ({ x, y, width, height }) => ({
    x: x * 1.25,
    y: y * 1.25,
    width: width * 1.25,
    height: height * 1.25,
  });
  const frame = { x: id === 1 ? 0 : -2560, y: 0, width: 2560, height: 1440 };
  desk.focused = () => ({ window: "a".repeat(64), frame });
  access.warm();
  desk.api.selectScreen(id);
  assert.equal(children[0].killed, true);
  return desk;
}

test("selecting either extended Windows display allows the first local launch at 125%", async (t) => {
  for (const id of [1, 2]) {
    const desk = extended(t, id);
    desk.onStartup = () => {
      desk.cursor = { x: -1200, y: 400 };
    };
    desk.later(200, () => {
      desk.app = "notepad.exe";
    });
    await submit(desk, "open Notepad");
    assert.deepEqual(desk.ended, [{ kind: "done", text: "Done" }]);
    assert.deepEqual(desk.opened, ["notepad.exe"]);
    assert.equal(desk.question, undefined);
    assert.deepEqual(desk.sent, []);
    assert.equal(desk.children.length, 2);
  }
});

test("a focus pause identifies the selected screen without naming an unverified app", async (t) => {
  for (const id of [1, 2]) {
    const desk = extended(t, id);
    desk.displays[id - 1].label = "Private monitor name";
    desk.focused = () => null;
    await submit(desk, "open Notepad");
    const notice = desk.ended[0];
    assert.equal(
      notice.text,
      "Click the window you want to use on " +
        (id === 1 ? "Main screen" : "Screen 2") +
        " (2048 × 1152), then choose Carry on.",
    );
    assert.deepEqual([...desk.sent, ...desk.opened], []);
  }
});

test("Carry on can check focus again after a genuine off-screen pause", async (t) => {
  const desk = extended(t);
  const selected = desk.focused;
  desk.focused = () => ({
    ...selected(),
    frame: { ...selected().frame, x: 0 },
  });
  await desk.api.command("zoom in");
  assert.match(
    desk.ended[0].text,
    /window you want to use on Screen 2 \(2048 × 1152\)/,
  );
  assert.deepEqual(desk.sent, []);
  desk.focused = selected;
  await desk.api.carry();
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
  assert.deepEqual(ends(desk), ["notice", "done"]);
});

test("Stop, a new display selection or takeover during Windows startup prevents a launch", async (t) => {
  for (const interrupt of [
    (d) => d.api.stop(),
    (d) => d.api.selectScreen(1),
    (d) => d.api.barFocused(),
    (d) => (d.front = "chat"),
    (d) => d.strokes++,
    (d) => d.clicks++,
    (d) => d.down.add(A),
    (d) => d.down.add(1),
  ]) {
    const desk = extended(t);
    let interrupted = false;
    desk.onStartup = () => {
      interrupted = true;
      interrupt(desk);
    };
    await submit(desk, "open Notepad");
    assert(interrupted);
    assert.deepEqual([...desk.sent, ...desk.opened], []);
    assert(!ends(desk).includes("done"));
  }
});

test("Windows startup cannot substitute for a verified target on the selected screen", async (t) => {
  for (const fail of ["reader", "unknown", "spanning", "other display"]) {
    const desk = extended(t);
    const selected = desk.focused();
    if (fail === "reader") desk.onStartup = (child) => child.emit("close", 1);
    else if (fail === "unknown") desk.focused = () => null;
    else
      desk.focused = () => ({
        ...selected,
        frame: { ...selected.frame, x: fail === "spanning" ? -500 : 0 },
      });
    await submit(desk, "open Notepad");
    assert.match(
      desk.ended[0].text,
      /window you want to use on Screen 2 \(2048 × 1152\)/,
    );
    assert.deepEqual([...desk.sent, ...desk.opened], []);
    assert.equal(desk.children.length, 2);
  }
});

test("a late Windows startup reply cannot release a timed-out command", async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms) => {
    assert.equal(ms, 4800);
    return deadline.signal;
  });
  const desk = extended(t);
  desk.onStartup = () => deadline.abort();
  desk.focused = () => assert.fail("read focus after the deadline");
  await submit(desk, "open Notepad");
  assert.match(
    desk.ended[0].text,
    /window you want to use on Screen 2 \(2048 × 1152\)/,
  );
  assert.deepEqual([...desk.sent, ...desk.opened], []);
  assert.equal(desk.children[1].killed, true);
});

test("a local click or scroll stays on the selected display while Windows starts the reader", async (t) => {
  for (const text of ["click", "scroll down"]) {
    for (const x of [-1, 600]) {
      const desk = extended(t, 1);
      desk.driver.scroll = () => desk.sent.push(["scroll"]);
      desk.onStartup = () => {
        desk.at = { x, y: 400 };
      };
      await submit(desk, text);
      assert.equal(desk.sent.length, x < 0 ? 0 : 1);
      assert.deepEqual(ends(desk), x < 0 ? ["notice"] : ["done"]);
    }
  }
});

// A video editor fills the display to the left. Someone is typing in the
// foreground app on the right. No real pointer, keyboard or display is used.
function twoScreens(t) {
  const desk = working(t);
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  desk.displays = [
    { id: 1, bounds },
    { id: 2, bounds: { ...bounds, x: -1000 } },
  ];
  desk.focused = () => ({
    window: "notes",
    frame: bounds,
    field: { ...bounds, id: "draft" },
  });
  desk.front = "notes";
  desk.api.workOn(2);
  desk.snapshot = ({ at } = {}) => {
    desk.anchor = at;
    return {
      window: "video",
      controls: [
        {
          role: "button",
          id: "play",
          name: "Play",
          x: -550,
          y: 450,
          width: 100,
          height: 100,
        },
      ],
    };
  };
  desk.pressed = [];
  desk.press = (target) => {
    desk.pressed.push(target);
    desk.frame++;
    return true;
  };
  desk.driver.move = () => assert.fail("must not borrow the mouse");
  return desk;
}

test("voice can press a verified button while I type on the other screen", async (t) => {
  const desk = twoScreens(t);
  await desk.api.listen();
  await desk.api.look();
  desk.down.add(A);
  desk.api.arm();
  await desk.tick();
  assert.deepEqual(ends(desk), []);
  await desk.api.act([click]);
  assert.deepEqual(desk.anchor, { x: -500, y: 500 });
  assert.equal(desk.proposal.item.name, "Play");
  assert.ok(!desk.proposal.app, "the app I am typing in is not the editor");
  assert.equal(desk.pressed.length, 1);
  assert.equal(desk.pressed[0].window, "video");
  assert.deepEqual(desk.pressed[0].at, desk.anchor);
  assert.equal(desk.front, "notes");
  assert.deepEqual(desk.sent, []);
});

test("voice can answer and press a button in another visible app on a single screen", async (t) => {
  const desk = twoScreens(t);
  desk.api.workOn(1);
  desk.displays.pop();
  desk.focused = () => ({
    window: "notes",
    frame: { x: 0, y: 0, width: 350, height: 800 },
  });
  desk.snapshot = ({ at } = {}) =>
    at
      ? {
          window: "video",
          controls: [
            {
              role: "button",
              id: "play",
              name: "Play",
              x: 450,
              y: 450,
              width: 100,
              height: 100,
            },
          ],
        }
      : { window: "notes", controls: [] };
  await desk.api.listen();
  await desk.api.look();
  desk.down.add(A);
  desk.api.arm();
  await desk.tick();
  assert.deepEqual(ends(desk), []);
  await desk.api.act([{ action: "wait" }, click]);
  assert.equal(desk.pressed.length, 1);
  assert.equal(desk.pressed[0].window, "video");
  assert.deepEqual(desk.pressed[0].at, { x: 500, y: 500 });
  // A later picture in this turn must keep looking at the editor.
  let stayed;
  desk.snapshot = ({ at }) => {
    stayed = at;
    return { window: "replacement", controls: [] };
  };
  await desk.api.look();
  await assert.rejects(desk.api.act([click]), /Paused/);
  assert.deepEqual(stayed, { x: 500, y: 500 });
  assert.equal(desk.pressed.length, 1);
  // Lifting a key momentarily does not free up the keyboard for the model.
  desk.down.delete(A);
  await assert.rejects(desk.api.act([type]), /Paused/);
  assert.deepEqual(desk.sent, []);
});

test("a voice request never clicks where I am typing or launches an app between keystrokes", async (t) => {
  const desk = twoScreens(t);
  desk.api.workOn(1);
  desk.displays.pop();
  desk.snapshot = () => ({ window: "notes", controls: [] });
  await desk.api.listen();
  await desk.api.look();
  desk.down.add(A);
  desk.api.arm();
  await desk.tick();
  desk.down.delete(A);
  await assert.rejects(desk.api.act([click]), /Paused/);
  await assert.rejects(
    desk.api.act([{ action: "open", text: "notes" }]),
    /Paused/,
  );
  assert.deepEqual([...desk.pressed, ...desk.sent, ...desk.opened], []);
});

test("off-screen keys, unknown buttons and pointer fallbacks never reach my app", async (t) => {
  for (const step of [
    type,
    press,
    click,
    { ...click, x: 900 },
    { action: "scroll", dy: 100 },
    { action: "open", text: "notes" },
  ]) {
    const desk = twoScreens(t);
    desk.press = () => "unsent";
    await desk.api.look();
    await assert.rejects(desk.api.act([step]), /Paused/);
    assert.deepEqual([...desk.sent, ...desk.opened], []);
  }
});

test("a brief keystroke between voice checks reserves the keyboard until the next request", async (t) => {
  const desk = twoScreens(t);
  desk.api.workOn(1);
  desk.displays.pop();
  await desk.api.listen();
  desk.api.arm();
  desk.strokes++;
  await assert.rejects(desk.api.act([press], true), /Paused/);
  assert.deepEqual(desk.sent, []);
  desk.api.finish("Done");
  desk.api.arm();
  await desk.api.act([press], true);
  assert.deepEqual(desk.sent, [["notes", "enter"]]);
});

// Two screens and no choice made in Settings. The editor is on the second one.
function automatic(t, options) {
  const desk = desktop(t, options);
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  desk.displays = [
    { id: 1, bounds },
    { id: 2, bounds: { ...bounds, x: 1000 } },
  ];
  desk.places = {
    editor: { x: 1100, y: 100, width: 800, height: 700 },
    "notepad.exe": { x: 200, y: 200, width: 500, height: 400 },
  };
  desk.focused = () =>
    desk.places[desk.front] && {
      window: desk.front,
      frame: desk.places[desk.front],
    };
  desk.api.reads();
  return desk;
}

test("a request works on the screen with the window in use, wherever that is", async (t) => {
  const desk = automatic(t);
  await submit(desk, "press enter");
  assert.equal(desk.api.shared(), 2);
  assert.deepEqual(desk.sent, [["editor", "enter"]]);
  assert.deepEqual(ends(desk), ["done"]);
  // The person moved the window. The next request follows it.
  desk.places.editor.x = 100;
  await submit(desk, "press enter");
  assert.equal(desk.api.shared(), 1);
  assert.equal(desk.sent.length, 2);
});

test("a chosen screen never follows the window in use", async (t) => {
  const desk = automatic(t);
  desk.api.workOn(1);
  await submit(desk, "press enter");
  assert.equal(desk.api.shared(), 1);
  assert.deepEqual(desk.sent, []);
  // The message says which screen it means.
  assert.match(
    desk.ended[0].text,
    /window you want to use on Main screen \(1000 × 1000\)/,
  );
});

test("on the empty desktop, a request works where the pointer is", async (t) => {
  const desk = automatic(t);
  desk.previousWindow("desktop");
  desk.cursor = { x: 1500, y: 500 };
  desk.later(300, () => {
    desk.front = desk.app = "notepad.exe";
  });
  await submit(desk, "open Notepad");
  assert.equal(desk.api.shared(), 2);
  assert.deepEqual(desk.opened, ["notepad.exe"]);
  assert.deepEqual(ends(desk), ["done"]);
});

test("a window that Windows can't place never moves the work to the pointer's screen", async (t) => {
  for (const [front, expected] of [
    ["editor", 1],
    ["desktop", 2],
    ["taskbar", 2],
  ]) {
    const desk = automatic(t);
    delete desk.places.editor;
    desk.api.cancel();
    desk.front = front;
    desk.barFocused = false;
    desk.cursor = { x: 1500, y: 500 };
    await desk.api.place();
    assert.equal(desk.api.shared(), expected, front);
  }
});

test("“scroll down” scrolls what's under the pointer, on either screen", async (t) => {
  const desk = automatic(t);
  desk.driver.scroll = (dy) => desk.sent.push(["scroll", dy]);
  desk.cursor = desk.at = { x: 300, y: 500 };
  await submit(desk, "scroll down");
  assert.deepEqual(desk.sent, [["scroll", 600]]);
  assert.equal(desk.api.shared(), 1);
  desk.cursor = desk.at = { x: 1300, y: 500 };
  await submit(desk, "scroll down");
  assert.equal(desk.sent.length, 2);
  assert.deepEqual(ends(desk), ["done", "done"]);
});

test("a window that hangs over the edge a little is still on its screen", async (t) => {
  const desk = automatic(t);
  desk.places.editor = { x: 1400, y: 100, width: 700, height: 700 };
  await submit(desk, "press enter");
  assert.deepEqual(desk.sent, [["editor", "enter"]]);
  // With the keys in the part that isn't in the picture, nothing is sent.
  desk.focused = () => ({
    window: "editor",
    frame: desk.places.editor,
    field: { id: "box", x: 1990, y: 200, width: 100, height: 40 },
  });
  await submit(desk, "press enter");
  assert.equal(desk.sent.length, 1);
});

test("a left monitor at 125% uses its pixel bounds to follow a window", async (t) => {
  const desk = automatic(t);
  desk.displays[1] = {
    id: 2,
    scaleFactor: 1.25,
    bounds: { x: -2048, y: 0, width: 2048, height: 1152 },
  };
  desk.toPixels = (rect) =>
    rect.x < 0 ? { x: -2560, y: 0, width: 2560, height: 1440 } : rect;
  desk.places.editor = { x: -2500, y: 1200, width: 400, height: 200 };
  desk.front = "editor";
  desk.barFocused = false;
  await desk.api.place();
  assert.equal(desk.api.shared(), 2);
});

test("the screen stays the same until the request ends", async (t) => {
  const desk = automatic(t);
  desk.picture = () => "data:image/jpeg;base64,AAAA";
  desk.api.cancel();
  desk.front = "editor";
  desk.barFocused = false;
  assert.ok(await desk.api.see());
  assert.equal(desk.api.shared(), 2);
  // They look something up on the other screen meanwhile.
  desk.front = "notepad.exe";
  assert.ok(await desk.api.see());
  assert.equal(desk.api.shared(), 2);
  // A live conversation follows between requests, but not during one.
  assert.ok(await desk.api.see(true, true));
  assert.equal(desk.api.shared(), 2);
  assert.ok(await desk.api.see(true));
  assert.equal(desk.api.shared(), 1);
});

test("a picture of the screen it just left never leads to a step on the new one", async (t) => {
  for (const shown of ["left", "before that", "new"]) {
    const desk = automatic(t);
    // No picture is compared before this key.
    const tab = { action: "press", text: "tab" };
    let taken = 0;
    desk.picture = () =>
      `data:image/jpeg;base64,${desk.api.shared()}${++taken}`;
    desk.api.cancel();
    desk.front = "editor";
    desk.barFocused = false;
    const pictures = [await desk.api.see(true), await desk.api.see(true)];
    assert.equal(desk.api.shared(), 2);
    // They click a window on the other screen while they speak.
    desk.front = "notepad.exe";
    pictures.push(await desk.api.see(true));
    assert.equal(desk.api.shared(), 1);
    const frame = pictures[["before that", "left", "new"].indexOf(shown)];
    const answer = desk.api.answer(frame, [tab]);
    if (shown === "new") await answer;
    else await assert.rejects(answer, /target changed/);
    assert.equal(desk.sent.length, shown === "new" ? 1 : 0);
  }
});

test("an app that opens on the other screen is where the work goes on", async (t) => {
  for (const touched of [false, true]) {
    const desk = automatic(t);
    desk.front = "editor";
    desk.barFocused = false;
    desk.app = "editor";
    desk.api.cancel();
    await desk.api.place();
    assert.equal(desk.api.shared(), 2);
    desk.later(500, () => {
      desk.front = desk.app = "notepad.exe";
      if (touched) desk.clicks++;
    });
    const steps = [
      { action: "open", text: "notepad" },
      { action: "type", text: "hello" },
    ];
    const result = await desk.api.bound(steps);
    // The person went there themselves, so Opensky doesn't follow them.
    if (touched) assert.match(result, /Something else may have the keyboard/);
    else assert.match(result, /on another display now/);
    assert.equal(desk.api.shared(), touched ? 2 : 1);
    // Either way, the AI looks before anything is typed there.
    assert.deepEqual(desk.sent, []);
  }
});

test("a live session follows focus, never mouse movement or a window split evenly", async (t) => {
  const desk = automatic(t);
  desk.picture = () => "data:image/jpeg;base64,AAAA";
  desk.api.cancel();
  desk.front = "editor";
  desk.barFocused = false;
  assert.ok(await desk.api.see(true));
  assert.equal(desk.api.shared(), 2);
  desk.cursor = { x: 80, y: 40 };
  desk.front = "desktop";
  assert.ok(await desk.api.see(true));
  assert.equal(desk.api.shared(), 2);
  desk.places.editor.x = 600;
  desk.front = "editor";
  assert.ok(await desk.api.see(true));
  assert.equal(desk.api.shared(), 2);
  desk.api.selectScreen(1);
  desk.places.editor.x = 1100;
  assert.ok(await desk.api.see(true));
  assert.equal(desk.api.shared(), 1);
  desk.api.selectScreen("auto");
  assert.ok(await desk.api.see(true));
  assert.equal(desk.api.shared(), 2);
});

function scaled(t) {
  const desk = working(t);
  desk.display = {
    id: 1,
    scaleFactor: 1.5,
    bounds: { x: 0, y: 0, width: 1707, height: 960 },
  };
  desk.pixels = { x: 0, y: 0, width: 2560, height: 1440 };
  desk.cursor = { x: 1, y: 1 };
  desk.at = { x: 1, y: 1 };
  desk.driver.move = (place) => {
    desk.at = place;
  };
  desk.driver.click = (place) => desk.sent.push(place);
  return desk;
}

test("at 150% the pointer, label and click use one physical pixel, including the far edge", async (t) => {
  for (const [x, y, expected] of [
    [790, 10, { x: 2022, y: 14 }],
    [1000, 1000, { x: 2559, y: 1439 }],
  ]) {
    const desk = scaled(t);
    const marks = [];
    desk.onMark = (mark, pixel) => {
      if (mark.action !== "tap") marks.push([mark.action, pixel]);
    };
    await desk.api.act(
      [
        { action: "label", text: "Here", x, y },
        { action: "click", x, y },
      ],
      true,
    );
    assert.deepEqual(desk.sent, [expected]);
    assert.deepEqual(desk.at, { x: 1, y: 1 });
    assert.deepEqual(marks, [
      ["label", expected],
      ["pointer", expected],
    ]);
  }
});

test("a click at the edge of Maximize at 150% scale never lands on Close", async (t) => {
  for (const [x, name, pixel] of [
    [972, "Maximize", 2488],
    [(2490 * 1000) / 2560, "Maximize", 2490],
    [973, "Maximize", 2490], // 2490.88 is still in the last pixel of Maximize.
    [(2491 * 1000) / 2560, "Close", 2491],
    [974, "Close", 2493],
  ]) {
    const desk = scaled(t);
    desk.snapshot = () => ({
      window: "editor",
      controls: ["Maximize", "Close"].map((name, i) => ({
        id: name,
        name,
        role: "button",
        x: 2422 + i * 69,
        y: 0,
        width: 69,
        height: 45,
      })),
    });
    desk.matches = () => true;
    await desk.api.look();
    await desk.api.act([{ action: "click", x, y: 15 }]);
    assert.equal(desk.proposal.item.name, name);
    assert.deepEqual(desk.sent, [{ x: pixel, y: 21 }]);
    assert.deepEqual(desk.at, { x: 1, y: 1 });
  }
});

test("a model click without coordinates reviews the original physical cursor before any input", async (t) => {
  for (const action of ["click", "double_click", "right_click"]) {
    const desk = scaled(t);
    desk.onAnswer = () => {
      assert.equal(desk.sent.length, 0);
      desk.at = { x: 600, y: 450 };
    };
    await desk.api.act([{ action }]);
    const { step, strict } = desk.proposal;
    assert.equal(strict, false); // The question shows a picture, so “Allow” is enough.
    assert.equal(step.x, 1000 / 2560);
    assert.equal(step.y, 1000 / 1440);
    assert.deepEqual(desk.sent, [{ x: 1, y: 1 }]);
    assert.deepEqual(desk.at, { x: 600, y: 450 });
  }
});

test("local scroll shortcuts keep the pointed pane without a focus click", async (t) => {
  for (const [text, dy] of [
    ["Scroll down.", 600],
    ["往上滑", -600],
    ["往下滑", 600],
  ]) {
    const desk = scaled(t);
    desk.at = { x: 2022, y: 14 };
    desk.driver.move = () => assert.fail("cursor moved");
    desk.driver.scroll = (amount) => desk.sent.push(["wheel", amount, desk.at]);
    await desk.api.run(text);
    assert.equal(desk.question, undefined);
    assert.deepEqual(desk.sent, [["wheel", dy, { x: 2022, y: 14 }]]);
  }
});

test("a Windows control label points at the same pixel that UI Automation checks", async (t) => {
  const desk = scaled(t);
  desk.snapshot = () => ({
    window: "editor",
    controls: [
      {
        id: "go",
        role: "button",
        name: "Go",
        x: 2015,
        y: 7,
        width: 15,
        height: 15,
      },
    ],
  });
  desk.matches = () => true;
  let shown;
  desk.onMark = (_, pixel) => {
    shown = pixel;
  };
  assert(await desk.api.point("point to the Go button"));
  assert.deepEqual(shown, { x: 2022, y: 14 });
});

test("a press by the app itself counts when only the rest of the window changes", async (t) => {
  for (const reacts of [true, false]) {
    const desk = desktop(t);
    desk.front = "calendar";
    desk.barFocused = false;
    desk.focused = () => ({ window: "calendar", frame: null });
    desk.snapshot = () => ({
      window: "calendar",
      controls: [
        {
          id: "next",
          role: "button",
          name: "Next month",
          x: 490,
          y: 490,
          width: 20,
          height: 20,
        },
      ],
    });
    desk.matches = () => true;
    // Its page is far below the arrow.
    desk.patchMatches = (a, b, step) => step.action === "click" || a === b;
    let pressed = 0;
    desk.press = () => {
      pressed++;
      if (reacts) desk.frame = "January";
      return true;
    };
    desk.api.reads();
    desk.api.cancel();
    const answer = await desk.api.bound([
      { action: "click", x: 500, y: 500, effect: "none" },
    ]);
    assert.equal(pressed, 1);
    assert.match(answer, /near the click/);
    desk.api.finish("It shows January.", "done");
    assert.equal(desk.ended.length, 1);
    assert.equal(desk.ended[0].kind, reacts ? "done" : "notice");
  }
});

test("a change in the physical monitor during approval prevents the click", async (t) => {
  for (const update of [
    null,
    { id: 2 },
    { scaleFactor: 2 },
    { rotation: 90 },
  ]) {
    const desk = scaled(t);
    desk.onAnswer = () => {
      if (update) desk.display = { ...desk.display, ...update };
      else desk.pixels = { ...desk.pixels, width: 2559 };
    };
    await assert.rejects(desk.api.act([click]), /Display changed/);
    assert.deepEqual(desk.sent, []);
    assert.deepEqual(desk.at, { x: 1, y: 1 });
  }
});

test("a foreground click uses the chosen screen, even with a negative origin", async (t) => {
  const desk = twoScreens(t);
  desk.focused = () => ({ window: "video", frame: desk.displays[1].bounds });
  desk.driver.move = () => {};
  desk.driver.click = (point) => desk.sent.push(point);
  await desk.api.act([click], true);
  assert.deepEqual(desk.sent, [{ x: -500, y: 500 }]);
});

test("a window spanning both screens cannot receive a shortcut", async (t) => {
  const desk = twoScreens(t);
  desk.focused = () => ({
    window: "ambiguous",
    frame: { x: -300, y: 40, width: 800, height: 700 },
  });
  await assert.rejects(desk.api.act([press], true), /Paused/);
  assert.deepEqual(desk.sent, []);
});

test("Stop, returning to the editor or losing the screen during review cancels background input", async (t) => {
  for (const change of ["stop", "focus", "remove"]) {
    const desk = twoScreens(t);
    await desk.api.look();
    desk.onAnswer = () => {
      if (change === "stop") desk.api.stop();
      if (change === "focus")
        desk.focused = () => ({
          window: "video",
          frame: desk.displays[1].bounds,
        });
      if (change === "remove") desk.displays.pop();
    };
    await assert.rejects(desk.api.act([click]));
    assert.ok(desk.asked);
    assert.deepEqual([...desk.pressed, ...desk.sent], []);
  }
});
const chord = (desk) => {
  for (const key of [CTRL, 0xa2, SHIFT, 0xa0, ENTER]) desk.down.add(key);
  desk.later(120, () => desk.down.delete(ENTER));
  desk.later(140, () => desk.down.clear());
};
for (const answer of ["click", "keys"]) {
  // The gap can open as the question closes, or right before Opensky looks.
  for (const at of [0, 80, 130, 220])
    test(`allowing with ${answer} isn’t a takeover when no window is named at ${at} ms`, async (t) => {
      for (const step of [type, press, click]) {
        const desk = working(t);
        desk.answer = answer;
        desk.onAnswer = () => {
          if (answer === "keys") chord(desk);
          if (at) desk.later(at, () => desk.switchTo("editor"));
          else desk.switchTo("editor");
        };
        await desk.api.act([step]);
        assert(desk.asked);
        if (step === click) assert.deepEqual(desk.sent, [["click"]]);
        else {
          assert(desk.sent.every(([window]) => window === "editor"));
          assert.equal(desk.sent.map(([, text]) => text).join(""), step.text);
        }
      }
    });
  test(`keys allowed with ${answer} only go to the window from before the question`, async (t) => {
    for (const step of [type, press])
      for (const change of [
        (desk) => (desk.front = "chat"),
        (desk) => desk.switchTo("chat"),
        (desk) => ((desk.gap = Infinity), desk.switchTo("editor")),
        (desk) =>
          desk.later(answer === "keys" ? 110 : 40, () => desk.switchTo("chat")),
        (desk) =>
          desk.later(answer === "keys" ? 180 : 40, () => desk.down.add(A)),
        (desk) => (
          desk.switchTo("editor"),
          desk.later(4, () => (desk.barFocused = true))
        ),
        (desk) => (desk.switchTo("editor"), desk.later(4, desk.api.stop)),
      ]) {
        const desk = working(t);
        desk.answer = answer;
        desk.onAnswer = () => {
          if (answer === "keys") chord(desk);
          change(desk);
        };
        await assert.rejects(desk.api.act([step]));
        assert.deepEqual(desk.sent, []);
        assert(desk.now < 1500, "waited " + desk.now + " ms");
      }
  });
}

test("typing carries on after a moment without a window, and never elsewhere", async (t) => {
  for (const [next, text] of [
    ["editor", "hi"],
    ["chat", "h"],
  ]) {
    const desk = working(t);
    // Longer than the pause between two letters.
    desk.gap = 30;
    desk.onType = (letter) => letter === "h" && desk.switchTo(next);
    const result = desk.api.act([type]);
    if (next === "editor") await result;
    else await assert.rejects(result, /target changed/);
    assert.deepEqual(
      desk.sent,
      [...text].map((letter) => ["editor", letter]),
    );
  }
});

test("a click while Windows names no window stops a key press too", async (t) => {
  for (const step of [press, type]) {
    const desk = working(t);
    // Right after the last picture, the window is away for a moment and comes
    // back. The person clicks meanwhile.
    let reads = 0;
    Object.defineProperty(desk, "frame", {
      get() {
        if (++reads === 2) {
          desk.switchTo("editor");
          desk.later(2, () => desk.clicks++);
        }
        return 1;
      },
    });
    await assert.rejects(desk.api.act([step]), /took control/);
    assert.deepEqual(desk.sent, []);
  }
});

test("a microphone that Windows blocks is explained before anything starts", async (t) => {
  for (const status of ["denied", "restricted"]) {
    const desk = desktop(t);
    desk.microphone = status;
    // Opening the bar listens by itself, and then a blocked one stays quiet.
    assert.equal(await desk.startVoice(true), undefined);
    assert.deepEqual(desk.ended, []);
    assert.equal(await desk.startVoice(false), undefined);
    assert.equal(desk.api.voice, false);
    assert.deepEqual(ends(desk), ["notice"]);
    const { notice } = desk.ended[0];
    assert.equal(notice.title, "Opensky can’t hear you");
    assert.deepEqual(notice.right, { label: "Turn on", act: "mic" });
    // The menu says so as well, and opens the switch in Windows.
    desk.api.choose("mic");
    assert.deepEqual(desk.opened, ["ms-settings:privacy-microphone"]);
  }
});

test("opening Settings from the menu ends listening first", async (t) => {
  const desk = desktop(t);
  Object.assign(desk.bar, { show() {}, focus() {} });
  await desk.api.listen();
  assert.equal(desk.api.voice, true);
  // Or the first sound would give the keyboard to another app, while somebody
  // is about to type a key into Settings.
  desk.api.choose("settings");
  assert.equal(desk.api.voice, false);
});

test("opening setup from the bar ends listening first", async (t) => {
  for (const open of [
    (desk) => desk.openSetup("access"),
    (desk) => desk.api.next("setup:access"),
  ]) {
    const desk = desktop(t);
    const steps = [];
    desk.api.setup = {
      owns: () => false,
      stopTrial() {},
      open: (step) => steps.push([step, desk.api.voice]),
    };
    await desk.api.listen();
    assert.equal(desk.api.voice, true);
    await open(desk);
    assert.deepEqual(steps, [["access", false]]);
  }
});

test("a sentence never follows the person into another window or box", async (t) => {
  const go = async (change) => {
    const desk = working(t);
    change(desk);
    await desk.api.act([click, type, press]).catch(() => {});
    return desk.sent;
  };
  const chooses = (desk, window) => {
    desk.clicks++;
    desk.front = window;
    desk.frame++;
  };
  // Nobody touches anything. Opensky's own click doesn't count.
  const alone = await go((desk) => {
    desk.onClick = desk.onType = () => void desk.frame++;
  });
  assert.equal(alone.length, 4);
  // Another window, or another box in the same one, right after the click.
  for (const window of ["chat", "editor"])
    for (const ms of [5, 60, 150])
      assert.deepEqual(
        await go((desk) => {
          desk.onClick = () => desk.later(ms, () => chooses(desk, window));
        }),
        [["click"]],
      );
  // A shortcut, such as the one for the next chat.
  for (const ms of [5, 60, 150])
    assert.deepEqual(
      await go((desk) => {
        desk.onClick = () =>
          desk.later(ms, () => {
            desk.strokes++;
            desk.frame++;
          });
      }),
      [["click"]],
    );
  // A quick press, which Windows forgets as the other window comes forward.
  assert.deepEqual(
    await go((desk) => {
      desk.onClick = () => {
        desk.later(40, () => desk.down.add(1));
        desk.later(41, () => desk.switchTo("chat"));
        desk.later(70, () => desk.down.delete(1));
      };
    }),
    [["click"]],
  );
  // And in the middle of the sentence.
  assert.deepEqual(
    await go((desk) => {
      desk.onClick = () => desk.frame++;
      desk.onType = (letter) => letter === "h" && chooses(desk, "editor");
    }),
    [["click"], ["editor", "h"]],
  );
});

test("the first picture waits until the window has drawn its ring again", async (t) => {
  const desk = desktop(t);
  // Nobody waits if the bar didn't have the keyboard.
  await desk.api.rested();
  assert.equal(desk.now, 0);
  await submit(desk, "label test");
  await desk.api.rested();
  assert(desk.now >= 250 && desk.now < 300, "waited " + desk.now + " ms");
  await desk.api.rested();
  assert(desk.now < 300);
});

test("opening the bar during a wait prevents the next app launch", async (t) => {
  for (const pause of [false, true]) {
    const desk = working(t);
    if (pause) desk.later(200, () => (desk.barFocused = true));
    const pending = desk.api.act([
      { action: "wait" },
      { action: "open", text: "spotify" },
    ]);
    if (pause) await assert.rejects(pending, /You took control/);
    else await pending;
    assert.deepEqual(desk.opened, pause ? [] : ["spotify:"]);
  }
});

test("the bar and local speech open the usual browser, however that is said", async (t) => {
  for (const text of ["Browser öffnen", "open browser！", "Open browser."]) {
    const desk = desktop(t);
    await desk.api.command(text);
    assert.deepEqual(desk.opened, ["https://www.google.com"], text);
    assert.equal(desk.api.localVoice().workflow(text), undefined);
  }
  // Anything after it could be private.
  const desk = desktop(t);
  const text = "Browser öffnen private sample";
  await desk.api.command(text);
  assert.deepEqual(desk.opened, []);
  assert.doesNotMatch(JSON.stringify(desk.ended), /private/);
  assert.equal(
    desk.api.localVoice().workflow(text),
    "Type browser commands in the bar.",
  );
});

test("accepting a local launch does not confirm that the app opened", async (t) => {
  for (const [text, target] of [
    ["open browser", "https://www.google.com"],
    ["open Chrome", "D:\\Profile\\Google\\Chrome\\Application\\chrome.exe"],
    ["open Notepad", "notepad.exe"],
  ]) {
    const desk = desktop(t);
    desk.later(60, () => {
      desk.app = "other.exe";
      desk.switchTo("other");
    });
    await desk.api.run(text);
    await desk.pass(2000);
    assert.deepEqual(desk.opened, [target]);
    assert.deepEqual(desk.ended, [{ kind: "note", text: "Did that work?" }]);
    assert.equal(desk.asked, undefined);
    assert.equal(desk.question, undefined);
    assert.deepEqual(desk.sent, []);
    await desk.api.run("label Hello");
    assert.deepEqual(ends(desk), ["note", "done"]);
  }
});

test("a known app coming forward can confirm a local launch, Stop cannot", async (t) => {
  for (const stop of [false, true]) {
    const desk = desktop(t);
    desk.later(100, () => {
      if (stop) desk.api.stop();
      desk.switchTo("browser");
      desk.app = "CHROME.EXE";
    });
    await desk.api.run("open Chrome");
    await desk.pass(1000);
    assert.deepEqual(ends(desk), stop ? [] : ["done"]);
    assert.equal(desk.opened.length, 1);
    assert.deepEqual(desk.sent, []);
  }
});

test("a slow local launch can be confirmed without starting the program twice", async (t) => {
  const desk = desktop(t);
  desk.later(760, () => {
    desk.switchTo("browser");
    desk.app = "chrome.exe";
  });
  await desk.api.run("open Chrome");
  assert.deepEqual(ends(desk), ["done"]);
  assert.equal(desk.opened.length, 1);
  assert.deepEqual(desk.sent, []);
});

test("an explicit launch error stays an error, with no fallback", async (t) => {
  const desk = desktop(t);
  desk.onOpen = () => {
    throw Error("Could not open browser.");
  };
  await desk.api.run("open browser");
  assert.deepEqual(desk.opened, ["https://www.google.com"]);
  assert.deepEqual(ends(desk), ["notice"]);
  assert.deepEqual(desk.sent, []);
});

test("a browser handoff that finishes after Stop cannot change the next result", async (t) => {
  const desk = desktop(t);
  const started = Promise.withResolvers();
  const pending = Promise.withResolvers();
  desk.onOpen = () => {
    started.resolve();
    return pending.promise;
  };
  const previous = desk.api.run("open browser");
  await started.promise;
  desk.api.stop();
  pending.resolve();
  await previous;
  assert.deepEqual(desk.ended, []);
  await desk.api.run("label Hello");
  assert.deepEqual(ends(desk), ["done"]);
  assert.deepEqual(desk.opened, ["https://www.google.com"]);
});

test("a spoken local launch stays local and cannot claim an unverified result", async (t) => {
  const { desk, client, push } = await spokenRequest(t);
  client.speech.recognize = async () => "Open the default browser.";
  client.server =
    client.complete =
    desk.picture =
      () => assert.fail("left the local command");
  push(10, true);
  push(70);
  await new Promise(setImmediate);
  assert.deepEqual(desk.opened, ["https://www.google.com"]);
  assert.deepEqual(desk.ended, [{ kind: "note", text: "Did that work?" }]);
  assert.equal(desk.api.voice, true);
  desk.api.stop();
});

test("a spoken launch after selecting a Windows display stays local and respects typing", async (t) => {
  for (const typing of [false, true]) {
    const { desk, client, push } = await spokenRequest(t, extended(t));
    const done = Promise.withResolvers();
    desk.onEnd = done.resolve;
    client.speech.recognize = async () => "Open Notepad.";
    client.server =
      client.complete =
      desk.picture =
        () => assert.fail("left the local command");
    desk.onStartup = () => {
      if (typing) desk.strokes++;
      desk.cursor = { x: 800, y: 200 };
    };
    desk.later(200, () => {
      desk.app = "notepad.exe";
    });
    push(10, true);
    push(70);
    await done.promise;
    assert.deepEqual(desk.opened, typing ? [] : ["notepad.exe"]);
    assert.deepEqual(ends(desk), typing ? ["notice"] : ["done"]);
    assert.deepEqual(desk.sent, []);
    desk.api.stop();
  }
});

test("text for an app waits for its new window, not the one that's open", async (t) => {
  // Another document is in front, and a clock moves. Windows opens a new one.
  const desk = working(t);
  desk.app = "notepad.exe";
  desk.later(300, () => desk.frame++);
  desk.later(1500, () => {
    desk.switchTo("new note");
    desk.frame++;
  });
  await desk.api.look();
  await desk.api.act([{ action: "open", text: "notes" }, type]);
  assert.deepEqual(desk.sent, [
    ["new note", "h"],
    ["new note", "i"],
  ]);
  // This one comes back with the window it had.
  const music = working(t);
  music.app = "Spotify.exe";
  music.later(300, () => music.frame++);
  await music.api.look();
  await music.api.act([{ action: "open", text: "spotify" }, type]);
  assert.equal(music.sent.length, 2);
  assert(music.now < 1500, "waited " + music.now + " ms");
});

for (const [name, exe] of [
  ["notes", "Notepad.exe"],
  ["chrome", "Chrome.exe"],
]) {
  test(
    "opening " +
      name +
      " holds text back from an unrelated window that appeared first",
    async (t) => {
      for (const arrives of [false, true]) {
        const desk = working(t);
        desk.later(300, () => {
          desk.switchTo("another window");
          desk.app = "other.exe";
          desk.frame++;
        });
        if (arrives)
          desk.later(1400, () => {
            desk.switchTo("destination");
            desk.app = exe;
            desk.frame++;
          });
        await desk.api.look();
        await desk.api.act([{ action: "open", text: name }, type]);
        assert.deepEqual(
          desk.sent,
          arrives
            ? [
                ["destination", "h"],
                ["destination", "i"],
              ]
            : [],
        );
      }
    },
  );
}

test("an app opened for typing must still be in front after a wait", async (t) => {
  const desk = working(t);
  desk.later(300, () => {
    desk.switchTo("note");
    desk.app = "notepad.exe";
    desk.frame++;
  });
  desk.later(750, () => {
    desk.switchTo("chat");
    desk.app = "chat.exe";
  });
  await desk.api.look();
  await assert.rejects(
    desk.api.act([{ action: "open", text: "notes" }, { action: "wait" }, type]),
    /target changed/,
  );
  assert.deepEqual(desk.sent, []);
});

test("a final double-click needs a visible result before reporting success", async (t) => {
  for (const changed of ["never", "on click", "on the next look"]) {
    const desk = working(t);
    await desk.api.look();
    if (changed === "on click") desk.onClick = () => desk.frame++;
    await desk.api.act([{ ...click, action: "double_click" }]);
    if (changed === "on the next look") desk.frame++;
    await desk.api.look();
    desk.api.finish("The app opened");
    assert.deepEqual(desk.sent, [["click"]]);
    if (changed === "never") {
      assert.deepEqual(ends(desk), ["notice"]);
      assert.equal(desk.ended[0].id, "unsure");
      assert.equal(desk.ended[0].right.act, "carry");
    } else assert.deepEqual(ends(desk), ["done"], changed);
  }
});

test("a short answer after an action stays until the next request", async (t) => {
  for (const [message, kind, shown = message] of [
    // Something to read, however short (#1143).
    ["The number in memory is 15.", "reply"],
    ["Made **6 clicks**", "reply"],
    ["Yes.", "reply"],
    ["Blue", "reply"],
    ["15", "reply"],
    ["Clicked 6 times", "reply"],
    ["Opened “Notes”, which has two lines", "reply"],
    ["Opened Chrome. It shows an error.", "reply"],
    ["Done. It costs 9 dollars.", "reply"],
    ["Hecho: 15", "reply"],
    ["Done?", "reply"],
    // Nothing to add, so the bar gets out of the way.
    ["Done", "done"],
    ["Done.", "done"],
    ["All done!", "done"],
    ["Opened Chrome.", "done"],
    ["I’ve clicked the blue button.", "done"],
    ["Erledigt.", "done"],
    ["Feito!", "done"],
    ["완료했습니다.", "done"],
    ["已完成。", "done"],
    // Its marks were in the bar as well (#1142).
    ["**Done**", "done", "Done"],
    ["**Opened Chrome.**", "done", "Opened Chrome."],
  ])
    await t.test(message, async (t) => {
      const desk = working(t);
      const client = desk.api.localVoice();
      desk.onClick = () => desk.frame++;
      client.workflow("Click the button and tell me the result");
      await desk.api.look();
      await client.act([click]);
      await client.done(message);
      assert.deepEqual(desk.sent, [["click"]]);
      assert.deepEqual(ends(desk), [kind]);
      assert.equal(desk.ended[0].text, shown);
    });
});

test("a built-in command says briefly that it’s done, whatever its words", async (t) => {
  const desk = working(t);
  const client = desk.api.localVoice();
  desk.onClick = () => desk.frame++;
  desk.driver.scroll = () => desk.frame++;
  client.workflow("Click the button");
  await desk.api.look();
  await client.act([click]);
  await client.done("It says **15**");
  // The person's own words, with every character in them.
  for (const words of ["scroll down 2 times", "find **15** on this page"]) {
    client.workflow(words);
    await client.act([{ action: "scroll", dy: 500 }], true);
    await client.done("Done · " + words);
  }
  assert.deepEqual(ends(desk), ["reply", "done", "done"]);
  assert.equal(desk.ended.at(-1).text, "Done · find **15** on this page");
});

test("a result can show while the AI is already answering", async (t) => {
  for (const [step, shows, outcome] of [
    [{ ...click, action: "double_click" }, 900, "done"],
    [{ ...click, action: "double_click" }, 2500, "done"],
    [{ ...click, action: "double_click" }, Infinity, "notice"],
    [{ action: "press", text: "enter" }, 2500, "done"],
    [{ action: "press", text: "enter" }, Infinity, "notice"],
  ]) {
    const desk = working(t);
    const client = desk.api.localVoice();
    await desk.api.look();
    if (shows < Infinity) desk.later(shows, () => desk.frame++);
    await desk.api.act([step]);
    await desk.api.look();
    // The AI takes a moment to answer, and doesn't look again.
    await desk.pass(1000);
    const asked = desk.now;
    await client.done("Opened it");
    assert.deepEqual(ends(desk), [outcome], step.action + shows);
    assert(desk.now - asked < 1500);
    // Looking again never repeats the step.
    assert.equal(desk.sent.length, 1);
  }
});

test("Stop while Opensky looks for a late result ends the request", async (t) => {
  const desk = working(t);
  const client = desk.api.localVoice();
  await desk.api.look();
  await desk.api.act([{ ...click, action: "double_click" }]);
  await desk.api.look();
  desk.later(300, () => desk.api.stop());
  desk.later(500, () => desk.frame++);
  await client.done("Opened it");
  assert(!ends(desk).includes("done"), String(ends(desk)));
  assert(!ends(desk).includes("notice"), String(ends(desk)));
});

test("held back text is explained as a pause, not as a click", async (t) => {
  const desk = working(t);
  desk.onClick = () => {
    desk.frame++;
    desk.later(60, () => desk.clicks++);
  };
  await desk.api.act([click, type]);
  desk.api.finish("All done");
  assert.equal(desk.ended[0].title, "Paused");
  assert.match(desk.ended[0].text, /target changed/);
  assert.equal(desk.ended[0].right.act, "carry");
});

async function spokenRequest(t, desk = desktop(t)) {
  let visible = true;
  desk.bar.isVisible = () => visible;
  desk.bar.hide = () => {
    visible = false;
  };
  desk.bar.showInactive = () => {
    visible = true;
  };
  const client = desk.api.localVoice();
  client.voiceReady = async () => {};
  await desk.startVoice();
  await desk.pass(50);
  const push = (blocks, loud = false) => {
    const pcm = Buffer.alloc(640, loud ? 20 : 0);
    for (let i = 0; i < blocks; i++) client.audio(pcm);
  };
  return { desk, client, push };
}

test("the bar leaves the picture before reviewing a spoken screenshot", async (t) => {
  const desk = desktop(t);
  const client = desk.api.localVoice();
  desk.front = "editor";
  desk.barFocused = false;
  let hidden = false;
  desk.bar.hide = () => {
    hidden = true;
  };
  desk.onAnswer = () => desk.api.stop();
  Object.defineProperty(desk, "frame", {
    get: () => (hidden ? "desktop" : "desktop with bar"),
  });
  const step = { action: "copy_region", x: 0, y: 0, w: 1000, h: 1000 };
  await assert.rejects(client.act([step], true), { name: "AbortError" });
  assert.ok(desk.asked);
  assert.equal(desk.proposal.frame, "desktop");
});

test("Stop while hiding the bar prevents screenshot capture", async (t) => {
  for (const spoken of [true, false]) {
    const desk = desktop(t);
    const client = desk.api.localVoice();
    desk.front = "editor";
    desk.barFocused = false;
    desk.bar.hide = () => desk.later(1, desk.api.stop);
    desk.bar.webContents.send = (_, name) => {
      if (name === "media") assert.fail("Unexpected capture");
    };
    const step = { action: "copy_region", x: 0, y: 0, w: 1000, h: 1000 };
    const source = spoken ? client : desk.api;
    await assert.rejects(source.act([step], true), /Cancelled/);
    assert.ok(!desk.asked);
  }
});

test("the bar and Stop stay visible while waiting for local speech recognition", async (t) => {
  const { desk, client, push } = await spokenRequest(t);
  const pending = Promise.withResolvers();
  client.speech.recognize = () => pending.promise;
  push(10, true);
  push(70);
  assert.equal(desk.api.voice, true);
  assert.ok(desk.bar.isVisible());
  desk.api.stop();
  pending.resolve("Scroll down");
  await new Promise(setImmediate);
  assert.equal(desk.api.voice, false);
  assert.deepEqual(desk.sent, []);
  assert.deepEqual(desk.ended, []);
});

test("only a final standalone spoken Stop closes the session before any picture or model request", async (t) => {
  for (const words of [
    "STOP",
    "Stop listening!",
    "停止？",
    "停止 ！",
    "停止聆听。",
    "停止聆聽",
    "중지.",
    "듣기 중지",
    "¡Para!",
    "Arrête.",
    "थांबा।",
    "Dừng lại",
    "Atura’t",
  ]) {
    const { desk, client, push } = await spokenRequest(t);
    client.speech.recognize = async () => words;
    client.complete = t.mock.fn(async () => '{"kind":"task"}');
    client.server = async () => "unused";
    desk.picture = t.mock.fn(() => "data:image/jpeg;base64,YWJj");
    push(10, true);
    push(59);
    await new Promise(setImmediate);
    assert.equal(desk.api.voice, true, words);
    push(1);
    await new Promise(setImmediate);
    assert.equal(client.complete.mock.callCount(), 0, words);
    assert.equal(desk.picture.mock.callCount(), 0, words);
    assert.equal(desk.api.voice, false, words);
    assert.equal(client.closed, true, words);
    assert.deepEqual(desk.sent, []);
    assert.deepEqual(desk.ended, []);
  }
});

test("a preview or pause after Stop still allows a longer spoken request", async (t) => {
  const { desk, client, push } = await spokenRequest(t);
  const heard = [];
  client.point = async (text) => {
    heard.push(text);
    return true;
  };
  client.speech.recognize = async () => "Stop";
  push(22, true);
  await new Promise(setImmediate);
  push(35);
  await new Promise(setImmediate);
  assert.equal(desk.api.voice, true);
  assert.deepEqual(heard, []);
  for (const words of [
    "Stop the video",
    "停止播放",
    "중지 버튼",
    "Para la música",
    "s\u0640top",
  ]) {
    client.speech.recognize = async () => words;
    push(10, true);
    push(60);
    await new Promise(setImmediate);
    assert.equal(heard.at(-1), words);
    assert.equal(desk.api.voice, true);
  }
  desk.api.stop();
});

test("a late spoken Stop cannot cancel a newer turn or intercept typed Stop", async (t) => {
  const { desk, client, push } = await spokenRequest(t);
  const pending = Promise.withResolvers();
  client.speech.recognize = () => pending.promise;
  push(10, true);
  push(60);
  await new Promise(setImmediate);
  const reply = Promise.withResolvers();
  client.server = async () => "unused";
  desk.picture = () => "data:image/jpeg;base64,YWJj";
  client.complete = async (_, point, signal, options) =>
    options?.schema ? '{"kind":"task"}' : reply.promise;
  const typed = desk.api.run("Stop");
  await new Promise(setImmediate);
  pending.resolve("Stop");
  await new Promise(setImmediate);
  assert.equal(desk.api.voice, true);
  reply.resolve('{"answer":"Received","steps":[]}');
  await typed;
  assert.equal(desk.ended.at(-1).text, "Received");
  desk.api.stop();
});

async function localReply(t, { hidden = false, question = false } = {}) {
  const { desk, client, push } = await spokenRequest(t);
  if (hidden) desk.bar.hide();
  const pending = Promise.withResolvers();
  const pictures = [];
  desk.frame = "data:image/jpeg;base64,YWJj";
  desk.picture = ({ kind, arg }) => {
    pictures.push([kind, desk.bar.isVisible()]);
    return kind === "zoom"
      ? { frame: desk.frame, image: "data:image/jpeg;base64,ZGVm", region: arg }
      : desk.frame;
  };
  client.server = async () => "unused";
  let calls = 0;
  client.complete = async () => {
    if (!calls++) return JSON.stringify({ kind: question ? "answer" : "do" });
    return calls === 2 ? pending.promise : '{"answer":"Done"}';
  };
  const turn = client.ask(
    question ? "Which window is this?" : "Minimize the window",
  );
  await new Promise(setImmediate);
  assert.equal(calls, 2);
  assert.equal(desk.bar.isVisible(), !hidden);
  assert.equal(desk.bar.isFocused(), false);
  assert.equal(desk.front, "editor");
  assert.deepEqual(pictures, [["frame", false]]);
  t.after(() => desk.api.stop());
  return {
    desk,
    client,
    push,
    pictures,
    async reply(step) {
      pending.resolve(step ? JSON.stringify({ steps: [step] }) : "The editor.");
      await turn;
    },
  };
}

test("a slow local reply keeps Stop in reach and the bar out of later pictures", async (t) => {
  for (const hidden of [false, true]) {
    const { desk, reply, pictures } = await localReply(t, { hidden });
    await reply({
      action: "zoom",
      x: 100,
      y: 100,
      w: 200,
      h: 200,
      effect: "none",
    });
    assert.deepEqual(pictures, [
      ["frame", false],
      ["zoom", false],
    ]);
    assert.equal(desk.ended.at(-1).text, "Done");
    assert.equal(desk.bar.isVisible(), !hidden);
    assert.equal(desk.front, "editor");
  }
  const { desk, reply } = await localReply(t, { question: true });
  await reply();
  assert.equal(desk.ended.at(-1).text, "The editor.");
});

test("a long wait after a foreground close-up brings Stop back without stealing focus", async (t) => {
  const { desk, client } = await spokenRequest(t);
  desk.picture = () => "desktop";
  await client.frame();
  assert.equal(desk.bar.isVisible(), false);
  await desk.pass(600);
  assert.equal(desk.bar.isVisible(), true);
  await client.zoom({}, null, {
    zoom: async () => {
      assert.equal(desk.bar.isVisible(), false);
    },
  });
  await desk.pass(600);
  assert.equal(desk.bar.isVisible(), true);
  assert.equal(desk.front, "editor");
  desk.later(1, desk.api.stop);
  await assert.rejects(client.act([click]), /Cancelled/);
  assert.deepEqual(desk.sent, []);
  assert.equal(desk.bar.isVisible(), true);
});

test("a slow local observation preserves an intervening click on the restored bar", async (t) => {
  const { desk, client } = await spokenRequest(t);
  desk.picture = () => "desktop";
  await client.frame();
  await desk.pass(600);
  assert.equal(desk.bar.isVisible(), true);
  desk.api.barFocused();
  const beforeAction = client.showStop();
  assert.equal(typeof beforeAction, "function");
  await assert.rejects(beforeAction(), /You took control/);
  assert.deepEqual(desk.sent, []);
});

test("a local reply can act once with the bar out of the way", async (t) => {
  const { desk, reply } = await localReply(t);
  desk.onClick = () => {
    desk.frame = "data:image/jpeg;base64,ZGVm";
    desk.visibleAtClick = desk.bar.isVisible();
  };
  await reply({ ...click, effect: "none" });
  assert.deepEqual(desk.sent, [["click"]]);
  assert.equal(desk.visibleAtClick, false);
  assert.equal(desk.bar.isVisible(), true);
});

test("the bar has left the late pictures of Windows before a step is checked", async (t) => {
  const { desk, reply } = await localReply(t);
  const { hide } = desk.bar;
  let gone = Infinity;
  desk.bar.hide = () => {
    gone = desk.now;
    return hide();
  };
  // What changes on the screen reaches its pictures up to 113 ms later.
  Object.defineProperty(desk, "frame", {
    get: () =>
      "data:image/jpeg;base64," +
      (desk.now < gone + 113 ? "YmFy" : desk.sent.length ? "ZGVm" : "YWJj"),
  });
  desk.api.asks = "never";
  await reply({ action: "press", text: "ctrl+t", effect: "none" });
  assert.deepEqual(desk.sent, [["editor", "ctrl+t"]]);
  assert.equal(desk.ended.at(-1).text, "Done");
});

test("Stop or new speech during a local reply invalidates the old action", async (t) => {
  for (const interrupt of ["stop", "speech", "stop while hiding"]) {
    const { desk, client, push, reply } = await localReply(t);
    client.speech.recognize = async () => "Make it blue";
    if (interrupt === "stop") desk.api.stop();
    else if (interrupt === "speech") push(14, true);
    else desk.later(1, desk.api.stop);
    await reply({ ...click, effect: "none" });
    assert.equal(desk.bar.isVisible(), true);
    assert.equal(desk.api.voice, interrupt === "speech");
    assert.deepEqual(desk.sent, []);
    assert.deepEqual(desk.ended, []);
    assert.ok(!desk.asked);
  }
});

test("a sound holds back the next action only until it’s clear what it was", async (t) => {
  for (const words of ["", "No, wait"]) {
    const { desk, client, push, reply } = await localReply(t);
    client.speech.recognize = async () => words;
    desk.onClick = () => (desk.frame = "data:image/jpeg;base64,ZGVm");
    push(10, true);
    // The rest of the sound arrives while the answer is about to be used.
    desk.later(40, () => push(4, true));
    // It’s over a moment later. The microphone also delivers the quiet.
    desk.later(80, () => push(10));
    await reply({ ...click, effect: "none" });
    assert.deepEqual(desk.sent, words ? [] : [["click"]]);
    assert.equal(desk.api.voice, true);
    if (words) assert.deepEqual(desk.ended, []);
    else assert.equal(desk.ended.at(-1).text, "Done");
  }
});

test("spoken Stop discards an in-flight action and takes no new picture", async (t) => {
  const { desk, client, push, pictures, reply } = await localReply(t);
  client.speech.recognize = async () => "Stop";
  push(10, true);
  push(60);
  await new Promise(setImmediate);
  assert.equal(desk.api.voice, false);
  await reply({ ...click, effect: "none" });
  assert.deepEqual(pictures, [["frame", false]]);
  assert.deepEqual(desk.sent, []);
  assert.deepEqual(desk.ended, []);
  assert.ok(!desk.asked);
});

test("a local reply still requires the original target and an untouched bar", async (t) => {
  for (const refocus of [false, true]) {
    const { desk, reply } = await localReply(t);
    if (refocus) desk.api.barFocused();
    else desk.frame = "data:image/jpeg;base64,ZGVm";
    await reply({ ...click, effect: "none" });
    assert.deepEqual(desk.sent, []);
    if (refocus) assert.equal(desk.ended.at(-1).kind, "paused");
    else assert.match(desk.ended.at(-1).text, /target changed/);
  }
});

test("new speech restores only a bar hidden by Opensky and leaves focus alone", async (t) => {
  for (const hiddenByUser of [false, true]) {
    const { desk, client, push } = await spokenRequest(t);
    if (hiddenByUser) desk.bar.hide();
    client.prepare();
    assert.equal(desk.bar.isVisible(), false);
    push(10, true);
    assert.equal(desk.bar.isVisible(), !hiddenByUser);
    assert.equal(desk.front, "editor");
    assert.equal(desk.bar.isFocused(), false);
    desk.api.stop();
  }
});

test("a ChatGPT model without audio offers Voice settings instead of silently resetting", async (t) => {
  for (const hasAudio of [false, true]) {
    const desk = desktop(t);
    const session = await desk.api.chatVoice({
      voiceReady: Subscription.prototype.voiceReady,
      ready: Promise.resolve(),
      hasAudio,
    });
    assert.equal(desk.api.voice, hasAudio);
    if (hasAudio) {
      assert.equal(session.capture, true);
      assert.deepEqual(desk.ended, []);
    } else {
      assert.equal(session, undefined);
      assert.deepEqual(ends(desk), ["notice"]);
      const [notice] = desk.ended;
      assert.match(notice.text, /turn speech into text/);
      assert.equal(notice.left.act, "dismiss");
      assert.equal(notice.right.act, "settings");
      assert.equal(notice.right.page, "voice");
    }
  }
});

test("a late ChatGPT voice startup error stays quiet after Stop", async (t) => {
  const desk = desktop(t);
  const pending = Promise.withResolvers();
  const session = desk.api.chatVoice({ voiceReady: () => pending.promise });
  desk.api.stop();
  pending.reject(Error("Sign in with ChatGPT in Opensky Settings."));
  assert.equal(await session, undefined);
  assert.equal(desk.api.voice, false);
  assert.deepEqual(desk.ended, []);
});

test("voice starts although Windows names no window right after the bar lets go", async (t) => {
  for (const [lands, starts] of [
    ["editor", true],
    ["chat", false],
    [null, false],
  ]) {
    const desk = desktop(t);
    desk.stubborn = true;
    desk.driver.focus = () => (desk.barFocused ? 0 : desk.switchTo(lands));
    // The shortcut that opened the bar may still be down. That's fine here.
    desk.down.add(CTRL);
    const session = await desk.api.listen();
    assert.equal(!!session, starts);
    assert.equal(desk.api.voice, starts);
    if (!starts) assert.match(desk.ended[0].text, /Click the window/);
  }
});

test("clicking the bar between two spoken requests isn’t a takeover", async (t) => {
  const desk = desktop(t);
  await desk.api.listen();
  await desk.pass(50);
  const focusBar = () => {
    desk.turn = null;
    desk.front = "bar";
    desk.barFocused = true;
    desk.api.barFocused();
  };
  focusBar();
  // They speak. The request starts, and the keyboard goes back first.
  desk.api.arm();
  await desk.pass(45);
  await desk.tick();
  assert.deepEqual(desk.ended, []);
  assert.equal(desk.front, "editor");
  // What they said may arrive before the window does.
  focusBar();
  desk.api.arm();
  await desk.api.act([{ action: "press", text: "primary+=" }], true);
  assert.deepEqual(desk.sent, [["editor", "primary+="]]);
  // Someone typing in the bar keeps the keyboard. Their letters must not go to
  // another app.
  focusBar();
  desk.api.barTyped({ type: "keyDown" });
  desk.api.arm();
  await desk.tick();
  assert.equal(desk.front, "bar");
  assert.deepEqual(ends(desk), ["paused"]);
  desk.ended.length = 0;
  // Opening the bar while Opensky works still pauses, also between steps.
  desk.api.busy = true;
  focusBar();
  desk.api.arm();
  await desk.tick();
  assert.deepEqual(ends(desk), ["paused"]);
});

test("opening the bar from its icon gives the keyboard to the last window, not the taskbar", async (t) => {
  for (const [closed, lands, front] of [
    [[], "editor", "taskbar"],
    // It closed meanwhile, so the bar only lets go.
    [["editor"], "next", "taskbar"],
    // The hidden window behind the button is in front until the bar is.
    [[], "editor", "behind the button"],
    [["editor"], "next", "behind the button"],
  ]) {
    const desk = desktop(t);
    Object.assign(desk.bar, { show() {}, focus() {} });
    desk.api.presence = {
      holds: (window) => window === "behind the button",
      refresh() {},
      setToolTip() {},
    };
    desk.api.previous = undefined;
    desk.barFocused = false;
    desk.front = "editor";
    await desk.api.open();
    // A click on the icon.
    desk.front = front;
    desk.closed = closed;
    await desk.api.open();
    desk.front = "bar";
    desk.barFocused = true;
    assert(await desk.api.listen());
    await desk.pass(50);
    assert.equal(desk.front, lands);
  }
});

test("hiding the bar gives the keyboard back to the window from before", async (t) => {
  for (const [focused, lands] of [
    [true, "editor"],
    // They went back themselves, or to another window.
    [false, "browser"],
  ]) {
    const desk = desktop(t);
    let hidden = false;
    // Windows leaves the keyboard with a window that disappears.
    desk.bar.hide = () => (hidden = true);
    desk.api.previous = "editor";
    desk.barFocused = focused;
    desk.front = focused ? "bar" : "browser";
    desk.api.hide();
    await desk.pass(50);
    assert.equal(hidden, true);
    assert.equal(desk.front, lands);
  }
});

test("the bar opens at once on the screen of the last window, not the one with the taskbar that was clicked", async (t) => {
  for (const [closed, left] of [
    [[], 1380],
    // It closed meanwhile, so the pointer decides.
    [["editor"], 380],
  ]) {
    const desk = automatic(t);
    Object.assign(desk.bar, { show() {}, focus() {} });
    desk.displays = desk.displays.map((d) => ({ ...d, workArea: d.bounds }));
    desk.display = desk.displays[0];
    desk.toPixels = (rect) => rect;
    desk.api.hang();
    desk.cursor = { x: 500, y: 980 };
    desk.barFocused = desk.barVisible = false;
    desk.api.previous = "editor";
    desk.front = "taskbar";
    desk.closed = closed;
    const started = desk.now;
    await desk.api.open();
    assert.equal(desk.now, started);
    assert.equal(desk.bar.getBounds().x, left);
  }
});

test("a bar opened over the Start menu never gives the keyboard back to it", async (t) => {
  for (const speaks of [true, false]) {
    const desk = desktop(t);
    // Start and Windows Search are gone as soon as the bar opens, but Windows
    // would still give them the keyboard and open them again.
    desk.api.previous = "start";
    desk.cloaked = ["start"];
    desk.latest = "editor";
    if (speaks) {
      assert(await desk.api.listen());
      await desk.pass(50);
    } else await submit(desk, "zoom in");
    assert.equal(desk.front, "editor");
    assert.deepEqual(desk.sent, speaks ? [] : [["editor", "primary+="]]);
    assert.deepEqual(ends(desk), speaks ? [] : ["done"]);
  }
});

test("an AI never types into the taskbar, which would open Windows Search", async (t) => {
  const desk = working(t);
  desk.front = "taskbar";
  await assert.rejects(desk.api.act([type]), /Click the window/);
  assert.deepEqual(desk.sent, []);
});

test("clicking the bar while still speaking isn’t a takeover", async (t) => {
  const focusBar = (desk) => {
    desk.turn = null;
    desk.front = "bar";
    desk.barFocused = true;
    desk.api.barFocused();
  };
  for (const [then, kinds] of [
    [() => {}, []],
    // Their next letters must not go to another app.
    [(desk) => desk.api.barTyped({ type: "keyDown" }), ["paused"]],
  ]) {
    const { desk, client } = await spokenRequest(t);
    client.status("Listening…");
    await desk.pass(300);
    focusBar(desk);
    then(desk);
    await desk.pass(600);
    // Their words are over, and the request starts.
    client.arm();
    client.status("Transcribing locally…");
    await desk.pass(50);
    await desk.tick();
    assert.deepEqual(ends(desk), kinds);
    assert.equal(desk.front, kinds.length ? "bar" : "editor");
  }
  // From here on it's work, and opening the bar pauses it.
  const { desk, client } = await spokenRequest(t);
  client.status("Listening…");
  client.arm();
  client.status("Transcribing locally…");
  focusBar(desk);
  await desk.tick();
  assert.deepEqual(ends(desk), ["paused"]);
  assert.equal(desk.front, "bar");
});

test("refocusing the bar pauses this request only, unless the person types there", async (t) => {
  for (const editing of [false, true]) {
    const desk = desktop(t);
    await desk.api.listen();
    await desk.pass(50);
    desk.api.busy = true;
    desk.api.arm();
    desk.front = "bar";
    desk.barFocused = true;
    desk.api.barFocused();
    if (editing) desk.api.barTyped({ type: "keyDown" });
    await desk.tick();
    assert.deepEqual(ends(desk), ["paused"]);
    assert.equal(desk.front, "bar");
    desk.ended.length = 0;
    desk.api.arm();
    await desk.pass(50);
    await desk.tick();
    assert.deepEqual(ends(desk), editing ? ["paused"] : []);
    assert.equal(desk.front, editing ? "bar" : "editor");
    assert.deepEqual(desk.sent, []);
  }
});

test("a pause reads the same in every language", async (t) => {
  const { translate } = require("../app/i18n");
  for (const locale of ["zh-Hans", "zh-Hant", "ko"]) {
    const desk = working(t, { locale });
    desk.front = null;
    const error = await desk.api.act([press], true).catch((e) => e);
    desk.api.stop(error.message);
    const [notice] = desk.ended;
    // It's a pause with a way to carry on, not a failure.
    assert.equal(notice.title, translate(locale, "Paused"));
    assert.equal(notice.right.act, "carry");
    assert.doesNotMatch(notice.text, /target|Ask again/);
  }
});
