const fs = require("node:fs");
const { randomUUID } = require("node:crypto");

// The system keeps new data in memory for a while, but can rename a file at
// once. After a power cut, a file that was never flushed can have its final
// name and nothing but zeros in it. Flush before every rename.
//
// Some network drives can't flush. Saving there works as it did without it.
const unsupported = new Set(["EINVAL", "ENOTSUP", "ENOSYS", "EPERM"]);
const ignore = (error) => {
  if (!unsupported.has(error.code)) throw error;
};

// For a large file that was already written, without holding up the app.
async function flush(file) {
  const handle = await fs.promises.open(file, "r+");
  try {
    await handle.sync().catch(ignore);
  } finally {
    await handle.close();
  }
}

// Replace a small private file. If anything fails, the old one stays. The new
// one is on the same volume, and only this user can read it.
function saveFile(file, data) {
  const next = file + "." + randomUUID();
  try {
    const fd = fs.openSync(next, "wx", 0o600);
    try {
      fs.writeFileSync(fd, data);
      try {
        fs.fsyncSync(fd);
      } catch (error) {
        ignore(error);
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(next, file);
  } catch (error) {
    fs.rmSync(next, { force: true });
    throw error;
  }
}
module.exports = { flush, saveFile };
