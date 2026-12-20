// Build the speech server and fetch its model for the installer. Everything is
// pinned: Git verifies the source commit and the model must match its SHA-256.
const fs = require("node:fs");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { model, modelDigest } = require("../app/whisper");
const { compile, folder, digest, os, platform } = require("./native-build");

const source = {
  url: "https://github.com/ggml-org/whisper.cpp",
  // v1.9.6
  commit: "96ec4d9823e9d0211944172da35f9f29134af990",
};
const weights = {
  url:
    "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/" +
    model,
  sha256: modelDigest,
};
const builds =
  platform === "win32"
    ? {
        "whisper-server.exe": ["-DGGML_AVX2=ON"],
        // Some Celeron and Pentium PCs have no AVX. Opensky switches to this
        // copy if the first one stops on an unsupported instruction.
        "whisper-server-compat.exe": [
          "-DGGML_AVX=OFF",
          "-DGGML_AVX2=OFF",
          "-DGGML_BMI2=OFF",
          "-DGGML_FMA=OFF",
          "-DGGML_F16C=OFF",
        ],
      }
    : { "whisper-server": [] };

async function requestModel() {
  // Shared build runners can hit the model host's rate limit. Never shorten
  // a requested wait to fit the build budget or switch to another source.
  const backoff = [15_000, 45_000];
  let remaining = 120_000;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(weights.url);
    if (res.ok) return res;
    await res.body?.cancel().catch(() => {});
    const error = Error("Model download returned " + res.status + ".");
    if (res.status !== 429 || attempt === backoff.length) throw error;
    const after = res.headers.get("retry-after");
    const requested = /^\d+$/.test(after)
      ? Number(after) * 1000
      : Date.parse(after) - Date.now();
    const wait = requested > 0 ? requested : backoff[attempt];
    if (wait > remaining) throw error;
    remaining -= wait;
    console.log(
      "Model download rate limited. Retrying in " + wait / 1000 + "s.",
    );
    await delay(wait);
  }
}

async function download(output) {
  const file = join(output, model);
  if (fs.existsSync(file) && digest(fs.readFileSync(file)) === weights.sha256)
    return;
  console.log("Downloading " + model);
  const res = await requestModel();
  const data = Buffer.from(await res.arrayBuffer());
  if (digest(data) !== weights.sha256)
    throw Error("The downloaded model does not match its checksum.");
  fs.writeFileSync(file, data);
}

async function main() {
  // The Linux CI runner builds a local server for the voice tests only.
  const testLinux = platform === "linux" && process.argv[2] === "--test-linux";
  if (!os && !testLinux) {
    console.log("Speech recognition is packaged on macOS and Windows only.");
    return;
  }
  const output = folder("whisper");
  await download(output);
  compile({
    name: "Speech recognition",
    source,
    target: "whisper-server",
    flags: ["-DWHISPER_BUILD_IS_DEV=OFF", "-DWHISPER_BUILD_TESTS=OFF"],
    builds,
    output,
  });
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
