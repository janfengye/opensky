// A disposable report editor. Its event handlers own both the preview and
// the saved drafts. The workflow can only interact with it through Chromium.
const assert = require("node:assert/strict");
const LocalVision = require("../app/local-vision");
const { workflow } = require("../app/workflows");
const { WhisperServer } = require("../app/whisper");
const spokenWorkflow = require("./spoken-workflow");
const { desktop } = require("./desktop-bench");

function editor() {
  const entries = [17, 25];
  const drafts = [];
  const clicks = [];
  const body = document.body;
  body.innerHTML = `<h1>Daily report</h1><p></p>
    <label><input type="checkbox" id="totals">Include totals</label>
    <button id="preview">Preview report</button>`;
  const totals = body.querySelector("input");
  const detail = body.querySelector("p");
  detail.textContent = entries.join(", ");
  // Count misses, duplicate clicks and dispatch to the wrong element too.
  document.onclick = (event) =>
    clicks.push(event.isTrusted ? event.target.id : "untrusted");
  body.querySelector("button").onclick = () => {
    const amount = entries.reduce((a, b) => a + b, 0);
    detail.textContent = entries.length + " entries";
    if (totals.checked) detail.textContent += " · Total " + amount;
    const save = document.createElement("button");
    save.textContent = "Save draft";
    save.id = "save";
    save.onclick = () => {
      drafts.push(detail.textContent);
      save.textContent = "Draft saved";
      save.disabled = true;
    };
    body.replaceChildren(detail, save);
  };
  return {
    result: () => ({ clicks, drafts, preview: detail.textContent }),
    replace() {
      // Same position, pixels and accessible name, different target.
      body.querySelector("button").id = "replacement";
    },
    snapshot() {
      return Array.from(body.querySelectorAll("input, button"), (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return {
          id: el.id,
          x,
          y,
          width,
          height,
          ...(el === totals
            ? {
                role: "checkbox",
                name: el.labels[0].textContent,
                state: el.checked,
              }
            : { role: "button", name: el.textContent }),
        };
      });
    },
  };
}

const steps = [
  "expect unchecked Include totals",
  "click Include totals",
  "expect checked Include totals",
  "click Preview report",
  "wait for Save draft",
  "click Save draft",
  "expect Draft saved",
];

// A deterministic response for each screen, using only the control hints
// Opensky sent with the picture. No model or network service is involved.
async function modelTask(guard, run) {
  const names = [
    "Include totals",
    "Preview report",
    "Save draft",
    "Draft saved",
  ];
  const seen = new Set();
  const replies = [];
  const client = new LocalVision(
    null,
    {
      provider: "ollama",
      model: "fixture",
      arm() {},
      cancel() {},
      status() {},
      frame: () => guard.read(),
      observe: (frame, share) => guard.observe(frame, share),
      bind: (frame) =>
        guard.bind(frame, (steps, check) => run(steps, (step) => step, check)),
      done: (answer) => replies.push(answer),
      error: (message) => assert.fail(message),
    },
    async (url, { body }) => {
      if (url.endsWith("/api/show"))
        return Response.json({ capabilities: ["vision"] });
      assert.ok(url.endsWith("/api/chat"));
      const { messages } = JSON.parse(body);
      const { images, content } = messages.at(-1);
      assert.equal(images.length, 1);
      assert.ok(
        images[0] && !seen.has(images[0]),
        "A fresh screenshot must show the effect of each click",
      );
      const name = names[seen.size];
      seen.add(images[0]);
      const controls = JSON.parse(
        content.slice(content.indexOf("[["), content.indexOf("\n")),
      );
      const matches = controls.filter((row) => row[1] === name);
      assert.equal(matches.length, 1, "Missing or ambiguous " + name);
      const [, , x, y] = matches[0];
      const reply =
        name === "Draft saved"
          ? { answer: "Saved", steps: [] }
          : { answer: "", steps: [{ action: "click", x, y, effect: "none" }] };
      return Response.json({
        done: true,
        message: { content: JSON.stringify(reply) },
      });
    },
  );
  try {
    await client.ask(
      "Include the totals, preview the daily report and save a draft.",
    );
    assert.deepEqual(replies, ["Saved"]);
    assert.equal(seen.size, names.length);
  } finally {
    client.close();
  }
}

async function reportTask(contents, directory, folder) {
  const evaluate = (code) => contents.executeJavaScript(code);
  const command = "run workflow daily report";
  const preview = "2 entries · Total 42";
  const actions = ["totals", "preview", "save"];
  const server = folder && new WhisperServer(folder);
  const debug = contents.debugger;
  assert.equal(
    await workflow("save workflow daily report " + JSON.stringify(steps), {
      directory,
    }),
    "Saved daily-report",
  );

  async function exercise(scenario, failure) {
    await evaluate("globalThis.editor = (" + editor.toString() + ")(); void 0");
    const { guard, run, reviews } = desktop({
      snapshot: () => evaluate("editor.snapshot()"),
      async frame() {
        const { data } = await debug.sendCommand("Page.captureScreenshot");
        assert.ok(data);
        return "data:image/png;base64," + data;
      },
      async click(x, y) {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await debug.sendCommand("Input.dispatchMouseEvent", {
            type,
            x,
            y,
            button: "left",
            clickCount: 1,
          });
        }
      },
      async review(id, guard) {
        if (id === "save") {
          if (scenario === "stop") guard.reset();
          if (scenario === "decline") return false;
          if (scenario === "replace") await evaluate("editor.replace()");
        }
        return "click";
      },
    });
    const replay = (text, voice = false) =>
      workflow(text, { directory, guard, run, voice });
    try {
      if (scenario === "model") {
        await modelTask(guard, run);
      } else if (failure) {
        await assert.rejects(replay(command), failure);
      } else {
        const result = server
          ? await spokenWorkflow(server, (text) => replay(text, true))
          : await replay(command);
        assert.equal(result, "Workflow complete");
        // A second request after success must not create another draft.
        await assert.rejects(replay(command), /Expected one matching control/);
      }
      assert.deepEqual(reviews, actions);
      assert.deepEqual(await evaluate("editor.result()"), {
        clicks: failure ? actions.slice(0, 2) : actions,
        drafts: failure ? [] : [preview],
        preview,
      });
      console.log(
        JSON.stringify({ task: "daily-report", scenario, passed: true }),
      );
    } finally {
      guard.reset();
    }
  }

  debug.attach("1.3");
  try {
    await exercise(server ? "spoken and replay" : "typed and replay");
    await exercise("model");
    await exercise("decline", /Action cancelled/);
    await exercise("stop", { name: "AbortError" });
    await exercise("replace", /The workflow target changed/);
  } finally {
    server?.close();
    debug.detach();
  }
}

module.exports = { reportTask };
