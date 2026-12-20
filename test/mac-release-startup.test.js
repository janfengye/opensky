const test = require("node:test");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

// The compile-time fixture excludes native launch and window enumeration.
test(
  "the Mac release check requires an official runner and its own visible setup window",
  { skip: process.platform !== "darwin" },
  () => {
    execFileSync(
      "/usr/bin/xcrun",
      [
        "swift",
        "-D",
        "FIXTURE",
        join(__dirname, "../scripts/check-mac-release.swift"),
      ],
      {
        timeout: 90000,
        stdio: "pipe",
        env: {
          HOME: process.env.HOME,
          PATH: "/usr/bin:/bin",
          TMPDIR: process.env.TMPDIR,
        },
      },
    );
  },
);
