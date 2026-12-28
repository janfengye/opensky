// Build the speech server and fetch its model for the installer. Everything is
// pinned: Git verifies the source commit and the model must match its SHA-256.
const fs = require("node:fs");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { modelFor } = require("../app/whisper");
const {
  compile,
  folder,
  digest,
  os,
  platform,
  ported,
  serverBuilds,
} = require("./native-build");

const source = {
  url: "https://github.com/ggml-org/whisper.cpp",
  // v1.9.6
  commit: "96ec4d9823e9d0211944172da35f9f29134af990",
};
const weights = modelFor(platform, process.arch);
const url =
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/" +
  weights.upstream;
async function requestModel() {
  // Shared build runners can hit the model host's rate limit, and the host can
  // be busy or drop the connection. Never shorten a requested wait to fit the
  // build budget or switch to another source.
  const backoff = [15_000, 45_000];
  let remaining = 120_000;
  for (let attempt = 0; ; attempt++) {
    let after, problem;
    try {
      const res = await fetch(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      await res.body?.cancel().catch(() => {});
      problem = Error("Model download returned " + res.status + ".");
      if (res.status !== 429 && res.status < 500) attempt = backoff.length;
      after = res.headers.get("retry-after");
    } catch (error) {
      problem = Error("Model download stopped: " + error.message);
    }
    if (attempt >= backoff.length) throw problem;
    const requested = /^\d+$/.test(after)
      ? Number(after) * 1000
      : Date.parse(after) - Date.now();
    const wait = requested > 0 ? requested : backoff[attempt];
    if (wait > remaining) throw problem;
    remaining -= wait;
    console.log(problem.message + " Trying again in " + wait / 1000 + "s.");
    await delay(wait);
  }
}

async function download(output) {
  const file = join(output, weights.file);
  if (fs.existsSync(file) && digest(fs.readFileSync(file)) === weights.sha256)
    return;
  console.log("Downloading " + weights.upstream);
  const data = await requestModel();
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
  // Both programs read the same model.
  if (!ported) await download(output);
  compile({
    name: "Speech recognition",
    source,
    target: "whisper-server",
    flags: ["-DWHISPER_BUILD_IS_DEV=OFF", "-DWHISPER_BUILD_TESTS=OFF"],
    builds: serverBuilds("whisper-server"),
    output,
  });
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
