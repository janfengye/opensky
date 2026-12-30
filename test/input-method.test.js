const { test } = require("node:test");
const assert = require("node:assert/strict");
const { plainKeys, typeLiterally } = require("../app/input-method");
const { linux } = require("../app/linux");

// The programs on a computer and what they answer.
function computer(programs) {
  const calls = [];
  const exec = async (file, args, input, signal) => {
    assert.equal(input, undefined);
    // A stuck one can't hold the text up.
    assert(signal instanceof AbortSignal);
    if (!programs[file]) throw Error("Install " + file);
    calls.push([file, ...args].join(" "));
    const answer = programs[file](...args);
    if (answer === null) throw Error(file + " failed");
    return Buffer.from((answer ?? "") + "\n");
  };
  return { exec, calls };
}
const fcitx = (state) => (option) => {
  if (!option) return String(state.now);
  state.now = option === "-c" ? 1 : 2;
};
const ibus = (state) => (command) =>
  command === "engine" ? state.engine : "unix:abstract=/tmp/ibus,guid=1f";
const gdbus =
  (state) =>
  (...args) => {
    assert.deepEqual(args.slice(0, -1), [
      ...["call", "--address", "unix:abstract=/tmp/ibus,guid=1f"],
      ...["--dest", "org.freedesktop.IBus"],
      ...["--object-path", "/org/freedesktop/IBus"],
      ...["--method", "org.freedesktop.IBus.SetGlobalEngine"],
    ]);
    state.engine = args.at(-1);
    return "()";
  };

test("Fcitx is off for a text and on again afterwards", async () => {
  for (const name of ["fcitx5-remote", "fcitx-remote"]) {
    const state = { now: 2 };
    const { exec, calls } = computer({ [name]: fcitx(state) });
    const restore = await plainKeys(exec);
    assert.equal(state.now, 1);
    await restore();
    assert.equal(state.now, 2);
    assert.deepEqual(calls, [name, name + " -c", name + " -o"]);
  }
});

test("IBus gets its own input method back, without a change to the layout", async () => {
  for (const engine of ["libpinyin", "mozc-jp", "hangul", "m17n:vi:telex"]) {
    const state = { engine };
    const { exec, calls } = computer({
      ibus: ibus(state),
      gdbus: gdbus(state),
    });
    const restore = await plainKeys(exec);
    assert.equal(state.engine, "xkb:us::eng");
    await restore();
    assert.equal(state.engine, engine);
    // With a name, this command would change the keyboard layout as well.
    assert(!calls.some((call) => /^ibus engine ./.test(call)));
  }
});

test("nothing changes without an input method that's on", async () => {
  for (const programs of [
    {},
    { "fcitx5-remote": () => "1" },
    { "fcitx5-remote": () => "0", ibus: () => null },
    { ibus: () => "xkb:de::ger" },
    { ibus: () => "" },
    // Nothing that isn't a name goes on to another program.
    { ibus: () => "--help" },
    { ibus: () => "No engine is set." },
    { ibus: (command) => (command === "engine" ? "libpinyin" : "(null)") },
  ]) {
    const { exec, calls } = computer({ gdbus: assert.fail, ...programs });
    assert.equal(await plainKeys(exec), undefined);
    assert(!calls.some((call) => / -[co]$/.test(call)));
  }
});

test("the input method comes back after the text, Stop or an error", async () => {
  for (const problem of [undefined, "Cancelled"]) {
    const events = [];
    const driver = {
      async literal() {
        events.push("off");
        return async () => events.push("on");
      },
    };
    const typed = typeLiterally(
      driver,
      async (ms) => events.push(ms),
      async () => {
        events.push("text");
        if (problem) throw Error(problem);
      },
    );
    if (problem) await assert.rejects(typed, { message: problem });
    else await typed;
    // The app needs a moment for the last character before it's on again.
    assert.deepEqual(
      events,
      problem ? ["off", "text", "on"] : ["off", "text", 100, "on"],
    );
  }
  // Other systems and desktops have nothing to switch.
  for (const driver of [{}, { literal: async () => {} }]) {
    const events = [];
    await typeLiterally(driver, assert.fail, async () => events.push("text"));
    assert.deepEqual(events, ["text"]);
  }
});

test("new typing pauses until the previous input method is back", async () => {
  const state = { now: 2 };
  const { exec, calls } = computer({ "fcitx5-remote": fcitx(state) });
  const restoring = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const driver = linux(
    { HYPRLAND_INSTANCE_SIGNATURE: "test" },
    async (file, args, input, signal) => {
      if (args[0] === "-o") {
        restoring.resolve();
        await finish.promise;
      }
      return exec(file, args, input, signal);
    },
  );
  const type = async () => assert.equal(state.now, 1);
  const overlap = () =>
    assert.rejects(
      typeLiterally(driver, assert.fail, () => assert.fail("typed too soon")),
      /Another action is pending/,
    );
  const first = typeLiterally(driver, overlap, type);
  await restoring.promise;
  await overlap();
  assert.deepEqual(calls, ["fcitx5-remote", "fcitx5-remote -c"]);
  finish.resolve();
  await first;
  assert.equal(state.now, 2);
  await typeLiterally(driver, async () => {}, type);
  assert.equal(state.now, 2);
});

test("a failed input method check or restore does not block later typing", async () => {
  for (const stage of ["check", "restore"]) {
    const driver = {
      async literal() {
        if (stage === "check") throw Error("check failed");
        return async () => {
          throw Error("restore failed");
        };
      },
    };
    const noop = async () => {};
    const run = () => typeLiterally(driver, noop, noop);
    await assert.rejects(run(), { message: stage + " failed" });
    driver.literal = async () => {};
    await run();
  }
});

test("X11 and Hyprland switch an input method, since GNOME pastes instead", async () => {
  const env = { DISPLAY: ":1", XDG_SESSION_TYPE: "x11" };
  for (const session of [
    env,
    { HYPRLAND_INSTANCE_SIGNATURE: "test", WAYLAND_DISPLAY: "wayland-1" },
  ]) {
    const state = { now: 2 };
    const { exec } = computer({ "fcitx5-remote": fcitx(state) });
    const restore = await linux(session, exec).literal();
    assert.equal(state.now, 1);
    await restore();
    assert.equal(state.now, 2);
  }
  const { exec } = computer({});
  assert.equal(
    linux({ ...env, WAYLAND_DISPLAY: "w" }, exec).literal,
    undefined,
  );
});
