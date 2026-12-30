const { chineseCommands, spoken } = require("../commands");
const { hit, pressable } = require("./map");

const words =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
for (const tens of ["twenty", "thirty", "forty"]) {
  words.push(tens, ...words.slice(1, 10).map((one) => tens + " " + one));
}
const numerals = new Set([
  ...words,
  ..."fifty sixty seventy eighty ninety hundred".split(" "),
]);
// After a number, these still sound like a choice with something added.
const added = new Set(
  "and or then plus once twice again now also but before after button buttons".split(
    " ",
  ),
);
const chinese = [..."零一二三四五六七八九"];
for (const tens of ["十", "二十", "三十", "四十"]) {
  chinese.push(tens, ...chinese.slice(1, 10).map((one) => tens + one));
}
const limit = 48;
const lifetime = 20000;

function selection(value, names) {
  const index = /^[1-9]\d?$/.test(value) ? Number(value) : names.indexOf(value);
  return index > 0 && index <= limit ? index : 0;
}

// “Click three dots”, “click one of the results”, “click 10:30” or “click 100%”
// names something on the screen. It's no choice from the list.
function names(value) {
  const next =
    value
      .split(" ")
      .find((word) => !numerals.has(word) && !/^\d+$/.test(word))
      // Whisper writes “2 p.m.”
      ?.replaceAll(".", "") ?? "";
  return /^(?:\d+(?:[a-z]+|%|:\d+)|[a-z]{2,})$/.test(next) && !added.has(next);
}

// Zero reserves malformed selections locally. Never guess a target or ask a
// model to interpret an expired number, an extra clause or a partial match.
function numberCommand(input, active = false, language) {
  if (chineseCommands(language)) {
    const phrase = input.trim().replace(/[。！.!]$/, "");
    if (/^(?:显示编号|顯示編號)$/.test(phrase)) return "show";
    if (/^(?:隐藏编号|隱藏編號)$/.test(phrase)) return "hide";
    const pick = /^(?:点击编号|點擊編號) *(.*)$/s.exec(phrase);
    if (pick) return selection(pick[1], chinese);
    if (active && /^(?:点击|點擊)/.test(phrase)) return 0;
  }
  const text = spoken(input);
  if (/^show (?:the )?numbers$/.test(text)) return "show";
  if (/^hide (?:the )?numbers$/.test(text)) return "hide";
  const match = /^click (?:number )?(.+)$/.exec(text);
  if (!match) return active && text === "click" ? 0 : undefined;
  const value = match[1].replaceAll("-", " ");
  const index = selection(value, words);
  if (index) return index;
  if (active || /^click number(?:\b|\p{Nd})/u.test(text)) return 0;
  // A transcript can put a pause in “click two, twice”. Don't mistake
  // that for a name, or turn an unfamiliar digit into a valid choice.
  const paused = /^([a-z]+)[.,;:!?]+(?: |$)/.exec(value);
  if (paused && numerals.has(paused[1])) return 0;
  if (names(value)) return;
  if (
    /^click (?:[+\-#] ?)?\p{Nd}/u.test(text) ||
    numerals.has(/^([a-z]+)\b/.exec(value)?.[1])
  )
    return 0;
}

// Put each number beside its control when there's room, so the name stays
// readable. Otherwise it sits on the control's corner. Only the positions
// (logical pixels) leave the main process.
const half = 14;
function layout(items, { width, height }, buttonsOnly = false) {
  const points = [],
    targets = [];
  const ordered = items
    .slice()
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const rects = ordered.map((item) => ({
    left: (item.left * width) / 1000,
    top: (item.top * height) / 1000,
    right: ((item.left + item.w) * width) / 1000,
    bottom: ((item.top + item.h) * height) / 1000,
  }));
  const crowded = (x, y) =>
    points.some((p) => Math.abs(p.x - x) < 33 && Math.abs(p.y - y) < 32);
  const free = ([x, y]) =>
    x >= half + 2 &&
    y >= half + 2 &&
    x <= width - half - 2 &&
    y <= height - half - 2 &&
    !crowded(x, y) &&
    !rects.some(
      (r) =>
        x + half > r.left &&
        x - half < r.right &&
        y + half > r.top &&
        y - half < r.bottom,
    );
  for (const [i, item] of ordered.entries()) {
    if (buttonsOnly && !pressable(item)) continue;
    if (hit(items, item.x, item.y) !== item) continue;
    const r = rects[i];
    const middle = (r.top + r.bottom) / 2;
    const center = (r.left + r.right) / 2;
    const beside = [
      [r.left - half - 5, middle],
      [r.right + half + 5, middle],
      [center, r.bottom + half + 3],
      [center, r.top - half - 3],
    ].find(free);
    const [x, y] = (
      beside || [
        Math.max(half + 2, Math.min(width - half - 2, r.left)),
        Math.max(half + 2, Math.min(height - half - 2, r.top)),
      ]
    ).map(Math.round);
    if (!beside && crowded(x, y)) continue;
    points.push({ x, y });
    targets.push(item);
    if (targets.length === limit) break;
  }
  return { points, targets };
}

// A button keeps its number when somebody asks again, so “Click 7” is still the
// one they had in mind. Several with the same name are told apart by their
// place. If most buttons are new, such as on another page, the count starts over.
// Windows have no lasting identity here, as a Mac names them anew every time.
function assign(targets, last = []) {
  const kind = ({ role, name }) => role + " " + name;
  const alone = (item) =>
    [targets, last].every(
      (list) => list.filter((other) => kind(other) === kind(item)).length === 1,
    );
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= 12;
  const taken = new Set();
  let numbers = targets.map((item) => {
    const { number } =
      last.find(
        (other) =>
          kind(other) === kind(item) &&
          !taken.has(other.number) &&
          (near(other, item) || alone(item)),
      ) ?? {};
    if (number) taken.add(number);
    return number;
  });
  if (taken.size * 2 < targets.length) {
    taken.clear();
    numbers = targets.map(() => undefined);
  }
  let free = 1;
  return targets.map(({ role, name, x, y }, i) => {
    while (taken.has(free)) free++;
    return { role, name, x, y, number: numbers[i] ?? free++ };
  });
}

class Numbers {
  constructor({ guard, size, show, hide, click, expire }) {
    Object.assign(this, { guard, size, show, hide, click, expire });
    this.revision = 0;
  }
  get active() {
    return !!this.targets;
  }
  clear(keepAccess = false) {
    // A snapshot or a preview can still be loading with no badges visible.
    this.revision++;
    if (!this.active) return;
    clearTimeout(this.timer);
    this.targets = null;
    this.hide();
    if (!keepAccess) this.guard.access.close();
  }
  async run(command) {
    const { guard } = this;
    if (command === "show") {
      this.clear();
      const { revision } = this;
      const { signal } = guard;
      const items = await guard.map();
      if (signal.aborted || this.revision !== revision) return;
      // On GNOME there's nothing to number, and no display until it's shared.
      const { points, targets } = items.length
        ? layout(items, this.size(), guard.scope?.active)
        : { targets: [] };
      if (!targets.length)
        return "No supported controls found in the active window.";
      this.last = assign(targets, this.last);
      this.targets = new Map(
        this.last.map(({ number }, i) => [number, targets[i]]),
      );
      this.expires = Date.now() + lifetime;
      this.timer = setTimeout(() => {
        this.clear();
        this.expire?.();
      }, lifetime);
      this.show(
        points.map((point, i) => ({ ...point, number: this.last[i].number })),
      );
      return "Say or type “click 1” or “hide numbers”.";
    }
    const item =
      Number.isInteger(command) && Date.now() < this.expires
        ? this.targets?.get(command)
        : null;
    if (!item) {
      this.clear();
      return command === "hide"
        ? "Numbers hidden."
        : "No matching number. Try “show numbers”.";
    }
    // Consume the list before awaiting approval. The guard still needs the
    // original native references to check the exact control and window.
    this.clear(true);
    const { revision } = this;
    const { signal } = guard;
    await guard.select({ ...item, number: command });
    signal.throwIfAborted();
    if (this.revision !== revision) return;
    await this.click({ action: "click", x: item.x, y: item.y });
    return "Done";
  }
}
module.exports = { Numbers, numberCommand };
