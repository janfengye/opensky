const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { flush } = require("./save-file");
const { untrusted } = require("./certificates");

class DownloadError extends Error {
  // `passing` is trouble that can be over in a moment.
  constructor(kind, passing = kind === "stopped") {
    super("Download " + kind);
    this.kind = kind;
    this.passing = passing;
  }
}
// Fetch one pinned file. A large one takes long enough for the Wi-Fi to drop or
// the computer to sleep, so carry on by itself while more keeps arriving. If
// nothing arrived at all, say so at once.
const pauses = [1000, 3000, 10000, 30000];
async function download(item, file, { delay = wait, ...options } = {}) {
  const { signal } = options;
  const saved = () =>
    fs.statSync(file + ".part", { throwIfNoEntry: false })?.size ?? 0;
  let from = saved(),
    arrived = false,
    tries = 0;
  for (;;) {
    try {
      return await attempt(item, file, options);
    } catch (error) {
      const now = saved();
      arrived ||= now > from;
      // A connection that brings next to nothing doesn't count as working.
      if (now - from > item.size / 1000) {
        from = now;
        tries = 0;
      }
      if (!error.passing || !arrived || tries === pauses.length) throw error;
    }
    try {
      await delay(pauses[tries++], undefined, { signal });
    } catch {
      throw new DownloadError("cancelled");
    }
  }
}
// Nothing is used until its checksum matches, and a stopped download continues
// from the bytes already on disk.
async function attempt(item, file, { signal, progress, request = fetch } = {}) {
  if (signal?.aborted) throw new DownloadError("cancelled");
  const { url, size, algorithm = "sha256", digest, encoding = "hex" } = item;
  const part = file + ".part";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.statSync(file).size === size) {
    progress?.(size, size);
    return file;
  }
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (have > size) {
    fs.rmSync(part);
    have = 0;
  }
  const stat = fs.statfsSync(path.dirname(file));
  if (stat.bavail * stat.bsize < size - have + 200e6)
    throw new DownloadError("space");
  if (have < size) {
    // Give up when nothing arrives for half a minute, not on a slow line.
    const stalled = new AbortController();
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(), 30000);
    };
    let handle = await fs.promises.open(part, "a");
    try {
      signal?.throwIfAborted();
      alive();
      const response = await request(url, {
        headers: have ? { Range: `bytes=${have}-` } : {},
        signal: AbortSignal.any([stalled.signal, ...(signal ? [signal] : [])]),
      });
      signal?.throwIfAborted();
      if (new URL(response.url || url).protocol !== "https:")
        throw new DownloadError("failed");
      if (have && response.status === 200) {
        // Windows can't truncate an append-only handle. Write from the start
        // without losing the saved tail if the connection drops again.
        await handle.close();
        handle = await fs.promises.open(part, "r+");
        signal?.throwIfAborted();
        have = 0;
      } else if (response.status !== (have ? 206 : 200))
        throw new DownloadError(
          "failed",
          response.status >= 500 || response.status === 429,
        );
      progress?.(have, size);
      for await (const chunk of response.body) {
        alive();
        signal?.throwIfAborted();
        have += chunk.length;
        if (have > size) throw new DownloadError("changed");
        let offset = 0;
        while (offset < chunk.length) {
          const { bytesWritten } = await handle.write(chunk, offset);
          signal?.throwIfAborted();
          if (!bytesWritten) throw new DownloadError("failed");
          offset += bytesWritten;
        }
        progress?.(have, size);
      }
    } catch (error) {
      if (signal?.aborted) throw new DownloadError("cancelled");
      if (error instanceof DownloadError) throw error;
      if (untrusted(error.cause?.code)) throw new DownloadError("certificate");
      throw new DownloadError(error.code === "ENOSPC" ? "space" : "stopped");
    } finally {
      clearTimeout(timer);
      await handle.close();
      // An overlong response is corrupt even if a previous chunk ended
      // exactly at the expected length. Never resume from that prefix.
      if (have > size) fs.rmSync(part, { force: true });
    }
    if (signal?.aborted) throw new DownloadError("cancelled");
    if (have < size) throw new DownloadError("stopped");
  } else progress?.(size, size);
  const hash = createHash(algorithm);
  try {
    for await (const chunk of fs.createReadStream(part, { signal }))
      hash.update(chunk);
  } catch (error) {
    if (signal?.aborted) throw new DownloadError("cancelled");
    throw error;
  }
  if (signal?.aborted) throw new DownloadError("cancelled");
  if (hash.digest(encoding) !== digest) {
    fs.rmSync(part, { force: true });
    throw new DownloadError("changed");
  }
  // Only its size is checked from now on, so the name must not come first.
  await flush(part).catch((error) => {
    throw new DownloadError(error.code === "ENOSPC" ? "space" : "failed");
  });
  if (signal?.aborted) throw new DownloadError("cancelled");
  fs.renameSync(part, file);
  return file;
}
module.exports = { download, DownloadError };
