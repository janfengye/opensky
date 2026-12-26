const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const { saveFile } = require("../app/save-file");
const { workflow } = require("../app/workflows");
const { download } = require("../app/download");
const { extract } = require("../app/connector");

function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-power-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// The system keeps new data in memory for a while. A file can already have its
// final name when the power fails, with nothing but zeros in it. This is the
// worst case: everything that nobody flushed is gone.
function disk(t) {
  const names = new Map();
  const unsafe = new Set();
  const spy = (object, name, after) => {
    const real = object[name];
    t.mock.method(object, name, function (...args) {
      const result = real.apply(this, args);
      after(result, ...args);
      return result;
    });
  };
  spy(fs, "openSync", (fd, file) => names.set(fd, file));
  spy(fs, "writeSync", (_, fd) => unsafe.add(names.get(fd)));
  spy(fs, "writeFileSync", (_, to) => unsafe.add(names.get(to) ?? to));
  spy(fs, "fsyncSync", (_, fd) => unsafe.delete(names.get(fd)));
  spy(fs, "renameSync", (_, from, to) => {
    if (unsafe.delete(from)) unsafe.add(to);
    else unsafe.delete(to);
  });
  const open = fs.promises.open;
  t.mock.method(fs.promises, "open", async (file, ...args) => {
    const handle = await open(file, ...args);
    const { write, sync } = handle;
    handle.write = async (...data) => {
      const result = await write.apply(handle, data);
      unsafe.add(file);
      return result;
    };
    handle.sync = async () => {
      await sync.call(handle);
      unsafe.delete(file);
    };
    return handle;
  });
  return {
    cutPower() {
      for (const file of [...unsafe])
        if (fs.existsSync(file))
          fs.writeFileSync(file, Buffer.alloc(fs.statSync(file).size));
    },
  };
}

test("the simulated power cut wipes a file that nobody flushed", (t) => {
  const file = path.join(folder(t), "file");
  const power = disk(t);
  fs.writeFileSync(file + ".new", "data");
  fs.renameSync(file + ".new", file);
  power.cutPower();
  assert.deepEqual(fs.readFileSync(file), Buffer.alloc(4));
});

test("a saved file survives a power cut right after it", (t) => {
  const file = path.join(folder(t), "preferences.json");
  const power = disk(t);
  for (const text of ["first", "second"]) {
    saveFile(file, text);
    power.cutPower();
    assert.equal(fs.readFileSync(file, "utf8"), text);
  }
});

test("saved workflows survive a power cut", async (t) => {
  const directory = folder(t);
  const power = disk(t);
  const run = (text) => workflow(text, { directory });
  await run('save workflow top ["scroll up"]');
  power.cutPower();
  assert.equal(await run("list workflows"), "top");
  await run('save workflow bottom ["scroll down"]');
  power.cutPower();
  assert.equal(await run("list workflows"), "bottom, top");
  await run("delete workflow top");
  power.cutPower();
  assert.equal(await run("list workflows"), "bottom");
});

test("a download that was checked survives a power cut, however it got there", async (t) => {
  const data = Buffer.from("a synthetic model ".repeat(500));
  const item = {
    url: "https://example.com/model",
    size: data.length,
    digest: createHash("sha256").update(data).digest("hex"),
  };
  for (const have of [0, 100, data.length]) {
    const file = path.join(folder(t), "model.gguf");
    const power = disk(t);
    // Left by an earlier run, which had no time to flush it either.
    if (have) fs.writeFileSync(file + ".part", data.subarray(0, have));
    await download(item, file, {
      request: async (url) => ({
        url,
        status: have ? 206 : 200,
        body: [data.subarray(have)],
      }),
    });
    power.cutPower();
    assert(fs.readFileSync(file).equals(data), `${have} bytes at first`);
    t.mock.restoreAll();
  }
});

test("an unpacked ChatGPT connector survives a power cut", async (t) => {
  const dir = folder(t);
  const content = Buffer.from("a synthetic program");
  const header = Buffer.alloc(512);
  header.write("package/codex");
  header.write(content.length.toString(8).padStart(11, "0"), 124);
  header.write("0", 156);
  const padding = Buffer.alloc(512 - content.length);
  const archive = path.join(dir, "connector.tgz");
  fs.writeFileSync(
    archive,
    gzipSync(Buffer.concat([header, content, padding, Buffer.alloc(1024)])),
  );
  const power = disk(t);
  const output = path.join(dir, "codex");
  await extract(archive, "package/codex", output);
  power.cutPower();
  assert.deepEqual(fs.readFileSync(output), content);
});

test("a failed flush keeps the old file, unless the drive can't flush at all", async (t) => {
  const dir = folder(t);
  const file = path.join(dir, "preferences.json");
  fs.writeFileSync(file, "old");
  let code;
  const fail = () => {
    throw Object.assign(Error(code), { code });
  };
  t.mock.method(fs, "fsyncSync", fail);
  for (code of ["EIO", "ENOSPC"]) {
    assert.throws(() => saveFile(file, "new"), { code });
    assert.equal(fs.readFileSync(file, "utf8"), "old");
    assert.deepEqual(fs.readdirSync(dir), ["preferences.json"]);
  }
  // Some network drives don't know how. Saving there has to keep working.
  for (code of ["EINVAL", "ENOTSUP", "ENOSYS", "EPERM"]) {
    saveFile(file, code);
    assert.equal(fs.readFileSync(file, "utf8"), code);
  }
  assert.deepEqual(fs.readdirSync(dir), ["preferences.json"]);
});

test("a download whose flush fails is never called finished", async (t) => {
  const data = Buffer.from("a synthetic model");
  const item = {
    url: "https://example.com/model",
    size: data.length,
    digest: createHash("sha256").update(data).digest("hex"),
  };
  const request = async (url) => ({ url, status: 200, body: [data] });
  const open = fs.promises.open;
  let code;
  t.mock.method(fs.promises, "open", async (...args) => {
    const handle = await open(...args);
    handle.sync = async () => {
      throw Object.assign(Error(code), { code });
    };
    return handle;
  });
  const get = (file) => download(item, file, { request });
  for (const [error, kind] of [
    ["ENOSPC", "space"],
    ["EIO", "failed"],
  ]) {
    code = error;
    const file = path.join(folder(t), "model.gguf");
    await assert.rejects(get(file), { kind });
    assert(!fs.existsSync(file));
  }
  code = "EINVAL";
  const file = path.join(folder(t), "model.gguf");
  await get(file);
  assert.deepEqual(fs.readFileSync(file), data);
});
