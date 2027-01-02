const childProcess = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { existsSync } = require("node:fs");
const { createServer } = require("node:net");
const os = require("node:os");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { wave } = require("./speech");
const { keepInMemory } = require("./windows-memory");

// Both Mac builds have one exact file list. The download and package
// checks select the pinned weights for the target, not the build machine.
const usesSmall = (platform, arch) => platform === "darwin" && arch === "arm64";
function modelFor(platform, arch) {
  const small = usesSmall(platform, arch);
  const base = "ggml-base-q5_1.bin";
  return {
    upstream: small ? "ggml-small-q5_1.bin" : base,
    file: platform === "darwin" ? "ggml-model.bin" : base,
    sha256: small
      ? "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb"
      : "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
  };
}
function programs(platform, arch = process.arch) {
  const end = platform === "win32" ? ".exe" : "";
  return platform === "darwin" || arch === "arm64"
    ? ["whisper-server" + end]
    : ["whisper-server" + end, "whisper-server-compat" + end];
}
// What the x64 package calls the same program built for Windows on ARM.
const forArm = (program) => program.replace(/\.exe$/, "-arm64.exe");
const files = (platform, arch) => [
  ...programs(platform, arch),
  modelFor(platform, arch).file,
  "LICENSE",
];
// How Windows and Linux end a program that the processor can't run.
const illegalInstruction = [0xc000001d, "SIGILL"];
// The threads wait for each other many times a second. If another program has
// one of their processors, they all wait, so one processor stays free. On a PC
// with four, one busy program made “Scroll down” take 9 seconds, not 1.3.
const threads = () => Math.min(4, Math.max(1, os.availableParallelism() - 1));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// Runs a packaged server for as long as Opensky is open. It starts on first
// use, and a later request restarts it if it has stopped.
class PackagedServer {
  constructor(
    dir,
    {
      platform = process.platform,
      arch = process.arch,
      list = programs(platform, arch),
      spawn = childProcess.spawn,
      prioritize = os.setPriority,
      keep = keepInMemory,
      free = () => os.freemem() / os.totalmem(),
      request = fetch,
      timeout = 60000,
      // Windows on ARM is running the x64 app.
      translated = false,
    } = {},
  ) {
    Object.assign(this, { dir, platform, arch, spawn, prioritize, keep });
    Object.assign(this, { free, request, timeout });
    // It would run these programs too, but several times slower than its own.
    const own = forArm(list[0]);
    this.programs =
      translated && existsSync(join(dir, own)) ? [own, ...list] : list;
  }
  // The folder it runs in.
  folder() {
    return this.dir;
  }
  started() {}
  // Windows moves programs out to the disk then. A Mac counts what it could
  // free up as used, so this says nothing there.
  get crowded() {
    return this.platform === "win32" && this.free() < 0.15;
  }
  // Resolves to the address of a server that has already proved it works.
  start() {
    if (this.closed) return Promise.reject(Error("Opensky is closing."));
    if (this.url) return Promise.resolve(this.url);
    this.starting ??= this.launch().finally(() => (this.starting = null));
    return this.starting;
  }
  // Only Windows x64 speech ships this alternative. Do not switch on
  // cancellation, an ordinary exit, low memory or a slow response.
  nativeCrash(code) {
    return (
      this.platform === "win32" &&
      this.programs[0] === "whisper-server.exe" &&
      this.programs[1] === "whisper-server-compat.exe" &&
      [0xc0000005, 0xc000001d, 0xc0000409].includes(code >>> 0)
    );
  }
  async launch() {
    let failure,
      crashes = 0;
    for (let attempt = 0; attempt < 3 && !this.closed; attempt++) {
      try {
        return await this.open(this.programs[0]);
      } catch (error) {
        failure = error;
        // It already had a full minute. Don't keep someone waiting for three.
        if (error.name === "TimeoutError") break;
        // This computer can't run the faster build. Stay on the compatible one.
        if (
          (illegalInstruction.includes(error.code) ||
            (this.nativeCrash(error.code) && ++crashes === 2)) &&
          this.programs.length > 1
        )
          this.programs = this.programs.slice(1);
      }
    }
    throw failure ?? Error("Opensky is closing.");
  }
  async open(program) {
    const port = await freePort();
    if (this.closed) throw Error("Opensky is closing.");
    // Web pages can send requests to a local port, so the path is a secret.
    const path = "/" + randomBytes(16).toString("hex");
    const url = "http://127.0.0.1:" + port + path;
    const child = this.spawn(join(this.dir, program), this.args(port, path), {
      cwd: this.folder(),
      windowsHide: true,
      // The server exits when this pipe closes, even if Opensky crashes.
      stdio: ["pipe", "ignore", "ignore"],
    });
    this.child = child;
    const launch = Symbol();
    this.lastLaunch = launch;
    let ready = false;
    this.started(child);
    const controller = new AbortController();
    const exited = new Promise((_, reject) => {
      const end = (error) => {
        if (this.child === child) this.child = this.url = null;
        reject(error);
        controller.abort();
      };
      child.once("error", end);
      child.once("exit", (status, ended) => {
        const code = status ?? ended;
        // A failed request may have cleared child already. Only this
        // launch can change the next one. Never resubmit the lost clip.
        if (
          ready &&
          !this.closed &&
          this.lastLaunch === launch &&
          this.nativeCrash(code)
        )
          this.programs = this.programs.slice(1);
        end(
          Object.assign(Error(program + " exited with " + code + "."), {
            code,
          }),
        );
      });
    });
    exited.catch(() => {});
    child.stdin?.on("error", () => {});
    try {
      await Promise.race([exited, this.check(url, controller.signal)]);
    } catch (error) {
      // A crash can break the connection before its exit code arrives. Wait a
      // moment for the code, since it decides which build to try next.
      let cause = error;
      if (this.child === child && error.name !== "TimeoutError")
        await Promise.race([
          exited.catch((exit) => (cause = exit)),
          delay(500, undefined, { signal: controller.signal }).catch(() => {}),
        ]);
      controller.abort();
      child.kill("SIGKILL");
      if (this.child === child) this.child = null;
      throw cause;
    }
    if (this.child !== child) throw Error("The server stopped.");
    ready = true;
    return (this.url = url);
  }
  async check(url, stopped) {
    const signal = AbortSignal.any([
      stopped,
      AbortSignal.timeout(this.timeout),
    ]);
    const options = { redirect: "error", signal };
    for (;;) {
      const res = await this.request(url + "/health", options).catch(() => {});
      signal.throwIfAborted();
      if (res?.ok && (await res.json().catch(() => {}))?.status === "ok") break;
      await delay(50, undefined, { signal }).catch(() =>
        signal.throwIfAborted(),
      );
    }
    signal.throwIfAborted();
    await this.warm(url, options);
  }
  // It runs, but doesn't answer any more or only with errors, such as after a
  // problem with the graphics chip. That doesn't pass by itself, so the next
  // request starts a new one. A program that hangs can ignore a polite request.
  restart(url) {
    if (!url || url !== this.url) return;
    const { child } = this;
    this.child = this.url = null;
    child.kill("SIGKILL");
  }
  close() {
    this.closed = true;
    this.url = null;
    this.child?.stdin?.end();
    this.child?.kill("SIGKILL");
    this.child = null;
  }
}

class WhisperServer extends PackagedServer {
  get smallModel() {
    return usesSmall(this.platform, this.arch);
  }
  available() {
    return files(this.platform, this.arch).every((name) =>
      existsSync(join(this.dir, name)),
    );
  }
  args(port, path) {
    // Use a relative model path. The server can't open one that contains
    // characters outside the Windows code page, like some account names.
    return [
      ["--host", "127.0.0.1", "--port", String(port)],
      ["--threads", String(threads())],
      [
        "--request-path",
        path,
        "--model",
        modelFor(this.platform, this.arch).file,
      ],
    ].flat();
  }
  // It only works while someone waits for their words. Windows would make it
  // take turns with programs that keep every processor busy.
  started(child) {
    if (this.platform !== "win32") return;
    try {
      this.prioritize(child.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
    } catch {
      // It’s only slower.
    }
  }
  async warm(url, options) {
    // Transcribe silence once. This loads the graphics code on a Mac and finds
    // an unsupported processor on Windows before anyone speaks.
    const form = new FormData();
    const silence = wave(Buffer.alloc(32000), 16000).split(",")[1];
    form.append(
      "file",
      new Blob([Buffer.from(silence, "base64")], { type: "audio/wav" }),
      "silence.wav",
    );
    form.append("response_format", "json");
    const started = performance.now();
    try {
      const res = await this.request(url + "/inference", {
        ...options,
        method: "POST",
        body: form,
      });
      if (!res.ok) throw Error("Whisper returned " + res.status + ".");
      await res.arrayBuffer();
    } finally {
      // Reading the body can report AbortError instead of the timeout.
      // Don't retry for another minute or keep a late reply.
      options.signal.throwIfAborted();
    }
    this.inferenceMs = performance.now() - started;
    if (this.platform !== "win32") return;
    // Now it has everything in memory that it needs for your words.
    try {
      this.keep(this.child.pid);
    } catch {
      // It’s only slower when memory is full.
    }
  }
}
module.exports = {
  PackagedServer,
  WhisperServer,
  files,
  programs,
  forArm,
  model: modelFor(process.platform, process.arch).file,
  modelFor,
};
