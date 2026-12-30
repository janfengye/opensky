// Builds a small server from pinned source for the installer. Git verifies
// the commit, and nothing is tuned for the machine that builds it.
const childProcess = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { availableParallelism, tmpdir } = require("node:os");
const { join } = require("node:path");

const { forArm } = require("../app/whisper");

const project = join(__dirname, "..");
const recipe = join(project, "packaging", "servers");
const { platform } = process;
// The Windows app is x64. It also carries programs for Windows on ARM, which
// `npm run servers:arm64` builds on the same x64 machine.
const ported = platform === "win32" && process.argv.includes("--arm64");
const arch = ported ? "arm64" : process.arch;
// These match electron-builder's ${os} and ${arch}.
const os = { darwin: "mac", win32: "win", linux: "linux" }[platform];
const digest = (data) => createHash("sha256").update(data).digest("hex");
function run(program, args, cwd) {
  const { status, signal, error } = childProcess.spawnSync(program, args, {
    cwd,
    stdio: "inherit",
  });
  if (error?.code === "ENOENT")
    throw Error(
      `${program} is required to build Opensky's servers. Install Git, CMake and a C++ toolchain (Xcode Command Line Tools, Visual Studio Build Tools or g++).`,
    );
  if (error) throw error;
  if (signal) throw Error(`${program} stopped by ${signal}.`);
  if (status !== 0) throw Error(`${program} exited with ${status}.`);
}
const shared = [
  "-DCMAKE_BUILD_TYPE=Release",
  "-DBUILD_SHARED_LIBS=OFF",
  // Never tune for the build machine. The app runs on other people's.
  "-DGGML_NATIVE=OFF",
  "-DGGML_OPENMP=OFF",
  "-DGGML_CCACHE=OFF",
];
const mac = [
  "-DCMAKE_OSX_ARCHITECTURES=" + (arch === "x64" ? "x86_64" : arch),
  "-DCMAKE_OSX_DEPLOYMENT_TARGET=13.0",
  "-DGGML_METAL=ON",
  "-DGGML_METAL_EMBED_LIBRARY=ON",
];
// The C++ library of the build machine can be newer than anyone else's.
const linux = ["-DCMAKE_EXE_LINKER_FLAGS=-static-libstdc++ -static-libgcc"];
// A clean Windows install has no Visual C++ runtime, so link it in.
function windowsOptions(cpu) {
  // With GGML_NATIVE off, ggml's ARM backend requires Clang. Do not enable
  // host-specific instructions just to let MSVC build it.
  if (cpu !== "x64" && cpu !== "arm64") throw Error("Unsupported Windows CPU.");
  return [
    "-A",
    cpu === "arm64" ? "ARM64" : "x64",
    ...(cpu === "arm64" ? ["-T", "ClangCL"] : []),
    "-DCMAKE_POLICY_DEFAULT_CMP0091=NEW",
    "-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded",
  ];
}

function serverBuilds(target, system = platform, cpu = arch, beside = ported) {
  if (system === "darwin" || (system === "linux" && cpu !== "x64"))
    return { [target]: [] };
  const end = system === "win32" ? ".exe" : "";
  const file = beside ? forArm(target + end) : target + end;
  // Without these the private model needs about 60% longer. An older processor
  // that lacks them moves on to the x64 programs.
  if (cpu === "arm64")
    return { [file]: ["-DGGML_CPU_ARM_ARCH=armv8.2-a+dotprod+fp16"] };
  const builds = { [file]: ["-DGGML_AVX2=ON"] };
  if (target === "whisper-server") {
    // Older x64 PCs can fall back after an unsupported instruction.
    builds["whisper-server-compat" + end] = [
      "-DGGML_AVX=OFF",
      "-DGGML_AVX2=OFF",
      "-DGGML_BMI2=OFF",
      "-DGGML_FMA=OFF",
      "-DGGML_F16C=OFF",
    ];
  }
  return builds;
}

// Every Linux desktop has the C library. Nothing else is certain.
function checkLibraries(file, built) {
  const { stdout, error } = childProcess.spawnSync("objdump", ["-p", built], {
    encoding: "utf8",
  });
  if (error) throw error;
  const needed = [...stdout.matchAll(/^\s*NEEDED\s+(\S+)/gm)].map((m) => m[1]);
  const other = needed.find(
    (name) => !/^(?:lib(?:c|m|pthread|dl|rt)|ld-linux[\w-]*)\.so\./.test(name),
  );
  if (!needed.length || other)
    throw Error(file + " needs " + (other || "an unknown library") + ".");
}

// builds: what to call each program and the flags it needs.
function compile({ name, source, target, flags, builds, output }) {
  const options = [
    ...shared,
    ...(platform === "win32"
      ? windowsOptions(arch)
      : platform === "darwin"
        ? mac
        : linux),
    "-DOPENSKY_TARGET=" + target,
    "-DCMAKE_PROJECT_INCLUDE=" + join(recipe, "parent.cmake"),
    ...flags,
  ];
  // Reuse the first encoder window for Automatic's language probabilities,
  // and take the probability of silence from the clip itself, not from the
  // request before. Keep the patch tied to the pinned Whisper build,
  // including its cache key.
  const patch =
    target === "whisper-server" && join(recipe, "whisper-first-window.patch");
  const stamp = join(output, ported ? ".build-arm64" : ".build");
  const id = digest(
    JSON.stringify([source, options.slice(0, -1 - flags.length), flags]) +
      JSON.stringify(builds) +
      fs.readFileSync(join(recipe, "parent.cpp")) +
      fs.readFileSync(join(recipe, "parent.cmake")) +
      (patch ? fs.readFileSync(patch, "utf8") : ""),
  );
  if (
    [...Object.keys(builds), "LICENSE"].every((file) =>
      fs.existsSync(join(output, file)),
    ) &&
    fs.existsSync(stamp) &&
    fs.readFileSync(stamp, "utf8") === id
  )
    return console.log(name + " is up to date in " + output);
  const work = fs.mkdtempSync(join(tmpdir(), "opensky-build-"));
  try {
    const checkout = join(work, "source");
    fs.mkdirSync(checkout);
    run("git", ["init", "-q"], checkout);
    run(
      "git",
      ["fetch", "-q", "--depth", "1", source.url, source.commit],
      checkout,
    );
    run("git", ["checkout", "-q", "FETCH_HEAD"], checkout);
    if (patch) run("git", ["apply", "--index", patch], checkout);
    for (const [file, extra] of Object.entries(builds)) {
      const dir = join(work, file);
      run("cmake", ["-S", checkout, "-B", dir, ...options, ...extra]);
      run("cmake", [
        ...["--build", dir, "--config", "Release"],
        // Without a number, Make starts every compiler at once and can fill the
        // memory of a small computer.
        ...["--target", target, "--parallel", String(availableParallelism())],
      ]);
      const exe = target + (platform === "win32" ? ".exe" : "");
      const built = [
        join(dir, "bin", "Release", exe),
        join(dir, "bin", exe),
      ].find(fs.existsSync);
      if (!built) throw Error("CMake did not produce " + exe + ".");
      if (platform === "win32") {
        const runtime = fs
          .readFileSync(built)
          .toString("latin1")
          .match(/\b(?:msvcp|vcruntime|vcomp|libomp)\d+[\w.]*\.dll/i);
        if (runtime)
          throw Error(
            file + " needs " + runtime[0] + ", missing on clean PCs.",
          );
      } else {
        run("strip", ["-x", built]);
        if (platform === "linux") checkLibraries(file, built);
      }
      fs.copyFileSync(built, join(output, file));
    }
    fs.copyFileSync(join(checkout, "LICENSE"), join(output, "LICENSE"));
    fs.writeFileSync(stamp, id);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  console.log(name + " built in " + output);
}
function folder(name) {
  const cpu = ported ? "x64" : arch;
  const output = join(project, "vendor", name, os + "-" + cpu);
  fs.mkdirSync(output, { recursive: true });
  return output;
}
module.exports = {
  compile,
  folder,
  digest,
  checkLibraries,
  os,
  platform,
  ported,
  windowsOptions,
  serverBuilds,
};
