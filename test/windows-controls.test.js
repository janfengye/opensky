const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter, once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const { spawn, spawnSync } = require("node:child_process");
const {
  createAdapter,
  createKeys,
  helperPath,
} = require("../app/controls/windows");
const { Guard } = require("../app/controls/guard");
const { Access } = require("../app/controls/platform");

// Windows has the compiler, so its tests always use the current source.
const helper = require("../scripts/windows-helper").build();
const window = "a".repeat(64);
const control = {
  id: "b".repeat(64),
  role: "button",
  name: "Save '日本語' $(example)",
  x: -279.5,
  y: 50,
  width: 101,
  height: 37,
};
const target = { window, control };
const snapshot = { window, controls: [control] };

// No UI Automation calls. The test drives both sides of the helper handshake.
function bridge(limits) {
  const child = new EventEmitter();
  child.exitCode = null;
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.lines = [];
  child.stdin.on("data", (chunk) => child.lines.push(chunk.toString().trim()));
  child.kill = () => {
    child.killed = true;
  };
  child.close = (code = 0) => {
    child.exitCode = code;
    child.emit("close", code);
  };
  child.send = (value) => {
    const bytes = Buffer.from(JSON.stringify(value) + "\r\n");
    const split = Math.max(1, bytes.indexOf("日") + 1);
    child.stdout.write(bytes.subarray(0, split));
    child.stdout.write(bytes.subarray(split));
  };
  child.adapter = createAdapter((file, args, options) => {
    child.command = { file, args, options };
    return child;
  }, limits);
  return child;
}

test("Windows returns only visible control metadata and filters sensitive labels", async () => {
  const child = bridge();
  const result = child.adapter.snapshot();
  const { file, args, options } = child.command;
  assert.equal(file, helperPath());
  assert.equal(options.windowsHide, true);
  assert.equal(options.shell, false);
  // A name or a request must never show up in the list of processes.
  assert.deepEqual(args, []);
  assert.deepEqual(Object.keys(options.env).sort(), ["SystemRoot", "WINDIR"]);
  assert.deepEqual(child.lines, [JSON.stringify({ self: process.pid })]);
  const entry = { ...control, id: "c".repeat(64), role: "listitem" };
  child.send({
    window,
    title: "Window title",
    controls: [
      { ...control, value: "private", help: "unneeded" },
      { ...entry, selected: true },
      { ...control, role: "edit" },
      { ...control, name: "Password" },
      { ...control, name: "token: 123456" },
      { ...control, name: "person@example.com" },
      { ...control, name: "A".repeat(80) },
      { ...control, width: 0 },
      { ...control, x: "0" },
      { ...control, id: "" },
    ],
  });
  child.close();
  assert.deepEqual(await result, { window, controls: [control, entry] });
});

test("Windows compares the entire control before acknowledging a press", async () => {
  for (const method of ["matches", "press"]) {
    const child = bridge();
    const result = child.adapter[method]({
      ...target,
      check: async () => true,
    });
    assert.deepEqual(child.lines.map(JSON.parse), [
      {
        self: process.pid,
        window,
        x: -229,
        y: 68,
        press: method === "press",
      },
    ]);
    assert.ok(!child.command.args.join(" ").includes(control.name));
    child.send(snapshot);
    if (method === "press") {
      assert.equal(child.lines.length, 1);
      await new Promise(setImmediate);
      assert.deepEqual(child.lines.slice(1), ["invoke"]);
      child.send(true);
    } else assert.equal(child.lines.length, 1);
    child.close();
    assert.equal(await result, true);
  }
});

test("Windows can search past 96 controls and reports when the walk stopped early", async () => {
  const more = Array.from({ length: 97 }, (_, i) => ({
    ...control,
    id: i.toString(16).padStart(64, "0"),
    name: "Item " + i,
  }));
  for (const truncated of [false, true]) {
    const child = bridge();
    const result = child.adapter.snapshot({ named: true });
    assert.deepEqual(JSON.parse(child.lines[0]), {
      self: process.pid,
      named: true,
    });
    child.send({ window, controls: more, truncated });
    child.close();
    const view = await result;
    assert.equal(view.controls.length, 97);
    assert.equal(!!view.truncated, truncated);
  }
});

test("a background Windows button is looked up on the same display for each operation", async () => {
  const at = { x: -800, y: 400 };
  for (const method of ["snapshot", "matches", "press"]) {
    const child = bridge();
    const result = child.adapter[method]({ ...target, at });
    assert.deepEqual(JSON.parse(child.lines[0]).at, at);
    child.send(
      method === "snapshot"
        ? snapshot
        : { ...snapshot, window: "f".repeat(64) },
    );
    child.close();
    assert.deepEqual(await result, method === "snapshot" ? snapshot : false);
    assert.equal(child.lines.length, 1);
  }
});

test("Windows rejects stale, missing and ambiguous hits before invoking", async () => {
  for (const response of [
    { ...snapshot, window: "f".repeat(64) },
    { window, controls: [] },
    { window, controls: [control, control] },
    ...[
      { id: "c".repeat(64) },
      { role: "link" },
      { name: "Save" },
      { x: 0 },
      { y: 0 },
      { width: 2 },
      { height: 2 },
    ].map((change) => ({ window, controls: [{ ...control, ...change }] })),
  ]) {
    const child = bridge();
    const result = child.adapter.press(target);
    child.send(response);
    child.close();
    // Only in the same window can the button be looked for again.
    const gone = response.window === window;
    assert.equal(await result, gone ? "changed" : false);
    assert.equal(child.lines.length, 1);
  }
});

test("Windows reads control state locally and rejects a missing or different answer", async () => {
  const box = { ...control, role: "checkbox", state: false };
  const child = bridge();
  const snapshot = child.adapter.snapshot();
  child.send({ window, controls: [{ ...box, value: "private" }] });
  child.close();
  assert.deepEqual((await snapshot).controls, [box]);
  for (const state of [false, true, null, "true"]) {
    const probe = bridge();
    const same = probe.adapter.matches({
      window,
      control: { ...box, state: true },
    });
    probe.send({ window, controls: [{ ...box, state }] });
    probe.close();
    assert.equal(await same, state === true);
    assert.equal(probe.lines.length, 1);
    assert(!probe.lines[0].includes(box.name));
    assert(!probe.lines[0].includes("state"));
  }
});

test("Windows never presses non-buttons or retries an uncertain invocation", async () => {
  for (const role of [
    "link",
    "tab",
    "menuitem",
    "radio",
    "switch",
    "checkbox",
    "listitem",
    "edit",
  ]) {
    const child = bridge();
    assert.equal(
      await child.adapter.press({ window, control: { ...control, role } }),
      false,
    );
    assert.equal(child.command, undefined);
  }
  for (const [reply, code] of [
    [false, 0],
    ["true", 0],
    [true, 1],
    [undefined, 0],
  ]) {
    const child = bridge();
    const result = child.adapter.press(target);
    child.send(snapshot);
    if (reply !== undefined) child.send(reply);
    child.close(code);
    assert.equal(await result, false);
    assert.deepEqual(child.lines.slice(1), ["invoke"]);
  }
});

// Windows answers a press only once the button's own code is done. A button that
// opens a dialog keeps it waiting for as long as the dialog is open.
test("a Windows button that opens a dialog counts as pressed without an answer", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const start = async () => {
    const child = bridge();
    const result = child.adapter.press(target);
    child.send(snapshot);
    await new Promise(setImmediate);
    assert.deepEqual(child.lines.slice(1), ["invoke"]);
    return { child, result };
  };
  const open = await start();
  open.child.send("pressing");
  await new Promise(setImmediate);
  let answer;
  open.result.then((value) => (answer = value));
  t.mock.timers.tick(399);
  await new Promise(setImmediate);
  assert.equal(answer, undefined);
  t.mock.timers.tick(1);
  assert.equal(await open.result, "sent");
  // The app may still be about to take it, so the helper stays, but not forever.
  assert.equal(open.child.killed, undefined);
  t.mock.timers.tick(5000);
  assert.equal(open.child.killed, true);
  assert.deepEqual(open.child.lines.slice(1), ["invoke"]);

  // An answer in time counts, also if both come at once.
  for (const [reply, code, expected] of [
    ["true", 0, true],
    ["false", 0, false],
    ["true", 1, false],
    ['"pressing"', 0, false],
  ]) {
    const { child, result } = await start();
    child.stdout.write(`"pressing"\r\n${reply}\r\n`);
    await new Promise(setImmediate);
    child.close(code);
    assert.equal(await result, expected);
  }
  // The app got it just before the time was up.
  const last = await start();
  t.mock.timers.tick(1800);
  last.child.send("pressing");
  await new Promise(setImmediate);
  t.mock.timers.tick(50);
  assert.equal(await last.result, "sent");
  // Stop ends it at once.
  const controller = new AbortController();
  const child = bridge();
  const stopped = child.adapter.press({ ...target, signal: controller.signal });
  child.send(snapshot);
  await new Promise(setImmediate);
  child.send("pressing");
  await new Promise(setImmediate);
  controller.abort();
  assert.equal(await stopped, false);
  assert.equal(child.killed, true);
});

test("a matching Windows button without InvokePattern needs a pointer, never an invoke", async () => {
  const reply = { ...snapshot, pointerOnly: true };
  for (const [view, expected] of [
    [reply, "pointer"],
    [{ ...reply, window: "f".repeat(64) }, false],
    [{ ...reply, controls: [{ ...control, x: control.x + 1 }] }, "changed"],
    [{ ...reply, controls: [] }, "changed"],
    [{ ...reply, pointerOnly: "true" }, false],
  ]) {
    const child = bridge();
    const pressed = child.adapter.press(target);
    child.send(view);
    child.close();
    assert.equal(await pressed, expected);
    assert.equal(child.lines.length, 1);
  }
  // Both the cold and the already running reader can verify this button.
  const one = bridge();
  const checked = one.adapter.matches(target);
  one.send(reply);
  one.close();
  assert.equal(await checked, true);
  const { adapter: reader, children } = await ready(keys());
  try {
    const fresh = bridge({ reader });
    const result = fresh.adapter.matches(target);
    const [child] = children;
    child.stdout.write(
      JSON.stringify({ id: child.asked.at(-1).id, view: reply }) + "\n",
    );
    assert.equal(await result, true);
    assert.equal(fresh.command, undefined);
  } finally {
    reader.dispose();
  }
});

test("Windows suppresses malformed, oversized and duplicate snapshots", async () => {
  for (const payload of [
    "no JSON",
    "x".repeat(98_305),
    JSON.stringify({ window, controls: [control, control] }),
    JSON.stringify({ window, controls: Array(97).fill(null) }),
  ]) {
    const child = bridge();
    const result = child.adapter.snapshot();
    child.stdout.write(payload + "\n");
    child.close();
    assert.equal(await result, null);
  }
});

test("Windows kills a cancelled probe and ignores late data", async () => {
  const child = bridge();
  const controller = new AbortController();
  const result = child.adapter.press({ ...target, signal: controller.signal });
  controller.abort();
  child.send(snapshot);
  assert.equal(await result, false);
  assert.equal(child.killed, true);
  assert.equal(child.lines.length, 1);
  const fresh = bridge();
  assert.equal(
    await fresh.adapter.snapshot({ signal: controller.signal }),
    null,
  );
  assert.equal(fresh.command, undefined);
});

test("Windows bounds unresponsive helpers and doesn't take silence for a no", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const [method, answer] of [
    ["snapshot", null],
    ["matches", "late"],
    ["press", "unsent"],
  ]) {
    const child = bridge();
    const result = child.adapter[method](target);
    t.mock.timers.tick(1999);
    assert.equal(child.killed, true);
    assert.equal(await result, answer);
    assert.equal(child.lines.length, 1);
    // PowerShell that can't be started says nothing about the button either.
    const broken = bridge();
    const failed = broken.adapter[method](target);
    broken.emit("error", Error("spawn"));
    assert.equal(await failed, answer);
    // It started in time and the app hasn't answered since. That isn't a slow
    // computer, and the button may be gone.
    const stuck = bridge();
    const silent = stuck.adapter[method](target);
    stuck.stdout.write('"ready"\r\n');
    await new Promise(setImmediate);
    t.mock.timers.tick(1999);
    assert.equal(await silent, method === "snapshot" ? null : false);
    // It started with too little time left to tell.
    const slow = bridge();
    const tardy = slow.adapter[method](target);
    t.mock.timers.tick(1500);
    slow.stdout.write('"rea');
    slow.stdout.write('dy"\r\n');
    await new Promise(setImmediate);
    t.mock.timers.tick(499);
    assert.equal(await tardy, answer);
    // The answer still counts after it said that it's ready.
    if (method === "press") continue;
    const fine = bridge();
    const good = fine.adapter[method](target);
    fine.stdout.write('"ready"\r\n');
    fine.send(snapshot);
    fine.close();
    assert.deepEqual(await good, method === "snapshot" ? snapshot : true);
  }
  // An answer with too little time left to hear how the press went: don't
  // press, and say so.
  const tight = bridge({ timeout: 300 });
  const pressed = tight.adapter.press(target);
  tight.send(snapshot);
  await new Promise(setImmediate);
  assert.equal(await pressed, "unsent");
  assert.equal(tight.lines.length, 1);
  // Once the press may have gone out, or while somebody is taking over, silence
  // is never an invitation to click again.
  for (const check of [async () => true, () => new Promise(() => {})]) {
    const child = bridge();
    const result = child.adapter.press({ ...target, check });
    child.send(snapshot);
    await new Promise(setImmediate);
    t.mock.timers.tick(1999);
    assert.equal(await result, false);
  }
});

// Antivirus programs stop an app that starts PowerShell and compiles code while
// it runs. Everything here must come ready-made beside the app.
test("reading Windows buttons starts one ready-made program", () => {
  const at = (root) => helperPath("x64", root + "\\app\\controls");
  assert.equal(
    at("C:\\Programs\\Opensky\\resources\\app.asar"),
    "C:\\Programs\\Opensky\\resources\\controls\\opensky-controls.exe",
  );
  assert.equal(
    at("C:\\code\\opensky"),
    "C:\\code\\opensky\\vendor\\controls\\win-x64\\opensky-controls.exe",
  );
  const code = fs.readFileSync(require.resolve("../app/controls/windows"));
  assert.doesNotMatch(String(code), /powershell|Add-Type|csc\.exe/i);
});

// Windows and antivirus programs show these details when they ask about a file.
test(
  "the Windows helper says who made it, like Opensky.exe",
  { skip: process.platform !== "win32" },
  () => {
    const details = fs.readFileSync(helper).toString("utf16le");
    const { author, productName } = require("../package.json");
    for (const [name, value] of [
      ["CompanyName", author],
      ["ProductName", productName],
      ["LegalCopyright", "Copyright © 2026 " + author],
    ])
      assert.match(details, new RegExp(`${name}\\0+${value}\\0`), name);
  },
);

// The real program, but it never gets to look at a window.
test(
  "the Windows helper says it's ready and refuses an unknown caller",
  { skip: process.platform !== "win32" },
  () => {
    const ask = (input) => {
      const { status, stdout } = spawnSync(helper, [], {
        input,
        encoding: "utf8",
        timeout: 15_000,
      });
      return [status, stdout.trim()];
    };
    assert.deepEqual(ask('{"self":0}\n'), [1, '"ready"']);
    assert.deepEqual(ask('{"self":0,"at":{"x":1,"y":1}}\n'), [1, '"ready"']);
    assert.deepEqual(ask("not a request\n"), [1, ""]);
    assert.deepEqual(ask(""), [0, ""]);
  },
);

// Only its small parts that need no window, called from another program.
test(
  "the Windows helper checks places and gives a slow window time to list buttons",
  { skip: process.platform !== "win32" },
  (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-helper-"));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const at = (name) => path.join(folder, name);
    fs.copyFileSync(helper, at("opensky-controls.exe"));
    fs.writeFileSync(
      at("check.cs"),
      // Also where Windows writes a comma in numbers, as in Brazil or Germany.
      `using System;
using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Runtime.Serialization;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
static class Check {
  static void Main() {
    Thread.CurrentThread.CurrentCulture = new CultureInfo("pt-BR", false);
    // Skip the native constructor. With no walker there are no children.
    // A slow start must not truncate the walk before its first lookup.
    var type = typeof(ActiveWindow);
    var view = (ActiveWindow)FormatterServices.GetUninitializedObject(type);
    view.controls = new System.Collections.Generic.List<ControlInfo>();
    const BindingFlags fields = BindingFlags.Instance | BindingFlags.NonPublic;
    type.GetField("remaining", fields).SetValue(view, 512);
    type.GetField("timer", fields).SetValue(view, Stopwatch.StartNew());
    Thread.Sleep(650);
    view.Walk(false);
    Console.WriteLine(view.truncated);
    Console.WriteLine(0.5.ToString());
    foreach (var box in new[] {
      new Rect(-279.5, 50, 101, 37), Rect.Empty, new Rect(0, 0, 0.5, 9),
      new Rect(double.NaN, 0, 9, 9), new Rect(0, 0, 9, double.NaN),
      new Rect(double.NegativeInfinity, 0, 9, 9), new Rect(0, 1e15, 9, 9)
    }) {
      Console.WriteLine(new JavaScriptSerializer().Serialize(Place.From(box)));
    }
  }
}`,
    );
    const net = path.join(
      process.env.SystemRoot,
      "Microsoft.NET/Framework64/v4.0.30319",
    );
    const built = spawnSync(
      path.join(net, "csc.exe"),
      [
        "/nologo",
        "/out:" + at("check.exe"),
        "/reference:" + at("opensky-controls.exe"),
        "/reference:" + path.join(net, "WPF/WindowsBase.dll"),
        "/reference:" + path.join(net, "System.Web.Extensions.dll"),
        at("check.cs"),
      ],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(built.status, 0, built.stdout);
    const { stdout, status } = spawnSync(at("check.exe"), [], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 15_000,
    });
    assert.equal(status, 0);
    const [truncated, half, place, ...others] = stdout.trim().split(/\r?\n/);
    assert.equal(truncated, "False");
    assert.equal(half, "0,5");
    assert.deepEqual(JSON.parse(place), {
      id: null,
      x: -279.5,
      y: 50,
      width: 101,
      height: 37,
    });
    assert.deepEqual(others, Array(6).fill("null"));
  },
);

test("Windows checks for takeover after startup and before invocation", async () => {
  const child = bridge();
  let checks = 0;
  const result = child.adapter.press({
    ...target,
    async check() {
      checks++;
      throw Error("User moved the pointer");
    },
  });
  assert.equal(checks, 0);
  child.send(snapshot);
  assert.equal(await result, false);
  assert.equal(checks, 1);
  assert.equal(child.lines.length, 1);
});

test("Windows cannot proceed after cancellation during an async check", async () => {
  const child = bridge();
  const controller = new AbortController();
  const { promise, resolve } = Promise.withResolvers();
  const result = child.adapter.press({
    ...target,
    signal: controller.signal,
    check: () => promise,
  });
  child.send(snapshot);
  assert.equal(child.lines.length, 1);
  controller.abort();
  resolve(true);
  assert.equal(await result, false);
  assert.equal(child.lines.length, 1);
});

// The helper that says where keys go. It stays ready between questions.
function keys(idle, startup) {
  const children = [];
  const start = (file, args, options) => {
    const child = new EventEmitter();
    Object.assign(child, { exitCode: null, file, args, options, asked: [] });
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stdin.on("data", (chunk) =>
      child.asked.push(...chunk.toString().trim().split("\n").map(JSON.parse)),
    );
    child.kill = () => {
      child.killed = true;
    };
    child.answer = (focus, id = child.asked.at(-1).id) =>
      child.stdout.write(JSON.stringify({ id, focus }) + "\r\n");
    children.push(child);
    return child;
  };
  return { adapter: createKeys(start, idle, startup), children };
}
const turn = () => new Promise(setImmediate);
const focus = {
  window,
  frame: { x: 0, y: 0, width: 900, height: 700 },
  field: { id: "c".repeat(64), x: 10, y: 20, width: 300, height: 30 },
};

test("Windows says which control gets the keys from one helper", async () => {
  const { adapter, children } = keys();
  adapter.warm();
  await turn();
  const [child] = children;
  assert.equal(child.options.env.OPENAI_API_KEY, undefined);
  // Getting ready reads nothing about any window.
  assert.deepEqual(child.asked, [{ follow: true, id: 1 }]);
  // Until then the answer is unknown, and nobody waits for it.
  assert.equal(await adapter.focus(), null);
  assert.equal(child.asked.length, 1);
  child.answer(null);
  await turn();
  const first = adapter.focus();
  await turn();
  assert.deepEqual(child.asked[1], { self: process.pid, follow: true, id: 2 });
  child.answer({
    ...focus,
    title: "private",
    field: { ...focus.field, name: "private" },
  });
  assert.deepEqual(await first, focus);
  const second = adapter.focus();
  await turn();
  child.answer({ ...focus, field: null });
  assert.deepEqual(await second, { ...focus, field: null });
  assert.equal(children.length, 1);
  adapter.dispose();
  assert.equal(child.killed, true);
});

test("Windows reuses a ready focus reader between turns and closes it with its owner", async (t) => {
  const desk = await ready(keys());
  const { adapter, children } = desk;
  t.after(() => adapter.dispose());
  const access = new Access(null, 100, new Access(adapter, 100));
  const first = access.focus();
  await turn();
  access.close({ keepWarm: true });
  assert.equal(await first, null);
  assert(!children[0].killed);
  const second = access.focus();
  await turn();
  assert.equal(children.length, 1);
  // A late reply for the cancelled turn cannot settle the new query.
  children[0].answer(null, 2);
  children[0].answer(focus);
  assert.deepEqual(await second, focus);

  const pending = access.focus();
  await turn();
  access.close();
  assert.equal(await pending, null);
  assert.equal(children[0].killed, true);
  access.close();
  access.warm();
  await turn();
  assert.equal(children.length, 2);
  assert.deepEqual(children[1].asked, [{ follow: true, id: 5 }]);
  access.close();
  assert.equal(children[1].killed, true);
});

async function ready(desk) {
  desk.adapter.warm();
  await turn();
  desk.children.at(-1).answer(null);
  await turn();
  return desk;
}

test("a maximized Windows window can have invisible borders outside the shared display", async () => {
  const { adapter, children } = await ready(keys());
  // The 3840-pixel primary is 1707 DIPs at 225%. UIA and GetWindowRect
  // include a resize border, but DWM says the visible window fits.
  const display = { x: 0, y: 0, width: 3840, height: 2160 };
  const outer = { x: -18, y: -18, width: 3876, height: 2096 };
  const visible = { ...display, height: 2060 };
  const maximized = { ...focus, frame: outer, outer, visible };
  const guard = new Guard({
    access: { focus: () => adapter.focus(), close() {} },
    bounds: () => display,
  });
  try {
    for (const [answer, expected] of [
      [maximized, false],
      [{ ...focus, frame: display }, false],
      // A window can hang over the edge a little, as on a single display. The
      // box with the keys can't, and neither can half of the window.
      [{ ...focus, frame: outer }, false],
      [{ ...maximized, visible: null }, false],
      [{ ...maximized, outer: { ...outer, x: -19 } }, false],
      [{ ...maximized, visible: { ...visible, x: -1 } }, false],
      [{ ...maximized, field: { ...focus.field, x: -1 } }, null],
      [{ ...focus, frame: { ...visible, x: 2000 }, field: null }, null],
      [{ ...focus, frame: { ...visible, x: 1900 }, field: null }, false],
      [{ ...maximized, frame: null }, null],
      [null, null],
      [{ ...focus, frame: { ...display, x: 3840 }, field: null }, true],
    ]) {
      const pending = guard.otherScreen();
      children[0].answer(answer);
      assert.equal(await pending, expected);
    }
  } finally {
    adapter.dispose();
  }
});

test("a Windows state check uses the ready helper without starting another one", async () => {
  const { adapter: reader, children } = await ready(keys());
  const [child] = children;
  const cold = bridge({ reader });
  const box = { ...control, role: "checkbox", state: false };
  const probe = (signal) =>
    cold.adapter.matches({ window, control: box, signal });
  const answer = (view, id = child.asked.at(-1).id) =>
    child.stdout.write(JSON.stringify({ id, view }) + "\r\n");

  try {
    const check = probe();
    await turn();
    assert.equal(cold.command, undefined);
    assert.deepEqual(child.asked.at(-1), {
      self: process.pid,
      window,
      x: -229,
      y: 68,
      follow: true,
      id: 2,
    });
    const view = { window, controls: [box] };
    answer(view);
    assert.equal(await check, true);
    for (const changed of [
      { ...view, window: "d".repeat(64) },
      { ...view, controls: [{ ...box, state: true }] },
      { ...view, controls: [{ ...box, name: "Another" }] },
      { ...view, controls: [box, box] },
      null,
    ]) {
      const result = probe();
      answer(changed);
      assert.equal(await result, false);
    }

    const stop = new AbortController();
    const cancelled = probe(stop.signal);
    const old = child.asked.at(-1).id;
    stop.abort();
    assert.equal(await cancelled, false);
    const next = probe();
    const at = reader.focus();
    answer(view, old);
    child.answer(focus);
    answer(null, old + 1);
    assert.equal(await next, false);
    assert.deepEqual(await at, focus);
    assert.equal(children.length, 1);
    assert.equal(cold.command, undefined);
  } finally {
    reader.dispose();
  }
});

test("a Windows press and a background check stay off the read-only helper", async () => {
  const { adapter: reader, children } = await ready(keys());
  try {
    for (const method of ["press", "matches"]) {
      const one = bridge({ reader });
      const at = method === "matches" ? { x: 20, y: 40 } : undefined;
      const result = one.adapter[method]({ ...target, at });
      assert.equal(JSON.parse(one.lines[0]).press, method === "press");
      one.close(1);
      assert.equal(await result, false);
    }
    assert.equal(children[0].asked.length, 1);
  } finally {
    reader.dispose();
  }
});

test("Windows treats an odd answer about the keys as unknown", async () => {
  const { adapter, children } = await ready(keys());
  for (const [answer, expected] of [
    [null, null],
    [{ ...focus, window: "x" }, null],
    [
      { ...focus, field: { ...focus.field, id: "" } },
      { ...focus, field: null },
    ],
    [
      { ...focus, field: { ...focus.field, width: 0 } },
      { ...focus, field: null },
    ],
    [
      { ...focus, field: { ...focus.field, x: "1" } },
      { ...focus, field: null },
    ],
    [
      { ...focus, frame: null },
      { ...focus, frame: null },
    ],
  ]) {
    const asked = adapter.focus();
    await turn();
    children[0].answer(answer);
    assert.deepEqual(await asked, expected);
  }
  adapter.dispose();
});

test("Windows never mixes up a late answer, and replaces a broken helper", async (t) => {
  const desk = await ready(keys());
  const { adapter, children } = desk;
  const controller = new AbortController();
  const late = adapter.focus({ signal: controller.signal });
  await turn();
  controller.abort();
  assert.equal(await late, null);
  const next = adapter.focus();
  await turn();
  children[0].answer({ ...focus, window: "d".repeat(64) }, 2);
  children[0].answer(focus, 3);
  assert.deepEqual(await next, focus);
  assert.equal(children.length, 1);
  const broken = adapter.focus();
  await turn();
  children[0].stdout.write("no JSON\n");
  assert.equal(await broken, null);
  assert.equal(children[0].killed, true);
  // The next question starts another one.
  assert.equal(await adapter.focus({ signal: AbortSignal.abort() }), null);
  assert.equal(children.length, 1);
  assert.equal(await adapter.focus(), null);
  await turn();
  children[1].answer(null);
  await turn();
  const gone = adapter.focus();
  await turn();
  children[1].exitCode = 1;
  children[1].emit("close", 1);
  assert.equal(await gone, null);
  // One that never answers is stuck. Starting may take much longer.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  await adapter.focus();
  t.mock.timers.tick(29_999);
  assert.equal(children[2].killed, undefined);
  children[2].answer(null, children[2].asked[0]?.id ?? 5);
  await turn();
  const never = adapter.focus();
  t.mock.timers.tick(5000);
  assert.equal(await never, null);
  assert.equal(children[2].killed, true);
});

test("Windows ends the helper after a while without work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { adapter, children } = keys(1000);
  adapter.warm();
  t.mock.timers.tick(999);
  assert.equal(children[0].killed, undefined);
  t.mock.timers.tick(1);
  assert.equal(children[0].killed, true);
});

// The real helper, with no question about the desktop.
test(
  "Windows keeps the real helper ready until its input closes",
  { skip: process.platform !== "win32" },
  async () => {
    const { adapter, children } = keys();
    adapter.warm();
    const { file, args, options } = children[0];
    adapter.dispose();
    const ask = [
      { follow: true, id: 1 },
      { follow: true, id: 2 },
    ];
    const result = spawnSync(file, args, {
      ...options,
      stdio: "pipe",
      input: ask.map((line) => JSON.stringify(line) + "\n").join(""),
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      result.stdout.trim().split(/\r?\n/).map(JSON.parse),
      ask.map(({ id }) => ({ id, focus: null })),
    );
  },
);

// On a slow computer the first look at an app took longer than an answer may,
// because Windows only then loaded what reads apps.
test(
  "Windows has loaded what reads apps once the real helper is ready",
  { skip: process.platform !== "win32", timeout: 30000 },
  async (t) => {
    let child;
    const adapter = createKeys((...args) => (child = spawn(...args)));
    t.after(() => adapter.dispose());
    assert.equal(await adapter.warm(), true);
    const { stdout } = spawnSync(
      "tasklist",
      ["/m", "UIAutomationCore.dll", "/fi", "PID eq " + child.pid, "/nh"],
      { encoding: "utf8", timeout: 15_000 },
    );
    assert.match(stdout, new RegExp("\\b" + child.pid + "\\b"));
  },
);

test(
  "Windows Stop releases the real keyboard helper during and after warmup",
  { skip: process.platform !== "win32", timeout: 30000 },
  async (t) => {
    const children = [];
    const adapter = createKeys((...args) => {
      const child = spawn(...args);
      children.push(child);
      return child;
    });
    t.after(() => adapter.dispose());
    const access = new Access(null, undefined, new Access(adapter));
    for (const ready of [false, true]) {
      // Warming the reader never asks about an actual desktop window.
      // Wait for the helper's own answer, not the next stdout chunk: the
      // reply can already have arrived before this test starts listening.
      const warming = access.warm();
      const child = children.at(-1);
      // The helper unrefs itself so it cannot keep Opensky alive. After it
      // has answered, that can empty the event loop before Stop's close.
      child.ref();
      const closed = once(child, "close");
      if (ready) assert.equal(await warming, true);
      access.close({ keepWarm: true });
      assert.equal(child.killed, false);
      access.close();
      await closed;
      assert.equal(child.killed, true);
    }
    assert.equal(children.length, 2);
  },
);

test("a Windows reader timeout leaves the startup failure count unchanged", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const startup = { failures: 2 };
  const { adapter, children } = keys(undefined, startup);
  t.after(() => adapter.dispose());
  const first = adapter.warm();
  t.mock.timers.tick(30_000);
  assert.equal(await first, false);
  assert.equal(children[0].killed, true);
  assert.equal(startup.failures, 2);

  const next = adapter.warm();
  assert.equal(children.length, 2);
  // The old process may only report its exit after the next one starts.
  children[0].emit("error", Error("closed"));
  children[0].emit("close", 1);
  assert.equal(startup.failures, 2);
  children[1].answer(null);
  assert.equal(await next, true);
  assert.equal(startup.failures, 0);
});

test("Windows stops starting a helper that repeatedly fails to launch", async () => {
  const { adapter, children } = keys();
  for (let i = 0; i < 20; i++) {
    assert.equal(await adapter.focus(), null);
    await turn();
    const child = children[i];
    child?.emit("error", Error("not allowed"));
    child?.emit("close");
    await turn();
  }
  assert.equal(children.length, 3);
  adapter.dispose();
});

test("Windows limits repeated early failures across focus, search and one-shot checks", async () => {
  for (const reason of ["exit", "throw", "denied"]) {
    let attempts = 0;
    const startup = { failures: 0 };
    const start = () => {
      attempts++;
      if (reason === "throw") throw Error("Could not start");
      const child = bridge();
      queueMicrotask(() => {
        if (reason === "denied")
          child.emit("error", Object.assign(Error(), { code: "EACCES" }));
        child.close(1);
      });
      return child;
    };
    const reader = createKeys(start, undefined, startup);
    const adapter = createAdapter(start, {
      startup,
      reader,
      names: createKeys(start, 30_000, startup),
    });
    assert.equal(await reader.warm(), false);
    assert.equal(await adapter.snapshot({ named: true }), null);
    assert.equal(await adapter.snapshot(), null);
    assert.equal(await adapter.matches(target), false);
    assert.equal(await adapter.press(target), false);
    assert.equal(await reader.warm(), false);
    assert.equal(attempts, 3, reason);
  }
});

test("Windows counts failed starts once and excludes Stop and an unavailable target", async () => {
  const children = [];
  const adapter = createAdapter(() => {
    const child = bridge();
    children.push(child);
    return child;
  });
  for (const result of ["fail", "fail", "cancel", "ready", "fail", "ready"]) {
    const stop = new AbortController();
    const before = children.length;
    const request = adapter.snapshot({ signal: stop.signal });
    assert.equal(children.length, before + 1, result);
    const child = children.at(-1);
    if (result === "cancel") stop.abort();
    if (result === "ready") child.stdout.write('"ready"\r\n');
    if (result === "fail") child.stdin.emit("error", Error("pipe closed"));
    child.close(1);
    assert.equal(await request, null);
  }
});

test("a denied Windows helper launch never authorizes a pointer fallback", async () => {
  for (const code of ["EACCES", "EPERM"]) {
    for (const method of ["matches", "press"]) {
      const child = bridge();
      const result = child.adapter[method](target);
      child.emit("error", Object.assign(Error(), { code }));
      assert.equal(await result, false);
      assert.equal(child.lines.length, 1);
    }
  }
});

test("Windows reuses its named search helper but reads a fresh window for every workflow check", async () => {
  const { adapter: names, children } = keys();
  const child = bridge({ names });
  const many = Array.from({ length: 110 }, (_, i) => ({
    ...control,
    id: i.toString(16).padStart(64, "0"),
    name: "Control " + i,
  }));
  const result = child.adapter.snapshot({ named: true });
  await turn();
  assert.equal(children.length, 1);
  const reader = children[0];
  assert.deepEqual(reader.asked, [
    { self: process.pid, named: true, follow: true, id: 1 },
  ]);
  const line =
    JSON.stringify({ id: 1, view: { window, controls: many } }) + "\n";
  reader.stdout.write(line.slice(0, 5000));
  reader.stdout.write(line.slice(5000));
  assert.equal((await result).controls.length, 110);
  const again = child.adapter.snapshot({ named: true });
  await turn();
  assert.equal(children.length, 1);
  assert.equal(reader.asked.length, 2);
  assert.equal(reader.asked[1].id, 2);
  assert.equal(child.lines.length, 0);
  reader.stdout.write(
    JSON.stringify({
      id: 2,
      view: { window, controls: [control], truncated: true },
    }) + "\n",
  );
  assert.equal((await again).truncated, true);
  child.adapter.close();
  assert(reader.killed);
});

test("Windows cancels a named walk without replaying it or accepting a late result", async () => {
  const { adapter: names, children } = keys();
  const child = bridge({ names });
  const stop = new AbortController();
  const pending = child.adapter.snapshot({ named: true, signal: stop.signal });
  await turn();
  stop.abort();
  assert.equal(await pending, null);
  assert.equal(children.length, 1);
  assert(children[0].killed);
  const next = child.adapter.snapshot({ named: true });
  await turn();
  children[0].stdout.write(JSON.stringify({ id: 1, view: snapshot }) + "\n");
  children[1].stdout.write(
    JSON.stringify({ id: 2, view: { window, controls: [] } }) + "\n",
  );
  assert.deepEqual(await next, { window, controls: [] });
  assert.equal(child.lines.length, 0);
  child.adapter.close();
});
