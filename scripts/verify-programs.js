const { createHash } = require("node:crypto");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { files, modelFor, forArm } = require("../app/whisper");
const { program } = require("../app/on-device");
const { helperFile } = require("../app/controls/windows");

// The programs beside the app are signed with it. Compare each whole folder, so
// nothing left over from an earlier build can ship. Returns the ones for Windows
// on ARM, which a package for testing can leave out.
function verifyPrograms(root, platform, arch, digest) {
  const ported = [];
  const folders = {
    whisper: files(platform, arch),
    ...(platform !== "linux" && { llama: [program(platform), "LICENSE"] }),
    ...(platform === "win32" && { controls: [helperFile] }),
  };
  for (const [name, expected] of Object.entries(folders)) {
    const dir = join(root, name);
    const found = existsSync(dir) ? readdirSync(dir) : [];
    const missing = expected.find((file) => !found.includes(file));
    if (missing)
      throw Error(
        `Missing ${name} component ${missing}. Run npm run servers on the target platform before packaging.`,
      );
    const own = forArm(expected[0]);
    const local = name !== "controls" && platform === "win32";
    if (local && arch === "x64" && found.includes(own)) {
      expected.push(own);
      ported.push(join(name, own));
    }
    const extra = found.find((file) => !expected.includes(file));
    if (extra) throw Error(`Unexpected file in ${name}: ${extra}`);
  }
  const model = modelFor(platform, arch);
  const data = readFileSync(join(root, "whisper", model.file));
  if (
    createHash("sha256").update(data).digest("hex") !== (digest ?? model.sha256)
  )
    throw Error("The packaged speech model does not match its checksum.");
  return ported;
}
// ARM Windows can launch x64 programs under emulation. A successful launch
// alone cannot tell us that the local inference engines are native.
function verifyMachine(header, arch) {
  const offset = header.length >= 64 ? header.readUInt32LE(0x3c) : 0;
  const expected = { x64: 0x8664, arm64: 0xaa64 }[arch];
  if (
    !expected ||
    offset < 64 ||
    offset + 6 > header.length ||
    header.readUInt16LE(0) !== 0x5a4d ||
    header.readUInt32LE(offset) !== 0x4550 ||
    header.readUInt16LE(offset + 4) !== expected
  )
    throw Error("Expected a native Windows " + arch + " binary.");
}
module.exports = { verifyPrograms, verifyMachine };
