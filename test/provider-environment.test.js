const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const {
  takeProviderEnvironment,
  availableKey,
  modelSettings,
  readKey,
  credentials,
  saveConfig,
  forgetKey,
} = require("../app/providers");

test("provider settings survive isolation without exposing values to the UI", () => {
  const env = {
    OPENAI_API_KEY: "synthetic-openai",
    GEMINI_API_KEY: "synthetic-gemini",
    AI_GATEWAY_API_KEY: "synthetic-vercel",
    OPENROUTER_API_KEY: "synthetic-openrouter",
    TRUSTEDROUTER_API_KEY: "synthetic-trustedrouter",
    DEEPSEEK_API_KEY: "synthetic-deepseek",
    OPENSKY_CUSTOM_API_KEY: "synthetic-custom",
    OPENSKY_CUSTOM_BASE_URL: "https://gateway.example.com/team/v1/",
    OPENSKY_MODEL: "custom-model",
    CODEX_API_KEY: "synthetic-codex",
    PATH: "path",
  };
  const settings = takeProviderEnvironment(env);
  const config = { customBaseUrl: "https://gateway.example.com/team/v1" };
  assert.equal(availableKey(config, settings), "gemini");
  assert.equal(modelSettings(config, settings).api, "custom-model");
  for (const id of [
    "api",
    "vercel",
    "openrouter",
    "trustedrouter",
    "routerlive",
    "gemini",
    "deepseek",
    "custom",
  ]) {
    const key = readKey(id, config, null, settings);
    assert.equal(key, settings[credentials(config, settings)[id].env]);
    assert(key.startsWith("synthetic-"));
  }
  assert.equal(
    readKey(
      "custom",
      { customBaseUrl: config.customBaseUrl + "/other" },
      null,
      settings,
    ),
    "",
  );
  assert(!JSON.stringify(credentials(config, settings)).includes("synthetic-"));
  assert.equal(settings.PATH, undefined);
  assert.equal(settings.CODEX_API_KEY, undefined);
  assert.equal(env.PATH, "path");
  assert(!Object.keys(env).some((name) => /_api_key$/i.test(name)));
});

test("a key somebody enters comes before one set on the computer", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text),
    decryptString: (data) => data.toString(),
  };
  const env = {
    OPENAI_API_KEY: "synthetic-openai",
    DEEPSEEK_API_KEY: "synthetic-deepseek",
    OPENSKY_CUSTOM_API_KEY: "synthetic-custom",
    OPENSKY_CUSTOM_BASE_URL: "https://gateway.example.com/v1",
  };
  const read = (id, config) => readKey(id, config, storage, env);
  const save = (config, provider, key, more) =>
    saveConfig(
      config,
      { provider, model: "new", preferences: "", key, ...more },
      storage,
      env,
    );
  // A key saved before the variable was set still gives way to it.
  const earlier = {
    deepseekSecret: Buffer.from("synthetic-earlier").toString("base64"),
  };
  assert.equal(read("deepseek", earlier), "synthetic-deepseek");
  let config = save(earlier, "deepseek", "synthetic-entered");
  assert.equal(read("deepseek", config), "synthetic-entered");
  assert.deepEqual(credentials(config, env).deepseek, {
    saved: true,
    env: null,
  });
  // Another model, or another service, changes nothing about that.
  config = save(config, "deepseek", "");
  assert.equal(read("deepseek", config), "synthetic-entered");
  assert.equal(read("openai", config), "synthetic-openai");
  // Two ways to use one service share the key.
  config = save(config, "openai", "synthetic-other");
  assert.equal(read("api", config), "synthetic-other");
  // Without it, the variable counts again, also for a key saved later.
  config = forgetKey(config, "deepseekSecret");
  assert.equal(read("deepseek", config), "synthetic-deepseek");
  assert.equal(
    read("deepseek", { ...config, ...earlier }),
    env.DEEPSEEK_API_KEY,
  );
  assert.equal(read("openai", config), "synthetic-other");
  config = save(config, "openai", "", { remove: true });
  assert.equal(read("openai", config), "synthetic-openai");
  assert.equal(config.enteredKeys, undefined);

  // On your own server, the choice belongs to one address, like the key.
  const at = (baseUrl) => ({ baseUrl });
  const root = env.OPENSKY_CUSTOM_BASE_URL;
  config = save({}, "custom", "", at(root));
  assert.equal(read("custom", config), "synthetic-custom");
  config = save(config, "custom", "synthetic-mine", at(root));
  assert.equal(read("custom", config), "synthetic-mine");
  config = save(config, "custom", "", at("https://other.example.com/v1"));
  assert.equal(read("custom", config), "");
  config = save(config, "custom", "", at(root));
  assert.equal(read("custom", config), "synthetic-custom");
});

test("a program launched after startup does not inherit API keys", () => {
  // Run both generations with synthetic inputs only. Exercise Node's real
  // environment inheritance, including Windows case-insensitive names.
  const env = {
    OPENAI_API_KEY: "sample",
    Opensky_Custom_Api_Key: "sample",
    OTHER_API_KEY: "sample",
    OPENSKY_WHISPER_PORT: "9178",
  };
  if (process.platform === "win32") env.SystemRoot = process.env.SystemRoot;
  const probe = `
    const { takeProviderEnvironment } = require(process.argv[1]);
    const { execFileSync } = require("node:child_process");
    const settings = takeProviderEnvironment(process.env);
    if (settings.OPENAI_API_KEY !== "sample") process.exit(1);
    const child = 'if (Object.keys(process.env).some(n => /_api_key$/i.test(n)) || process.env.OPENSKY_WHISPER_PORT !== "9178") process.exit(1)';
    execFileSync(process.execPath, ["-e", child]);
  `;
  execFileSync(
    process.execPath,
    ["-e", probe, require.resolve("../app/providers")],
    { env },
  );
});
