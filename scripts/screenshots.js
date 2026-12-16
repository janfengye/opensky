// Render only the isolated Opensky windows. Never capture the user's desktop.
const { app, BrowserWindow, nativeTheme } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-gallery-"));
app.setPath("userData", dir);
app.setVersion(require("../package.json").version);
app.getPreferredSystemLanguages = () => ["en-US"];
for (const name of [
  "OPENAI_API_KEY",
  "AI_GATEWAY_API_KEY",
  "OPENSKY_CUSTOM_API_KEY",
  "OPENSKY_CUSTOM_BASE_URL",
  "OPENROUTER_API_KEY",
  "DEEPSEEK_API_KEY",
  "TRUSTEDROUTER_API_KEY",
  "GEMINI_API_KEY",
  "HYPRLAND_INSTANCE_SIGNATURE",
  "OPENSKY_MODEL",
])
  delete process.env[name];
const output =
  process.argv[2] || path.resolve(__dirname, "../docs/screenshots");
fs.mkdirSync(output, { recursive: true });
// Deterministic sample provider metadata. No real key, login, prompt or audio.
require("../app/codex").Server = class {
  async account() {
    return true;
  }
  async request() {
    return {
      data: [
        {
          model: "gpt-6.3-astra",
          serviceTiers: [{ id: "priority", name: "Fast" }],
          inputModalities: ["image", "audio"],
          isDefault: true,
        },
        {
          model: "gpt-6.1-terra",
          serviceTiers: [],
          inputModalities: ["image"],
        },
      ],
    };
  }
  close() {}
};
require("../app/openrouter").catalog = async () => [
  { id: "google/gemini-4-neon", audio: true },
];
require("../app/vercel").gatewayModels = async () => [
  { id: "google/gemini-4-neon-fast" },
  { id: "openai/gpt-5.4-mini" },
];
require("../app/local-services").ready = async () => true;
require("../app/local-services").discover = async (provider) => ({
  models: provider === "studio" ? ["Qwen4-35B-A3B-4bit"] : [],
  speech: true,
  error: "",
});
require("../app/login").Login.prototype.status = () => ({
  available: true,
  enabled: false,
  error: "",
});
require("../app/main");
app
  .whenReady()
  .then(async () => {
    nativeTheme.themeSource = "dark";
    await wait(950);
    const bar = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("bar.html"),
    );
    const run = (code) => bar.webContents.executeJavaScript(code);
    async function shot(name, code) {
      await run(code);
      await wait(300);
      const png = await bar.webContents.capturePage();
      if (png.isEmpty()) throw Error("Empty capture: " + name);
      fs.writeFileSync(path.join(output, name + ".png"), png.toPNG());
      console.log(name, png.getSize());
    }
    await shot("connect", '$("tabConnection").click()');
    await shot("choose", '$("chooseSetup").click()');
    await shot("suggestion", 'suggest("chat")');
    await run('$("guideBack").click();$("guideBack").click()');
    await shot(
      "languages",
      '$("language").value="ar";$("language").onchange()',
    );
    await run('$("language").value="auto";$("language").onchange()');
    await shot("permissions", '$("tabPermissions").click()');
    await shot(
      "gemini",
      '$("tabConnection").click();$("provider").value="gemini";loadProvider()',
    );
    nativeTheme.themeSource = "light";
    await shot(
      "openrouter-neon",
      '$("tabConnection").click();$("provider").value="openrouter";loadProvider()',
    );
    await shot("vercel", '$("provider").value="vercel";loadProvider()');
    await shot(
      "custom",
      `(async () => {
        $("provider").value="custom";
        await loadProvider();
        $("baseUrl").value="https://gateway.example.com/v1";
        $("baseUrl").oninput();
        $("model").value="team/vision";
      })()`,
    );
    await shot("studio", '$("provider").value="studio";loadProvider()');
    nativeTheme.themeSource = "dark";
    await shot("minicpm", '$("provider").value="minicpm";loadProvider()');
    nativeTheme.themeSource = "light";
    await run('$("provider").value="chatgpt";loadProvider()');
    await shot(
      "preferences",
      '$("tabOptions").click(); $("updateRow").hidden=false',
    );
    await shot(
      "approval",
      '$("settings").scrollTop=$("settings").scrollHeight',
    );
    const bounds = await run(
      'const b=$("slow").getBoundingClientRect();[b.left,b.top,b.right,b.bottom].map(x=>x*devicePixelRatio)',
    );
    console.log("Checkbox bounds in pixels", bounds);
    await shot(
      "command",
      'closeSettings();displayModel("chatgpt","gpt-6.3-astra");input.value="When’s my design review?";refresh();input.blur()',
    );
    nativeTheme.themeSource = "dark";
    await shot(
      "listening",
      'input.value="";voice=true;refresh();status("Thursday at 2 pm.");input.blur()',
    );
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
