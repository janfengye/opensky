const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { verifyPrograms } = require("../scripts/verify-programs");
const { files, WhisperServer } = require("../app/whisper");
const { program } = require("../app/on-device");
const { helperFile } = require("../app/controls/windows");
const { build } = require("../package.json");

const digest = createHash("sha256").update("model").digest("hex");
const base = "ggml-base-q5_1.bin";
for (const [platform, key, arch] of [
  ["darwin", "mac", "arm64"],
  ["darwin", "mac", "x64"],
  ["win32", "win", "x64"],
  ["win32", "win", "arm64"],
  ["linux", "linux", "x64"],
]) {
  const model = key === "mac" ? "ggml-model.bin" : base;
  const folders = {
    whisper: files(platform, arch),
    ...(key !== "linux" && { llama: [program(platform), "LICENSE"] }),
    ...(key === "win" && { controls: [helperFile] }),
  };
  test(`${key} ${arch} packages only the expected speech and model files`, (t) => {
    const root = fs.mkdtempSync(join(tmpdir(), "opensky-programs-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const check = () => verifyPrograms(root, platform, arch, digest);
    for (const [name, expected] of Object.entries(folders)) {
      fs.mkdirSync(join(root, name));
      for (const file of expected)
        fs.writeFileSync(
          join(root, name, file),
          file === model ? "model" : "fixture",
        );
    }
    check();
    const server = new WhisperServer(join(root, "whisper"), { platform, arch });
    assert(server.available());
    const args = server.args(1234, "/fixture");
    assert.equal(args[args.indexOf("--model") + 1], model);
    if (key === "mac") {
      const stale = join(root, "whisper", base);
      fs.writeFileSync(stale, "old model");
      assert.throws(check, /Unexpected file in whisper/);
      fs.unlinkSync(stale);
    }
    if (key === "win" && arch === "arm64") {
      const extra = join(root, "whisper", "whisper-server-compat.exe");
      fs.writeFileSync(extra, "x64");
      assert.throws(check, /Unexpected file/);
      fs.unlinkSync(extra);
    }
    for (const [name, expected] of Object.entries(folders)) {
      const stale = join(root, name, "old-server");
      fs.writeFileSync(stale, "fixture");
      assert.throws(check, /Unexpected file in/);
      fs.unlinkSync(stale);
      const needed = join(root, name, expected[0]);
      fs.unlinkSync(needed);
      assert.throws(check, /Missing (?:whisper|llama|controls) component/);
      fs.writeFileSync(needed, "fixture");
    }
    fs.writeFileSync(join(root, "whisper", model), "other");
    assert.throws(check, /does not match its checksum/);
  });
  test(`${key} ${arch} has a package rule for every native file`, () => {
    const rules = build[key].extraResources.filter(({ from }) => from);
    assert.deepEqual(
      rules.map(({ to }) => to).sort(),
      Object.keys(folders).sort(),
    );
    for (const { to, filter } of rules) {
      const allowed =
        key === "win" && arch === "arm64"
          ? filter.filter((name) => name !== "whisper-server-compat.exe")
          : filter;
      const own = (name) => name.endsWith("-arm64.exe");
      assert.deepEqual(
        allowed.filter((name) => !own(name)).sort(),
        [...folders[to]].sort(),
      );
      assert.deepEqual(
        allowed.filter(own),
        key === "win" && to !== "controls" ? [to + "-server-arm64.exe"] : [],
      );
    }
  });
}

test("the Windows package can carry programs for Windows on ARM", (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), "opensky-programs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (folder, file) => {
    fs.mkdirSync(join(root, folder), { recursive: true });
    fs.writeFileSync(
      join(root, folder, file),
      file === base ? "model" : "fixture",
    );
  };
  for (const file of files("win32", "x64")) put("whisper", file);
  for (const file of [program("win32"), "LICENSE"]) put("llama", file);
  put("controls", helperFile);
  const check = (arch) => verifyPrograms(root, "win32", arch, digest);
  assert.deepEqual(check("x64"), []);
  put("whisper", "whisper-server-arm64.exe");
  put("llama", "llama-server-arm64.exe");
  assert.deepEqual(check("x64"), [
    join("whisper", "whisper-server-arm64.exe"),
    join("llama", "llama-server-arm64.exe"),
  ]);
  // An ARM package has them in the usual place.
  fs.unlinkSync(join(root, "whisper", "whisper-server-compat.exe"));
  assert.throws(
    () => check("arm64"),
    /Unexpected file in whisper: whisper-server-arm64\.exe/,
  );
  put("whisper", "whisper-server-compat.exe");
  put("controls", "opensky-controls-arm64.exe");
  assert.throws(() => check("x64"), /Unexpected file in controls/);
});

test("Windows rejects an emulated helper even if its filename is correct", () => {
  const { verifyMachine } = require("../scripts/verify-programs");
  const header = Buffer.alloc(256);
  header.write("MZ");
  header.writeUInt32LE(128, 0x3c);
  header.write("PE\0\0", 128);
  header.writeUInt16LE(0x8664, 132);
  assert.throws(() => verifyMachine(header, "arm64"), /arm64/);
  verifyMachine(header, "x64");
  header.writeUInt16LE(0xaa64, 132);
  verifyMachine(header, "arm64");
  assert.throws(() => verifyMachine(header, "x64"), /x64/);
  assert.throws(() => verifyMachine(header.subarray(0, 133), "arm64"), /arm64/);
  header.writeUInt32LE(0xffffffff, 0x3c);
  assert.throws(() => verifyMachine(header, "arm64"), /arm64/);
});
