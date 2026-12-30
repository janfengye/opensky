const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const {
  gnome,
  isGnomeWayland,
  portalDisplay,
  portalPoint,
  portalSource,
} = require("../app/gnome");
const { linux } = require("../app/linux");
const { permissions } = require("../app/permissions");

// A stand-in for gnome-portal.py. It answers each request with reply().
function helper(reply) {
  const started = [];
  const sent = [];
  const spawn = (file, args, options) => {
    const child = new EventEmitter();
    started.push({ file, args, options, child });
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), {
      write(line) {
        const message = JSON.parse(line);
        sent.push(message);
        queueMicrotask(() => {
          if (message.op === "start" && !reply.start) {
            child.say({ event: "token", token: "next" });
            child.say({
              id: message.id,
              monitor: { x: 0, y: 0, width: 800, height: 600 },
            });
          } else (reply[message.op] || child.ack)(message, child);
        });
      },
      // Like the real helper, close the session and then exit.
      end() {
        child.ended = true;
        if (!reply.stuck) setImmediate(() => child.emit("close"));
      },
    });
    child.kill = (signal = "SIGTERM") => {
      child.killed = signal;
      setImmediate(() => child.emit("close"));
    };
    child.say = (message, bytes = Buffer.alloc(0)) =>
      child.stdout.emit(
        "data",
        Buffer.concat([Buffer.from(JSON.stringify(message) + "\n"), bytes]),
      );
    child.ack = ({ id }) => child.say({ id });
    if (reply.boot) reply.boot(child);
    else queueMicrotask(() => child.say({ event: "ready" }));
    return child;
  };
  return { spawn, started, sent };
}

test("use the portal on GNOME Wayland only", () => {
  const wayland = { WAYLAND_DISPLAY: "wayland-0" };
  assert(isGnomeWayland({ ...wayland, XDG_CURRENT_DESKTOP: "ubuntu:GNOME" }));
  assert(!isGnomeWayland({ ...wayland, XDG_CURRENT_DESKTOP: "KDE" }));
  assert(!isGnomeWayland({ XDG_CURRENT_DESKTOP: "GNOME" }));
  assert(
    !isGnomeWayland({
      ...wayland,
      XDG_CURRENT_DESKTOP: "GNOME",
      HYPRLAND_INSTANCE_SIGNATURE: "x",
    }),
  );
  assert(linux({ ...wayland, XDG_CURRENT_DESKTOP: "GNOME" }).gnome);
});

test("only GNOME uses a movable utility bar and a toolbar overlay", () => {
  const env = { WAYLAND_DISPLAY: "wayland-0", XDG_CURRENT_DESKTOP: "GNOME" };
  assert.deepEqual(linux(env).windowTypes, {
    bar: "utility",
    overlay: "toolbar",
  });
  assert.equal(linux({ XDG_CURRENT_DESKTOP: "GNOME" }).windowTypes, undefined);
  assert.equal(
    linux({ ...env, HYPRLAND_INSTANCE_SIGNATURE: "x" }).windowTypes,
    undefined,
  );
});

test("recording on the secondary display never guesses a source", () => {
  const screens = [0, 1920].map((x, i) => ({
    id: i + 1,
    bounds: { x, y: 0, width: 1920, height: 1080 },
  }));
  const sources = [{ display_id: "1" }, { display_id: "2" }];
  const selected = { ...screens[1].bounds, positioned: true };
  assert.equal(portalDisplay(screens, selected), screens[1]);
  assert.equal(portalSource(sources, screens, selected), sources[1]);
  assert.equal(portalSource([sources[0]], screens, selected), null);
  assert.equal(portalSource([{ display_id: "" }], screens, selected), null);
  assert.equal(portalSource(sources, [screens[0]], selected), null);
  assert.equal(portalSource(sources, [...screens, screens[1]], selected), null);
  assert.equal(
    portalSource(sources, screens, { ...selected, positioned: false }),
    null,
  );
  assert.equal(portalSource(sources, screens, null), null);
});

// With larger text, GNOME still counts in its own units, and Electron divides
// every position by the text scale and rounds outward. These numbers come from
// GNOME 50 on Ubuntu 26.04 with two monitors.
test("larger GNOME text doesn't hide which display was chosen", () => {
  const area = ([x, y, width, height]) => ({ x, y, width, height });
  for (const [scaleFactor, reported, chosen] of [
    // Text at 90%, 117%, 140% and 200%.
    [
      0.90625,
      [
        [0, 0, 2119, 1192],
        [2118, 0, 1767, 994],
      ],
      [
        [0, 0, 1920, 1080],
        [1920, 0, 1600, 900],
      ],
    ],
    [
      1.171875,
      [
        [0, 0, 1639, 922],
        [1638, 0, 1366, 768],
      ],
      [
        [0, 0, 1920, 1080],
        [1920, 0, 1600, 900],
      ],
    ],
    [
      1.40625,
      [
        [0, 0, 1366, 768],
        [1365, 0, 1139, 640],
      ],
      [
        [0, 0, 1920, 1080],
        [1920, 0, 1600, 900],
      ],
    ],
    [
      2,
      [
        [0, 0, 960, 540],
        [960, 0, 800, 450],
      ],
      [
        [0, 0, 1920, 1080],
        [1920, 0, 1600, 900],
      ],
    ],
    // Text at 117% with the first monitor at 200%, then at 150%.
    [
      2.34375,
      [
        [0, 0, 820, 461],
        [819, 0, 1366, 768],
      ],
      [
        [0, 0, 960, 540],
        [960, 0, 1600, 900],
      ],
    ],
    [
      2.34375,
      [
        [0, 0, 1093, 615],
        [1092, 0, 1366, 768],
      ],
      [
        [0, 0, 1280, 720],
        [1280, 0, 1600, 900],
      ],
    ],
    // Usual text, with the first monitor at 200%.
    [
      2,
      [
        [0, 0, 960, 540],
        [960, 0, 1600, 900],
      ],
      [
        [0, 0, 960, 540],
        [960, 0, 1600, 900],
      ],
    ],
  ]) {
    const displays = reported.map((bounds, id) => ({
      id,
      scaleFactor,
      bounds: area(bounds),
    }));
    const sources = [{ display_id: "0" }, { display_id: "1" }];
    for (const [i, rectangle] of chosen.entries()) {
      const selected = { ...area(rectangle), positioned: true };
      const why = `${scaleFactor}: ${rectangle}`;
      assert.equal(portalDisplay(displays, selected), displays[i], why);
      assert.equal(portalSource(sources, displays, selected), sources[i], why);
      // An unlisted, unplaced or repeated screen is never guessed.
      const other = displays[1 - i];
      assert.equal(portalDisplay([other], selected), null, why);
      assert.equal(
        portalDisplay(displays, { ...selected, positioned: false }),
        null,
      );
      assert.equal(
        portalDisplay([...displays, displays[i]], selected),
        null,
        why,
      );
      for (const change of [{ width: 1700 }, { height: 1000 }, { y: 200 }])
        assert.equal(
          portalDisplay(displays, { ...selected, ...change }),
          null,
          why,
        );
    }
  }
});

test("a pointer near the edge stays on its display with larger GNOME text", () => {
  const chosen = { x: 1920, y: 0, width: 1920, height: 1080 };
  const display = {
    scaleFactor: 1.5,
    bounds: { x: 1280, y: 0, width: 1280, height: 720 },
  };
  const { x, y } = portalPoint({ x: 3830, y: 1070 }, chosen, display);
  assert(x > 2540 && x < 2560 && y > 700 && y < 720, `${x}, ${y}`);
  assert(portalPoint({ x: 1000, y: 5 }, chosen, display).x < 1280);
  const same = { scaleFactor: 1, bounds: chosen };
  assert.deepEqual(portalPoint({ x: 2000, y: 9 }, chosen, same), {
    x: 2000,
    y: 9,
  });
  assert.equal(portalPoint(null, chosen, display), null);
  assert.equal(portalPoint({ x: 1, y: 1 }, null, null), null);
});

test("the portal checks pointer positions and keyboard layouts before input", (t) => {
  const result = spawnSync(
    process.platform === "win32" ? "python" : "python3",
    ["-I", "-B", path.join(__dirname, "gnome-pointer.py")],
    { timeout: 10000 },
  );
  if (result.error?.code === "ENOENT") return t.skip("Python 3 is unavailable");
  assert.equal(result.status, 0, String(result.stderr));
});

test("an unknown GNOME layout pauses typing before a paste is offered", async (t) => {
  const fake = helper({
    typable: ({ id }, child) =>
      child.say({ id, error: "Unknown keyboard layout" }),
  });
  const driver = gnome({ spawn: fake.spawn });
  t.after(() => driver.close());
  await driver.open();
  await assert.rejects(driver.typable("a"), {
    message: "Paused · GNOME couldn’t confirm your keyboard layout.",
  });
  assert.deepEqual(
    fake.sent.map(({ op }) => op),
    ["start", "typable"],
  );
});

test("share once, remember the permission and reuse the session", async () => {
  const fake = helper({});
  const driver = gnome({ spawn: fake.spawn });
  await assert.rejects(driver.move({ x: 1, y: 2 }), /sharing ended/);
  assert.equal(fake.started.length, 0, "only open() may start sharing");
  const saved = [];
  driver.portal.token = { load: () => "old", save: (t) => saved.push(t) };
  await Promise.all([driver.open(), driver.open()]);
  await Promise.all([driver.move({ x: 1, y: 2 }), driver.scroll(-250)]);
  assert.equal(fake.started.length, 1);
  assert.deepEqual(saved, ["next"]);
  assert.deepEqual(
    fake.sent.map(({ id, ...rest }) => rest),
    [
      { op: "start", token: "old" },
      { op: "move", x: 1, y: 2 },
      { op: "scroll", steps: -3 },
    ],
  );
  await assert.rejects(driver.move({ x: 1.5, y: 2 }), /coordinates/);
  driver.close();
  assert(fake.started[0].child.ended);
});

test("the GNOME helper only inherits desktop settings and a failed token save is recoverable", async (t) => {
  const key = "OPENAI_API_KEY";
  const previous = process.env[key];
  t.after(() => {
    if (previous == null) delete process.env[key];
    else process.env[key] = previous;
  });
  process.env[key] = "sample-provider-key";
  const fake = helper({});
  const driver = gnome({ spawn: fake.spawn });
  t.after(() => driver.close());
  driver.portal.token.save = () => {
    throw Error("Read-only settings directory");
  };
  await driver.open();
  const { env } = fake.started[0].options;
  assert.equal(env[key], undefined);
  assert.equal(env.HOME, process.env.HOME);
  assert.equal(env.LD_PRELOAD, undefined);
  assert(driver.ready());
});

test("a partial grant cannot force the next explicit share to reuse it", async () => {
  for (const readOnly of [false, true]) {
    let saved = "incomplete";
    const fake = helper({
      start: ({ id, token }, child) => {
        if (token === "incomplete") {
          child.say({ event: "incomplete" });
          child.say({ id, error: "Missing devices" });
        } else {
          child.say({ event: "token", token: "complete" });
          child.say({ id, monitor: { width: 800, height: 600 } });
        }
      },
    });
    const driver = gnome({ spawn: fake.spawn });
    driver.portal.token = {
      load: () => saved,
      save: (next) => (saved = next),
      clear: () => {
        if (readOnly) throw Error("Read-only settings");
        saved = null;
      },
    };
    await assert.rejects(driver.open(), /Missing devices/);
    assert.equal(fake.started.length, 1, "no automatic retry");
    assert.equal(saved, readOnly ? "incomplete" : null);
    assert(!driver.ready());
    await driver.open();
    driver.close();
    await driver.open();
    driver.close();
    assert.deepEqual(
      fake.sent.map((request) => request.token),
      ["incomplete", null, "complete"],
    );
  }
});

test("a late incomplete grant cannot erase a different saved choice", async () => {
  for (const original of [null, "old"]) {
    let saved = original;
    const fake = helper({
      start: ({ id, token }, child) => {
        if (token === "replacement")
          return child.say({ id, monitor: { width: 800, height: 600 } });
        saved = "replacement";
        child.say({ event: "incomplete" });
        child.say({ id, error: "Missing devices" });
      },
    });
    const driver = gnome({ spawn: fake.spawn });
    driver.portal.token = {
      load: () => saved,
      clear: () => (saved = null),
    };
    await assert.rejects(driver.open(), /Missing devices/);
    assert.equal(saved, "replacement");
    await driver.open();
    driver.close();
    assert.equal(fake.sent[1].token, "replacement");
  }
});

test("the helper hears where the bar was before the next picture", async () => {
  const pixels = Buffer.alloc(8);
  const fake = helper({
    frame: ({ id }, child) =>
      child.say({ id, width: 2, height: 1, bytes: 8 }, pixels),
    leaving: ({ id }, child) => child.say({ id, error: "No picture yet." }),
  });
  const driver = gnome({ spawn: fake.spawn });
  // Hiding the bar must never start sharing by itself.
  driver.leaving([0, 0, 1, 1]);
  assert.equal(fake.started.length, 0);
  await driver.open();
  driver.leaving([0.4, 0, 0.2, 0.05]);
  const shot = await driver.screenshot();
  assert.deepEqual(shot.image, pixels);
  assert.deepEqual(
    fake.sent.slice(1).map(({ op, area }) => [op, area]),
    [
      ["leaving", [0.4, 0, 0.2, 0.05]],
      ["frame", undefined],
    ],
  );
  driver.leaving(null);
  assert.equal(fake.sent.at(-1).area, null);
  driver.close();
  await new Promise(setImmediate);
  driver.leaving([0, 0, 1, 1]);
  assert.equal(fake.started.length, 1);
});

test("approving an action clears the review click without pausing for new input", async () => {
  const fake = helper({});
  const driver = gnome({ spawn: fake.spawn });
  await driver.open();
  await driver.release();
  await driver.reviewed();
  assert.deepEqual(
    fake.sent.slice(1).map(({ id, ...rest }) => rest),
    [{ op: "settle" }, { op: "settle", reviewed: true }],
  );
  driver.close();
  await assert.rejects(driver.reviewed(), /sharing ended/);
  assert.equal(fake.started.length, 1);
});

test("invalid portal responses stop sharing and reject pending frames", async () => {
  for (const raw of ["bad json", "null", '{"width":2,"height":1,"bytes":7}']) {
    const fake = helper({
      frame(_, child) {
        child.stdout.emit("data", Buffer.from(raw + "\n"));
      },
    });
    const driver = gnome({ spawn: fake.spawn });
    await driver.open();
    await assert.rejects(driver.screenshot(), /Invalid GNOME/);
    assert(fake.started[0].child.ended);
    assert(!driver.ready());
    await assert.rejects(driver.cursor(), /sharing ended/);
  }
});

test("read a frame split across chunks, with a reply right behind it", async () => {
  const pixels = Buffer.from([10, 1, 2, 3, 10, 5, 6, 7]);
  const fake = helper({
    frame({ id }, child) {
      const all = Buffer.concat([
        Buffer.from(JSON.stringify({ id, width: 2, height: 1, bytes: 8 })),
        Buffer.from("\n"),
        pixels,
        Buffer.from(JSON.stringify({ id: id + 1, x: 4, y: 5, active: true })),
        Buffer.from("\n"),
      ]);
      for (let i = 0; i < all.length; i += 5)
        child.stdout.emit("data", all.subarray(i, i + 5));
    },
    pointer() {},
  });
  const driver = gnome({ spawn: fake.spawn });
  await driver.open();
  const [shot, point] = await Promise.all([
    driver.screenshot(),
    driver.cursor(),
  ]);
  assert.deepEqual(shot.image, pixels);
  assert.equal(shot.width, 2);
  assert.deepEqual(point, { x: 4, y: 5 });
  assert.equal(driver.typing(), true);
  driver.close();
  assert.equal(driver.typing(), false);
});

test("a declined request or a stopped share fails clearly and can be retried", async () => {
  let allow = false;
  const fake = helper({
    start({ id }, child) {
      if (allow) child.say({ id, monitor: {} });
      else child.say({ id, error: "Screen sharing was declined." });
    },
    click() {},
  });
  const driver = gnome({ spawn: fake.spawn });
  await assert.rejects(driver.open(), /declined/);
  allow = true;
  await driver.open();
  const click = driver.click({}, "left", 1);
  await new Promise(setImmediate);
  // The person pressed GNOME's own stop button.
  fake.started[1].child.say({ event: "closed" });
  await assert.rejects(click, /sharing ended/);
  await driver.open();
  assert.equal(fake.started.length, 3);
  driver.close();
});

test("a broken pipe ends GNOME setup without waiting for the helper to exit", async (t) => {
  const fake = helper({ start() {} });
  const driver = gnome({ spawn: fake.spawn });
  t.after(() => driver.close());
  const opening = assert.rejects(driver.open(), /sharing ended/);
  await new Promise(setImmediate);
  const { child } = fake.started[0];
  child.stdin.emit("error", Error("broken pipe"));
  assert.equal(child.ended, true);
  await opening;
  assert.equal(driver.ready(), false);
  await assert.rejects(driver.cursor(), /sharing ended/);
  assert.equal(fake.started.length, 1);
});

test("a GNOME helper stream error ends only its own session", async (t) => {
  for (const stream of ["stdin", "stdout", "stderr"]) {
    const fake = helper({ pointer() {} });
    const driver = gnome({ spawn: fake.spawn });
    t.after(() => driver.close());
    const ended = [];
    driver.portal.ended = (why) => ended.push(why);
    await driver.open();
    const pending = assert.rejects(driver.cursor(), /sharing ended/);
    await new Promise(setImmediate);
    const { child } = fake.started[0];
    child[stream].emit("error", Error("pipe details"));
    assert.equal(driver.ready(), false);
    await pending;
    assert.deepEqual(ended, ["GNOME screen sharing ended."]);
    await driver.open();
    child.stdout.emit("error", Error("late"));
    assert.equal(driver.ready(), true);
    assert.equal(ended.length, 1);
    assert.deepEqual(
      fake.sent.map(({ op }) => op),
      ["start", "pointer", "start"],
    );
  }
});

test("missing system packages name what to install", async () => {
  const fake = helper({
    boot: (child) =>
      setImmediate(() => {
        child.stderr.emit("data", "ModuleNotFoundError: No module named 'gi'");
        child.emit("close");
      }),
  });
  await assert.rejects(
    gnome({ spawn: fake.spawn }).open(),
    /Install python3-gi/,
  );
});

test("stop sharing after a quiet period, even if only the permission was tested", async () => {
  const fake = helper({});
  const driver = gnome({ spawn: fake.spawn, silent: 10 });
  const quiet = () => new Promise((resolve) => setTimeout(resolve, 60));
  await driver.open();
  await quiet();
  assert(fake.started[0].child.ended);
  // A voice session that is still listening can pick up where it left off.
  await driver.press(["ctrl", "enter", "a"]);
  assert.deepEqual(fake.sent.at(-1).keys, [0xffe3, 0xff0d, "a"]);
  await quiet();
  assert.equal(fake.started.length, 2);
  assert(fake.started[1].child.ended);
});

test("Stop ends sharing and late work can't bring it back", async () => {
  const fake = helper({});
  const driver = gnome({ spawn: fake.spawn });
  await driver.open();
  assert(driver.ready());
  driver.close();
  assert(fake.started[0].child.ended);
  assert(!driver.ready());
  for (const late of [
    () => driver.cursor(),
    () => driver.monitor(),
    () => driver.screenshot(),
    () => driver.move({ x: 1, y: 1 }),
    () => driver.click({}, "left", 1),
    () => driver.type("late"),
    () => driver.release(),
  ])
    await assert.rejects(late(), /sharing ended/);
  assert.equal(fake.started.length, 1);
  // The next command starts a fresh session.
  await driver.open();
  await driver.move({ x: 1, y: 1 });
  assert.equal(fake.started.length, 2);
  driver.close();
});

test("Stop before the helper reaches GNOME just ends it", async () => {
  const fake = helper({ boot() {} });
  const driver = gnome({ spawn: fake.spawn });
  const rejected = assert.rejects(driver.open(), /sharing ended/);
  await new Promise(setImmediate);
  const { child } = fake.started[0];
  driver.close();
  assert.equal(child.killed, "SIGTERM");
  child.say({ event: "ready" });
  await rejected;
  assert.deepEqual(fake.sent, []);
});

test("Stop while GNOME is opening ignores the late approval", async () => {
  const pending = [];
  const fake = helper({
    start: ({ id, token }, child) => pending.push({ id, token, child }),
  });
  const driver = gnome({ spawn: fake.spawn });
  let token = "first";
  driver.portal.token = { load: () => token, save: (next) => (token = next) };
  const rejected = assert.rejects(driver.open(), /sharing ended/);
  await new Promise(setImmediate);
  driver.close();
  assert(fake.started[0].child.ended);
  assert.equal(fake.started[0].child.killed, undefined);
  // A new command can arrive before the stopped helper has finished.
  const second = driver.open();
  await rejected;
  const { id, child } = pending[0];
  child.say({ event: "token", token: "second" });
  child.say({ id, monitor: { width: 1 } });
  child.say({ event: "closed" });
  assert(!driver.ready(), "the late approval belongs to a stopped session");
  assert.equal(fake.started.length, 1);
  while (!pending[1]) await new Promise(setImmediate);
  // GNOME had already used up the first token. Asking with it would prompt.
  assert.equal(pending[1].token, "second");
  pending[1].child.say({ id: pending[1].id, monitor: { width: 2 } });
  await second;
  assert.deepEqual(await driver.monitor(), { width: 2 });
  assert.equal(fake.started.length, 2);
  assert(!fake.started[1].child.ended);
  driver.close();
});

test("Stop cancels a session that is waiting for the last one to end", async () => {
  const fake = helper({});
  const driver = gnome({ spawn: fake.spawn });
  await driver.open();
  driver.close();
  const rejected = assert.rejects(driver.open(), /sharing ended/);
  driver.close();
  await rejected;
  await new Promise(setImmediate);
  assert.equal(fake.started.length, 1);
});

test("a helper that ignores Stop is killed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const fake = helper({ stuck: true });
  const driver = gnome({ spawn: fake.spawn });
  await driver.open();
  driver.close();
  const { child } = fake.started[0];
  t.mock.timers.tick(2999);
  assert.equal(child.killed, undefined);
  t.mock.timers.tick(1);
  assert.equal(child.killed, "SIGKILL");
});

test("report sharing that ended elsewhere, but not our own Stop", async () => {
  const fake = helper({});
  const driver = gnome({ spawn: fake.spawn });
  const ended = [];
  driver.portal.ended = (message) => ended.push(message);
  await driver.open();
  driver.close();
  fake.started[0].child.emit("close");
  assert.deepEqual(ended, []);
  await driver.open();
  fake.started[1].child.say({ event: "closed" });
  fake.started[1].child.emit("close");
  assert.deepEqual(ended, ["GNOME screen sharing ended."]);
  await assert.rejects(driver.cursor(), /sharing ended/);
  assert.equal(fake.started.length, 2);
});

test("keep the reason when GNOME declines and disconnects at once", async () => {
  const fake = helper({
    start({ id }, child) {
      child.stdout.emit(
        "data",
        Buffer.from(
          JSON.stringify({ id, error: "Screen sharing was declined." }) +
            "\n" +
            JSON.stringify({ event: "closed" }) +
            "\n",
        ),
      );
    },
  });
  const driver = gnome({ spawn: fake.spawn });
  const ended = [];
  driver.portal.ended = (message) => ended.push(message);
  await assert.rejects(driver.open(), /declined/);
  assert.deepEqual(ended, ["Screen sharing was declined."]);
});

// Use a fresh Xvfb server without the keyboard test's windows or focus changes.
if (process.env.OPENSKY_TEST_GTK === "1")
  test("GNOME wheel packets scroll the GTK pane under the pointer via X11", async (t) => {
    assert.equal(process.platform, "linux");
    const fake = helper({});
    const driver = gnome({ spawn: fake.spawn });
    await driver.open();
    await driver.move({ x: 710, y: 460 });
    await driver.scroll(600);
    await driver.scroll(0);
    await driver.scroll(-600);
    driver.close();
    await assert.rejects(driver.scroll(600), /sharing ended/);
    const messages = fake.sent.slice(1);
    assert.deepEqual(
      messages.map(({ op }) => op),
      ["move", "scroll", "scroll"],
    );
    const result = spawnSync(
      "/usr/bin/python3",
      ["-I", "-B", path.join(__dirname, "gtk-delivery.py")],
      { input: JSON.stringify(messages), timeout: 15000 },
    );
    assert.equal(result.status, 0, String(result.stderr));
    const [before, down, up] = JSON.parse(result.stdout);
    t.diagnostic(`GTK vertical adjustment ${before} → ${down} → ${up}`);
    assert.equal(before, 0);
    assert(down > before && up < down, "the document must move both ways");
  });

test("setup explains the GNOME permission", () => {
  const state = (has) => permissions("linux", {}, false, {}, () => has, true);
  assert.equal(state(true).input, "test");
  assert.match(state(true).detail, /Allow Remote Interaction/);
  assert.equal(state(false).input, "help");
});

// These rules decide when Opensky hands control back.
test("tell the person's input apart from our own", (t) => {
  const code = `
import importlib.util, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("portal", sys.argv[1])
portal = importlib.util.module_from_spec(spec)
spec.loader.exec_module(portal)

def run(events, until=2.0):
    """Poll every 40 ms. Return when the person was first noticed."""
    a = portal.Activity()
    latest, now, queue = 0.0, 1.0, sorted(events)
    while now < until:
        while queue and queue[0][0] <= now:
            at, kind = queue.pop(0)
            if kind in ("settle", "reviewed"):
                a.settle(at, 0 if kind == "reviewed" else 0.3)
                continue
            if kind == "frame":
                a.pointer(at)
                continue
            latest = at
            if kind == "ours":
                a.sent = at
        a.update(now, now - latest)
        if a.active(now):
            return now
        now += 0.04
    return None

assert run([]) is None
assert run([(1.1, "ours"), (1.2, "ours")]) is None
assert 1.2 < run([(1.2, "key")]) < 1.4
assert 1.3 < run([(1.1, "ours"), (1.3, "key")]) < 1.5
assert run([(1.2, "mouse"), (1.23, "frame")]) is None
assert run([(1.1, "settle"), (1.15, "key")]) is None
assert run([(1.09, "key"), (1.1, "reviewed")]) is None
assert 1.15 < run([(1.1, "reviewed"), (1.15, "key")]) < 1.35
assert portal.layout_keys("us")["A"] == (65, 30)
GLib, Gio = portal.GLib, portal.Gio
for code, missing in ((Gio.DBusError.UNKNOWN_METHOD, True), (Gio.DBusError.TIMEOUT, False)):
    error = GLib.Error.new_literal(Gio.dbus_error_quark(), "GDBus.Error:org.example.Any: No such interface", code)
    assert portal.unanswered(error) is missing
    assert portal.describe(error) == "No such interface"
assert "A" not in portal.layout_keys("ir") and "س" in portal.layout_keys("ir")
`;
  const file = path.join(__dirname, "../app/gnome-portal.py");
  const ready = spawnSync("/usr/bin/python3", [
    "-c",
    'from gi.repository import Gio; import ctypes; ctypes.CDLL("libxkbcommon.so.0")',
  ]);
  if (process.env.OPENSKY_TEST_XVFB === "1")
    assert.equal(
      ready.status,
      0,
      "The Linux VM must have the GNOME test libraries",
    );
  else if (ready.status !== 0) return t.skip("needs PyGObject");
  const result = spawnSync("/usr/bin/python3", ["-c", code, file]);
  assert.equal(result.status, 0, String(result.stderr));
});

// Real desktop schemas and XKB maps with a private, process-only input source.
// No GNOME portal or host settings are touched.
if (process.env.OPENSKY_TEST_XVFB === "1")
  test("GNOME reads active and ambiguous layouts from an in-memory settings store", () => {
    assert.equal(process.platform, "linux");
    const code = `
import runpy, sys
portal = runpy.run_path(sys.argv[1])
keyboard = portal["Keyboard"]()
assert keyboard.settings is not None
def set_sources(key, items):
    value = portal["GLib"].Variant("a(ss)", [("xkb", name) for name in items])
    assert keyboard.settings.set_value(key, value)
set_sources("sources", ["us"])
set_sources("mru-sources", [])
assert keyboard.text("aA") == [97, 65]
set_sources("sources", ["us", "de+nodeadkeys"])
try:
    keyboard.text("a")
except RuntimeError as error:
    assert str(error) == "Unknown keyboard layout"
else:
    raise AssertionError("typed despite ambiguous layouts")
set_sources("mru-sources", ["de+nodeadkeys", "us"])
assert keyboard.text("ß") == [0xDF]
set_sources("mru-sources", ["us", "de+nodeadkeys"])
assert keyboard.text("ß") is None
`;
    const file = path.join(__dirname, "../app/gnome-portal.py");
    const result = spawnSync(
      "/usr/bin/python3",
      ["-I", "-B", "-c", code, file],
      {
        env: { GSETTINGS_BACKEND: "memory", LANG: "C.UTF-8" },
        timeout: 10000,
      },
    );
    assert.equal(result.status, 0, String(result.stderr));
  });
