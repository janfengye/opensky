const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { posix } = require("node:path");
const { compileFunction } = require("node:vm");
const { createRequire } = require("node:module");

const launcher = "/sample/.local/bin/codex";
const script = "/sample/npm/bin/codex.js";
const brew = "/opt/homebrew/bin/node";
const intel = "/usr/local/bin/node";

// Finder gives the app a short PATH. Never search the test machine for Codex.
function fixture(platform = "darwin") {
  const files = new Map([[launcher, "script"]]);
  const file = require.resolve("../app/codex");
  const load = createRequire(file);
  const mocks = {
    "node:os": { homedir: () => "/sample" },
    "node:path": posix,
    "node:fs": {
      constants: fs.constants,
      existsSync: (path) => files.has(path),
      realpathSync: (path) => (path === launcher ? script : path),
      statSync: (path) => ({ isFile: () => files.get(path) !== "directory" }),
      accessSync(path, mode) {
        if (
          mode !== fs.constants.X_OK ||
          !["executable", "directory"].includes(files.get(path))
        )
          throw Error("Unavailable");
      },
    },
    "./connector": { connectorPath: () => "" },
  };
  const mod = {};
  compileFunction(fs.readFileSync(file, "utf8"), [
    "module",
    "require",
    "process",
  ])(mod, (name) => mocks[name] || load(name), {
    platform,
    env: { PATH: "/usr/bin:/bin:relative" },
  });
  return { command: mod.exports.command, files };
}

test("npm Codex launched from Finder can find Node outside PATH", () => {
  const { command, files } = fixture();
  for (const node of [
    intel,
    brew,
    "/usr/bin/node",
    "/sample/.local/bin/node",
  ]) {
    files.set(node, "executable");
    assert.deepEqual(command(), [node, [script]]);
  }
});

test("a broken npm launcher on Mac cannot block another CLI or setup", () => {
  const { command, files } = fixture();
  files.set("relative/node", "executable");
  files.set(brew, "directory");
  files.set("/sample/.local/bin/node", "not executable");
  assert.throws(command, /Sign in with ChatGPT/);
  const native = "/usr/local/bin/codex";
  files.set(native, "executable");
  assert.deepEqual(command(), [native, []]);
});

test("npm Codex on Linux still uses the normal Node lookup", () => {
  const { command, files } = fixture("linux");
  files.set(brew, "executable");
  assert.deepEqual(command(), ["node", [script]]);
});
