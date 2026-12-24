// Cross-packaging needs the destination's optional Koffi dependency too.
const { existsSync, openSync, readSync, closeSync } = require("node:fs");
const { join } = require("node:path");
const { verifySources, verifyReleaseIdentity } = require("./verify-sources");
const { verifyPrograms, verifyMachine } = require("./verify-programs");
module.exports = async ({
  appOutDir,
  electronPlatformName,
  arch,
  packager,
}) => {
  const cpu = require("builder-util").Arch[arch];
  const root =
    electronPlatformName === "darwin"
      ? join(
          appOutDir,
          packager.appInfo.productFilename + ".app",
          "Contents",
          "Resources",
        )
      : join(appOutDir, "resources");
  verifyResources(root, electronPlatformName, cpu, packager.projectDir);
};

// Recheck what was downloaded using the same checks as the build hook.
if (require.main === module) {
  const [root, tag] = process.argv.slice(2);
  verifyReleaseIdentity(
    join(root, "app.asar"),
    require("../package.json"),
    tag,
  );
  verifyResources(root, process.platform, process.arch, join(__dirname, ".."));
  console.log(
    "Packaged app code, assets and entry point match the release checkout.",
  );
}

function verifyResources(root, electronPlatformName, cpu, projectDir) {
  const entries = verifySources(
    join(root, "app.asar"),
    projectDir,
    electronPlatformName === "linux"
      ? ["assets/icon.png", "packaging/omarchy/opensky.lua"]
      : [],
  );
  const extra = entries.find(
    (s) => !/^\/(app|assets|node_modules|package\.json)(\/|$)/.test(s),
  );
  if (extra || !entries.includes("/app/main.js"))
    throw Error(
      "Unexpected package contents: " + (extra || "missing app/main.js"),
    );
  const buildTool = entries.find((s) =>
    /\/node_modules\/(?:@electron\/asar|electron-builder|electron-winstaller|glob)\/package\.json$/.test(
      s,
    ),
  );
  if (buildTool)
    throw Error("Unexpected build dependency in app: " + buildTool);
  if (
    electronPlatformName === "darwin" &&
    (!entries.includes("/assets/icon.png") ||
      !existsSync(join(root, "icon.icns")))
  )
    throw Error("The Mac app needs the Dock and Finder icons.");
  for (const file of [
    "/app/bar-bounds.js",
    "/app/gateway-url.js",
    "/app/chat-stream.js",
    "/app/controls/worker.js",
    "/app/controls/review-preload.js",
    "/app/controls/review.html",
    "/app/controls/review.css",
    "/app/setup.html",
    "/app/setup-preload.js",
    "/app/helper.html",
    "/app/coach.html",
    "/app/menu.html",
    "/app/menu-preload.js",
    "/app/tokens.css",
    "/app/controls/mac.js",
    "/app/controls/linux.js",
    "/app/controls/windows.js",
    "/app/label-worker.js",
    "/node_modules/tesseract-wasm/dist/tesseract-core.wasm",
    "/node_modules/tesseract-wasm/dist/tesseract-core-fallback.wasm",
    "/node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
  ]) {
    if (!entries.includes(file))
      throw Error("Missing application file: " + file);
  }
  if (electronPlatformName === "linux") {
    for (const name of ["gnome-portal.py", "pipewire.py"])
      if (!existsSync(join(root, "app.asar.unpacked", "app", name)))
        throw Error(
          "The GNOME desktop portal helper must be available to Python.",
        );
    return;
  }
  // Voice must work on a computer with nothing else installed.
  const ported = verifyPrograms(root, electronPlatformName, cpu);
  const name = "koffi-" + electronPlatformName + "-" + cpu;
  const binding = join(
    root,
    "app.asar.unpacked",
    "node_modules",
    "@koromix",
    name,
    electronPlatformName + "_" + cpu,
    "koffi.node",
  );
  if (!existsSync(binding))
    throw Error(
      "Missing " +
        name +
        ". Install dependencies on the target platform before packaging.",
    );
  if (electronPlatformName === "win32") {
    if (cpu === "x64" && ported.length < 2)
      console.warn(
        "Local AI will be slow on Windows for ARM. Run npm run servers:arm64 before a release.",
      );
    for (const [file, machine] of [
      [join(root, "..", "Opensky.exe"), cpu],
      [binding, cpu],
      [join(root, "llama", "llama-server.exe"), cpu],
      ...require("../app/whisper")
        .programs("win32", cpu)
        .map((file) => [join(root, "whisper", file), cpu]),
      ...ported.map((file) => [join(root, file), "arm64"]),
    ]) {
      const fd = openSync(file, "r");
      try {
        const header = Buffer.alloc(4096);
        const size = readSync(fd, header);
        verifyMachine(header.subarray(0, size), machine);
      } catch (error) {
        throw Error(file + " - " + error.message);
      } finally {
        closeSync(fd);
      }
    }
  }
}
