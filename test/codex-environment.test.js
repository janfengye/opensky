const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("Codex starts without provider keys or the person's own Codex extras", (t) => {
  // Let command() find a placeholder CLI. spawn is replaced, so nothing runs.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-codex-"));
  const cli = path.join(
    dir,
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  fs.writeFileSync(cli, "");
  const keys = [
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "OPENROUTER_API_KEY",
    "GEMINI_API_KEY",
    "AI_GATEWAY_API_KEY",
    "OPENSKY_CUSTOM_API_KEY",
    "DEEPSEEK_API_KEY",
    "Another_Api_Key",
  ];
  const saved = { ...process.env };
  for (const key of keys) process.env[key] = "sample-" + key;
  process.env.PATH = dir + path.delimiter + (saved.PATH || "");
  let env, args;
  const spawn = childProcess.spawn;
  childProcess.spawn = (_program, given, options) => {
    env = options.env;
    args = given;
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {};
    return child;
  };
  t.after(() => {
    childProcess.spawn = spawn;
    for (const key of Object.keys(process.env))
      if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { Server } = require("../app/codex");
  new Server().close();
  assert.ok(env);
  for (const key of keys) assert.equal(env[key], undefined, key);
  const settings = args.filter((_, i) => args[i - 1] === "-c");
  for (const name of [
    "features.apps",
    "features.goals",
    "features.hooks",
    "features.image_generation",
    "features.memories",
    "features.multi_agent",
    "features.plugins",
    "features.shell_tool",
    "features.sleep_tool",
    "features.view_image",
    "include_permissions_instructions",
    "skills.include_instructions",
    "tools.experimental_request_user_input.enabled",
  ])
    assert(settings.includes(name + "=false"), name);
  assert(settings.includes("notify=[]"));
});
