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

test("only Whisper applies its patch and a changed patch invalidates its build", (t) => {
  const output = fs.mkdtempSync(join(tmpdir(), "opensky-patch-"));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  const patch = join(
    __dirname,
    "../packaging/servers/whisper-first-window.patch",
  );
  const calls = [];
  let reject = false;
  t.mock.method(childProcess, "spawnSync", (program, args, { cwd }) => {
    if (program === "git" && args[0] === "checkout")
      fs.writeFileSync(join(cwd, "LICENSE"), "test");
    if (program === "git" && args[0] === "apply") {
      assert.deepEqual(args, ["apply", "--index", patch]);
      calls.push("apply");
      if (reject) return { status: 1 };
    }
    if (args[0] === "--build") {
      const bin = join(args[1], "bin");
      const target = args[args.indexOf("--target") + 1];
      calls.push(target);
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(
        join(bin, target + (process.platform === "win32" ? ".exe" : "")),
        "test",
      );
    }
    return { status: 0, stdout: "  NEEDED               libc.so.6\n" };
  });
  const { compile } = require("../scripts/native-build");
  const build = (target) =>
    compile({
      name: "Test",
      source: { url: "unused", commit: "unused" },
      target,
      flags: [],
      builds: { server: [] },
      output,
    });
  build("llama-server");
  build("whisper-server");
  build("whisper-server");
  assert.deepEqual(calls, ["llama-server", "apply", "whisper-server"]);
  const read = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (file, ...args) =>
    file === patch ? "changed patch" : read(file, ...args),
  );
  reject = true;
  assert.throws(() => build("whisper-server"), /git exited with 1/);
  reject = false;
  build("whisper-server");
  assert.deepEqual(calls.slice(3), ["apply", "apply", "whisper-server"]);
});

test("Windows ARM builds use the portable Clang toolset and no x86 instructions", () => {
  const { windowsOptions, serverBuilds } = require("../scripts/native-build");
  const { programs } = require("../app/whisper");
  const flags = windowsOptions("arm64");
  assert.equal(flags[flags.indexOf("-A") + 1], "ARM64");
  assert.equal(flags[flags.indexOf("-T") + 1], "ClangCL");
  assert(flags.includes("-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded"));
  for (const target of ["llama-server", "whisper-server"]) {
    const arm = serverBuilds(target, "win32", "arm64");
    assert.deepEqual(arm, {
      [target + ".exe"]: ["-DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+fp16"],
    });
    // The x64 package keeps it beside its own programs.
    assert.deepEqual(
      Object.keys(serverBuilds(target, "win32", "arm64", true)),
      [target + "-arm64.exe"],
    );
    const x64 = serverBuilds(target, "win32", "x64");
    assert.deepEqual(x64[target + ".exe"], ["-DGGML_AVX2=ON"]);
    if (target === "whisper-server") {
      assert.deepEqual(Object.keys(arm), programs("win32", "arm64"));
      assert.deepEqual(Object.keys(x64), programs("win32", "x64"));
      assert(x64["whisper-server-compat.exe"].includes("-DGGML_AVX=OFF"));
    } else assert.equal(Object.keys(x64).length, 1);
    assert.deepEqual(serverBuilds(target, "darwin", "arm64"), { [target]: [] });
  }
});

test("Linux gets a build for older processors and needs nothing but the C library", (t) => {
  const { checkLibraries, serverBuilds } = require("../scripts/native-build");
  const { programs } = require("../app/whisper");
  const builds = serverBuilds("whisper-server", "linux", "x64");
  assert.deepEqual(Object.keys(builds), programs("linux", "x64"));
  assert.deepEqual(builds["whisper-server"], ["-DGGML_AVX2=ON"]);
  assert(builds["whisper-server-compat"].includes("-DGGML_AVX=OFF"));
  const arm = serverBuilds("whisper-server", "linux", "arm64");
  assert.deepEqual(arm, { "whisper-server": [] });
  assert.deepEqual(Object.keys(arm), programs("linux", "arm64"));
  let needed = [];
  t.mock.method(childProcess, "spawnSync", () => ({
    stdout: needed.map((name) => `  NEEDED               ${name}\n`).join(""),
  }));
  const check = () => checkLibraries("whisper-server", "built");
  assert.throws(check, /needs an unknown library/);
  needed = ["libm.so.6", "libc.so.6", "ld-linux-x86-64.so.2"];
  check();
  for (const extra of ["libstdc++.so.6", "libgomp.so.1", "libggml.so.0"]) {
    needed = ["libc.so.6", extra];
    assert.throws(check, new RegExp("needs " + extra.replaceAll("+", "\\+")));
  }
});
