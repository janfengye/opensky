const { spawn } = require("node:child_process");
const { win32: path } = require("node:path");
const { cleanName, focusData } = require("./map");

const roles = new Set([
  "button",
  "link",
  "tab",
  "checkbox",
  "radio",
  "menuitem",
  "switch",
  "listitem",
]);
const token = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function item(value) {
  if (!value) return null;
  const { id, name, role, x, y, width, height, state } = value;
  if (
    !token(id) ||
    !roles.has(role) ||
    (state != null && typeof state !== "boolean") ||
    !cleanName(name) ||
    ![x, y, width, height].every(
      (n) => Number.isFinite(n) && Math.abs(n) <= 1_000_000,
    ) ||
    width < 1 ||
    height < 1
  )
    return null;
  return {
    id,
    name,
    role,
    x,
    y,
    width,
    height,
    ...(state != null && { state }),
  };
}

function snapshotData(value, named) {
  if (
    !token(value?.window) ||
    !Array.isArray(value.controls) ||
    value.controls.length > (named ? 512 : 96) ||
    (value.truncated !== undefined && typeof value.truncated !== "boolean")
  )
    return null;
  const controls = value.controls.map(item).filter(Boolean);
  if (new Set(controls.map((c) => c.id)).size !== controls.length) return null;
  return {
    window: value.window,
    controls,
    ...(value.truncated && { truncated: true }),
  };
}

function sameTarget(reply, window, expected) {
  if (
    reply?.window !== window ||
    !Array.isArray(reply.controls) ||
    reply.controls.length !== 1
  )
    return false;
  const current = item(reply.controls[0]);
  return (
    current &&
    current.state === expected.state &&
    Object.keys(expected).every((key) => current[key] === expected[key])
  );
}

// It's a small program of its own, because one app that doesn't answer can block
// Windows UI Automation for good. An installed copy has it signed beside the
// archive that this file is in. From source, npm start builds it into vendor.
const helperFile = "opensky-controls.exe";
function helperPath(arch = process.arch, folder = __dirname) {
  const root = path.join(folder, "../..");
  return path.basename(root) === "app.asar"
    ? path.join(root, "../controls", helperFile)
    : path.join(root, "vendor/controls", "win-" + arch, helperFile);
}
function openHelper(start) {
  const { SystemRoot = "C:\\Windows" } = process.env;
  return start(helperPath(), [], {
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
    cwd: path.join(SystemRoot, "System32"),
    // It needs nothing else. Keep provider keys and other programs' paths out.
    env: { SystemRoot, WINDIR: SystemRoot },
  });
}

const maxStartupFailures = 3;
// How long an app gets to answer a press, in milliseconds.
const patience = 400;

function createAdapter(
  start = process.platform === "win32" && spawn,
  { timeout = 1850, reader, names, startup = { failures: 0 } } = {},
) {
  function run(method, options) {
    const { window, control, signal, check } = options ?? {};
    const reading = method === "snapshot",
      press = method === "press";
    const failure = reading ? null : false;
    if (!start || signal?.aborted || startup.failures >= maxStartupFailures)
      return Promise.resolve(failure);
    const request = { self: process.pid };
    if (reading && options?.named === true) {
      // Keep long local walks off the keyboard helper. A separate display
      // still requires its own point-bound one-shot lookup.
      if (names && !options.at) return names.snapshot(signal);
      request.named = true;
    }
    if (options?.at) {
      const { x, y } = options.at;
      if (
        ![x, y].every(
          (v) => Number.isSafeInteger(v) && Math.abs(v) <= 1_000_000,
        )
      )
        return Promise.resolve(failure);
      request.at = { x, y };
    }
    let expected;
    if (!reading) {
      expected = item(control);
      if (!token(window) || !expected || (press && expected.role !== "button"))
        return Promise.resolve(false);
      request.window = window;
      request.x = Math.floor(expected.x + expected.width / 2);
      request.y = Math.floor(expected.y + expected.height / 2);
      if (!press && !request.at) {
        const probe = reader?.probe(request, signal);
        if (probe)
          return probe.then(
            (reply) =>
              !signal?.aborted && !!sameTarget(reply, window, expected),
          );
      }
      request.press = press;
    }

    return new Promise((resolve) => {
      let child,
        buffer = "",
        checking = false,
        confirmed = false,
        handed,
        result,
        done = false;
      const finish = (value, failed = false) => {
        if (done) return;
        done = true;
        // The same failure can close both pipes and the process. Count it
        // once. Cancelling a request or reaching its deadline doesn't count.
        if (failed && !ready && !signal?.aborted) startup.failures++;
        clearTimeout(timer);
        clearTimeout(ready);
        clearTimeout(handed);
        signal?.removeEventListener("abort", cancel);
        if (child?.exitCode === null) {
          // The app may still be about to take the press. Don't pull it back.
          if (value === "sent") setTimeout(() => child.kill(), 5000).unref?.();
          else child.kill();
        }
        resolve(value);
      };
      const cancel = () => finish(failure);
      const broken = () => finish(failure, true);
      // Starting takes a moment, and longer on a slow computer. If it wasn't
      // ready in time, that doesn't mean the control changed, so
      // the caller is told: "late" for a check, "unsent" for a press. That's
      // only said while nothing can have been pressed. Once it's ready, an app
      // that keeps it waiting is a different matter and counts as a no.
      const unknown = reading ? null : press ? "unsent" : "late";
      let ready, stuck;
      const late = (error) => {
        if (error?.code === "EACCES" || error?.code === "EPERM")
          return broken();
        if (handed) return finish("sent");
        finish(confirmed || checking || stuck ? failure : unknown, !!error);
      };
      const deadline = performance.now() + timeout;
      const timer = setTimeout(late, timeout);
      try {
        child = openHelper(start);
        signal?.addEventListener("abort", cancel, { once: true });
        child.once("error", late);
        child.stdin.once("error", broken);
        child.stdout.once("error", broken);
        child.once("close", (code) => {
          if (code !== 0 || result === undefined || buffer) return broken();
          finish(signal?.aborted ? failure : result);
        });
        child.stdout.setEncoding("utf8").on("data", async (chunk) => {
          if (done) return;
          buffer += chunk;
          if (
            checking ||
            buffer.length > (request.named ? 512 : 96) * 1024 ||
            result !== undefined
          )
            return cancel();
          if (!ready && /^"ready"\r?\n/.test(buffer)) {
            startup.failures = 0;
            buffer = buffer.replace(/^"ready"\r?\n/, "");
            ready = setTimeout(() => (stuck = true), 600);
          }
          // The app has the press now. It only answers once its own code is done,
          // which can be after the dialog that the button opened has closed.
          if (confirmed && !handed && /^"pressing"\r?\n/.test(buffer)) {
            buffer = buffer.replace(/^"pressing"\r?\n/, "");
            handed = setTimeout(() => finish("sent"), patience);
          }
          if (!buffer.includes("\n")) return;
          try {
            const reply = JSON.parse(buffer);
            buffer = "";
            if (reading) return (result = snapshotData(reply, request.named));
            if (confirmed) return (result = reply === true);
            if (signal?.aborted || reply?.window !== window) return cancel();
            // Nothing was pressed, so the caller can look for it again.
            if (!sameTarget(reply, window, expected))
              return press ? finish("changed") : cancel();
            if (!press) return (result = true);
            if (
              reply.pointerOnly !== undefined &&
              typeof reply.pointerOnly !== "boolean"
            )
              return cancel();

            // A user may take over while the helper or a provider starts.
            if (check) {
              checking = true;
              if ((await check()) === false) return cancel();
              checking = false;
            }
            if (done || signal?.aborted) return cancel();
            if (reply.pointerOnly) return finish("pointer");
            // Too little time left to hear how the press went. Nothing was
            // pressed yet, so say that instead.
            if (performance.now() >= deadline - 400) return finish(unknown);
            confirmed = true;
            child.stdin.end("invoke\n");
          } catch {
            cancel();
          }
        });
        const line = JSON.stringify(request) + "\n";
        if (press) child.stdin.write(line);
        else child.stdin.end(line);
      } catch {
        broken();
      }
    });
  }
  return {
    close: () => names?.dispose(),
    snapshot: (options) => run("snapshot", options),
    matches: (options) => run("matches", options),
    press: (options) => run("press", options),
  };
}

function windowsFocus(value) {
  const focus = focusData(value, token);
  if (!focus?.frame || !value.outer || !value.visible) return focus;
  // Discard only a border Windows can account for on this exact window.
  // Never trim a field, guess an allowance or clip to the chosen display.
  const { frame, field } = focus;
  if (!Object.keys(frame).every((key) => frame[key] === value.outer[key]))
    return focus;
  const visible = focusData(
    { window: focus.window, frame: value.visible },
    token,
  ).frame;
  const inside = (a, b) =>
    a.x >= b.x &&
    a.y >= b.y &&
    a.x + a.width <= b.x + b.width &&
    a.y + a.height <= b.y + b.height;
  if (
    visible &&
    inside(visible, frame) &&
    (!value.field || (field && inside(field, visible)))
  )
    focus.frame = visible;
  return focus;
}

// One helper that stays ready between requests, because starting it takes a
// moment. It only looks when asked, and leaves after a while without work.
function createKeys(
  start = process.platform === "win32" && spawn,
  idle = 600_000,
  startup = { failures: 0 },
) {
  let helper,
    count = 0;
  function close(old = helper) {
    if (!old) return;
    if (helper === old) helper = undefined;
    clearTimeout(old.idle);
    for (const resolve of old.waiting.values()) resolve(null);
    old.waiting.clear();
    if (old.child.exitCode === null) old.child.kill();
  }
  function open() {
    if (helper) return helper;
    const current = (helper = {
      child: openHelper(start),
      waiting: new Map(),
      buffer: "",
    });
    const gone = () => {
      if (helper === current && !current.ready) startup.failures++;
      close(current);
    };
    current.gone = gone;
    const { child } = current;
    child.once("error", gone).once("close", gone);
    child.stdin.once("error", gone);
    child.stdout.once("error", gone);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (helper !== current) return;
      current.buffer += chunk;
      const lines = current.buffer.split("\n");
      current.buffer = lines.pop();
      const limit = current.named ? 512 * 1024 : 4096;
      if (
        current.buffer.length > limit ||
        lines.some((line) => line.length > limit)
      )
        return gone();
      for (const line of lines)
        try {
          const reply = JSON.parse(line);
          if (!current.ready && current.waiting.has(reply.id)) {
            current.ready = true;
            startup.failures = 0;
          }
          current.waiting.get(reply.id)?.(reply);
        } catch {
          return gone();
        }
    });
    child.unref?.();
    return current;
  }
  function ask(request, signal) {
    if (
      !start ||
      signal?.aborted ||
      (!helper && startup.failures >= maxStartupFailures)
    )
      return Promise.resolve(null);
    return new Promise((resolve) => {
      let current;
      try {
        current = open();
      } catch {
        startup.failures++;
        helper = undefined;
        return resolve(null);
      }
      current.named = request.named === true;
      const id = ++count;
      // A helper that never answers is stuck, so it goes. The first answer can
      // take several seconds on a slow computer.
      const stuck = setTimeout(
        () => current.gone(),
        current.ready ? 5000 : 30_000,
      );
      stuck.unref();
      // A partially read map is never usable. Stop the slow walk as soon
      // as its owner cancels so it cannot delay a subsequent request.
      const abort = () => (request.named ? close(current) : resolve(null));
      current.waiting.set(id, (value) => {
        clearTimeout(stuck);
        current.waiting.delete(id);
        signal?.removeEventListener("abort", abort);
        resolve(value);
      });
      signal?.addEventListener("abort", abort, { once: true });
      clearTimeout(current.idle);
      current.idle = setTimeout(() => close(current), idle);
      current.idle.unref();
      current.child.stdin.write(
        JSON.stringify({ ...request, follow: true, id }) + "\n",
      );
    });
  }
  // Warming up never reads a window. A command that needs the display can
  // wait for this handshake, then ask about focus as it is at that moment.
  function warm(signal) {
    if (helper?.ready) return;
    const deadline =
      signal && AbortSignal.any([signal, AbortSignal.timeout(4800)]);
    return ask({}, deadline).then(Boolean);
  }
  return {
    // Until it's ready, the answer is unknown. Waiting would only hold up the
    // request, and by then the picture is too old for the answer.
    async focus({ signal } = {}) {
      if (helper?.ready) {
        const reply = await ask({ self: process.pid }, signal);
        return windowsFocus(reply?.focus);
      }
      if (!helper && !signal?.aborted) warm();
      return null;
    },
    async snapshot(signal) {
      const reply = await ask({ self: process.pid, named: true }, signal);
      return signal?.aborted ? null : snapshotData(reply?.view, true);
    },
    // Only use an already running helper. A failed probe is final.
    probe(request, signal) {
      if (helper?.ready)
        return ask(request, signal).then((reply) => reply?.view);
    },
    warm,
    // Keep the read-only process between normal requests. Stop and quit
    // also release a helper that is still starting.
    close: ({ keepWarm } = {}) => {
      if (!keepWarm) close();
    },
    dispose: () => close(),
  };
}

module.exports = {
  createAdapter,
  createKeys,
  helperFile,
  helperPath,
  ...createAdapter(),
};
