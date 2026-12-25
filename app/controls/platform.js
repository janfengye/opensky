const { Worker } = require("node:worker_threads");

function macAdapter(behindMarks = (read) => read()) {
  let worker;
  function close({ keepWarm } = {}) {
    const old = worker;
    // One that nobody asked anything yet holds nothing. Leave it for the
    // request that is about to start.
    if (!old || (keepWarm && !old.asked)) return;
    worker = null;
    old.postMessage({ method: "close" });
    const timeout = setTimeout(() => old.terminate(), 500);
    timeout.unref();
    old.once("exit", () => clearTimeout(timeout));
  }
  function start() {
    if (worker) return worker;
    const created = (worker = new Worker(require.resolve("./worker"), {
      env: {},
      stdout: true,
      stderr: true,
    }));
    const reset = () => {
      if (created === worker) worker = null;
    };
    created.on("error", reset).once("exit", reset);
    created.once("online", () => (created.running = true));
    return created;
  }
  // The first start after the Mac or Opensky did can take longer than an answer
  // may. Starting early reads nothing. Resolves to whether it runs now, and is
  // undefined if it did already.
  function warm(signal) {
    const current = start();
    if (current.running) return;
    return new Promise((resolve) => {
      const events = ["online", "error", "exit"];
      const done = () => {
        for (const name of events) current.off(name, done);
        signal?.removeEventListener("abort", done);
        resolve(!!current.running && current === worker && !signal?.aborted);
      };
      for (const name of events) current.once(name, done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }
  function invoke(method, { signal, check, ...target }) {
    if (signal.aborted || (!worker && !["snapshot", "focus"].includes(method)))
      return null;
    const current = start();
    current.asked = true;
    const aborted = new Int32Array(new SharedArrayBuffer(4));
    return new Promise((resolve) => {
      const finish = (value) => {
        current.off("message", finish).off("error", abort).off("exit", abort);
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      const abort = () => {
        Atomics.store(aborted, 0, 1);
        if (current === worker) close();
        finish(null);
      };
      signal.addEventListener("abort", abort, { once: true });
      current.once("message", finish).once("error", abort).once("exit", abort);
      current.postMessage({ method, target, aborted });
    });
  }
  async function hit(method, options) {
    try {
      return await behindMarks(() => {
        const ownWindows = require("electron")
          .BrowserWindow.getAllWindows()
          .filter((win) => win.isVisible())
          .map((win) => win.getBounds());
        for (const { x, y, width, height } of ownWindows)
          if (
            ![x, y, width, height].every(Number.isFinite) ||
            width <= 0 ||
            height <= 0
          )
            throw Error("Unknown window bounds");
        return invoke(method, { ...options, ownWindows });
      });
    } catch {
      // A partial list could leave an unsafe point in the old snapshot.
      close();
      return null;
    }
  }
  return {
    close,
    warm,
    snapshot: (options) => hit("snapshot", options),
    matches: (options) => hit("matches", options),
    press: (options) => hit("press", options),
    focus: (options) => invoke("focus", options),
  };
}

// Exactly one operation can access the active snapshot. A timeout invalidates
// subsequent targeting. Never replay input if the outcome is uncertain.
class Access {
  // `keys` is a second line for asking where keys go. Looking at the buttons
  // can take a while, and neither question may cancel the other.
  constructor(adapter, limit, keys, namedLimit) {
    this.namedLimit = namedLimit;
    this.adapter = adapter;
    this.limit = limit;
    this.keys = keys;
    this.focusVersion = 0;
  }
  close(options) {
    this.focusVersion++;
    this.pending?.abort();
    this.adapter?.close?.(options);
    this.keys?.close(options);
  }
  // The window and the control that would get a key now, and where they are.
  // Null when the system can't say. One question at a time, oldest first.
  focus() {
    if (!this.keys) return null;
    // A queued request has no AbortController until it starts. Closing this
    // turn must also invalidate reads still waiting behind another request.
    const version = this.focusVersion;
    return (this.asked = Promise.resolve(this.asked).then(() =>
      version === this.focusVersion ? this.keys.run("focus") : null,
    ));
  }
  // Only a cold reader needs time to start, on Windows and on a Mac. In that
  // case, return a promise so an input can wait without delaying ordinary
  // picture reads.
  warm(signal) {
    this.adapter?.warm?.(signal);
    return this.keys?.adapter.warm?.(signal);
  }
  async run(method, target = {}) {
    if (!this.adapter || (this.pending && method !== "snapshot")) return null;
    this.pending?.abort();
    const controller = (this.pending = new AbortController());
    const { signal } = controller;
    const walk = method === "snapshot" && target.named === true && !target.at;
    const timer = setTimeout(
      () => controller.abort(),
      (walk ? this.namedLimit : undefined) ??
        this.limit ??
        (method === "snapshot" ? 310 : 520),
    );
    try {
      const result = await this.adapter[method]({ ...target, signal });
      return signal.aborted ? null : result;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (this.pending === controller) this.pending = null;
    }
  }
}

function platformAccess(behindMarks) {
  switch (process.platform) {
    case "darwin":
      return new Access(
        macAdapter(behindMarks),
        undefined,
        new Access(macAdapter(), 600),
      );
    case "win32": {
      const { createAdapter, createKeys } = require("./windows");
      // These helpers all start the same program. If it keeps failing to
      // start, stop launching it regardless of which check asked for it.
      const startup = { failures: 0 };
      const reader = createKeys(undefined, undefined, startup);
      return new Access(
        createAdapter(undefined, {
          startup,
          reader,
          names: createKeys(undefined, 30_000, startup),
        }),
        2000,
        new Access(reader, 2000),
        // One initial compiler startup plus a complete read-only UIA walk.
        // Presses, point probes and keyboard checks keep the shorter limit.
        4800,
      );
    }
    case "linux":
      return new Access(
        require("./linux"),
        900,
        new Access(require("./linux"), 900),
      );
    default:
      return new Access(null);
  }
}
module.exports = { Access, platformAccess };
