const { randomInt } = require("node:crypto");

// Words for an approval. They come from what this computer can see: the action,
// the control's own name, the app in front and the exact text. The AI's own
// account of its plan never appears here.

// Show line breaks and hidden characters, so nothing in the text is invisible.
function visible(text) {
  return String(text)
    .replace(/\r\n?|\n/g, "↵\n")
    .replace(/\t/g, "⇥")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}ᅟᅠㅤﾠ]/gu, (c, i, all) => {
      if (c === "\n") return c;
      // Emoji are often several characters joined by an invisible one.
      if (c === "‍" && /\p{Extended_Pictographic}️?$/u.test(all.slice(0, i)))
        return c;
      return (
        "[U+" +
        c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0") +
        "]"
      );
    });
}
const macKeys = {
  primary: "⌘",
  meta: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
  enter: "Return",
  backspace: "Delete",
  delete: "Forward Delete",
  pageup: "Page Up",
  pagedown: "Page Down",
};
const otherKeys = {
  primary: "Ctrl",
  meta: "Win",
  enter: "Enter",
  pageup: "Page Up",
  pagedown: "Page Down",
};
function keyNames(chord, platform = process.platform) {
  const mac = platform === "darwin";
  const names = mac
    ? macKeys
    : platform === "linux"
      ? { ...otherKeys, meta: "Super" }
      : otherKeys;
  return chord
    .split("+")
    .map((key) => names[key] || key[0].toUpperCase() + key.slice(1))
    .join(mac ? " " : " + ");
}

const verbs = {
  click: "Click “{name}”?",
  double_click: "Double-click “{name}”?",
  right_click: "Right-click “{name}”?",
};
function question(
  { step, item, kind, app, words = "", strict, browser },
  tr,
  { number, keys = "", platform = process.platform } = {},
) {
  const { action } = step;
  const click = action.includes("click");
  const name =
    item &&
    (item.number ? item.number + " · " : "") +
      (browser ? visible(item.name) : item.name);
  const where = app?.name || "";
  let title;
  let details = "";
  let no = "Cancel";
  const pressing = () =>
    tr(
      where
        ? "Opensky will press {keys} in {app}."
        : "Opensky will press {keys}.",
      {
        keys: keyNames(step.text, platform),
        app: where,
      },
    );
  const clicking = () =>
    tr(
      where
        ? "Opensky will click “{name}” in {app}."
        : "Opensky will click “{name}”.",
      { name, app: where },
    );
  // What the click, key or text does, in the plainest terms we have.
  const effect = () => {
    if (action === "type") return "“" + visible(step.text) + "”";
    if (action === "press") return pressing();
    if (name) return clicking();
    return tr(
      "Opensky can’t read what this button does. Check the picture first.",
    );
  };
  if (browser && (action === "type" || action === "select")) {
    title =
      action === "select"
        ? tr("Choose an option for “{name}”?", { name })
        : tr("Replace text in “{name}”?", { name });
    details = tr("In {app}.", { app: where });
  } else if (kind === "pay") {
    title = tr("Pay for this?");
    details = effect();
    no = "Don’t pay";
  } else if (kind === "delete") {
    title = tr("Delete this?");
    details = effect();
    no = "Keep it";
  } else if (kind === "send") {
    title = tr("Send this?");
    details =
      words && action !== "type" ? "“" + visible(words) + "”" : effect();
    if (words && action !== "type") details += "\n" + effect();
    no = "Don’t send";
  } else if (kind === "run") {
    title = tr("Run this command?");
    details = action === "type" ? effect() : words ? visible(words) : effect();
    no = "Don’t run";
  } else if (kind === "move") {
    title = tr("Move or rename this?");
    details = effect();
  } else if (action === "record") {
    title = tr("Record your screen for {seconds} seconds?", {
      seconds: step.seconds,
    });
    details = tr(
      platform === "darwin"
        ? "Video only, no sound. It saves to your Movies folder."
        : "Video only, no sound. It saves to your Videos folder.",
    );
  } else if (action === "copy_region") {
    title = tr("Copy a picture of your screen?");
    details = tr("It replaces what’s on your clipboard.");
  } else if (action === "type") {
    title = tr("Type this?");
    details = effect();
  } else if (action === "press") {
    title = tr("Press {keys}?", { keys: keyNames(step.text, platform) });
    details = where ? tr("In {app}.", { app: where }) : "";
  } else if (name) {
    title = tr(verbs[action], { name });
    details =
      kind === "agree"
        ? tr("This can give access or accept terms.")
        : where && tr("In {app}.", { app: where });
  } else {
    title = tr("Click here?");
    details = effect();
  }
  if (browser && kind === "agree")
    details += "\n" + tr("In {app}.", { app: where });
  if (browser && item?.scope)
    details += "\n" + tr("Inside “{scope}”.", { scope: visible(item.scope) });
  if (browser && (action === "type" || action === "select"))
    details += "\n“" + visible(step.text) + "”";
  no = tr(no);
  const say = (number) => tr("Allow {number}", { number });
  // With a number, the question can be answered by voice.
  const spoken = number && {
    yes: tr("Allow"),
    no,
    number,
    // What Whisper gets to know about the answer. It's never the number itself:
    // after a hint like this, a noise can come back as one of its words.
    hint: examples
      .map((n) => say(n) + (/\p{Script=Han}/u.test(say(n)) ? "。" : ". "))
      .join("")
      .trim(),
    strict: !!strict,
  };
  const how = spoken
    ? tr("Say “{yes}” or “{no}”", { yes: say(number), no })
    : keys && tr("{keys} allows. Esc cancels.", { keys });
  return { title, details, no, yes: tr("Allow"), how, spoken, click };
}

// A new number for each question. A video, a recording or an answer to an
// earlier question can't know it. Some numbers sound alike, such as 14 and 40,
// so there are none below 22 and no tens.
const examples = [21, 35];
let last;
function newNumber() {
  let number;
  do number = randomInt(22, 100);
  while (number % 10 === 0 || number === last || examples.includes(number));
  return (last = number);
}
module.exports = { question, visible, keyNames, newNumber, examples };
