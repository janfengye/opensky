// ChatGPT sign-in goes through Codex, a program from OpenAI. People without it
// shouldn't need a terminal, so Opensky can fetch the pinned release itself.
// Codex uses a second executable from the same package to call desktop tools.
const fs = require("node:fs");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { Writable } = require("node:stream");
const { createGunzip } = require("node:zlib");
const { download, DownloadError } = require("./download");
const { flush } = require("./save-file");

const version = "0.178.0";
const builds = {
  "darwin-arm64": [
    "aarch64-apple-darwin",
    144187423,
    "q28a5045JXJ76XC+YkT/YdBg3Ua9VkycXxhK2YEO41FeTWoFA/Vypsd2xpfp6//+k8oQp9c+Enhkb0IesB0yQg==",
  ],
  "darwin-x64": [
    "x86_64-apple-darwin",
    155586237,
    "mJ/DMpC5UqlqcO44b0x50dNb674Ml4UZA44b5CmqqCm+PFcHUdQLkwprXF/moj+6H0MFapPKN4DX6eF3kE65sA==",
  ],
  "win32-x64": [
    "x86_64-pc-windows-msvc",
    169649929,
    "/U9I4O4fMDw6NHxvFhgtWnE0LVnQHIOz/dE8ktVFCH/K6dE/3AeDTa2/02KJ9/Itle7zxIyTjYepypJJmLnzAg==",
  ],
  "win32-arm64": [
    "aarch64-pc-windows-msvc",
    157676187,
    "Jjm78BUZa0emHO1MzFsmj/8M+rsmyUWcBvBJwILosu0CIqCZ894YyxEAI7Z/8a7Eebd1RgUgLJ8yNPoKOhfxCA==",
  ],
  "linux-x64": [
    "x86_64-unknown-linux-musl",
    159961158,
    "B/+rnXGqC65TJO29PE38R2W/q+fdUe3l/+EMtStML5l2+0RHWO++8U2nOYMz26CYIeXO4b/m6eQluGbi9Upb+g==",
  ],
  "linux-arm64": [
    "aarch64-unknown-linux-musl",
    162098182,
    "gWK0bE5DGVbjihSwp/gC60ihEdEx+Sdyth1mR8xojzFkLIjG24qP+5wKHPCm18/yYvudQKiey0z9KxC+ZsY5kQ==",
  ],
};
const extension = process.platform === "win32" ? ".exe" : "";
const program = "codex" + extension;
const host = "codex-code-mode-host" + extension;
let folder = "";
function useConnectorFolder(dir) {
  folder = dir;
}
const installed = (file) => {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  return stat?.isFile() && stat.size > 0;
};
function connectorPath() {
  if (!folder) return "";
  const bin = path.join(folder, version);
  const cli = path.join(bin, program);
  return installed(cli) && installed(path.join(bin, host)) ? cli : "";
}

// Reads one file out of a tar stream. Names in the archive never become
// paths: anything but the expected program is skipped.
class Extract extends Writable {
  constructor(wanted, output) {
    super();
    Object.assign(this, { wanted, output, rest: Buffer.alloc(0), left: 0 });
    this.padding = 0;
    this.found = false;
  }
  _write(chunk, _, done) {
    try {
      this.take(chunk);
      done();
    } catch (error) {
      done(error);
    }
  }
  take(chunk) {
    let data = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    while (data.length) {
      if (this.left) {
        const part = data.subarray(0, this.left);
        if (this.file != null) {
          let offset = 0;
          while (offset < part.length) {
            const written = fs.writeSync(this.file, part, offset);
            if (!written) throw new DownloadError("failed");
            offset += written;
          }
        }
        this.left -= part.length;
        data = data.subarray(part.length);
        if (!this.left && this.file != null) {
          fs.closeSync(this.file);
          this.file = null;
          this.found = true;
        }
        continue;
      }
      if (this.padding) {
        const skip = Math.min(this.padding, data.length);
        this.padding -= skip;
        data = data.subarray(skip);
        continue;
      }
      if (data.length < 512) break;
      const header = data.subarray(0, 512);
      data = data.subarray(512);
      if (header.every((byte) => !byte)) continue;
      const text = (from, to) =>
        header.toString("utf8", from, to).replace(/\0.*$/s, "");
      const size = parseInt(text(124, 136).trim(), 8);
      if (!(size >= 0) || size > 2e9) throw new DownloadError("changed");
      const prefix = text(345, 500);
      const name = (prefix ? prefix + "/" : "") + text(0, 100);
      this.left = size;
      this.padding = (512 - (size % 512)) % 512;
      if (name === this.wanted && ["0", "\0", ""].includes(text(156, 157))) {
        if (!size || this.found) throw new DownloadError("changed");
        this.file = fs.openSync(this.output, "wx", 0o755);
      }
    }
    this.rest = data.length ? Buffer.from(data) : Buffer.alloc(0);
  }
  _destroy(error, done) {
    if (this.file != null) fs.closeSync(this.file);
    done(error);
  }
}
async function extract(archive, name, output) {
  const file = new Extract(name, output + ".new");
  fs.rmSync(file.output, { force: true });
  try {
    await pipeline(fs.createReadStream(archive), createGunzip(), file);
    if (!file.found) throw new DownloadError("changed");
    await flush(file.output);
    fs.renameSync(file.output, output);
  } catch (error) {
    // Unpacked, it needs more room than the download that just fitted.
    throw error.code === "ENOSPC" ? new DownloadError("space") : error;
  } finally {
    fs.rmSync(file.output, { force: true });
  }
}
// Back and then ChatGPT again must share a single writer for the archive.
let installing;
function installConnector(options) {
  return (installing ??= install(options).finally(() => {
    installing = undefined;
  }));
}
async function install({ signal, progress, request } = {}) {
  const build = builds[process.platform + "-" + process.arch];
  if (!build || !folder) throw new DownloadError("failed");
  const [target, size, digest] = build;
  const output = connectorPath();
  if (output) return output;
  const archive = path.join(folder, version, "connector.tgz");
  // A crash may leave a completed file. Only trust a freshly verified
  // archive here. The downloader still resumes and checks a partial one.
  fs.rmSync(archive, { force: true });
  await download(
    {
      url: `https://registry.npmjs.org/@openai/codex/-/codex-${version}-${process.platform}-${process.arch}.tgz`,
      size,
      algorithm: "sha512",
      encoding: "base64",
      digest,
    },
    archive,
    { signal, progress, request },
  );
  try {
    for (const name of [host, program]) {
      signal?.throwIfAborted();
      const file = path.join(folder, version, name);
      // Repair older installs without replacing a running executable.
      if (!installed(file))
        await extract(archive, `package/vendor/${target}/bin/${name}`, file);
    }
  } finally {
    fs.rmSync(archive, { force: true });
  }
  // Earlier versions are no longer used.
  for (const name of fs.readdirSync(folder))
    if (name !== version)
      fs.rmSync(path.join(folder, name), { recursive: true, force: true });
  return connectorPath();
}
module.exports = {
  version,
  useConnectorFolder,
  connectorPath,
  installConnector,
  extract,
};
