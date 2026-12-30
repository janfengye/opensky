// The real app on a real desktop, with real clicks by a pretend person. Only the
// speech server and the AI are stand-ins, and the microphone plays a tone. It
// moves the mouse and types, so it refuses to run anywhere but on a fresh hosted
// test machine.
const env = process.env;
if (env.GITHUB_ACTIONS !== "true" || env.RUNNER_ENVIRONMENT !== "github-hosted")
  throw Error("This check moves the mouse. It only runs on a hosted machine.");
const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const {
  app,
  BrowserWindow,
  nativeImage,
  screen,
  systemPreferences,
} = require("electron");

const profile = process.argv[2];
const mac = process.platform === "darwin";
const windows = process.platform === "win32";
const linux = process.platform === "linux";
app.setPath("userData", path.join(profile, "opensky"));
fs.mkdirSync(app.getPath("userData"), { recursive: true });
app.getPreferredSystemLanguages = () => ["en-US"];
// The switch for the real microphone is off on a hosted Windows machine.
if (windows) systemPreferences.getMediaAccessStatus = () => "granted";
env.OPENSKY_CUSTOM_API_KEY = "synthetic";
env.OPENSKY_CUSTOM_BASE_URL = "https://gateway.example.com/v1/";
env.OPENSKY_WHISPER_PORT = "8178";
fs.writeFileSync(
  path.join(app.getPath("userData"), "preferences.json"),
  JSON.stringify({
    onboarded: true,
    provider: "custom",
    models: { custom: "@org/vision" },
    customBaseUrl: "https://gateway.example.com/v1",
    voice: true,
    autoListen: false,
    reviewMode: "never",
    automaticUpdates: false,
  }),
);

const started = performance.now();
const events = [];
const log = (...parts) =>
  events.push([Math.round(performance.now() - started), ...parts].join(" "));
const stop = (code) => {
  if (code) console.error(events.join("\n"));
  apps?.kill();
  app.exit(code);
};
let apps;
setTimeout(() => {
  console.error("Timed out");
  stop(1);
}, 300000).unref();

// What the person says, and what the AI does for it. `seen` is the shape of the
// last picture it got.
let words = "";
let steps;
let seen;
let asked = 0;
let thinks = 900;
globalThis.fetch = async (address, options) => {
  const url = String(address);
  if (url.endsWith("/health")) return Response.json({ status: "ok" });
  if (url.endsWith("/inference")) {
    await wait(200);
    return Response.json({ text: "Fill in the greeting" });
  }
  assert(url.endsWith("/chat/completions"), "Unexpected address");
  asked++;
  log("the AI is asked");
  await wait(thinks);
  const { messages } = JSON.parse(options.body);
  const { content } = messages.at(-1);
  // It decides the same again when nothing was sent, or when the text wasn't.
  const last = messages.findLast(({ role }) => role === "tool")?.content;
  const unsent = /was not sent|Click the box/.test(last);
  if (unsent) log("the AI hears that something wasn't sent");
  const done =
    !unsent && content.some?.(({ text }) => text?.startsWith("Updated"));
  const picture = content.find?.(({ image_url }) => image_url)?.image_url.url;
  const { width, height } = nativeImage.createFromDataURL(picture).getSize();
  seen = width / height;
  const call = {
    id: "call-" + asked,
    type: "function",
    function: {
      name: "desktop",
      arguments: JSON.stringify({
        steps: steps ?? [{ action: "type", text: words, effect: "none" }],
      }),
    },
  };
  return Response.json({
    choices: [
      {
        message: done
          ? { role: "assistant", content: "Done." }
          : { role: "assistant", tool_calls: [call] },
      },
    ],
  });
};
require("../app/main");

const driver = linux ? null : require("../app/native");
const xdotool = (...args) =>
  execFileSync("xdotool", args.map(String), { encoding: "utf8" }).trim();
const pixels = ({ x, y }) => {
  const { scaleFactor } = screen.getPrimaryDisplay();
  return [x, y].map((value) => Math.round(value * scaleFactor));
};
const person = {
  move(point) {
    // X11 has its own pixels, whatever the scale is.
    if (linux) return xdotool("mousemove", ...pixels(point));
    driver.move(windows ? screen.dipToScreenPoint(point) : point);
  },
  async click(point) {
    this.move(point);
    await wait(60);
    log("click at", point.x, point.y);
    if (linux) return xdotool("click", 1);
    driver.click(windows ? screen.dipToScreenPoint(point) : point, "left", 1);
  },
};
const { frontApp } = require("../app/controls/front");
const front = () =>
  linux
    ? xdotool("getwindowfocus", "-f", "getwindowname")
    : JSON.stringify(frontApp());

async function verify() {
  let bar;
  const until = async (check, what, limit = 8000) => {
    const end = performance.now() + limit;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (performance.now() > end) throw Error("Timed out waiting for " + what);
      await wait(20);
    }
  };
  bar = await until(
    () =>
      BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith("bar.html"),
      ),
    "the bar",
  );
  const run = (code) => bar.webContents.executeJavaScript(code, true);
  const ended = [];
  const send = bar.webContents.send.bind(bar.webContents);
  bar.webContents.send = (channel, name, data) => {
    if (["end", "status", "listening"].includes(name))
      log("bar", name, JSON.stringify(data) ?? "");
    if (name === "end") ended.push(data);
    return send(channel, name, data);
  };
  for (const name of ["focus", "blur"]) bar.on(name, () => log("bar", name));
  await until(
    () => run('typeof prefs === "object" && !!prefs?.configured'),
    "settings",
  );
  // A tone stands in for a voice.
  await run(`(() => {
    const source = new AudioContext();
    const out = source.createMediaStreamDestination();
    const tone = source.createOscillator();
    globalThis.voiceLevel = source.createGain();
    tone.frequency.value = 300;
    voiceLevel.gain.value = 0;
    tone.connect(voiceLevel).connect(out);
    tone.start();
    navigator.mediaDevices.getUserMedia = async () => {
      await source.resume();
      return out.stream.clone();
    };
  })()`);

  const orders = path.join(profile, "orders");
  apps = spawn(
    process.execPath,
    [
      ...(linux ? ["--no-sandbox"] : []),
      path.join(__dirname, "spoken-window-apps.js"),
      path.join(profile, "apps"),
      orders,
    ],
    { stdio: ["ignore", "pipe", "ignore"] },
  );
  let answer;
  apps.stdout.setEncoding("utf8").on("data", (text) => {
    for (const line of text.split("\n"))
      if (line.startsWith("APPS ")) answer = JSON.parse(line.slice(5));
  });
  const tell = (order) => fs.appendFileSync(orders, order + "\n");
  await until(() => answer?.ready, "the other app", 20000);
  // Electron calls a window visible before a slow window manager shows it. A
  // click before that goes to whatever is there instead.
  if (linux) {
    const id = String(bar.getNativeWindowHandle().readUInt32LE());
    const shown = () => {
      try {
        return xdotool("search", "--onlyvisible", "--name", "").split("\n");
      } catch {
        return [];
      }
    };
    await until(() => shown().includes(id), "the bar on screen", 20000);
  }
  await wait(500);

  let editor = { x: 200, y: 460 };
  const other = { x: 660, y: 460 };
  const button = async (id) => {
    const at = await until(
      () =>
        run(`(() => {
          const r = document.getElementById("${id}").getBoundingClientRect();
          return r.width && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`),
      id,
    );
    const { x, y } = bar.getBounds();
    return { x: Math.round(x + at.x), y: Math.round(y + at.y) };
  };
  // A part of the bar without a button.
  const middle = () => {
    const { x, y } = bar.getBounds();
    return { x: x + 60, y: y + 21 };
  };
  const speak = async (ms = 700) => {
    log("speaks");
    await run("voiceLevel.gain.value = 0.6; 0");
    await wait(ms);
    await run("voiceLevel.gain.value = 0; 0");
    log("is quiet");
  };
  const quiet = async () => {
    await run('sky.send("stop")');
    await wait(300);
    await run('reset(); closeSheet(); show("idle"); 0');
    await wait(200);
  };
  const listen = async (from = editor) => {
    await quiet();
    await person.click(from);
    await wait(500);
    await person.click(await button("go"));
    await until(
      () => run('voice && audioReady && mode === "listening"'),
      "the microphone",
    );
    await wait(300);
  };
  const thinking = async () => {
    const before = asked;
    await speak();
    await until(() => asked > before, "a question to the AI");
  };
  const type = (text) =>
    run(
      `input.value = ${JSON.stringify(text)}; refresh(); document.getElementById("command").requestSubmit(); 0`,
    );

  const failures = [];
  // `text` is what the editor must have in the end, and `ends` how it ended.
  const scenario = async (
    name,
    { ends = "done", text = words, typed = "", count = 0 },
    act,
  ) => {
    if (env.SPOKEN_ONLY && !name.includes(env.SPOKEN_ONLY)) return;
    ended.length = events.length = 0;
    answer = undefined;
    tell("clear");
    let problem;
    const from = performance.now();
    try {
      await act();
      await until(() => ended.length, "an end", 15000);
      await wait(200);
      tell("read");
      await until(() => answer, "the text");
      const got = { ends: ended.at(-1).kind, ...answer };
      assert.deepEqual(got, { ends, editor: text, other: typed, count });
    } catch (error) {
      problem = error;
    }
    console.log(
      problem ? "FAIL" : "ok  ",
      name,
      `(${Math.round(performance.now() - from)} ms)`,
    );
    if (problem) {
      failures.push(name);
      console.log("     " + problem.message.replaceAll("\n", "\n     "));
      console.log("     in front: " + front());
      console.log("     " + events.join("\n     "));
    }
    thinks = 900;
  };

  words = "hello";
  await scenario(
    "a spoken request types in the window in use",
    {},
    async () => {
      await listen();
      await speak();
    },
  );
  await scenario("clicking the bar before speaking", {}, async () => {
    await listen();
    await person.click(middle());
    await wait(400);
    await speak();
  });
  // The bar listens as soon as it opens, and keeps the keyboard until somebody
  // speaks. What they type instead must not go to the window behind it.
  const press = (key) => (linux ? xdotool("key", key) : driver.press(key));
  const openBar = async () => {
    await quiet();
    await person.click(editor);
    await wait(400);
    bar.hide();
    await wait(200);
    app.emit("second-instance", {}, ["opensky"], profile, {
      waylandOnly: false,
    });
    await until(
      () => run('voice && audioReady && mode === "listening"'),
      "the microphone",
    );
    await until(() => bar.isFocused(), "the keyboard");
    await wait(300);
  };
  await run('sky.invoke("set", "autoListen", true)');
  await scenario("speaking to a bar that just opened", {}, async () => {
    await openBar();
    await speak();
  });
  await scenario("typing into a bar that just opened", {}, async () => {
    await openBar();
    for (const key of ["g", "o"]) {
      press(key);
      await wait(60);
    }
    await until(() => run('input.value === "go" && !voice'), "both letters");
    press(linux ? "Return" : "enter");
  });
  await run('sky.invoke("set", "autoListen", false)');
  words = "5";
  await scenario("clicking the bar while speaking", {}, async () => {
    await listen();
    const said = speak(1200);
    await wait(500);
    await person.click(middle());
    await said;
  });
  words = "See you at 5 tomorrow";
  await scenario("clicking the bar right after speaking", {}, async () => {
    await listen();
    await speak();
    await wait(150);
    await person.click(middle());
  });
  await scenario("moving the mouse all the time", {}, async () => {
    await listen();
    let going = true;
    const hand = (async () => {
      for (let i = 0; going; i++) {
        person.move({ x: 300 + (i % 40) * 5, y: 420 + (i % 7) * 9 });
        await wait(25);
      }
    })();
    try {
      await speak();
      await until(() => ended.length, "an end", 15000);
    } finally {
      going = false;
      await hand;
    }
  });
  words = "hello";
  await scenario(
    "a second request right after the first",
    { text: "hellohello" },
    async () => {
      await listen();
      await speak();
      await until(() => ended.length, "the first end");
      ended.length = 0;
      await speak();
    },
  );
  // An AI clicks a box to be sure, also when it's selected already.
  const { bounds: around } = screen.getPrimaryDisplay();
  steps = [
    {
      action: "click",
      x: ((editor.x - around.x) * 1000) / around.width,
      y: ((editor.y - around.y) * 1000) / around.height,
      effect: "none",
    },
    { action: "type", text: words, effect: "none" },
  ];
  await scenario("a click into the box that has the keyboard", {}, async () => {
    await listen();
    await speak();
  });
  // They go on to the button with Tab, and the place of the click looks the same.
  // The text must not follow them there. The AI looks again and clicks the box
  // once more.
  if (linux)
    await scenario("pressing a key right after such a click", {}, async () => {
      await listen();
      tell("clicked");
      await thinking();
      const first = asked;
      await until(() => answer?.clicked, "Opensky's click");
      answer = undefined;
      await wait(80);
      xdotool("key", "Tab");
      await until(() => ended.length, "an end", 20000);
      assert(asked - first > 1, "It typed without looking again");
    });
  steps = undefined;
  tell("move");
  await scenario("something else that keeps moving", {}, async () => {
    await listen();
    await speak();
  });
  await scenario("typing a request right after Stop", {}, async () => {
    await quiet();
    await person.click(editor);
    await wait(300);
    await person.click(middle());
    await wait(200);
    await type("Fill in the greeting");
  });
  tell("still");
  if (windows)
    await scenario("opening it from the taskbar", {}, async () => {
      await quiet();
      await person.click(editor);
      await wait(400);
      const user = require("koffi").load("user32.dll");
      driver.focus(
        user.func("void *FindWindowW(str16, str16)")("Shell_TrayWnd", null),
      );
      await wait(400);
      bar.hide();
      app.emit("second-instance", {}, ["opensky"], profile, {
        waylandOnly: false,
      });
      await until(() => bar.isVisible(), "the bar again");
      await wait(300);
      await type("Fill in the greeting");
    });
  // The person really takes over. Nothing may be typed anywhere.
  for (const at of [100, 500])
    await scenario(
      `choosing another window ${at} ms into the work`,
      { ends: "notice", text: "" },
      async () => {
        thinks = 1200;
        await listen();
        await thinking();
        await wait(at);
        await person.click(other);
      },
    );
  await scenario(
    "clicking the bar during the work",
    { ends: "paused", text: "" },
    async () => {
      thinks = 2500;
      await listen();
      await thinking();
      await until(() => bar.isVisible(), "the bar with Stop");
      await wait(300);
      await person.click(middle());
    },
  );
  // The bar has the keyboard now, so one key is enough to go on.
  await scenario("carrying on with Enter after that", {}, async () => {
    thinks = 2500;
    await listen();
    await thinking();
    await until(() => bar.isVisible(), "the bar with Stop");
    await wait(300);
    await person.click(middle());
    await until(() => ended.length, "the pause");
    assert.equal(ended.pop().kind, "paused");
    thinks = 900;
    await wait(500);
    log("presses Enter");
    if (linux) xdotool("key", "Return");
    else driver.press("enter");
  });
  // What the AI saw changes once while it's thinking, and nobody did that.
  const tint = async () => {
    thinks = 1200;
    await listen();
    await thinking();
    await wait(300);
    tell("tint");
  };
  await scenario("a text box that changes once during the work", {}, tint);
  const main = screen.getPrimaryDisplay();
  const clickAt = (at, { bounds }) => [
    {
      action: "click",
      x: ((at.x - bounds.x) * 1000) / bounds.width,
      y: ((at.y - bounds.y) * 1000) / bounds.height,
      text: "Count",
      effect: "none",
    },
  ];
  const count = async (what = "button") => {
    answer = undefined;
    tell("where " + what);
    return until(() => answer, "the button");
  };
  steps = clickAt(await count(), main);
  await scenario(
    "a button that changes once during the work",
    { text: "", count: 1 },
    tint,
  );
  // The first click in a window that isn't in use only brings it forward on a
  // Mac. The app doesn't name this button, so it takes the mouse.
  steps = clickAt(await count("canvas"), main);
  delete steps[0].text;
  await scenario(
    "a picture of a button in a window behind",
    { text: "", count: 1 },
    async () => {
      await listen(other);
      await speak();
    },
  );
  // Where nothing ever stands still, no picture is like the one before.
  for (const [kind, name] of [
    ["waves", "on a page that never stands still"],
    // Without a name, a button that never looks the same isn't clicked.
    ...(linux
      ? []
      : [
          ["glow", "that glows"],
          ["glass", "that the page shows through"],
        ]),
  ]) {
    tell("animate " + kind);
    await wait(300);
    steps = clickAt(await count(), main);
    await scenario("a button " + name, { text: "", count: 1 }, async () => {
      await listen();
      await speak();
    });
    // On Linux, only its own click tells Opensky where the text goes, and Enter
    // after it.
    const box = clickAt(editor, main);
    delete box[0].text;
    const text = { action: "type", text: words, effect: "none" };
    const line = { action: "press", text: "enter", effect: "none" };
    steps = linux ? [...box, text, line] : undefined;
    const typed = linux ? { text: words + "\n" } : {};
    if (kind !== "glow")
      await scenario("a text box " + name, typed, async () => {
        await listen();
        await speak();
      });
    if (linux) {
      // They press it once Opensky has looked at its click, during these two
      // seconds.
      const pauses = Array(5).fill({ action: "wait", effect: "none" });
      steps = [...box, ...pauses, text];
      // Tab goes on to the button, and the page hides that. The text may only
      // follow after the AI has looked again and clicked the box once more.
      await scenario("pressing a key before the text " + name, {}, async () => {
        await listen();
        await thinking();
        const first = asked;
        const [x, y] = pixels(editor);
        const there = `x:${x} y:${y} `;
        await until(
          () => xdotool("getmouselocation").startsWith(there),
          "Opensky's click",
        );
        await wait(1700);
        xdotool("key", "Tab");
        await until(() => ended.length, "an end", 20000);
        assert(asked - first > 1, "It typed without looking again");
      });
    }
    steps = undefined;
  }
  tell("animate");
  const second = screen.getAllDisplays().find((d) => d.id !== main.id);
  if (env.SCREENS === "2") assert(second, "There's no second screen");
  if (second) {
    const { bounds } = second;
    const shape = (display) => display.bounds.width / display.bounds.height;
    const shows = (display) =>
      assert(
        Math.abs(seen - shape(display)) < 0.02,
        `The picture is ${seen}, and the screen ${shape(display)}`,
      );
    assert(Math.abs(shape(main) - shape(second)) > 0.1, "They look the same");
    const corner = { x: bounds.x + 140, y: bounds.y + 160 };
    tell(`place ${corner.x} ${corner.y}`);
    await wait(500);
    editor = { x: corner.x + 180, y: corner.y + 160 };
    words = "hello";
    await scenario("a window on the other screen", {}, async () => {
      await listen();
      await speak();
      await until(() => ended.length, "an end", 15000);
      shows(second);
    });
    // The bar opens there too, at its own size. A higher window would take
    // clicks below the bar.
    await scenario("the bar on the other screen", {}, async () => {
      await quiet();
      await person.click(editor);
      await wait(300);
      bar.hide();
      app.emit("second-instance", {}, ["opensky"], profile, {
        waylandOnly: false,
      });
      await until(() => bar.isVisible(), "the bar again");
      await wait(300);
      const { x, height } = bar.getBounds();
      assert(x >= bounds.x && x < bounds.x + bounds.width, "It's elsewhere");
      assert(height <= 43, `It's ${height} high`);
      await type("Fill in the greeting");
    });
    steps = clickAt(await count(), second);
    await scenario(
      "a click on the other screen",
      { text: "", count: 1 },
      async () => {
        await listen();
        await speak();
        await until(() => ended.length, "an end", 15000);
        shows(second);
      },
    );
    steps = undefined;
    await scenario(
      "back to a window on the main screen",
      { text: "", typed: words },
      async () => {
        await listen(other);
        await speak();
        await until(() => ended.length, "an end", 15000);
        shows(main);
      },
    );
    // They go on with something else on the main screen while it works.
    await scenario(
      "choosing a window on the other screen during the work",
      { ends: "notice", text: "" },
      async () => {
        thinks = 1200;
        await listen();
        await thinking();
        await wait(100);
        await person.click(other);
      },
    );
  }
  // On Mac and Windows, the box that has the keyboard is only the cursor then.
  if (!second) {
    steps = undefined;
    tell("cursor");
    await wait(300);
    await scenario("an editor that names only its cursor", {}, async () => {
      await listen();
      await speak();
      await until(() => ended.length, "an end", 15000);
    });
  }
  tell("quit");
  await wait(200);
  assert.deepEqual(failures, []);
}

app
  .whenReady()
  .then(verify)
  .then(
    () => stop(0),
    (error) => {
      console.error(error.message);
      stop(1);
    },
  );
