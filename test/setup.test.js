// Setup, the shortcut, downloads and the private model, without a desktop.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const { gzipSync } = require("node:zlib");
const { Hotkey, parse, labels, conflict } = require("../app/hotkey");
const { download, DownloadError } = require("../app/download");
const { extract } = require("../app/connector");
const { OnDevice, ModelServer, model, total } = require("../app/on-device");
const { trouble, unanswered } = require("../app/trouble");
const { setOption } = require("../app/options");

const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-setup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const tr = (text, values = {}) =>
  text.replace(/\{(\w+)\}/g, (_, name) => values[name]);

function keyboard(taken = []) {
  const held = new Map();
  return {
    held,
    register: (key, fn) =>
      !taken.includes(key) && !held.has(key) && !!held.set(key, fn),
    unregister: (key) => held.delete(key),
    isRegistered: (key) => held.has(key),
  };
}
const apple = (hotkeys) => async () => ({
  stdout: JSON.stringify({ AppleSymbolicHotKeys: hotkeys }),
});

test("a shortcut needs a key that ordinary typing doesn't use", () => {
  for (const value of ["Control+Space", "Alt+F5", "Shift+F5", "Alt+Shift+K"])
    assert.ok(parse(value, "darwin"), value);
  for (const value of [
    "Space",
    "Shift+A",
    "Control",
    "Control+Control+A",
    "Control+Escape",
    "Super+A",
    "rm -rf",
    null,
  ])
    assert.equal(parse(value, "darwin"), null, String(value));
  assert.equal(parse("Super+A", "win32"), null);
  assert.deepEqual(labels("Control+Alt+Space", "darwin"), ["⌃", "⌥", "Space"]);
  assert.deepEqual(labels("Control+Space", "win32"), ["Ctrl", "Space"]);
});

test("typing a capital F never opens Opensky, but Shift with a function key can", async () => {
  for (const platform of ["win32", "darwin", "linux"]) {
    assert.equal(parse("Shift+F", platform), null);
    assert.ok(parse("Control+Shift+F", platform));
    for (let i = 1; i <= 24; i++) assert.ok(parse("Shift+F" + i, platform));
    for (const key of ["F0", "F25", "FF", "A", "1", "Space"])
      assert.equal(parse("Shift+" + key, platform), null);
    const keys = keyboard();
    const hotkey = new Hotkey(keys, () => {}, { platform, run: apple({}) });
    assert.equal(await hotkey.start("Shift+F"), "Control+Space");
    hotkey.pause();
    assert.equal((await hotkey.change("Shift+F")).error, "unsuitable");
    assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  }
});

test("keys that macOS keeps for itself are never offered", async () => {
  const used = (id, mask) => ({
    [id]: { enabled: true, value: { parameters: [32, 49, mask] } },
  });
  const control = 1 << 18;
  assert.equal(
    await conflict("Control+Space", "darwin", apple(used(60, control))),
    "input",
  );
  assert.equal(await conflict("Control+Space", "darwin", apple({})), null);
  assert.equal(
    await conflict("Command+Space", "darwin", apple({})),
    "Spotlight",
  );
  const run = apple(used(60, control));
  const hotkey = new Hotkey(keyboard(), () => {}, { platform: "darwin", run });
  assert.equal(await hotkey.start(), "Alt+Space");
});

// The bar is usable while macOS is still listing its own shortcuts.
function startingShortcut() {
  const keys = keyboard();
  const pending = Promise.withResolvers();
  const hotkey = new Hotkey(keys, () => {}, {
    platform: "darwin",
    run: () => pending.promise,
  });
  const started = hotkey.start();
  hotkey.pause();
  const finish = (taken) => {
    const input = { enabled: true, value: { parameters: [32, 49, 1 << 18] } };
    pending.resolve(apple(taken ? { 60: input } : {})());
    return started;
  };
  return { keys, hotkey, finish };
}

test("a late startup check never replaces a newly saved shortcut", async () => {
  for (const taken of [false, true]) {
    const { keys, hotkey, finish } = startingShortcut();
    let saved;
    await hotkey.change("Control+K", (value) => (saved = value));
    assert.equal(saved, "Control+K");
    assert.equal(await finish(taken), saved);
    assert.equal(hotkey.current, saved);
    assert.deepEqual([...keys.held.keys()], [saved]);
  }
});

test("a failed shortcut save still allows startup to find a fallback", async () => {
  const { keys, hotkey, finish } = startingShortcut();
  const result = await hotkey.change("Control+K", () => {
    throw Error("Cannot write sample settings");
  });
  assert.equal(result.error, "unsaved");
  assert.equal(keys.held.size, 0);
  assert.equal(await finish(true), "Alt+Space");
  assert.deepEqual([...keys.held.keys()], ["Alt+Space"]);
});

test("a shortcut found during recording stays paused until Cancel", async () => {
  const { keys, hotkey, finish } = startingShortcut();
  assert.equal(await finish(false), "Control+Space");
  assert.equal(keys.held.size, 0);
  hotkey.resume();
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
});

test("a digit that needs Shift is never saved as a shortcut on a Mac", async () => {
  const keys = keyboard();
  const hotkey = new Hotkey(keys, () => {}, {
    platform: "darwin",
    run: apple({}),
    needsShift: (digit) => digit === "1",
  });
  await hotkey.start("Control+K");
  hotkey.pause();
  assert.equal((await hotkey.change("Control+1")).error, "unsuitable");
  assert.deepEqual([...keys.held.keys()], ["Control+K"]);
  assert.deepEqual(await hotkey.change("Control+2"), { value: "Control+2" });
});

test("changing the shortcut keeps the old one until the new one works", async () => {
  const keys = keyboard(["Control+K"]);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  assert.equal(await hotkey.start(), "Control+Space");
  hotkey.pause();
  assert.equal(keys.held.size, 0);
  assert.deepEqual(await hotkey.change("Control+K"), {
    error: "taken",
    owner: null,
  });
  assert.ok(keys.held.has("Control+Space"));
  assert.equal((await hotkey.change("Space")).error, "unsuitable");
  assert.deepEqual(await hotkey.change("Alt+J"), { value: "Alt+J" });
  assert.deepEqual([...keys.held.keys()], ["Alt+J"]);
  // A saved shortcut that another app took falls back, and says so.
  const other = new Hotkey(keyboard(["Alt+J"]), () => {}, {
    platform: "win32",
  });
  assert.equal(await other.start("Alt+J"), "Control+Space");
  assert.equal(other.lost, true);
});

test("a replacement shortcut must register and save before it takes over", async () => {
  const keys = keyboard(["Control+K"]);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  let saved = await hotkey.start("Control+Space");
  const writes = [];
  const save = (value) => {
    writes.push([value, ...keys.held.keys()]);
    if (value === "Alt+J") throw Error("Cannot write sample settings");
    saved = value;
  };
  hotkey.pause();
  assert.equal((await hotkey.change("Control+K", save)).error, "taken");
  assert.deepEqual(writes, []);
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  hotkey.pause();
  assert.equal((await hotkey.change("Alt+J", save)).error, "unsaved");
  assert.deepEqual(writes, [["Alt+J", "Control+Space", "Alt+J"]]);
  assert.equal(saved, "Control+Space");
  assert.equal(hotkey.current, saved);
  assert.deepEqual([...keys.held.keys()], [saved]);
  hotkey.pause();
  assert.deepEqual(await hotkey.change("Alt+K", save), { value: "Alt+K" });
  assert.equal(saved, "Alt+K");
  assert.deepEqual([...keys.held.keys()], [saved]);
});

test("a failed save keeps the same shortcut but never claims an unavailable one", async () => {
  const taken = [];
  const keys = keyboard(taken);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  const fail = () => {
    throw Error("Cannot write sample settings");
  };
  await hotkey.start("Control+Space");
  hotkey.pause();
  assert.equal((await hotkey.change("Control+Space", fail)).error, "unsaved");
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  hotkey.pause();
  taken.push("Control+Space");
  assert.equal((await hotkey.change("Alt+J", fail)).error, "unsaved");
  assert.equal(keys.held.size, 0);
  assert.equal(hotkey.current, null);
  assert.equal(hotkey.lost, true);
});

test("cancelling a recording forgets a registration another app took", async () => {
  const taken = [];
  const keys = keyboard(taken);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  await hotkey.start("Control+Space");
  hotkey.pause();
  taken.push("Control+Space");
  hotkey.resume();
  assert.equal(hotkey.current, null);
  assert.equal(keys.held.size, 0);
});

// Exercise the real Settings buttons and key listener with a fake keyboard.
async function shortcutPage(platform = "win32", save) {
  const keys = keyboard();
  const hotkey = new Hotkey(keys, () => {}, { platform, run: apple({}) });
  await hotkey.start("Control+Space");
  const actions = [];
  const buttons = {};
  const tips = [];
  const listeners = new Map();
  const node = {
    append() {},
    addEventListener() {},
    replaceChildren() {},
    focus() {},
    scrollTop: 0,
    getBoundingClientRect: () => ({ top: 0, bottom: 42 }),
    querySelector: () => node,
    classList: { toggle() {}, remove() {} },
  };
  const page = {
    window: {
      addEventListener: (name, fn) => listeners.set(name, fn),
      removeEventListener: (name) => listeners.delete(name),
    },
    prefs: { platform, shortcutKeys: labels(hotkey.current, platform) },
    panel: node,
    input: node,
    $: () => node,
    h: () => node,
    tip: (text) => {
      tips.push(text);
      return node;
    },
    caps: () => node,
    two: () => node,
    btn: (_, label, fn) => (buttons[label] = fn),
    round: (_, label, icon, fn) => (buttons[label] = fn),
    tr,
    refresh() {},
    closeSheet() {},
    stopListening() {},
    setPaged() {},
    fail: assert.fail,
    sky: {
      async invoke(channel, action, value) {
        if (channel === "settings") return new Promise(() => {});
        assert.equal(channel, "shortcut");
        actions.push(action);
        if (action === "record") return hotkey.pause();
        if (action === "cancel") return hotkey.resume();
        if (action === "change") return hotkey.change(value, save);
        assert.fail(action);
      },
    },
  };
  runInNewContext(
    fs.readFileSync(require.resolve("../app/settings"), "utf8"),
    page,
  );
  page.openSettings("shortcut");
  // On a US keyboard, unless keyCode says what the key types on another one.
  const press = (code, modifiers = { altKey: true }, keyCode) =>
    listeners.get("keydown")({
      code,
      keyCode: keyCode ?? code.replace(/^(?:Key|Digit)/, "").charCodeAt(0),
      ...modifiers,
      preventDefault() {},
      stopPropagation() {},
    });
  return { buttons, press, keys, actions, listeners, tips };
}
test("a rejected shortcut names keys on the same keyboard as the recorder", async () => {
  for (const platform of ["win32", "linux", "darwin"]) {
    const { buttons, press, keys, tips } = await shortcutPage(platform);
    await buttons.Change();
    const hint = tips.at(-1);
    await press("KeyA", { shiftKey: true });
    if (platform === "darwin") {
      assert.equal(
        tips.at(-1),
        "Hold Control, Option or Command and press another key with it.",
      );
    } else {
      assert.equal(hint, "Use Ctrl or Alt with another key.");
      assert.equal(tips.at(-1), hint);
    }
    if (platform === "win32") {
      await buttons["Try again"]();
      await press("KeyK", { metaKey: true });
      assert.equal(tips.at(-1), hint);
    }
    assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  }
});
test("a failed shortcut save offers the old keys without blaming the keyboard", async () => {
  const { buttons, press, keys, tips } = await shortcutPage("win32", () => {
    throw Error("Cannot write sample settings");
  });
  await buttons.Change();
  await press("KeyJ");
  assert.equal(tips.at(-1), "That didn’t work");
  buttons["Keep Ctrl Space"]();
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
});
test("leaving shortcut recording resumes the old keys without saving", async () => {
  for (const exit of ["Back", "Cancel", "Escape", "Close"]) {
    const { buttons, press, keys, actions, listeners } = await shortcutPage();
    await buttons.Change();
    assert.equal(keys.held.size, 0);
    if (exit === "Escape") await press(exit);
    else buttons[exit]();
    if (exit !== "Close") buttons.Close();
    assert.deepEqual([...keys.held.keys()], ["Control+Space"], exit);
    assert.deepEqual(actions, ["record", "cancel"], exit);
    assert(!listeners.has("keydown"));
  }
});
test("closing Settings while recording starts cannot leave the shortcut paused", async () => {
  const { buttons, keys, actions, listeners } = await shortcutPage();
  const opening = buttons.Change();
  buttons.Close();
  await opening;
  assert.deepEqual([...keys.held.keys()], ["Control+Space"]);
  assert.deepEqual(actions, ["record", "cancel"]);
  assert(!listeners.has("keydown"));
});
test("saving replacement keys ends shortcut recording without cancelling", async () => {
  const { buttons, press, keys, actions, listeners } = await shortcutPage();
  await buttons.Change();
  await press("KeyJ");
  buttons.Close();
  assert.deepEqual([...keys.held.keys()], ["Alt+J"]);
  assert.deepEqual(actions, ["record", "change"]);
  assert(!listeners.has("keydown"));
});

test("a new shortcut uses the letter on the key, not its place", async () => {
  for (const [code, keyCode, key] of [
    ["KeyQ", 81, "Q"],
    // The same places on a French, a German and a Dvorak keyboard.
    ["KeyQ", 65, "A"],
    ["KeyY", 90, "Z"],
    ["KeyY", 70, "F"],
    // M is beside L on a French one, and 0 is left of 1 on a Hungarian one.
    ["Semicolon", 77, "M"],
    ["Backquote", 48, "0"],
    // An input method can hide the key.
    ["KeyK", 229, "K"],
    ["Digit1", 229, "1"],
    ["Space", 229, "Space"],
    ["Space", 32, "Space"],
    ["F5", 116, "F5"],
    ["ArrowUp", 38, "Up"],
    ["Enter", 13, "Enter"],
    // It waits for another key if there’s no letter or digit on this one, or if
    // it’s on the number pad.
    ["KeyM", 188],
    ["Digit0", 192],
    ["Numpad1", 49],
  ]) {
    const { buttons, press, keys, actions } = await shortcutPage();
    await buttons.Change();
    await press(code, { altKey: true }, keyCode);
    const label = code + " " + keyCode;
    assert.deepEqual([...keys.held.keys()], key ? ["Alt+" + key] : [], label);
    assert.deepEqual(actions, key ? ["record", "change"] : ["record"], label);
  }
});

const body = Buffer.from("synthetic model ".repeat(64));
const item = {
  url: "https://example.com/model",
  size: body.length,
  digest: createHash("sha256").update(body).digest("hex"),
};
function reply(data, status = 200) {
  const response = new Response(data, { status });
  Object.defineProperty(response, "url", { value: item.url });
  return response;
}

test("a stopped download continues where it was and is checked before use", async (t) => {
  const file = path.join(folder(t), "model");
  await assert.rejects(
    download(item, file, {
      delay: async () => {},
      request: async () => reply(body.subarray(0, 100)),
    }),
    { kind: "stopped" },
  );
  assert.equal(fs.existsSync(file), false);
  let range;
  await download(item, file, {
    request: async (_, { headers }) => {
      range = headers.Range;
      return reply(body.subarray(100), 206);
    },
  });
  assert.equal(range, "bytes=100-");
  assert.deepEqual(fs.readFileSync(file), body);
});

for (const [scenario, kind] of [
  ["finishes short writes", null],
  ["resumes after a zero-byte write", "failed"],
  ["resumes after the disk fills", "space"],
  ["resumes after cancellation during a short write", "cancelled"],
])
  test("a download " + scenario, async (t) => {
    const file = path.join(folder(t), "model");
    const controller = new AbortController();
    const open = fs.promises.open;
    const limit = 97;
    let writes = 0;
    t.mock.method(fs.promises, "open", async (...args) => {
      const handle = await open(...args);
      const write = handle.write.bind(handle);
      handle.write = async (data, offset = 0) => {
        if (++writes === 2) {
          if (kind === "failed") return { bytesWritten: 0 };
          if (kind === "space")
            throw Object.assign(Error("disk full"), { code: "ENOSPC" });
        }
        const result = await write(data.subarray(offset, offset + limit));
        if (kind === "cancelled") controller.abort();
        return result;
      };
      return handle;
    });
    const progress = [];
    const running = download(item, file, {
      request: async () => reply(body),
      signal: controller.signal,
      progress: (done) => progress.push(done),
    });
    if (kind) {
      await assert.rejects(running, { kind });
      assert.ok(!progress.includes(body.length));
      assert.ok(!fs.existsSync(file));
      assert.deepEqual(
        fs.readFileSync(file + ".part"),
        body.subarray(0, limit),
      );
      t.mock.restoreAll();
      let range;
      await download(item, file, {
        request: async (_, { headers }) => {
          range = headers.Range;
          return reply(body.subarray(limit), 206);
        },
      });
      assert.equal(range, `bytes=${limit}-`);
    } else {
      await running;
      assert.equal(progress.at(-1), body.length);
    }
    assert.deepEqual(fs.readFileSync(file), body);
  });

test("a download carries on by itself after the connection drops", async (t) => {
  const file = path.join(folder(t), "model");
  const ranges = [],
    waits = [];
  // Every connection drops, and the server is away for a moment in between.
  const answers = [
    () => reply(body.subarray(0, 300)),
    () => reply("busy", 503),
    () => {
      throw Error("offline");
    },
    () => reply(body.subarray(300, 700), 206),
    () => reply(body.subarray(700), 206),
  ];
  await download(item, file, {
    delay: async (ms) => waits.push(ms),
    request: async (_, { headers }) => {
      ranges.push(headers.Range);
      return answers.shift()();
    },
  });
  assert.deepEqual(fs.readFileSync(file), body);
  assert.deepEqual(ranges, [
    undefined,
    "bytes=300-",
    "bytes=300-",
    "bytes=300-",
    "bytes=700-",
  ]);
  // Something new arrived, so it starts over with the short wait.
  assert.equal(waits[3], waits[0]);
  assert(waits[0] < waits[1] && waits[1] < waits[2]);
});

test("a download gives up when nothing more arrives, and at once when nothing ever did", async (t) => {
  for (const [first, kind, count] of [
    [100, "stopped", 5],
    [0, "stopped", 1],
  ]) {
    const file = path.join(folder(t), "model");
    let calls = 0;
    await assert.rejects(
      download(item, file, {
        delay: async () => {},
        request: async () => {
          if (++calls === 1 && first) return reply(body.subarray(0, first));
          throw Error("offline");
        },
      }),
      { kind },
    );
    assert.equal(calls, count);
    assert.equal(fs.statSync(file + ".part").size, first);
  }
  // A refusal isn't a dropped connection.
  let calls = 0;
  await assert.rejects(
    download(item, path.join(folder(t), "model"), {
      delay: async () => {},
      request: async () =>
        ++calls === 1 ? reply(body.subarray(0, 100)) : reply("gone", 404),
    }),
    { kind: "failed" },
  );
  assert.equal(calls, 2);
});

test("a connection that keeps bringing next to nothing doesn't go on forever", async (t) => {
  const file = path.join(folder(t), "model");
  let calls = 0;
  await assert.rejects(
    download({ ...item, size: 1e6 }, file, {
      delay: async () => {},
      request: async () => {
        calls++;
        return reply(Buffer.alloc(10), calls === 1 ? 200 : 206);
      },
    }),
    { kind: "stopped" },
  );
  assert.equal(calls, 5);
});

test("a download whose server can’t be verified says so at once", async (t) => {
  const file = path.join(folder(t), "model");
  let calls = 0;
  await assert.rejects(
    download(item, file, {
      delay: async () => {},
      request: async () => {
        if (++calls === 1) return reply(body.subarray(0, 100));
        const cause = { code: "SELF_SIGNED_CERT_IN_CHAIN" };
        throw Object.assign(TypeError("fetch failed"), { cause });
      },
    }),
    { kind: "certificate" },
  );
  assert.equal(calls, 2, "trying again can’t help");
  assert.equal(fs.statSync(file + ".part").size, 100);
});

test("cancelling while a download waits to carry on ends it", async (t) => {
  const controller = new AbortController();
  let calls = 0;
  const file = path.join(folder(t), "model");
  const running = download(item, file, {
    signal: controller.signal,
    request: async () => {
      calls++;
      setTimeout(() => controller.abort(), 20);
      return reply(body.subarray(0, 100));
    },
  });
  await assert.rejects(running, { kind: "cancelled" });
  assert.equal(calls, 1);
  assert.equal(fs.statSync(file + ".part").size, 100);
});

test("a changed download is thrown away, and cancelling keeps what arrived", async (t) => {
  const file = path.join(folder(t), "model");
  const changed = Buffer.from(body);
  changed[5] ^= 1;
  await assert.rejects(
    download(item, file, { request: async () => reply(changed) }),
    { kind: "changed" },
  );
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
  const controller = new AbortController();
  const slow = new ReadableStream({
    pull(stream) {
      stream.enqueue(body.subarray(0, 10));
      controller.abort();
    },
  });
  await assert.rejects(
    download(item, file, {
      signal: controller.signal,
      request: async () => reply(slow),
    }),
    { kind: "cancelled" },
  );
  assert.equal(fs.existsSync(file), false);
});

function tar(entries) {
  const blocks = entries.map(([name, data, type = "0"]) => {
    const header = Buffer.alloc(512);
    header.write(name);
    header.write(data.length.toString(8).padStart(11, "0"), 124);
    header.write(type, 156);
    return Buffer.concat([
      header,
      data,
      Buffer.alloc((512 - (data.length % 512)) % 512),
    ]);
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

test("only the expected program leaves the ChatGPT connector's package", async (t) => {
  const dir = folder(t);
  const archive = path.join(dir, "connector.tgz");
  const output = path.join(dir, "codex");
  const wanted = "package/vendor/bin/codex";
  fs.writeFileSync(
    archive,
    tar([
      ["../outside", Buffer.from("no")],
      [wanted, Buffer.from("link"), "2"],
      [wanted, Buffer.from("program")],
    ]),
  );
  await extract(archive, wanted, output);
  assert.equal(fs.readFileSync(output, "utf8"), "program");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["codex", "connector.tgz"]);
  assert.equal(fs.existsSync(path.join(dir, "../outside")), false);
  fs.writeFileSync(archive, tar([["package/other", Buffer.from("x")]]));
  await assert.rejects(extract(archive, wanted, output), { kind: "changed" });
  // A full disk is no trouble with the connection. Nothing half-written stays.
  fs.writeFileSync(archive, tar([[wanted, Buffer.from("program")]]));
  fs.rmSync(output, { force: true });
  t.mock.method(fs, "writeSync", () => {
    throw Object.assign(Error("no space left on device"), { code: "ENOSPC" });
  });
  await assert.rejects(extract(archive, wanted, output), { kind: "space" });
  assert.deepEqual(fs.readdirSync(path.dirname(output)), [
    path.basename(archive),
  ]);
});

for (const [scenario, kind] of [
  ["finishes short writes", null],
  ["can retry after a zero-byte write", "failed"],
  ["can retry after the disk fills", "space"],
])
  test("connector extraction " + scenario, async (t) => {
    const dir = folder(t);
    const archive = path.join(dir, "connector.tgz");
    const output = path.join(dir, "codex");
    const wanted = "package/vendor/bin/codex";
    const program = Buffer.from("synthetic connector");
    fs.writeFileSync(archive, tar([[wanted, program]]));
    const write = fs.writeSync;
    let writes = 0;
    t.mock.method(fs, "writeSync", (fd, data, offset = 0) => {
      if (++writes === 2) {
        if (kind === "failed") return 0;
        if (kind === "space")
          throw Object.assign(Error("disk full"), { code: "ENOSPC" });
      }
      return write(fd, data, offset, Math.min(3, data.length - offset));
    });
    if (kind) {
      await assert.rejects(extract(archive, wanted, output), { kind });
      assert.deepEqual(fs.readdirSync(dir), ["connector.tgz"]);
      t.mock.restoreAll();
    }
    await extract(archive, wanted, output);
    assert.deepEqual(fs.readFileSync(output), program);
  });

// Only the network is replaced. Exercise the installer on every package layout.
for (const [platform, arch, target, ext] of [
  ["win32", "x64", "x86_64-pc-windows-msvc", ".exe"],
  ["darwin", "arm64", "aarch64-apple-darwin", ""],
  ["linux", "x64", "x86_64-unknown-linux-musl", ""],
  ["linux", "arm64", "aarch64-unknown-linux-musl", ""],
])
  test(
    platform + "-" + arch + " connector installs and repairs the desktop host",
    async (t) => {
      const dir = folder(t);
      const cli = "codex" + ext,
        host = "codex-code-mode-host" + ext;
      const base = "package/vendor/" + target + "/bin/";
      const entries = [
        [base + host, Buffer.from("host")],
        [base + cli, Buffer.from("cli")],
        ["../other", Buffer.from("ignored")],
      ];
      let source = tar(entries),
        downloads = 0;
      const mod = {};
      const { compileFunction } = require("node:vm");
      const installer = compileFunction(
        fs.readFileSync(require.resolve("../app/connector"), "utf8"),
        ["module", "require", "process"],
      );
      installer(
        mod,
        (name) =>
          name === "./download"
            ? {
                DownloadError,
                async download(info, archive) {
                  downloads++;
                  assert.equal(info.algorithm, "sha512");
                  fs.mkdirSync(path.dirname(archive), { recursive: true });
                  fs.writeFileSync(archive, source);
                },
              }
            : require(name.replace(/^\.\//, "../app/")),
        { platform, arch },
      );
      const { useConnectorFolder, installConnector, connectorPath } =
        mod.exports;
      useConnectorFolder(dir);
      const output = await installConnector();
      const bin = path.dirname(output);
      const helper = path.join(bin, host);
      assert.deepEqual(fs.readdirSync(bin).sort(), [cli, host].sort());
      assert.equal(fs.readFileSync(helper, "utf8"), "host");
      assert.equal(connectorPath(), output);
      await installConnector();
      assert.equal(downloads, 1);
      fs.unlinkSync(helper);
      assert.ok(!connectorPath());
      fs.writeFileSync(output, "running");
      source = tar([[base + host, Buffer.alloc(0)], ...entries.slice(1)]);
      await assert.rejects(installConnector(), { kind: "changed" });
      assert.deepEqual(fs.readdirSync(bin), [cli]);
      source = tar(entries);
      await Promise.all([installConnector(), installConnector()]);
      assert.equal(downloads, 3);
      assert.equal(fs.readFileSync(output, "utf8"), "running");
      assert.equal(fs.readFileSync(helper, "utf8"), "host");
      assert.equal(connectorPath(), output);
    },
  );

test("the private model only starts when all of it is here", async (t) => {
  const dir = folder(t);
  let started = 0;
  const server = {
    available: () => true,
    start: async () => "http://127.0.0.1:" + ++started,
    close() {},
  };
  const device = new OnDevice({ folder: dir, server, memory: 8 * 2 ** 30 });
  assert.equal(device.state().state, "idle");
  assert.equal(device.state().memory, 8);
  await assert.rejects(device.start(), /isn’t here yet/);
  // Sparse files stand in for 1.9 GB of weights.
  for (const { name, size } of model.files) {
    const file = fs.openSync(path.join(dir, name), "w");
    fs.ftruncateSync(file, size);
    fs.closeSync(file);
  }
  assert.equal(device.state().state, "ready");
  assert.equal(device.state().done, total);
  await device.start();
  assert.equal(started, 1);
  device.close();
});

test("a stopped model download says so and keeps its place", async (t) => {
  const states = [];
  const device = new OnDevice({
    folder: folder(t),
    server: { available: () => true, close() {} },
    changed: ({ state, done }) => states.push([state, done]),
    delay: async () => {},
    request: async (url) => {
      assert.match(url, /^https:\/\/huggingface\.co\/Qwen\//);
      const response = new Response(Buffer.alloc(50));
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  });
  await device.download();
  assert.deepEqual(states.at(-1), ["stopped", 50]);
  device.close();
});

test("cancelling the local model waits for cleanup and resumes the same file", async (t) => {
  const ranges = [];
  const received = Promise.withResolvers();
  const device = new OnDevice({
    folder: folder(t),
    server: { available: () => true },
    delay: async () => {},
    request: async (_, { headers, signal }) => {
      ranges.push(headers.Range);
      if (ranges.length === 2) return reply(body.subarray(50, 80), 206);
      if (headers.Range) return reply("gone", 404);
      return {
        status: 200,
        body: (async function* () {
          yield body.subarray(0, 50);
          received.resolve();
          await new Promise((resolve) =>
            signal.addEventListener("abort", resolve),
          );
          signal.throwIfAborted();
        })(),
      };
    },
  });
  device.download();
  await received.promise;
  await device.cancel();
  assert.equal(device.state().state, "idle");
  assert.equal(device.state().done, 50);
  await device.download();
  assert.deepEqual(ranges, [undefined, "bytes=50-", "bytes=80-"]);
  assert.equal(device.state().done, 80);
});

test("a cancelled resume keeps its partial file if the server ignores the range", async (t) => {
  const file = path.join(folder(t), "model");
  const controller = new AbortController();
  const first = body.subarray(0, 100);
  fs.writeFileSync(file + ".part", first);
  await assert.rejects(
    download(item, file, {
      signal: controller.signal,
      request: async () => {
        controller.abort();
        return reply(body);
      },
    }),
    { kind: "cancelled" },
  );
  assert.deepEqual(fs.readFileSync(file + ".part"), first);
});

for (const interruption of ["cancel", "disconnect", "short body"]) {
  test(`a server restarting from zero keeps saved progress on ${interruption}`, async (t) => {
    const file = path.join(folder(t), "model");
    const partial = body.subarray(0, 100);
    fs.writeFileSync(file + ".part", partial);
    const controller = new AbortController();
    const ranges = [];
    let started = false;
    async function* restarted() {
      started = true;
      if (interruption === "cancel") controller.abort();
      if (interruption === "disconnect") throw Error("offline");
      yield body.subarray(0, 30);
    }
    await assert.rejects(
      download(item, file, {
        signal: controller.signal,
        request: async (_, { headers }) => {
          ranges.push(headers.Range);
          return { status: 200, body: restarted() };
        },
      }),
      { kind: interruption === "cancel" ? "cancelled" : "stopped" },
    );
    assert.ok(started);
    assert.deepEqual(fs.readFileSync(file + ".part"), partial);
    await download(item, file, {
      request: async (_, { headers }) => {
        ranges.push(headers.Range);
        return reply(body.subarray(100), 206);
      },
    });
    assert.deepEqual(ranges, ["bytes=100-", "bytes=100-"]);
    assert.deepEqual(fs.readFileSync(file), body);
  });
}

test("a full restart replaces the old prefix when the server ignores the range", async (t) => {
  const file = path.join(folder(t), "model");
  fs.writeFileSync(file + ".part", Buffer.alloc(100));
  await download(item, file, { request: async () => reply(body) });
  assert.deepEqual(fs.readFileSync(file), body);
});

test("an oversized response discards the partial model before a clean retry", async (t) => {
  for (const resumed of [false, true]) {
    const file = path.join(folder(t), "model");
    const part = file + ".part";
    if (resumed) fs.writeFileSync(part, body.subarray(0, 100));
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(body.subarray(resumed ? 100 : 0));
        controller.enqueue(Buffer.from("extra"));
        controller.close();
      },
    });
    await assert.rejects(
      download(item, file, {
        request: async () => reply(stream, resumed ? 206 : 200),
      }),
      { kind: "changed" },
    );
    assert.ok(!fs.existsSync(file));
    assert.ok(!fs.existsSync(part));
    let requests = 0;
    await download(item, file, {
      request: async (_, { headers }) => {
        requests++;
        assert.equal(headers.Range, undefined);
        return reply(body);
      },
    });
    assert.equal(requests, 1);
    assert.deepEqual(fs.readFileSync(file), body);
  }
});

test("cancelling verification preserves unverified bytes only as a part file", async (t) => {
  const file = path.join(folder(t), "model");
  const controller = new AbortController();
  fs.writeFileSync(file + ".part", body);
  const read = fs.createReadStream;
  t.mock.method(fs, "createReadStream", (...args) => {
    const stream = read(...args);
    stream.once("data", () => controller.abort());
    return stream;
  });
  await assert.rejects(
    download(item, file, {
      signal: controller.signal,
      request: assert.fail,
    }),
    { kind: "cancelled" },
  );
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.statSync(file + ".part").size, body.length);
  await download(item, file, { request: assert.fail });
  assert.deepEqual(fs.readFileSync(file), body);
});

test("cancelling during the final flush keeps the model ready to resume", async (t) => {
  const file = path.join(folder(t), "model");
  const part = file + ".part";
  fs.writeFileSync(part, body);
  const controller = new AbortController();
  const open = fs.promises.open;
  t.mock.method(fs.promises, "open", async (...args) => {
    const handle = await open(...args);
    const sync = handle.sync.bind(handle);
    handle.sync = () => {
      const pending = sync();
      controller.abort();
      return pending;
    };
    return handle;
  });
  await assert.rejects(
    download(item, file, { signal: controller.signal, request: assert.fail }),
    (error) => error instanceof DownloadError && error.kind === "cancelled",
  );
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(fs.readFileSync(part), body);
  t.mock.restoreAll();
  await download(item, file, { request: assert.fail });
  assert.equal(fs.existsSync(part), false);
  assert.deepEqual(fs.readFileSync(file), body);
});

test("the model server is private to Opensky and never goes online", () => {
  const args = new ModelServer("programs", "models").args(9, "/secret");
  const after = (name) => args[args.indexOf(name) + 1];
  assert.equal(after("--host"), "127.0.0.1");
  assert.equal(after("--api-prefix"), "/secret");
  assert.ok(args.includes("--offline"));
});

test("every problem names a way forward", () => {
  const ask = (message, connection = "chatgpt") =>
    trouble(message, { connection, platform: "darwin", tr });
  for (const [message, connection, id, act] of [
    ["Check your microphone", "openai", "microphone", "mic"],
    ["Allow Accessibility in Settings", "openai", "access", "setup:access"],
    ["Sign in with ChatGPT", "chatgpt", "signedOut", "setup:chatgpt"],
    [
      "This model needs a newer Codex CLI. Update Codex and try again.",
      "chatgpt",
      "outdated",
      "setup:chatgpt",
    ],
    ["usage limit reached", "chatgpt", "limit", "setup:ai"],
    ["Check your OpenAI API key.", "openai", "key", "setup:key"],
    // The page for keys only knows the services. This one goes with an address.
    ["Check your Custom gateway API key.", "custom", "key", "setup:server"],
    ["fetch failed", "openai", "offline", "retry"],
    // The service answered, or took the request and then didn't. Neither the
    // internet nor the key has to do with it.
    ["OpenAI returned 503.", "openai", "failed", "retry"],
    ["Custom gateway returned 500.", "custom", "failed", "retry"],
    ["{provider} timed out. Try again.", "deepseek", "failed", "retry"],
    ["{provider} timed out. Try again.", "custom", "server", "retry"],
    [
      "OpenAI Realtime is temporarily unavailable. Try again shortly.",
      "api",
      "failed",
      "retry",
    ],
    ["OpenAI Realtime refused the connection.", "api", "failed", "retry"],
    [
      "Gemini Live is temporarily unavailable. Try again shortly.",
      "gemini",
      "failed",
      "retry",
    ],
    ["Gemini Live refused the connection (500).", "gemini", "failed", "retry"],
    [
      "Gemini Live timed out. Start again to retry.",
      "routerlive",
      "failed",
      "retry",
    ],
    ["Codex timed out during turn/start", "chatgpt", "failed", "retry"],
    // Here, nothing got through.
    ["Gemini Live connection timed out.", "gemini", "offline", "retry"],
    [
      "OpenAI Realtime connection timed out. Try again.",
      "api",
      "offline",
      "retry",
    ],
    ["fetch failed", "custom", "server", "retry"],
    ["fetch failed", "here", "onDevice", "retry"],
    ["Local server timed out", "here", "onDevice", "retry"],
    ["Connection refused", "here", "onDevice", "retry"],
    ["Download timed out", "here", "missing", "setup:local"],
    ["The local model is still downloading.", "here", "missing", "setup:local"],
    // What the AI did wrong is for the AI. People get normal words.
    ["Invalid region", "here", "unusable", "retry"],
    ["Expected 1–8 actions", "chatgpt", "unusable", "retry"],
    ["Expected 1–20 workflow steps.", "chatgpt", "other", "retry"],
    // This can also be what somebody asked for.
    ["Unsupported app", "custom", "impossible", "retry"],
    ["The model sent an invalid response.", "openai", "unusable", "retry"],
    ["No answer from this model.", "openrouter", "unusable", "retry"],
    ["Invalid Gemini Live tool call.", "gemini", "unusable", "retry"],
    ["Duplicate tool request.", "openrouter", "unusable", "retry"],
    ["Duplicate tool request.", "chatgpt", "unusable", "retry"],
    ["Duplicate or missing tool ID.", "api", "unusable", "retry"],
    ["The completed call changed.", "api", "unusable", "retry"],
    // Only somebody who runs the server can do something about it.
    ["Duplicate tool request.", "custom", "sameId", "retry"],
    ["Missing screen image.", "chatgpt", "unseen", "retry"],
    ["No screen image from the desktop.", "here", "unseen", "retry"],
    ["Something else", "openai", "other", "retry"],
  ]) {
    const page = ask(message, connection);
    assert.equal(page.id, id, message);
    assert.equal(page.right.act, act, message);
    assert.ok(page.left.label && page.title && page.text);
    assert.doesNotMatch(page.title + page.text, /\{|undefined/);
  }
  // Linux has no page with a switch to open.
  const deaf = trouble("Check your microphone", { platform: "linux", tr });
  assert.deepEqual(deaf.right, { label: "Try again", act: "listen" });
  // After “no”, trying again asks the question again. It never just acts.
  assert.equal(unanswered("no", "send", tr).title, "Not sent");
  assert.equal(unanswered("timeout", "pay", tr).right.act, "carry");
});

test("a certificate that can’t be verified isn’t shown as a lost connection", () => {
  const { tables } = require("../app/i18n");
  const messages = Object.keys(tables.ko).filter((text) =>
    text.includes("server certificate"),
  );
  assert.equal(messages.length, 3);
  for (const original of messages)
    for (const connection of ["openai", "gemini", "openrouter", "custom"])
      for (const text of [original, tables.ko[original]]) {
        const message = text.replace("{provider}", "Example");
        const options = { connection, platform: "linux", tr, original };
        const page = trouble(message, options);
        assert.equal(page.text, message, connection);
        assert.equal(page.right.act, "retry");
      }
});

test("a problem with your own server is worded for it in every language", () => {
  const { tables, translate } = require("../app/i18n");
  for (const locale of ["en", ...Object.keys(tables)]) {
    const tr = (text, values) => translate(locale, text, values);
    const ask = (message) =>
      trouble(message, { connection: "custom", platform: "linux", tr });
    for (const message of [
      "Custom gateway rate limit reached. Try again shortly.",
      "Custom gateway needs more credits.",
    ]) {
      const { title, text } = ask(message);
      assert.equal(title, tr("Your server reached its limit"));
      assert.equal(
        text,
        tr(
          "Check your credit there, or try again soon. Quick commands still work.",
        ),
      );
    }
    assert.equal(
      ask("Custom gateway returned 503.").text,
      tr("{service} isn’t answering. Try again soon.", {
        service: tr("Your server"),
      }),
    );
    assert.equal(
      ask("Check your Custom gateway API key.").title,
      tr("{service} didn’t accept your key", { service: tr("Your server") }),
    );
  }
});

test("a window can only store the settings it is meant to change", () => {
  assert.equal(setOption({}, "reviewMode", "all").reviewMode, "all");
  assert.equal(setOption({ a: 1 }, "show", "dock").a, 1);
  for (const [name, value] of [
    ["reviewMode", "clicks"],
    ["onboarded", true],
    ["secret", "x"],
    ["__proto__", {}],
    ["voice", "yes"],
    ["preferences", "x".repeat(3001)],
    ["setupStep", "../x"],
  ])
    assert.throws(() => setOption({}, name, value), undefined, name);
});
