const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const { compileFunction } = require("node:vm");
const { createAdapter } = require("../app/controls/mac");
const { Access } = require("../app/controls/platform");
const { Guard } = require("../app/controls/guard");
const { controlMap, hints, pressable } = require("../app/controls/map");

// Synthetic Core Foundation and AX objects only. Never query the desktop.
function fixture(t, { numbers = true } = {}) {
  const point = (x, y) => ({ kind: 1, pair: [x, y] });
  const size = (w, h) => ({ kind: 2, pair: [w, h] });
  const pid = process.pid + 1;
  const win = {
    pid,
    AXRole: "AXWindow",
    AXTitle: "private window",
    AXPosition: point(-800, 0),
    AXSize: size(800, 600),
    AXChildren: [],
  };
  const app = { pid, AXFrontmost: true, AXHidden: false, AXFocusedWindow: win };
  const desktop = { AXFocusedApplication: app };
  const state = {
    trusted: true,
    app,
    win,
    desktop,
    performed: [],
    patience: new Map(),
    reads: [],
    hits: [],
  };
  function add(overrides = {}) {
    const el = {
      pid,
      AXRole: "AXButton",
      AXTitle: "Save",
      AXWindow: win,
      AXEnabled: true,
      AXPosition: point(-750 + 100 * win.AXChildren.length, 75.5),
      AXSize: size(80, 30),
      actions: ["AXPress"],
      ...overrides,
    };
    win.AXChildren.push(el);
    return el;
  }
  const button = add();
  const refs = new Map();
  function retain(ref) {
    refs.set(ref, (refs.get(ref) || 0) + 1);
    return ref;
  }
  function put(out, value) {
    if (value == null) return -25205;
    out[0] = retain(value);
    return 0;
  }
  const api = {
    AXUIElementCreateApplication: (owner) =>
      owner === pid ? retain(app) : null,
    CFGetTypeID: (ref) =>
      Array.isArray(ref) ? "array" : ref.kind ? "value" : typeof ref,
    AXUIElementGetTypeID: () => "object",
    CFArrayGetTypeID: () => "array",
    CFBooleanGetTypeID: () => "boolean",
    CFNumberGetTypeID: () => "number",
    CFNumberGetValue(ref, _, out) {
      out[0] = ref;
      return true;
    },
    CFStringGetTypeID: () => "string",
    AXValueGetTypeID: () => "value",
    CFBooleanGetValue: (flag) => flag.valueOf(),
    CFStringCreateWithCString: (_, name) => retain(name),
    CFStringGetLength: (text) => text.length,
    CFStringGetCString: (text, buf) => buf.write(text) > 0,
    CFArrayCreate: (_, keys) => retain(keys),
    CFArrayGetCount: (list) => list.length,
    CFArrayGetValueAtIndex: (list, i) => list[i],
    CFEqual: (a, b) => a === b,
    CFRetain: retain,
    CFRelease(ref) {
      const n = refs.get(ref);
      if (n === 1) refs.delete(ref);
      else refs.set(ref, n - 1);
    },
    AXValueGetValue(ref, kind, out) {
      if (ref.kind !== kind) return false;
      out.set(ref.pair);
      return true;
    },
    AXIsProcessTrusted: () => state.trusted,
    AXUIElementCreateSystemWide: () => retain(desktop),
    AXUIElementSetMessagingTimeout(el, seconds) {
      // Only a press may take longer than reading does.
      const most = el.AXRole === "AXButton" ? 0.25 : 0.04;
      if (el === desktop || seconds > most) return 1;
      state.patience.set(el, seconds);
      return 0;
    },
    AXUIElementGetPid(el, out) {
      out[0] = el.pid;
      return 0;
    },
    AXUIElementCopyAttributeValue(el, key, out) {
      state.onFocus?.();
      if (el === desktop && state.silent) return -25204;
      return put(out, el[key]);
    },
    AXUIElementCopyMultipleAttributeValues(el, keys, _, out) {
      state.reads.push({ el, keys });
      const { readError } = el;
      if (readError) return readError;
      return put(
        out,
        keys.map((key) => el[key]),
      );
    },
    AXUIElementCopyAttributeValues(el, key, start, limit, out) {
      return put(out, el[key]?.slice(start, start + limit));
    },
    AXUIElementCopyElementAtPosition(from, x, y, out) {
      // Asked for the whole desktop, macOS can land on Opensky's own windows and
      // run AppKit on this worker, which can end Opensky.
      assert.equal(from.pid, pid);
      state.hits.push([x, y]);
      if (x === -400 && y === 300) return put(out, state.middle);
      return put(
        out,
        state.overlay ||
          win.AXChildren.find((el) => {
            const [left, top] = el.AXPosition.pair,
              [width, height] = el.AXSize.pair;
            return left + width / 2 === x && top + height / 2 === y;
          }),
      );
    },
    AXUIElementCopyActionNames: (el, out) => put(out, el.actions),
    AXUIElementPerformAction(el, name) {
      state.performed.push([el, name]);
      // How many seconds the app takes to answer.
      if (state.takes > state.patience.get(el)) return -25204;
      return state.result || 0;
    },
  };
  const adapter = createAdapter({
    func(proto) {
      if (!numbers && proto.includes("CFNumber"))
        assert.fail("Unexpected numeric lookup");
      return api[proto.match(/(\w+)\(/)[1]];
    },
  });
  t.after(() => {
    adapter.dispose();
    assert.equal(refs.size, 0, "all copied and retained references released");
  });
  return Object.assign(state, adapter, { button, add });
}

function target(ax) {
  const { window, controls } = ax.snapshot();
  return { window, control: controls[0] };
}

test("macOS returns stable opaque IDs and absolute logical coordinates", (t) => {
  const ax = fixture(t);
  const first = target(ax);
  assert.deepEqual(target(ax), first);
  assert.deepEqual(first.control, {
    id: first.control.id,
    role: "button",
    name: "Save",
    x: -750,
    y: 75.5,
    width: 80,
    height: 30,
  });
  assert.doesNotMatch(JSON.stringify(first), /private window/);
  assert.deepEqual(ax.hits[0], [-710, 90.5]);
  assert.equal(ax.matches(first), true);
  assert.deepEqual(ax.performed, []);
  assert.equal(ax.press(first), true);
  assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
  assert.equal(ax.press(first), false);
  assert.deepEqual(target(ax), first);
  ax.dispose();
  assert.equal(ax.press(first), false);
});

test("a visible Mac button on another screen stays bound to its window without focus", (t) => {
  const ax = fixture(t);
  const at = { x: -400, y: 300 };
  ax.app.AXFrontmost = false;
  ax.desktop.AXFocusedApplication = { pid: process.pid + 2 };
  ax.middle = { pid: ax.app.pid, AXWindow: ax.win };
  const { pid: owner } = ax.app;
  assert.equal(ax.snapshot(), null);
  for (const other of [undefined, null, 0, process.pid, owner + 1])
    assert.equal(ax.snapshot({ at, owner: other }), null);
  const found = ax.snapshot({ at, owner });
  assert.ok(found);
  assert.equal(found.owner, owner);
  const control = found.controls[0];
  const request = { window: found.window, control, at, owner };
  assert.equal(ax.matches(request), true);
  assert.equal(ax.press({ ...request, at: undefined }), false);
  assert.equal(ax.press({ ...request, owner: process.pid }), false);
  for (const [object, key, changed] of [
    [ax, "middle", { ...ax.middle, AXWindow: { ...ax.win } }],
    [ax.win, "AXMinimized", true],
    [ax.app, "AXHidden", true],
    [ax.app, "AXFrontmost", true],
    [ax, "overlay", { ...ax.button }],
    [ax.button, "AXTitle", "Send"],
  ]) {
    const old = object[key];
    object[key] = changed;
    // Only the button is another one, so it can be looked for again.
    const gone = object === ax.button || key === "overlay";
    assert.equal(ax.press(request), gone ? "changed" : false, key);
    object[key] = old;
  }
  assert.equal(ax.press({ ...request, signal: { aborted: true } }), false);
  assert.equal(ax.press(request), true);
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
});

test("a sheet that asks something has the keyboard and names its buttons", (t) => {
  const ax = fixture(t);
  const sheet = {
    pid: ax.app.pid,
    AXRole: "AXSheet",
    AXPosition: { kind: 1, pair: [-700, 100] },
    AXSize: { kind: 2, pair: [390, 218] },
    AXChildren: [],
  };
  const inSheet = { AXWindow: undefined, AXTopLevelUIElement: sheet };
  const save = ax.add({
    ...inSheet,
    AXPosition: { kind: 1, pair: [-600, 270] },
  });
  const field = ax.add({
    ...inSheet,
    AXRole: "AXTextField",
    AXPosition: { kind: 1, pair: [-600, 120] },
  });
  // The button behind it belongs to the window, so it isn't listed.
  sheet.AXChildren.push(save, field, ax.button);
  ax.app.AXFocusedWindow = sheet;
  ax.app.AXFocusedUIElement = field;
  const at = ax.focus();
  assert.deepEqual(at.frame, { x: -700, y: 100, width: 390, height: 218 });
  assert.equal(at.field.y, 120);
  // One window only never takes a sheet for the window.
  assert.equal(at.sheet, true);
  const { window, controls } = ax.snapshot();
  assert.deepEqual(
    controls.map((c) => [c.name, c.x, c.y]),
    [["Save", -600, 270]],
  );
  const request = { window, control: controls[0] };
  // Once the sheet closes, its button is gone with it.
  ax.app.AXFocusedWindow = ax.win;
  assert.equal(ax.press(request), false);
  ax.app.AXFocusedWindow = sheet;
  assert.equal(ax.press(request), true);
  assert.deepEqual(ax.performed, [[save, "AXPress"]]);
});

test("a Mac button that only listens to the mouse is confirmed, never pressed", (t) => {
  const ax = fixture(t);
  ax.button.actions = ["AXShowMenu"];
  const request = target(ax);
  assert.equal(request.control.pointer, true);
  assert.equal(ax.matches(request), true);
  assert.equal(ax.press(request), false);
  ax.button.actions = ["AXPress"];
  assert.equal(ax.matches(request), false);
  assert.deepEqual(ax.performed, []);
  // It has no ref where only a press would do, and the pointer clicks it.
  const [item] = controlMap(
    { window: request.window, controls: [request.control] },
    { x: -800, y: 0, width: 800, height: 600 },
  );
  assert.equal(pressable(item), false);
  assert.match(hints([item]), /"button","Save"/);
  assert.equal(hints([item], undefined, { buttonsOnly: true }), "");
});

test("a Mac app that is busy for a moment is asked again, only until it is pressed", async (t) => {
  const { ax, access, jobs, windows } = screenOf(t);
  const { window, controls } = await access.run("snapshot");
  const target = { window, control: controls[0] };
  // How many of the next questions about the button stay without an answer.
  let missed = 0;
  Object.defineProperty(ax.button, "readError", {
    get: () => (missed-- > 0 ? -25204 : 0),
  });
  for (const [misses, answer] of [
    [2, true],
    [9, false],
  ]) {
    missed = misses;
    jobs.length = 0;
    assert.equal(await access.run("matches", target), answer);
    assert.equal(jobs.length, answer ? 3 : 4);
  }
  // A button that did change isn't asked about twice.
  missed = 0;
  jobs.length = 0;
  ax.button.AXTitle = "Send";
  assert.equal(await access.run("matches", target), false);
  assert.equal(jobs.length, 1);
  ax.button.AXTitle = "Save";
  // Something comes over it before the next try.
  missed = 1;
  jobs.length = 0;
  const cover = { pid: ax.app.pid + 1, x: -800, y: 0, width: 800, height: 600 };
  ax.after = () => windows.unshift(cover);
  assert.equal(await access.run("press", target), false);
  assert.equal(jobs.length, 1);
  assert.deepEqual(ax.performed, []);
  windows.shift();
  ax.after = null;
  missed = 1;
  ax.takes = 2;
  assert.equal(await access.run("press", target), "sent");
  assert.equal(await access.run("press", target), false);
  assert.equal(ax.performed.length, 1);
});

test(
  "Stop while a busy Mac button is waiting cannot press it in a new request",
  { timeout: 2000 },
  async (t) => {
    const waiting = Promise.withResolvers();
    const retry = Promise.withResolvers();
    const { ax, access, jobs } = screenOf(t, {
      delay(ms) {
        assert.equal(ms, 40);
        waiting.resolve();
        return retry.promise;
      },
    });
    t.after(() => retry.resolve());
    const { window, controls } = await access.run("snapshot");
    const target = { window, control: controls[0] };
    let missed = true;
    Object.defineProperty(ax.button, "readError", {
      get: () => {
        if (!missed) return 0;
        missed = false;
        return -25204;
      },
    });

    jobs.length = 0;
    const pending = access.run("press", target);
    await waiting.promise;
    assert.deepEqual(jobs, ["press"]);
    access.close();

    // A new observation can create a fresh worker before the old wait ends.
    const fresh = await access.run("snapshot");
    retry.resolve();
    assert.equal(await pending, null);
    assert.deepEqual(jobs, ["press", "snapshot"]);
    assert.deepEqual(ax.performed, []);
    assert.equal(
      await access.run("press", {
        window: fresh.window,
        control: fresh.controls[0],
      }),
      true,
    );
    assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
  },
);

test("macOS names the window buttons, which have no title of their own", (t) => {
  const ax = fixture(t);
  for (const AXSubrole of [
    "AXCloseButton",
    "AXMinimizeButton",
    "AXZoomButton",
    "AXFullScreenButton",
    "AXSortButton",
  ])
    ax.add({ AXTitle: undefined, AXSubrole });
  assert.deepEqual(
    ax.snapshot().controls.map((c) => c.name),
    ["Save", "Close", "Minimize", "Zoom", "Full screen"],
  );
});

test("macOS omits sensitive labels, fields, hidden and off-window controls", (t) => {
  const ax = fixture(t);
  const field = ax.add({
    AXRole: "AXTextField",
    AXValue: "private",
    AXChildren: [ax.button],
  });
  ax.add({ AXHidden: true });
  ax.add({ AXEnabled: false });
  ax.add({ AXTitle: "sk-private" });
  ax.add({ AXTitle: "Bearer abc" });
  ax.add({ AXWindow: { ...ax.win } });
  ax.add({ AXTitle: "Off screen", AXPosition: { kind: 1, pair: [1000, 0] } });
  assert.deepEqual(
    ax.snapshot().controls.map((c) => c.name),
    ["Save"],
  );
  for (const { el, keys } of ax.reads) {
    assert.ok(!keys.includes("AXValue"));
    if (el === field || el === ax.win) assert.ok(!keys.includes("AXTitle"));
  }
});

test("macOS rejects stale data, other windows, overlays and unsupported actions", (t) => {
  const ax = fixture(t);
  const request = target(ax);
  for (const key of Object.keys(request.control)) {
    const control = { ...request.control, [key]: "changed" };
    assert.equal(ax.press({ ...request, control }), false);
  }
  for (const [obj, key, value] of [
    [ax, "trusted", false],
    [ax.app, "pid", process.pid],
    [ax.app, "AXFrontmost", false],
    [ax.app, "AXHidden", true],
    [ax.app, "AXFocusedWindow", { ...ax.win }],
    [ax.win, "AXMinimized", true],
    [ax.button, "AXTitle", "Send"],
    [ax.button, "AXHidden", true],
    [ax.button, "AXEnabled", false],
    [ax.button, "AXRole", "AXLink"],
    [ax.button, "actions", []],
    [ax.button.AXPosition.pair, 0, -749],
    [ax.button.AXSize.pair, 1, 31],
    [ax, "overlay", { ...ax.button }],
  ]) {
    const old = obj[key];
    obj[key] = value;
    assert.equal(ax.matches(request), false, key);
    const gone = ![ax.app, ax.win].includes(obj) && key !== "trusted";
    assert.equal(ax.press(request), gone ? "changed" : false, key);
    obj[key] = old;
  }
  assert.deepEqual(ax.performed, []);
});

test("Mac buttons and boolean checkboxes work without numeric lookups", (t) => {
  const ax = fixture(t, { numbers: false });
  ax.add({ AXRole: "AXCheckBox", AXValue: false });
  const { window, controls } = ax.snapshot();
  assert.equal(controls[0].role, "button");
  assert.equal(controls[1].state, false);
  assert.equal(ax.matches({ window, control: controls[1] }), true);
});

test("Mac state checks stay on the same control and read only boolean choices", (t) => {
  const ax = fixture(t);
  const box = ax.add({ AXRole: "AXCheckBox", AXValue: 0 });
  ax.add({ AXRole: "AXRadioButton", AXValue: 1 });
  ax.add({ AXRole: "AXTab", AXSelected: true });
  ax.add({ AXRole: "AXMenuItem", AXExpanded: false });
  ax.add({ AXRole: "AXCheckBox", AXValue: 2 });
  ax.add({ AXRole: "AXSwitch", AXValue: "private" });
  const { window, controls } = ax.snapshot();
  assert.deepEqual(
    controls.map((c) => c.state),
    [undefined, false, true, true, false, undefined, undefined],
  );
  assert.doesNotMatch(JSON.stringify(controls), /private/);
  const original = { window, control: controls[1] };
  const checked = { window, control: { ...controls[1], state: true } };
  assert.equal(ax.matches(original), true);
  assert.equal(ax.matches(checked), false);
  box.AXValue = 1;
  assert.equal(ax.matches(original), false);
  assert.equal(ax.matches(checked), true);
  ax.win.AXChildren[1] = { ...box };
  assert.equal(ax.matches(checked), false);
  assert.deepEqual(ax.performed, []);
});

test("macOS distinguishes replacement controls and invalidates failed observations", (t) => {
  const ax = fixture(t);
  const first = target(ax);
  ax.win.AXChildren[0] = { ...ax.button };
  assert.equal(ax.press(first), "changed");
  const next = target(ax);
  assert.equal(next.window, first.window);
  assert.notEqual(next.control.id, first.control.id);
  assert.equal(ax.press(first), false);
  assert.equal(ax.matches(next), true);
  ax.trusted = false;
  assert.equal(ax.snapshot(), null);
  ax.trusted = true;
  assert.equal(ax.press(next), false);
  assert.deepEqual(ax.performed, []);
});

test("macOS accepts a caption only as a direct child of its control", (t) => {
  const ax = fixture(t);
  const request = target(ax);
  ax.overlay = { pid: ax.app.pid, AXRole: "AXStaticText", AXParent: ax.button };
  assert.equal(ax.matches(request), true);
  ax.overlay.AXRole = "AXLink";
  assert.equal(ax.matches(request), false);
  ax.overlay.AXRole = "AXImage";
  ax.overlay.AXParent = { ...ax.button };
  assert.equal(ax.matches(request), false);
  assert.deepEqual(ax.performed, []);
});

test("macOS stops after cancellation or lost focus at the last check, never retries a timeout", (t) => {
  const ax = fixture(t);
  const request = target(ax);
  const signal = { aborted: false };
  let n = 0;
  ax.onFocus = () => {
    if (++n === 2) signal.aborted = true;
  };
  assert.equal(ax.press({ ...request, signal }), false);
  n = 0;
  ax.onFocus = () => {
    if (++n === 2) ax.app.AXFrontmost = false;
  };
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, []);
  ax.app.AXFrontmost = true;
  ax.result = -25206;
  assert.equal(ax.press(request), false);
  assert.equal(ax.press(request), false);
  assert.equal(ax.performed.length, 1);
});

test("a Mac button gets time to answer, and a late one was still pressed", (t) => {
  // It answers once it has shown the press, or once what it opened has closed.
  for (const [takes, answer] of [
    [0.115, true],
    [2, "sent"],
  ]) {
    const ax = fixture(t);
    ax.takes = takes;
    const request = target(ax);
    assert.equal(ax.press(request), answer);
    assert.equal(ax.press(request), false);
    assert.equal(ax.performed.length, 1);
  }
});

test("macOS limits traversal and never presses non-buttons", (t) => {
  const ax = fixture(t);
  ax.button.AXRole = "AXLink";
  for (let i = 0; i < 400; i++) ax.add({ AXRole: "AXStaticText" });
  const request = target(ax);
  assert.equal(request.control.role, "link");
  assert.equal(
    ax.reads.filter(({ keys }) => keys.includes("AXSubrole")).length,
    256,
  );
  assert.equal(ax.matches(request), true);
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, []);
});

test("pointing by name looks past the first 64 Mac controls and needs a complete search", async (t) => {
  const ax = fixture(t);
  const marks = [];
  const guard = new Guard({
    access: new Access(ax),
    bounds: () => ({ x: -800, y: 0, width: 800, height: 600 }),
    showLabel: (mark) => marks.push(mark),
  });
  // A grid of distinct, visible buttons. Save is first and last.
  ax.win.AXChildren.length = 0;
  for (let i = 0; i < 65; i++) {
    ax.add({
      AXTitle: i === 0 || i === 64 ? "Save" : "Item " + i,
      AXPosition: {
        kind: 1,
        pair: [-790 + (i % 8) * 98, 10 + Math.floor(i / 8) * 50],
      },
    });
  }
  assert.equal(ax.snapshot().controls.length, 64);
  assert.equal(await guard.point("point to Save"), false);
  assert.deepEqual(marks, []);
  ax.win.AXChildren[0].AXTitle = "Close";
  assert.equal(await guard.point("point to Save"), true);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].y, 708);
  // Even if the only label we saw was Save, the last node was never visited.
  while (ax.win.AXChildren.length < 257) ax.add({ AXRole: "AXStaticText" });
  assert.equal(await guard.point("point to Save"), false);
  assert.equal(marks.length, 1);
  assert.deepEqual(ax.performed, []);
});

test("a missing or timed-out Mac element cannot make another result unique", (t) => {
  for (const readError of [-25202, -25204]) {
    const ax = fixture(t);
    ax.add({ readError });
    assert.equal(ax.snapshot().controls.length, 1);
    assert.equal(ax.snapshot({ named: true }), null);
  }
});

test("with two screens, a long page in Safari is on the screen of its window", async (t) => {
  const ax = fixture(t);
  const web = ax.add({ AXRole: "AXWebArea" });
  ax.app.AXFocusedUIElement = web;
  const guard = new Guard({
    access: { focus: async () => ax.focus(), close() {} },
    bounds: () => ({ x: -800, y: 0, width: 800, height: 600 }),
  });
  const [window, sheet] = [ax.win, web].map((el) => (x, y, width, height) => {
    el.AXPosition.pair = [x, y];
    el.AXSize.pair = [width, height];
  });
  for (const [name, frame, box, away] of [
    // Safari counts the whole page, however long.
    ["a long page", [-700, 25, 600, 500], [-700, 80, 594, 6800], false],
    ["scrolled down", [-700, 25, 600, 500], [-700, -3000, 594, 6800], false],
    // The box with the keys was scrolled out of view.
    ["out of view", [-700, 25, 600, 500], [-690, -1433, 67, 10], false],
    // The window hangs over the bottom edge, where there's no other screen.
    ["over the edge", [-700, 200, 600, 500], [-700, 250, 594, 6800], false],
    ["mostly below", [-700, 400, 600, 500], [-700, 450, 594, 6800], null],
    // The keys go to a box on the other screen, or half of one.
    ["on the other", [-500, 25, 900, 500], [100, 100, 100, 20], null],
    ["on both", [-500, 25, 900, 500], [-50, 100, 100, 20], null],
    ["on this one", [-500, 25, 900, 500], [-300, 100, 100, 20], false],
    ["all of it away", [10, 25, 600, 500], [10, 80, 594, 6800], true],
  ]) {
    window(...frame);
    sheet(...box);
    assert.equal(await guard.otherScreen(), away, name);
  }
});

test("macOS says which control gets the keys, without its name or text", (t) => {
  const ax = fixture(t);
  const field = ax.add({
    AXRole: "AXTextField",
    AXTitle: "private label",
    AXValue: "private words",
  });
  ax.app.AXFocusedUIElement = field;
  const first = ax.focus();
  assert.deepEqual(first, {
    window: first.window,
    frame: { x: -800, y: 0, width: 800, height: 600 },
    field: { id: first.field.id, x: -650, y: 75.5, width: 80, height: 30 },
  });
  assert.doesNotMatch(JSON.stringify(first), /private/);
  for (const { keys } of ax.reads)
    for (const key of ["AXValue", "AXTitle", "AXDescription"])
      assert(!keys.includes(key));
  // Looking at the buttons in between changes nothing.
  ax.snapshot();
  assert.deepEqual(ax.focus(), first);
  field.AXPosition.pair[1] += 40;
  assert.equal(ax.focus().field.id, first.field.id);
  assert.equal(ax.focus().field.y, 115.5);
  // Another control, or the same place in another window, gets another ID.
  ax.app.AXFocusedUIElement = { ...field };
  const next = ax.focus();
  assert.equal(next.window, first.window);
  assert.notEqual(next.field.id, first.field.id);
  // Going back to the first one is noticed, also after one missing answer.
  ax.app.AXFocusedUIElement = field;
  assert.equal(ax.focus().field.id, first.field.id);
  const { AXSize } = field;
  delete field.AXSize;
  assert.equal(ax.focus().field, null);
  field.AXSize = AXSize;
  assert.equal(ax.focus().field.id, first.field.id);
  ax.app.AXFocusedWindow = { ...ax.win };
  assert.notEqual(ax.focus().window, first.window);
});

test("macOS never guesses which control gets the keys", (t) => {
  const ax = fixture(t);
  for (const el of [
    undefined,
    ax.win,
    ax.app,
    { ...ax.button, pid: process.pid },
    { ...ax.button, AXSize: undefined },
  ]) {
    ax.app.AXFocusedUIElement = el;
    const { window, frame, field } = ax.focus();
    assert(window && frame);
    assert.equal(field, null);
  }
  ax.app.AXFocusedUIElement = ax.button;
  // The focus moved to another app while it was being read.
  let n = 0;
  ax.onFocus = () => {
    if (++n === 3) ax.app.AXFrontmost = false;
  };
  assert.equal(ax.focus(), null);
  assert.equal(ax.focus(), null);
  ax.app.AXFrontmost = true;
  ax.onFocus = null;
  assert.equal(ax.focus({ signal: { aborted: true } }), null);
  ax.trusted = false;
  assert.equal(ax.focus(), null);
});

// macOS can't say which app has the keyboard if it's Google Chrome or made with
// Electron, such as Slack or VS Code, and at first not for Safari. The app can.
test("an app that macOS doesn't name is asked itself, if it's the one in front", (t) => {
  const ax = fixture(t);
  ax.app.AXFocusedUIElement = ax.add({ AXRole: "AXTextArea" });
  const { focus, snapshot } = ax;
  const known = focus();
  const { pid: front } = ax.app;
  ax.silent = true;
  for (const options of [undefined, { front: null }, { front: 0 }]) {
    assert.equal(focus(options), null);
    assert.equal(snapshot(options), null);
  }
  assert.deepEqual(focus({ front }), known);
  // Also where every match of a name counts.
  assert.equal(snapshot({ front, named: true }).controls.length, 1);
  const { window, controls } = snapshot({ front });
  assert.deepEqual(
    controls.map((c) => c.name),
    ["Save"],
  );
  const request = { window, control: controls[0], front };
  assert.equal(ax.matches(request), true);
  // Neither Opensky's own windows nor another app.
  for (const other of [process.pid, front + 1])
    assert.equal(focus({ front: other }), null);
  assert.deepEqual(focus({ front }), known);
  // Somebody went on to another app since then.
  ax.app.AXFrontmost = false;
  assert.equal(focus({ front }), null);
  assert.equal(ax.press(request), false);
  assert.deepEqual(ax.performed, []);
  ax.app.AXFrontmost = true;
  assert.equal(ax.press(request), true);
  // What macOS says counts more, such as for a panel over that app.
  ax.silent = false;
  ax.desktop.AXFocusedApplication = { ...ax.app, AXFrontmost: false };
  assert.equal(focus({ front }), null);
});

// The real lifecycle of the worker, without starting one.
function loadAccess(Worker, ownersAt, { delay, front = () => null } = {}) {
  const load = (name) => {
    if (name === "node:worker_threads") return { Worker };
    if (name === "node:timers/promises")
      return { setTimeout: delay ?? require(name).setTimeout };
    if (name === "./front") return { frontApp: front };
    assert.equal(name, "./window-mac");
    return { ownersAt };
  };
  load.resolve = () => "synthetic";
  const filename = require.resolve("../app/controls/platform");
  return compileFunction(
    readFileSync(filename, "utf8") +
      "\nreturn module.exports.platformAccess();",
    ["require", "process", "module"],
    { filename },
  )(load, { platform: "darwin", pid: process.pid }, {});
}
// Everything a Mac shows, front to back. The worker is the real one, with a
// synthetic app behind it.
function screenOf(t, options) {
  const ax = fixture(t);
  const jobs = [];
  class Worker extends EventEmitter {
    postMessage({ method, target }) {
      if (method === "close") {
        ax.dispose();
        return queueMicrotask(() => this.emit("exit", 0));
      }
      jobs.push(method);
      const answer = ax[method](target);
      ax.after?.();
      queueMicrotask(() => this.emit("message", answer));
    }
  }
  const windows = [{ pid: ax.app.pid, x: -800, y: 0, width: 800, height: 600 }];
  const access = loadAccess(
    Worker,
    (points) => {
      if (!windows.length) throw Error("No answer");
      return points.map(
        ({ x, y }) =>
          windows.find(
            (w) =>
              x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height,
          )?.pid ?? null,
      );
    },
    options,
  );
  t.after(() => access.close());
  return { ax, access, jobs, windows };
}
const names = (snapshot) => snapshot.controls.map((c) => c.name);

test("Opensky tells its Mac worker which app is in front", async (t) => {
  let app;
  const { ax, access } = screenOf(t, { front: () => app });
  ax.silent = true;
  assert.equal(await access.run("snapshot"), null);
  assert.equal(await access.focus(), null);
  app = { id: "chat", pid: ax.app.pid };
  assert.equal((await access.focus()).frame.x, -800);
  const { window, controls } = await access.run("snapshot");
  const target = { window, control: controls[0] };
  assert.equal(await access.run("matches", target), true);
  // The person went to another app, and macOS knows it before that app does.
  app = { id: "mail", pid: ax.app.pid + 1 };
  assert.equal(await access.run("press", target), false);
  app = { id: "chat", pid: ax.app.pid };
  assert.equal(await access.run("press", target), true);
});

test("a window that appears over a Mac button during a scan leaves only that button out", async (t) => {
  const { ax, access, jobs, windows } = screenOf(t);
  ax.add({ AXTitle: "Open" });
  const all = await access.run("snapshot");
  assert.deepEqual(names(all), ["Save", "Open"]);
  const target = { window: all.window, control: all.controls[0] };
  assert.equal(await access.run("matches", target), true);
  for (const pid of [process.pid, ax.app.pid + 1]) {
    // Such as Opensky's own bar, or a message from another app.
    const cover = { pid, x: -760, y: 60, width: 60, height: 60 };
    ax.after = () => windows.unshift(cover);
    assert.deepEqual(names(await access.run("snapshot")), ["Open"]);
    windows.shift();
    assert.equal(await access.run("matches", target), false);
    ax.after = null;
    // It's there already, so the button isn't asked for anything.
    jobs.length = 0;
    assert.equal(await access.run("press", target), false);
    assert.deepEqual(jobs, []);
    windows.shift();
  }
  assert.deepEqual(ax.performed, []);
  assert.equal(await access.run("press", target), true);
  assert.deepEqual(ax.performed, [[ax.button, "AXPress"]]);
});

test("a Mac window in the background has to be on top at the chosen point", async (t) => {
  const { ax, access, jobs, windows } = screenOf(t);
  const at = { x: -400, y: 300 };
  ax.app.AXFrontmost = false;
  ax.middle = { pid: ax.app.pid, AXWindow: ax.win };
  const { window, controls } = await access.run("snapshot", { at });
  const target = { at, window, control: controls[0] };
  for (const pid of [process.pid, ax.app.pid + 1]) {
    windows.unshift({ pid, ...at, width: 10, height: 10 });
    jobs.length = 0;
    assert.equal(await access.run("matches", target), false);
    assert.equal(await access.run("press", target), false);
    assert.deepEqual(jobs, []);
    assert.equal(await access.run("snapshot", { at }), null);
    windows.shift();
    // It can also come while the worker looks.
    ax.after = () => windows.unshift({ pid, ...at, width: 10, height: 10 });
    assert.equal(await access.run("snapshot", { at }), null);
    ax.after = null;
    windows.shift();
  }
  assert.deepEqual(ax.performed, []);
});

test("a Mac that doesn't say what is on top makes the old target unusable", async (t) => {
  const { ax, access, windows } = screenOf(t);
  const { window, controls } = await access.run("snapshot");
  const target = { window, control: controls[0] };
  const [front] = windows.splice(0);
  assert.equal(await access.run("matches", target), null);
  assert.equal(await access.run("snapshot"), null);
  windows.push(front);
  assert.equal(await access.run("press", target), null);
  assert.deepEqual(ax.performed, []);
});

// The first start after the Mac did took longer than an answer may, so the box
// with the keyboard stayed unknown and the first request paused.
test("a Mac worker starts early, keeps nothing and is asked again after a slow start", async (t) => {
  const bounds = { x: 0, y: 0, width: 1200, height: 800 };
  const workers = [];
  class Worker extends EventEmitter {
    jobs = [];
    constructor() {
      super();
      workers.push(this);
    }
    postMessage({ method }) {
      this.jobs.push(method);
      if (method === "close") return queueMicrotask(() => this.emit("exit", 0));
      if (this.answers) queueMicrotask(() => this.emit("message", focus));
    }
    terminate() {}
  }
  const focus = { window: "editor", frame: { ...bounds }, field: null };
  const access = loadAccess(Worker);
  t.after(() => access.close());
  // Opening the bar starts both. That asks nothing and reads nothing.
  const { signal } = new AbortController();
  const warmed = access.warm(signal);
  assert.equal(workers.length, 2);
  workers.forEach((worker) => worker.emit("online"));
  assert.equal(await warmed, true);
  assert.equal(access.warm(signal), undefined);
  // The request that starts now keeps them. Stop doesn't.
  access.close({ keepWarm: true });
  assert.deepEqual(
    workers.map(({ jobs }) => jobs),
    [[], []],
  );
  workers[1].answers = true;
  assert.deepEqual(await access.focus(), focus);
  // Once asked, it holds references, so it ends with its request.
  access.close({ keepWarm: true });
  assert.deepEqual(workers[1].jobs, ["focus", "close"]);
  access.close();
  assert.deepEqual(workers[0].jobs, ["close"]);

  // Without an answer in time, the next one is asked once it runs.
  const guard = new Guard({
    access,
    bounds: () => bounds,
    // Nobody clicked or pressed anything meanwhile.
    clicks: () => 0,
    strokes: () => 0,
  });
  const pending = guard.focusedIn();
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(workers.length, 5);
  assert.deepEqual(workers[2].jobs, ["focus", "close"]);
  const [, , , , next] = workers;
  next.answers = true;
  next.emit("online");
  assert.equal((await pending).window, "editor");
});
