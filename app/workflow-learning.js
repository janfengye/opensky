const { local, maxSteps, withoutCommandPrefix } = require("./commands");
const { withoutTrailingPunctuation } = require("./languages");

// Reserve malformed requests too. Only a typed request from the bar can
// change what is being learned. Other entry points just recognize the prefix.
function learningCommand(text) {
  const line = withoutCommandPrefix(text.trim());
  const match = /^(learn|review|cancel)\s+workflows?\b/i.exec(line);
  if (!match) return;
  const command = withoutTrailingPunctuation(line).replace(
    /\s*,\s*please$/i,
    "",
  );
  if (/^cancel\s+workflow(?:\s+please)?$/i.test(command))
    return { action: "cancel" };
  if (/^review\s+workflow(?:\s+please)?$/i.test(command))
    return { action: "review" };
  const learn = /^learn\s+workflow\s+([a-z](?:[a-z0-9 -]*[a-z0-9-])?)$/i.exec(
    command,
  );
  const name = learn?.[1].toLowerCase().replace(/ +/g, "-");
  if (!name || name.length > 48) return { action: "invalid" };
  return { action: "learn", name };
}

// Select phrases from a fixed vocabulary. Even a valid key such as a single
// digit can be part of a private value. Never reconstruct text from keys.
const phrases = [
  "find on page",
  "new tab",
  "next tab",
  "previous tab",
  "last tab",
  "address bar",
  "go back",
  "go forward",
  "zoom in",
  "zoom out",
  "reset zoom",
  "page up",
  "page down",
  "select all",
  "scroll to the top",
  "scroll to the bottom",
  "press tab",
  "press shift+tab",
  "press enter",
  "press escape",
  "press up",
  "press down",
  "press left",
  "press right",
];
const shortcuts = new Map(
  phrases.map((phrase) => [local(phrase, "auto").text, phrase]),
);

class WorkflowLesson {
  constructor(name) {
    this.name = name;
    this.lines = [];
    this.fields = { text: 0, control: 0 };
  }

  field(kind) {
    const count = ++this.fields[kind];
    return "{{" + kind + (count === 1 ? "" : count) + "}}";
  }

  // Called only with normalized desktop actions after the executor returns.
  // Store neither requests nor screen data. A click needs a fresh unique
  // control name at replay, never the old coordinates or a recorded label.
  template(step) {
    switch (step.action) {
      case "type":
        return "type " + this.field("text");
      case "click":
        return "click " + this.field("control");
      case "press":
        return shortcuts.get(step.text);
      case "open": {
        const command = "open " + step.text;
        const parsed = local(command, "auto");
        if (parsed?.action === "open" && parsed.text === step.text)
          return command;
        break;
      }
      case "scroll":
        if (
          step.x == null &&
          step.y == null &&
          Number.isInteger(step.dy) &&
          step.dy &&
          Math.abs(step.dy) <= 3000
        )
          return (
            (step.dy < 0 ? "scroll up " : "scroll down ") + Math.abs(step.dy)
          );
        break;
      case "wait":
        return "wait";
    }
  }

  add(steps) {
    if (this.failed) return;
    for (const step of steps) {
      const line = this.template(step);
      if (!line || this.lines.length === maxSteps) {
        // Dropping one step might turn the next key into a different action.
        this.lines = [];
        this.failed = true;
        return;
      }
      this.lines.push(line);
    }
  }

  draft() {
    if (this.failed || !this.lines.some((line) => line !== "wait")) return;
    return "save workflow " + this.name + " " + JSON.stringify(this.lines);
  }
}

module.exports = { learningCommand, WorkflowLesson };
