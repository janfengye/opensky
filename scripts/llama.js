// Build the server for the private model that runs on this computer. People
// download the model itself when they choose it, so it isn't in the installer.
const { compile, folder, platform, serverBuilds } = require("./native-build");

const source = {
  url: "https://github.com/ggml-org/llama.cpp",
  // v1.2.0
  commit: "7b923e60af99239b876f33c192b736623ab573cf",
};
const off = [
  "LLAMA_BUILD_IS_DEV",
  "LLAMA_BUILD_TESTS",
  "LLAMA_BUILD_EXAMPLES",
  "LLAMA_BUILD_APP",
  "LLAMA_BUILD_UI",
  "LLAMA_USE_PREBUILT_UI",
  "LLAMA_TOOLS_INSTALL",
  // It only ever talks to Opensky, and never downloads or starts anything.
  "LLAMA_OPENSSL",
  "LLAMA_SUBPROCESS",
];
if (platform === "linux")
  console.log("The local model runs on macOS and Windows only.");
else
  try {
    compile({
      name: "The local model server",
      source,
      target: "llama-server",
      flags: [
        ...off.map((name) => "-D" + name + "=OFF"),
        "-DLLAMA_BUILD_TOOLS=ON",
        "-DLLAMA_BUILD_SERVER=ON",
      ],
      builds: serverBuilds("llama-server"),
      output: folder("llama"),
    });
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
