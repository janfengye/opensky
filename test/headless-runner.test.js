const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createRunner } = require("../app/headless/runner");
const { linux } = require("../app/linux");
const {
  createOpen,
  linuxFolder,
  windowsFolder,
} = require("../app/headless/open");
const { bindTarget } = require("../app/headless/target");
const { folders } = require("../app/commands");
const { windowsApps } = require("../app/windows-apps");

const bounds = { x: 100, y: 50, width: 1280, height: 800 };

// The pointer follows driver.move. `drift` lets a test play the user.
function desk({ start = { x: 200, y: 200 }, typing = false } = {}) {
  const log = [];
  const state = { pointer: start, drift: null, reads: 0 };
  const driver = {
    typing: () => typing,
    move: async (p) => {
      log.push(["move", p.x, p.y]);
      state.pointer = p;
    },
    click: async (p, button, count) =>
      log.push(["click", p.x, p.y, button, count]),
    scroll: async (dy) => log.push(["scroll", dy]),
    press: async (text) => log.push(["press", text]),
    type: async (text) => log.push(["type", text]),
    launch: async (name) => log.push(["launch", name]),
  };
  const screen = {
    bounds: async () => bounds,
    cursor: async () => {
      state.reads++;
      return state.drift?.(state.pointer, state.reads) ?? state.pointer;
    },
  };
  return { log, state, driver, screen };
}
const runner = (d, options = {}) =>
  createRunner({
    driver: d.driver,
    screen: d.screen,
    platform: "linux",
    delay: async () => {},
    ...options,
  });
const input = (log) => log.filter(([kind]) => kind !== "move");

test("0–1000 maps onto the display bounds and clamps the far edge", async () => {
  const d = desk();
  await runner(d).act([
    { action: "click", x: 500, y: 500 },
    { action: "right_click", x: 1000, y: 1000 },
    { action: "double_click", x: 0, y: 0 },
  ]);
  assert.deepEqual(input(d.log), [
    ["click", 740, 450, "left", 1],
    ["click", 1379, 849, "right", 1],
    ["click", 100, 50, "left", 2],
  ]);
});

test("the whole batch is checked before any input", async () => {
  for (const bad of [
    { action: "copy_region", x: 1, y: 1, w: 10, h: 10 },
    { action: "record", seconds: 3 },
    { action: "press", text: "rm -rf" },
    { action: "explode" },
  ]) {
    const d = desk();
    await assert.rejects(
      runner(d).act([{ action: "click", x: 10, y: 10 }, bad]),
    );
    assert.deepEqual(d.log, []);
  }
});

test("a user moving the pointer pauses before the click", async () => {
  const d = desk();
  d.state.drift = (p, reads) => (reads > 2 ? { x: p.x + 40, y: p.y } : p);
  await assert.rejects(
    runner(d).act([{ action: "click", x: 500, y: 500 }]),
    /Paused · You took control/,
  );
  assert.deepEqual(input(d.log), []);
});

test("small jitter within the pointer tolerance is not a takeover", async () => {
  const d = desk();
  d.state.drift = (p) => ({ x: p.x + 3, y: p.y });
  // macOS clicks at the point it is given.
  await runner(d, { platform: "darwin" }).act([
    { action: "click", x: 500, y: 500 },
  ]);
  assert.deepEqual(input(d.log), [["click", 740, 450, "left", 1]]);
});

test("Linux clicks only with the pointer exactly on target", async () => {
  // The Linux drivers click at the pointer, so record where it really is.
  const at = (d) => {
    d.driver.click = async () =>
      d.log.push(["click", d.state.pointer.x, d.state.pointer.y]);
    return d;
  };
  // Nudged during the last look at the target, after any realignment.
  const late = at(desk());
  await assert.rejects(
    runner(late).act([{ action: "click", x: 500, y: 500 }], {
      verify: async (s, method) => {
        if (method === "click") late.state.pointer = { x: 743, y: 450 };
      },
    }),
    /moved off target/,
  );
  assert.deepEqual(input(late.log), []);

  // Nudged on the way, it is put back and checked again before the click.
  const early = at(desk());
  const checked = [];
  const move = early.driver.move;
  early.driver.move = async (p) => {
    await move(p);
    if (early.log.length === 1) early.state.pointer = { x: 743, y: 450 };
  };
  await runner(early).act([{ action: "click", x: 500, y: 500 }], {
    verify: async (s, method) => checked.push(method),
  });
  assert.deepEqual(early.log, [
    ["move", 740, 450],
    ["move", 740, 450],
    ["click", 740, 450],
  ]);
  assert.deepEqual(checked, ["move", "move", "click"]);
});

test("a positioned scroll corrects a small landing error before one wheel event", async () => {
  for (const platform of ["linux", "darwin", "win32"]) {
    const d = desk();
    const move = d.driver.move;
    d.driver.move = async (p) => {
      await move(p);
      if (d.log.length === 1) d.state.pointer = { ...p, x: p.x + 2 };
    };
    const checked = [];
    await runner(d, { platform }).act(
      [{ action: "scroll", x: 500, y: 500, dy: 300 }],
      { verify: async (_, method) => checked.push(method) },
    );
    assert.deepEqual(checked, ["move", "move", "scroll"], platform);
    assert.deepEqual(d.state.pointer, { x: 740, y: 450 }, platform);
    assert.deepEqual(input(d.log), [["scroll", 300]], platform);
  }
});

test("on Windows the mouse rests before a scroll, so it isn't counted twice", async () => {
  const before = async (platform, action) => {
    const d = desk();
    const delay = async (ms) => d.log.push(["wait", ms]);
    await runner(d, { platform, delay }).act([
      { action, x: 500, y: 500, ...(action === "scroll" ? { dy: 300 } : {}) },
    ]);
    const sent = d.log.findIndex(([kind]) => kind === action);
    return d.log.slice(0, sent).filter(([kind]) => kind === "wait");
  };
  assert.deepEqual(await before("win32", "scroll"), [["wait", 100]]);
  assert.deepEqual(await before("win32", "click"), [["wait", 15]]);
  assert.deepEqual(await before("darwin", "scroll"), []);
  assert.deepEqual(await before("linux", "scroll"), []);
});

test("a scroll cannot correct past Stop, a changed target or a large movement", async () => {
  for (const cause of ["stop", "target", "takeover", "stuck"]) {
    const d = desk();
    const move = d.driver.move;
    const control = new AbortController();
    d.driver.move = async (p) => {
      await move(p);
      d.state.pointer = { ...p, y: p.y + (cause === "takeover" ? 40 : 2) };
    };
    const errors = {
      stop: /Cancelled/,
      target: /target changed/,
      takeover: /You took control/,
      stuck: /moved off target/,
    };
    await assert.rejects(
      runner(d).act([{ action: "scroll", x: 500, y: 500, dy: 300 }], {
        signal: control.signal,
        verify: async (_, method) => {
          if (method !== "move" || !d.log.length) return;
          if (cause === "stop") control.abort();
          if (cause === "target") throw Error("target changed");
        },
      }),
      errors[cause],
    );
    assert.deepEqual(input(d.log), [], cause);
    assert.equal(d.log.length, cause === "stuck" ? 3 : 1, cause);
  }
});

test("a positioned scroll stops on even a small nudge during the final target check", async () => {
  for (const platform of ["linux", "win32", "darwin"]) {
    const d = desk();
    await assert.rejects(
      runner(d, { platform }).act(
        [{ action: "scroll", x: 500, y: 500, dy: 300 }],
        {
          verify: async (_, method) => {
            if (method === "scroll") d.state.pointer = { x: 743, y: 450 };
          },
        },
      ),
      /moved off target/,
      platform,
    );
    assert.deepEqual(input(d.log), [], platform);
  }
});

test("typing on the keyboard pauses before any input", async () => {
  const d = desk({ typing: true });
  await assert.rejects(
    runner(d).act([{ action: "type", text: "hi" }]),
    /You took control/,
  );
  assert.deepEqual(d.log, []);
});

test("aborting stops at the next check", async () => {
  const d = desk();
  const control = new AbortController();
  d.driver.move = async (p) => {
    d.log.push(["move", p.x, p.y]);
    d.state.pointer = p;
    control.abort();
  };
  await assert.rejects(
    runner(d).act(
      [
        { action: "click", x: 500, y: 500 },
        { action: "type", text: "never" },
      ],
      { signal: control.signal },
    ),
    /Cancelled/,
  );
  assert.deepEqual(input(d.log), []);
});

test("aborting during a wait stops the batch", async () => {
  const d = desk();
  const control = new AbortController();
  const run = runner(d, { delay: async () => control.abort() });
  await assert.rejects(
    run.act([{ action: "wait" }, { action: "press", text: "enter" }], {
      signal: control.signal,
    }),
    /Cancelled/,
  );
  assert.deepEqual(d.log, []);
});

test("slow mode glides in 16 steps and pauses longer", async () => {
  const d = desk({ start: { x: 100, y: 50 } });
  const waits = [];
  await runner(d, { slow: true, delay: async (ms) => waits.push(ms) }).act([
    { action: "move", x: 1000, y: 1000 },
  ]);
  const moves = d.log.filter(([k]) => k === "move");
  assert.equal(moves.length, 16);
  assert.deepEqual(moves.at(-1), ["move", 1379, 849]);
  assert.equal(waits.filter((ms) => ms === 12).length, 16);
  assert.equal(waits.at(-1), 250);
});

test("typing is chunked on macOS and sent per character elsewhere", async () => {
  const text = "a".repeat(130);
  for (const [platform, sizes] of [
    ["linux", Array(130).fill(1)],
    ["darwin", [60, 60, 10]],
    ["win32", Array(130).fill(1)],
  ]) {
    const d = desk();
    d.driver.active = () => "editor";
    await runner(d, { platform }).act([{ action: "type", text }]);
    // A Mac gets the key events themselves, as the app sends them.
    assert.equal(
      d.log.every(([, t]) => Array.isArray(t) === (platform === "darwin")),
      true,
      platform,
    );
    assert.deepEqual(
      d.log.map(([, t]) => [].concat(t).join("").length),
      sizes,
    );
  }
  // A line break alone could press a button.
  const d = desk();
  const note = "Hi Anna,\nsee you";
  await runner(d, { platform: "darwin" }).act([{ action: "type", text: note }]);
  const events = d.log.flatMap(([, t]) => t);
  assert.equal(events.join(""), note);
  assert(!events.includes("\n"), JSON.stringify(events));
});

test("a click without a position stays where the pointer was", async () => {
  const d = desk({ start: { x: 740, y: 450 } });
  await runner(d).act([{ action: "click" }]);
  assert.deepEqual(input(d.log), [["click", 740, 450, "left", 1]]);
  // Like the desktop app, it clicks in place even off the primary display.
  const outside = desk({ start: { x: 5, y: 5 } });
  await runner(outside).act([{ action: "click" }]);
  assert.deepEqual(input(outside.log), [["click", 5, 5, "left", 1]]);
});

test("marks go to onMark and send no input", async () => {
  const d = desk();
  const marks = [];
  await runner(d, { onMark: (m) => marks.push(m) }).act([
    { action: "label", text: "Here", x: 10, y: 20 },
    { action: "box", x: 10, y: 20, w: 30, h: 40 },
  ]);
  assert.deepEqual(d.log, []);
  assert.deepEqual(
    marks.map((m) => m.action),
    ["label", "box"],
  );
  assert.equal(marks[0].text, "Here");
});

test("scroll, press and open reach the driver", async () => {
  const d = desk();
  const opened = [];
  await runner(d, { open: async (name) => opened.push(name) }).act([
    { action: "scroll", dy: 300 },
    { action: "press", text: "primary+l" },
    { action: "open", text: "browser" },
  ]);
  assert.deepEqual(d.log, [
    ["scroll", 300],
    ["press", "primary+l"],
  ]);
  assert.deepEqual(opened, ["browser"]);
});

test("one batch at a time", async () => {
  const d = desk();
  let release;
  const run = runner(d, {
    delay: () => new Promise((resolve) => (release = resolve)),
  });
  const first = run.act([{ action: "wait" }]);
  await assert.rejects(
    run.act([{ action: "press", text: "enter" }]),
    /Another action is pending/,
  );
  while (!release) await new Promise(setImmediate);
  release();
  await first;
  assert.deepEqual(d.log, []);
});

test("Windows retries a pointer that landed off target, then gives up", async () => {
  const d = desk();
  let misses = 1;
  d.state.drift = (p) => (p.x === 740 && misses-- > 0 ? { x: 742, y: 450 } : p);
  await runner(d, { platform: "win32" }).act([
    { action: "click", x: 500, y: 500 },
  ]);
  assert.deepEqual(input(d.log), [["click", 740, 450, "left", 1]]);

  const stuck = desk();
  // Windows keeps reporting the pointer two pixels away.
  stuck.state.drift = (p) => (p.x === 740 ? { x: 742, y: 450 } : p);
  await assert.rejects(
    runner(stuck, { platform: "win32" }).act([
      { action: "click", x: 500, y: 500 },
    ]),
    /moved off target/,
  );
  assert.deepEqual(input(stuck.log), []);
});

test("aborting while Windows rereads the pointer sends no click", async () => {
  const d = desk();
  let moves = 0,
    reading;
  const move = d.driver.move;
  d.driver.move = async (p) => {
    moves++;
    await move(p);
  };
  // The read just before the final align lands two pixels off.
  d.state.drift = (p, reads) => (reads === 5 ? { x: 742, y: 450 } : p);
  const read = d.screen.cursor;
  // The read after the corrective move stalls until the test aborts.
  d.screen.cursor = async () => {
    if (moves === 2 && !reading)
      await new Promise((resolve) => (reading = resolve));
    return read();
  };
  const controller = new AbortController();
  const run = runner(d, { platform: "win32" }).act(
    [{ action: "click", x: 500, y: 500 }],
    { signal: controller.signal },
  );
  while (!reading) await new Promise(setImmediate);
  controller.abort();
  reading();
  await assert.rejects(run, /Cancelled/);
  assert.equal(moves, 2);
  assert.deepEqual(input(d.log), []);
});

test("CLI cancellation stops a Hyprland double-click between clicks", async () => {
  for (const stopAfter of [0, 1, 2, null]) {
    const d = desk();
    const controller = new AbortController();
    d.driver.click = linux(
      { HYPRLAND_INSTANCE_SIGNATURE: "test" },
      async (file, args) => {
        d.log.push([file, ...args]);
        if (d.log.length === stopAfter) controller.abort();
      },
    ).click;
    if (stopAfter === 0) controller.abort();
    const pending = runner(d).act([{ action: "double_click" }], {
      signal: controller.signal,
    });
    if (stopAfter === null) await pending;
    else await assert.rejects(pending, /aborted|Cancelled/);
    const click = ["wlrctl", "pointer", "click", "left"];
    assert.deepEqual(d.log, Array(stopAfter ?? 2).fill(click));
  }
});

test("CLI cancellation reaches the running shortcut and stops the next step", async () => {
  const d = desk();
  const controller = new AbortController();
  d.driver.press = async (text, signal) => {
    controller.abort();
    signal?.throwIfAborted();
    d.log.push(["press", text]);
  };
  await assert.rejects(
    runner(d).act(
      [
        { action: "press", text: "enter" },
        { action: "type", text: "later" },
      ],
      { signal: controller.signal },
    ),
    /aborted|Cancelled/,
  );
  assert.deepEqual(d.log, []);
});

test("Windows typing stops at the first pause if focus changes, on cancel or on takeover", async () => {
  const controller = new AbortController();
  for (const [interrupt, error, signal] of [
    [(d) => (d.state.window = "other"), /target changed/],
    [() => controller.abort(), /Cancelled/, controller.signal],
    [(d) => (d.driver.typing = () => true), /You took control/],
  ]) {
    const d = desk();
    d.state.window = "editor";
    d.driver.active = () => d.state.window;
    let pauses = 0;
    const run = runner(d, {
      platform: "win32",
      delay: async (ms) => {
        if (ms === 15 && ++pauses === 1) interrupt(d);
      },
    });
    await assert.rejects(
      run.act([{ action: "type", text: "secret text" }], { signal }),
      error,
    );
    assert.deepEqual(d.log, [["type", "s"]]);
  }
});

test("Windows rechecks keyboard focus after the final asynchronous verification", async () => {
  for (const action of ["press", "type"]) {
    for (const next of [null, "other"]) {
      const d = desk();
      d.state.window = "editor";
      d.driver.active = () => d.state.window;
      const step = { action, text: action === "press" ? "enter" : "hello" };
      let verified = false;
      await assert.rejects(
        runner(d, { platform: "win32" }).act([step], {
          verify: async () => {
            verified = true;
            d.state.window = next;
          },
        }),
        /target changed/,
      );
      assert(verified);
      assert.deepEqual(d.log, []);
    }
  }
});

test("Linux sends no key if focus moves during the last pointer read", async () => {
  for (const builtin of [true, false]) {
    for (const step of [
      { action: "press", text: "enter" },
      { action: "type", text: "a" },
    ]) {
      const d = desk();
      let window = "editor";
      let checks = 0;
      d.driver.keyboardTarget = d.screen.focus = async () => {
        checks++;
        return window;
      };
      // The first look binds the window. The second verifies the step.
      d.state.drift = (point) => {
        if (checks === 2) window = "other";
        return point;
      };
      const steps = [step];
      const options = builtin ? {} : await bindTarget(steps, d.screen);
      await assert.rejects(runner(d).act(steps, options), /target changed/);
      assert.deepEqual(d.log, []);
    }
  }
});

test("Stop during the Linux focus recheck prevents the key", async () => {
  for (const builtin of [true, false]) {
    const d = desk();
    const control = new AbortController();
    const { signal } = control;
    let checks = 0;
    d.driver.keyboardTarget = d.screen.focus = async () => {
      if (++checks === 3) control.abort();
      return "editor";
    };
    const steps = [{ action: "press", text: "enter" }];
    const options = builtin
      ? {}
      : await bindTarget(steps, d.screen, { signal });
    await assert.rejects(
      runner(d).act(steps, { ...options, signal }),
      /Cancelled/,
    );
    assert.deepEqual(d.log, []);
  }
});

test("Linux keys stop as soon as another window has the keyboard", async () => {
  const text = "private note";
  for (const [keys, step] of [
    [3, { action: "type", text }],
    // During the last key, so even a single character isn't reported as done.
    [text.length, { action: "type", text }],
    [1, { action: "type", text: "a" }],
    // While Opensky looks at the pointer before the first key.
    [0, { action: "type", text }],
    [0, { action: "press", text: "enter" }],
  ]) {
    const d = desk();
    let window = "one";
    const sent = [];
    d.driver.keyboardTarget = async () => window;
    d.driver.type = d.driver.press = async (value) => {
      sent.push([window, value]);
      if (sent.length === keys) window = "two";
    };
    if (!keys)
      d.state.drift = (point, reads) => {
        if (reads > 1) window = "two";
        return point;
      };
    await assert.rejects(runner(d).act([step]), /target changed/);
    assert.equal(sent.length, keys);
    assert(sent.every(([to]) => to === "one"));
  }
  // The driver looks once more itself, after it had to wait for a new key.
  const d = desk();
  let window = "one";
  d.driver.keyboardTarget = async () => window;
  d.driver.type = async (value, signal, expected, check) => {
    assert.equal(expected, "one");
    window = "two";
    await check();
    assert.fail("typed after the check");
  };
  await assert.rejects(
    runner(d).act([{ action: "type", text }]),
    /target changed/,
  );
});

test("Linux sends no key if the window with the keyboard can't be read", async () => {
  for (const step of [
    { action: "type", text: "hello" },
    { action: "press", text: "enter" },
  ]) {
    const d = desk();
    d.driver.keyboardTarget = async () => null;
    await assert.rejects(runner(d).act([step]), /target changed/);
    assert.deepEqual(d.log, []);
  }
});

test("Windows opens allowlisted apps with the app's launcher", async () => {
  const opened = [];
  const open = createOpen({
    platform: "win32",
    openApp: async (name) => opened.push(name),
  });
  for (const name of windowsApps) await open(name);
  assert.deepEqual(opened, windowsApps);
  await assert.rejects(
    createOpen({ platform: "linux" })("edge"),
    /Unsupported app/,
  );
});

function fakeSpawn(calls) {
  return (file, args, { windowsVerbatimArguments: ready } = {}) => {
    // Windows gets one line. Node only adds quotes to a path with a space.
    const line = (arg) =>
      file === "explorer.exe" && !ready && /\s/.test(arg)
        ? '"' + arg + '"'
        : arg;
    calls.push([file, ...args.map(line)]);
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit("spawn"));
    return child;
  };
}

test("open videos uses Movies only on a Mac", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const calls = [];
  const open = (platform) =>
    createOpen({
      platform,
      home,
      env: {},
      knownFolder: () => path.join(home, "Videos"),
      exec: async (file, args) => calls.push([file, ...args]),
      run: fakeSpawn(calls),
    })("videos");
  const movies = path.join(home, "Movies");
  const videos = path.join(home, "Videos");
  fs.mkdirSync(videos);
  await assert.rejects(open("darwin"), /Could not open the videos folder/);
  fs.mkdirSync(movies);
  await open("darwin");
  await open("win32");
  await open("linux");
  assert.deepEqual(calls, [
    ["/usr/bin/open", movies],
    ["explorer.exe", '"' + videos + '"'],
    ["xdg-open", videos],
  ]);
});

test("open on Linux finds folders the desktop renamed, like the app", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const write = (dir, lines) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "user-dirs.dirs"), lines.join("\n"));
  };
  write(path.join(home, ".config"), [
    "# Written by xdg-user-dirs-update",
    'XDG_DESKTOP_DIR="$HOME/Schreibtisch"',
    'XDG_VIDEOS_DIR="$HOME/Vidéos"',
    'XDG_PICTURES_DIR="$HOME/Shared pictures"',
  ]);
  const custom = path.join(home, "elsewhere");
  write(custom, [
    'XDG_DOCUMENTS_DIR="$HOME/Dokumente"',
    'XDG_DOWNLOAD_DIR="$HOME/Téléchargements"',
  ]);
  for (const dir of [
    "Schreibtisch",
    "Vidéos",
    "Shared pictures",
    "Downloads",
    "Desktop",
    "Dokumente",
    "Téléchargements",
  ])
    fs.mkdirSync(path.join(home, dir));
  const calls = [];
  const open = (platform, name, env = {}) =>
    createOpen({
      platform,
      home,
      env,
      knownFolder: () => path.join(home, "Desktop"),
      exec: async (file, args) => calls.push([file, ...args]),
      run: fakeSpawn(calls),
    })(name);
  for (const name of ["desktop", "videos", "pictures", "downloads"])
    await open("linux", name, { XDG_CONFIG_HOME: "relative" });
  for (const name of ["documents", "downloads"])
    await open("linux", name, { XDG_CONFIG_HOME: custom });
  await open("win32", "desktop");
  await open("darwin", "desktop");
  assert.deepEqual(calls, [
    ["xdg-open", path.join(home, "Schreibtisch")],
    ["xdg-open", path.join(home, "Vidéos")],
    ["xdg-open", path.join(home, "Shared pictures")],
    ["xdg-open", path.join(home, "Downloads")],
    ["xdg-open", path.join(home, "Dokumente")],
    ["xdg-open", path.join(home, "Téléchargements")],
    ["explorer.exe", '"' + path.join(home, "Desktop") + '"'],
    ["/usr/bin/open", path.join(home, "Desktop")],
  ]);
});

test("Windows opens the folder where it is now, such as in OneDrive", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  // Moving a folder to OneDrive can leave the old one behind.
  const moved = path.join(home, "OneDrive", "桌面");
  fs.mkdirSync(path.join(home, "Desktop"));
  fs.mkdirSync(moved, { recursive: true });
  const calls = [],
    asked = [];
  let answer = () => moved;
  const open = createOpen({
    platform: "win32",
    home,
    run: fakeSpawn(calls),
    knownFolder: (name) => (asked.push(name), answer()),
  });
  await open("desktop");
  assert.deepEqual(asked, ["desktop"]);
  assert.deepEqual(calls, [["explorer.exe", '"' + moved + '"']]);
  // Never the old folder instead, and never a private path in the message.
  for (const failed of [
    () => null,
    () => path.join(home, "Gone"),
    () => {
      throw Error("private " + home);
    },
  ]) {
    answer = failed;
    await assert.rejects(open("desktop"), {
      message: "Could not open the desktop folder.",
    });
  }
  assert.equal(calls.length, 1);
});

test("a comma in a folder's name doesn't open another folder on Windows", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  // File Explorer reads what follows a bare comma as something else, and then
  // opens Documents.
  for (const name of ["Fotos,2026", "OneDrive - Foo, Inc", "Bilder"]) {
    const dir = path.join(home, name);
    fs.mkdirSync(dir);
    const calls = [];
    await createOpen({
      platform: "win32",
      home,
      run: fakeSpawn(calls),
      knownFolder: () => dir,
    })("pictures");
    assert.deepEqual(calls, [["explorer.exe", '"' + dir + '"']]);
  }
});

test("Windows is asked for a folder by its fixed ID, and the answer is freed", () => {
  const ids = [],
    freed = [];
  let result = 0;
  const system = {
    SHGetKnownFolderPath(id, flags, user, out) {
      assert.deepEqual([id.length, flags, user], [16, 0, null]);
      ids.push(id.toString("hex"));
      out[0] = result ? null : 7n;
      return result;
    },
    CoTaskMemFree: (pointer) => freed.push(pointer),
  };
  const ffi = {
    load: () => ({
      func: (signature) => system[signature.match(/\w+(?=\()/)[0]],
    }),
    decode: { string16: (pointer) => pointer === 7n && "D:\\Bilder" },
  };
  for (const name of folders)
    assert.equal(windowsFolder(name, ffi), "D:\\Bilder");
  // The first three parts of a GUID are stored with the lowest byte first.
  assert.deepEqual(
    Object.fromEntries(folders.map((name, i) => [name, ids[i]])),
    {
      desktop: "3accbfb42cdb4c42b0297fe99a87c641",
      downloads: "90e24d373f126545916439c4925e467b",
      documents: "d09ad3fd8f23af46adb46c85480369c7",
      pictures: "3081e2331e4e7646835a98395c3bc3bb",
      videos: "1d9b9818b5995b45841cab7c74e4ddfc",
    },
  );
  assert.deepEqual(
    freed,
    folders.map(() => 7n),
  );
  result = -2147024894; // The folder isn't there.
  assert.equal(windowsFolder("desktop", ffi), null);
  assert.equal(freed.at(-1), null);
});

test(
  "Windows itself names every folder",
  { skip: process.platform !== "win32" },
  () => {
    for (const name of folders)
      assert(path.isAbsolute(windowsFolder(name)), name);
  },
);

test("Linux config uses POSIX paths even when tested on Windows", () => {
  const pictures = (text) => linuxFolder(text, "pictures", "/home/user");
  assert.equal(
    pictures('XDG_PICTURES_DIR="/srv/Shared photos"'),
    "/srv/Shared photos",
  );
  assert.equal(
    pictures('  XDG_PICTURES_DIR = "/srv/Photos \\"A\\"" # shared'),
    '/srv/Photos "A"',
  );
  for (const bad of [
    "../Pictures",
    "D:/Pictures",
    "$OTHER/photos",
    "https://example.org",
    "one\ntwo",
  ])
    assert.equal(pictures('XDG_PICTURES_DIR="' + bad + '"'), null);
  assert.equal(pictures('XDG_PICTURES_DIR="/srv/Pictures"; other'), null);
});

test("a configured folder must exist and be a directory before launch", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, "Downloads"));
  fs.writeFileSync(
    path.join(home, "user-dirs.dirs"),
    'XDG_DOWNLOAD_DIR="$HOME/Chosen"',
  );
  const calls = [];
  const open = createOpen({
    platform: "linux",
    home,
    env: { XDG_CONFIG_HOME: home },
    run: fakeSpawn(calls),
  });
  await assert.rejects(
    open("downloads"),
    /Could not open the downloads folder/,
  );
  fs.writeFileSync(path.join(home, "Chosen"), "not a folder");
  await assert.rejects(
    open("downloads"),
    /Could not open the downloads folder/,
  );
  assert.deepEqual(calls, []);
});

test("open uses fixed tables per platform without a shell", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  fs.mkdirSync(path.join(home, "Downloads"));
  const calls = [];
  const exec = async (file, args) => calls.push([file, ...args]);
  const run = fakeSpawn(calls);
  const launched = [];
  const driver = { launch: async (name) => launched.push(name) };

  await createOpen({ platform: "darwin", home, exec, run })("calculator");
  await createOpen({ platform: "darwin", home, exec, run })("downloads");
  await createOpen({ platform: "win32", home, exec, run })("notes");
  await createOpen({ platform: "win32", home, exec, run })("settings");
  await createOpen({ platform: "linux", home, env: {}, exec, run })(
    "downloads",
  );
  await createOpen({ platform: "linux", home, exec, run, driver })("files");
  assert.deepEqual(calls, [
    ["/usr/bin/open", "-a", "Calculator"],
    ["/usr/bin/open", path.join(home, "Downloads")],
    ["notepad.exe"],
    ["explorer.exe", "ms-settings:"],
    ["xdg-open", path.join(home, "Downloads")],
  ]);
  assert.deepEqual(launched, ["files"]);
  await assert.rejects(
    createOpen({ platform: "linux", home, env: {}, exec, run })("videos"),
    /Could not open the videos folder/,
  );
  await assert.rejects(
    createOpen({ platform: "darwin", home, exec, run })("toString"),
    /Unsupported app/,
  );
  fs.rmSync(home, { recursive: true });
});
