// Exercise the actual local vision loop against a private offscreen document.
// The fake model identifies the last line only from pixels in its request.
const assert = require("node:assert/strict");
const { nativeImage } = require("electron");
const { patchMatches } = require("../app/controls/review");
const LocalVision = require("../app/local-vision");
const { desktop } = require("./desktop-bench");

// Include both possible calculator results so a stale read is observable.
const lines = [
  "7 boxes of 3, 4 damaged",
  "38 boxes of 12, 17 damaged",
  "439",
  "17",
];

function inventory(lines) {
  const body = document.body;
  body.innerHTML = `<button role="tab" id="one" aria-selected="true">First</button>
    <button role="tab" id="two" aria-selected="false">Second</button>
    <h2>First document</h2><p>Inventory</p><p></p>
    <button id="calc">Calculator</button><input hidden>`;
  const [one, two, calculator] = body.querySelectorAll("button");
  const line = body.querySelector("p:last-of-type");
  const input = body.querySelector("input");
  const events = [];
  document.onclick = (e) =>
    events.push(e.isTrusted ? e.target.id : "untrusted");
  line.textContent = lines[0];
  let pending = 0;
  two.onclick = () => {
    one.setAttribute("aria-selected", "false");
    two.setAttribute("aria-selected", "true");
    body.querySelector("h2").textContent = "Second document selected";
    pending = 400;
  };
  calculator.onclick = () => {
    input.hidden = false;
    input.focus();
  };
  input.oninput = (e) => {
    events.push(e.isTrusted ? "type" : "untrusted");
    const [, count, size, damaged] = /^(\d+)\*(\d+)-(\d+)$/.exec(input.value);
    line.textContent = String(count * size - damaged);
  };
  return {
    reference(index) {
      line.textContent = lines[index];
      const { x, y, width, height } = line.getBoundingClientRect();
      return { x, y, width, height };
    },
    advance(ms) {
      if (pending > 0 && (pending -= ms) <= 0) line.textContent = lines[1];
    },
    replace() {
      two.id = "replacement";
    },
    result: () => ({ events, expression: input.value, line: line.textContent }),
    snapshot() {
      return Array.from(body.querySelectorAll("button"), (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return {
          id: el.id,
          name: el.textContent,
          x,
          y,
          width,
          height,
          ...(el === calculator
            ? { role: "button" }
            : {
                role: "tab",
                state: el.getAttribute("aria-selected") === "true",
              }),
        };
      });
    },
  };
}

async function inventoryTask(contents) {
  const debug = contents.debugger;
  const evaluate = (code) => contents.executeJavaScript(code);
  const reset = () =>
    evaluate(
      "globalThis.inventory=(" +
        inventory.toString() +
        ")(" +
        JSON.stringify(lines) +
        "); void 0",
    );
  const frame = async () =>
    "data:image/png;base64," +
    (await debug.sendCommand("Page.captureScreenshot")).data;
  const reference = new Map();
  let area;
  const pixels = (image) =>
    nativeImage
      .createFromDataURL(image)
      .crop(area)
      .toBitmap()
      .toString("base64");
  async function exercise(scenario, clicks, error) {
    await reset();
    const { guard, run, reviews } = desktop({
      snapshot: () => evaluate("inventory.snapshot()"),
      frame,
      async click(x, y) {
        for (const type of ["mousePressed", "mouseReleased"])
          await debug.sendCommand("Input.dispatchMouseEvent", {
            type,
            x,
            y,
            button: "left",
            clickCount: 1,
          });
      },
      async type(text) {
        assert.match(text, /^\d+\*\d+-\d+$/);
        assert.ok(await evaluate("document.activeElement.matches('input')"));
        await debug.sendCommand("Input.insertText", { text });
      },
      async review(id) {
        if (id === "two" && scenario === "replace")
          await evaluate("inventory.replace()");
        if (id === "type" && scenario === "decline") return false;
        return "click";
      },
    });
    guard.patchMatches = patchMatches;
    let waits = 0;
    guard.delay = async (ms) => {
      if (ms === 100 && scenario === "stop" && ++waits === 3) {
        guard.reset();
        client.close();
      } else await evaluate("inventory.advance(" + ms + ")");
    };
    const seen = [],
      replies = [],
      errors = [];
    let expression;
    const client = new LocalVision(
      null,
      {
        provider: "ollama",
        model: "fixture",
        arm() {},
        cancel() {},
        status() {},
        frame: () => guard.takeFrame()?.frame ?? guard.read(),
        observe: (image, share) => guard.observe(image, share),
        bind: (image) =>
          guard.bind(image, (steps, check) =>
            run(steps, (step) => step, check),
          ),
        done: (answer) => replies.push(answer),
        error: (message) => errors.push(message),
      },
      async (url, { body }) => {
        if (url.endsWith("/api/show"))
          return Response.json({ capabilities: ["vision"] });
        assert.ok(url.endsWith("/api/chat"));
        const { images, content } = JSON.parse(body).messages.at(-1);
        assert.equal(images.length, 1);
        assert.ok(!content.includes("boxes of"));
        const line = reference.get(
          pixels("data:image/png;base64," + images[0]),
        );
        assert.ok(line, "Unknown inventory line after " + JSON.stringify(seen));
        const turn = seen.push(line);
        const steps = [];
        if (turn <= 2) {
          if (turn === 2) {
            const [, count, size, bad] =
              /^(\d+) boxes of (\d+), (\d+) damaged$/.exec(line);
            expression = count + "*" + size + "-" + bad;
          }
          const controls = JSON.parse(
            content.slice(content.indexOf("[["), content.indexOf("\n")),
          );
          const name = turn === 1 ? "Second" : "Calculator";
          const [, , x, y] = controls.find((row) => row[1] === name);
          steps.push({ action: "click", x, y, effect: "none" });
        } else if (turn === 3)
          steps.push({ action: "type", text: expression, effect: "none" });
        const reply = { answer: steps.length ? "" : line, steps };
        return Response.json({
          done: true,
          message: { content: JSON.stringify(reply) },
        });
      },
    );
    try {
      await client.ask(
        "Read the last line in the second document and calculate the undamaged stock with Calculator.",
      );
      const result = await evaluate("inventory.result()");
      const success = scenario === "complete";
      const turns = success ? 4 : scenario === "decline" ? 3 : 1;
      assert.deepEqual(errors, error ? [error] : []);
      assert.deepEqual(
        seen,
        [lines[0], lines[1], lines[1], lines[2]].slice(0, turns),
      );
      assert.deepEqual(replies, success ? ["439"] : []);
      assert.deepEqual(reviews, turns > 1 ? ["two", "calc", "type"] : ["two"]);
      assert.deepEqual(result.events, clicks);
      assert.equal(result.expression, success ? "38*12-17" : "");
      assert.equal(result.line, seen.at(-1));
      console.log(
        JSON.stringify({
          task: "inventory",
          scenario,
          seen,
          reviews,
          result,
          passed: true,
        }),
      );
    } finally {
      client.close();
      guard.reset();
    }
  }
  debug.attach("1.3");
  try {
    await reset();
    for (const i of lines.keys()) {
      area = await evaluate("inventory.reference(" + i + ")");
      reference.set(pixels(await frame()), lines[i]);
    }
    assert.equal(reference.size, lines.length);
    await exercise("complete", ["two", "calc", "type"]);
    await exercise("stop", ["two"]);
    await exercise("decline", ["two", "calc"], "Action cancelled");
    await exercise("replace", [], "Paused · The target changed. Ask again.");
  } finally {
    debug.detach();
  }
}
module.exports = { inventoryTask };
