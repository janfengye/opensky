const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

test("a killed compiler stops the build before any binary or stamp is kept", (t) => {
  const output = fs.mkdtempSync(join(tmpdir(), "opensky-compile-"));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  t.mock.method(childProcess, "spawnSync", (program, args, { cwd }) => {
    if (program === "git" && args[0] === "checkout")
      fs.writeFileSync(join(cwd, "LICENSE"), "test");
    if (args[0] === "--build") {
      // Even an apparently complete file cannot be trusted after a kill.
      const bin = join(args[1], "bin");
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(
        join(bin, process.platform === "win32" ? "test.exe" : "test"),
        "partial",
      );
      return { status: null, signal: "SIGKILL" };
    }
    return { status: 0 };
  });
  const { compile } = require("../scripts/native-build");
  assert.throws(
    () =>
      compile({
        name: "Test",
        source: { url: "unused", commit: "unused" },
        target: "test",
        flags: [],
        builds: { server: [] },
        output,
      }),
    /cmake.*SIGKILL/,
  );
  assert.deepEqual(fs.readdirSync(output), []);
});
