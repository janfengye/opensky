// Builds the program that reads buttons on Windows. The compiler comes with
// Windows, so this needs nothing else, and nothing is compiled after installing.
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { join, dirname } = require("node:path");

const source = join(__dirname, "../app/controls/windows-helper.cs");
function build() {
  if (process.platform !== "win32") return;
  const { helperPath } = require("../app/controls/windows");
  const output = helperPath();
  const stamp = join(dirname(output), ".build");
  const id = createHash("sha256")
    .update(fs.readFileSync(source))
    .update(fs.readFileSync(__filename))
    .digest("hex");
  if (
    fs.existsSync(output) &&
    fs.existsSync(stamp) &&
    fs.readFileSync(stamp, "utf8") === id
  )
    return output;
  const root = join(
    process.env.SystemRoot || "C:\\Windows",
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
  );
  fs.mkdirSync(dirname(output), { recursive: true });
  const { status, error, stdout } = spawnSync(
    join(root, "csc.exe"),
    [
      "/nologo",
      "/target:exe",
      // One file for x64 and ARM.
      "/platform:anycpu",
      "/optimize+",
      "/warnaserror+",
      "/utf8output",
      "/out:" + output,
      ...["WindowsBase", "UIAutomationTypes", "UIAutomationClient"].map(
        (name) => "/reference:" + join(root, "WPF", name + ".dll"),
      ),
      "/reference:" + join(root, "System.Web.Extensions.dll"),
      source,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  if (error || status !== 0)
    throw Error(
      "Couldn’t build the Windows screen helper. " + (error?.message || stdout),
    );
  fs.writeFileSync(stamp, id);
  return output;
}
module.exports = { build };
if (require.main === module) {
  const output = build();
  console.log(
    output ? "Built " + output : "The screen helper is for Windows only.",
  );
}
