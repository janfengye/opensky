// Compare the standard source starter with the packaged development build.
// The fixture creates no windows and never requests a permission.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

function readId(contents) {
  return execFileSync(
    "/usr/libexec/PlistBuddy",
    ["-c", "Print :CFBundleIdentifier", path.join(contents, "Info.plist")],
    { encoding: "utf8" },
  ).trim();
}

if (process.versions.electron) {
  assert(
    process.env.OPENSKY_SOURCE_FIXTURE &&
      fs.realpathSync(process.env.OPENSKY_SOURCE_FIXTURE) ===
        fs.realpathSync(__dirname),
    "Use the temporary source fixture",
  );
  const { app } = require("electron");
  app.setPath("userData", __dirname);
  app.whenReady().then(() => {
    fs.writeFileSync(
      path.join(__dirname, "identity.json"),
      JSON.stringify({
        source: !app.isPackaged,
        name: app.getName(),
        root: fs.realpathSync(app.getAppPath()),
        executable: fs.realpathSync(process.execPath),
      }),
    );
    app.exit(0);
  });
} else {
  const env = process.env;
  assert(
    process.platform === "darwin" &&
      env.GITHUB_ACTIONS === "true" &&
      env.GITHUB_REPOSITORY === "saadkamal/opensky" &&
      env.RUNNER_ENVIRONMENT === "github-hosted",
    "Use the official hosted macOS verification job",
  );
  assert.equal(process.argv.length, 3, "Expected one packaged development app");
  const { name, productName, version, build } = require("../package.json");
  const electron = fs.realpathSync(require("electron"));
  assert.equal(readId(path.resolve(electron, "../..")), "com.github.Electron");
  assert.equal(
    readId(path.join(process.argv[2], "Contents")),
    "app.opensky.desktop.dev",
  );
  assert.equal(build.appId, "app.opensky.desktop");
  const dir = fs.mkdtempSync(path.join(env.RUNNER_TEMP, "Source fixture "));
  try {
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name, productName, version, main: "main.js" }),
    );
    fs.copyFileSync(__filename, path.join(dir, "main.js"));
    execFileSync(process.execPath, [path.join(__dirname, "start.js")], {
      cwd: dir,
      env: {
        HOME: dir,
        TMPDIR: dir,
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        OPENSKY_SOURCE_FIXTURE: dir,
      },
      timeout: 20000,
      stdio: "ignore",
    });
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(dir, "identity.json"), "utf8")),
      {
        source: true,
        name: productName,
        root: fs.realpathSync(dir),
        executable: electron,
      },
    );
    console.log(
      "The source starter opened its project in Electron. The development app has a separate ID.",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
