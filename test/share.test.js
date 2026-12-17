const { test } = require("node:test");
const assert = require("node:assert/strict");

// Load the Windows driver against a pretend user32.dll. Each test file runs
// in its own process, so the platform override stays here.
Object.defineProperty(process, "platform", { value: "win32" });
let devices = [];
const asked = [];
const user32 = {
  func: (signature) =>
    signature.includes("EnumDisplayDevicesW")
      ? (name, index, out, flags) => {
          asked.push({ name, flags, size: out.readUInt32LE(0) });
          if (index >= devices.length) return 0;
          out.writeUInt32LE(devices[index], 324);
          return 1;
        }
      : () => 1,
};
const koffi = require.resolve("koffi");
require.cache[koffi] = {
  id: koffi,
  filename: koffi,
  loaded: true,
  exports: { load: () => user32 },
};
const { primaryScreen } = require("../app/native");
const { createShare, primarySource } = require("../app/share");

const source = (id, display_id = "") => ({ id, display_id, name: id });
const later = () => {
  let resolve, reject;
  const promise = new Promise((...both) => ([resolve, reject] = both));
  return { promise, resolve, reject };
};

test("Windows says which screen number is the main one", () => {
  const active = 1,
    main = 5;
  devices = [active, main];
  assert.equal(primaryScreen(), 1);
  assert.deepEqual(asked[0], { name: null, flags: 0, size: 840 });
  devices = [main, active];
  assert.equal(primaryScreen(), 0);
  // A disconnected output keeps its number, as it does in the screen's name.
  devices = [0, active, 0, main];
  assert.equal(primaryScreen(), 3);
  // Unknown, switched off or claimed twice: no answer is better than a guess.
  for (const unclear of [[], [active, active], [4], [main, main]]) {
    devices = unclear;
    assert.equal(primaryScreen(), null);
  }
});

test("the main screen is shared even when Windows leaves its name out", () => {
  const screens = [source("screen:0:0"), source("screen:1:0")];
  assert.equal(
    primarySource(screens, 42, () => 1),
    screens[1],
  );
  assert.equal(
    primarySource(screens, 42, () => 0),
    screens[0],
  );
  const ten = [source("screen:10:0"), source("screen:1:0")];
  assert.equal(
    primarySource(ten, 42, () => 1),
    ten[1],
  );
});

test("a screen that names its display wins, and one screen needs no name", () => {
  const unused = () => assert.fail("no need to ask Windows");
  const named = [source("screen:0:0", "7"), source("screen:1:0", "42")];
  assert.equal(primarySource(named, 42, unused), named[1]);
  const only = [source("screen:0:0")];
  assert.equal(primarySource(only, 42, unused), only[0]);
});

test("Opensky shares nothing when it can't tell which screen is the main one", () => {
  const screens = [source("screen:0:0"), source("screen:1:0")];
  assert.equal(
    primarySource(screens, 42, () => null),
    null,
  );
  assert.equal(
    primarySource(screens, 42, () => 2),
    null,
  );
  assert.equal(primarySource(screens, 42), null);
  assert.equal(
    primarySource([], 42, () => 0),
    null,
  );
  // Some screens have names and none of them is the main one.
  const partly = [source("screen:0:0", "7"), source("screen:1:0")];
  assert.equal(
    primarySource(partly, 42, () => 1),
    null,
  );
  const twice = [source("screen:1:0"), source("screen:1:0")];
  assert.equal(
    primarySource(twice, 42, () => 1),
    null,
  );
});

test("speaking while the share opens doesn't cancel it, but Stop does", async () => {
  const slow = later();
  const answers = [];
  const share = createShare(() => slow.promise);
  const open = share.answer((value) => answers.push(value));
  slow.resolve("screen");
  await open;
  assert.deepEqual(answers, [{ video: "screen" }]);

  const stopped = later();
  const second = createShare(() => stopped.promise);
  const late = second.answer((value) => answers.push(value));
  second.end();
  stopped.resolve("screen");
  await late;
  assert.deepEqual(answers.slice(1), [null]);
});

test("every request gets exactly one answer, also when something fails", async () => {
  for (const find of [
    async () => null,
    async () => {
      throw Error("no screens");
    },
    () => {
      throw Error("no screens");
    },
  ]) {
    const answers = [];
    await createShare(find).answer((value) => answers.push(value));
    assert.deepEqual(answers, [null]);
  }
  // Electron throws from the callback if the window has gone.
  let calls = 0;
  await createShare(async () => "screen").answer(() => {
    calls++;
    throw Error("window closed");
  });
  assert.equal(calls, 1);
});
