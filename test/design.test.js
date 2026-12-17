const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const prettier = require("prettier");
const design = require("../scripts/design");

const tokens = JSON.parse(design.read("tokens.json"));
const html = design.read("prototype.html");
const groups = design.screens(html);
const items = groups.flatMap((group) => group.items);
const app = (...parts) =>
  fs.readFileSync(path.join(design.root, ...parts), "utf8");

test("generated design files match their sources", async () => {
  const text = design.css(tokens);
  const rebuild = "Run `npm run design`.";
  assert.equal(app("app", "tokens.css"), text, rebuild);
  assert.equal(
    await prettier.format(design.inject(html, text), { parser: "html" }),
    html,
    rebuild,
  );
  assert.equal(design.read("SCREENS.md"), design.catalog(groups), rebuild);
});

test("every screen has a reason, a picture and a place in the flows", () => {
  const flows = design.read("FLOWS.md");
  const ids = items.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, "Screen names must be unique.");
  for (const { id, title, why, run } of items) {
    assert.match(id, /^[a-z\d-]+$/);
    assert.ok(title && why, `${id} needs a title and a reason.`);
    assert.equal(typeof run, "function");
    assert.ok(
      fs.existsSync(design.file("screens", `${id}.jpg`)),
      `Run \`npm run design:screens -- ${id}\`.`,
    );
    assert.ok(flows.includes(`\`${id}\``), `Add ${id} to design/FLOWS.md.`);
  }
  assert.deepEqual(
    fs.readdirSync(design.file("screens")).sort(),
    ids.map((id) => `${id}.jpg`).sort(),
    "Delete pictures of screens that no longer exist.",
  );
});

test("the component guide describes the prototype", () => {
  const guide = design.read("COMPONENTS.md");
  const ids = new Set(items.map((item) => item.id));
  for (const section of guide.split("\n## ").slice(1)) {
    const [name, , about] = section.split("\n");
    const anchor = name.toLowerCase().replaceAll(" ", "-");
    assert.ok(guide.includes(`(#${anchor})`), `List ${name} at the top.`);
    const [parts, pictures = ""] = about.split("see ");
    const selectors = [...parts.matchAll(/`([.#][\w.-]+)`/g)];
    for (const [, selector] of selectors)
      for (const part of selector.split(/(?=[.#])/))
        assert.ok(
          part[0] === "#"
            ? html.includes(`"${part.slice(1)}"`) || html.includes(`${part} `)
            : new RegExp(`\\${part}(?![\\w-])`).test(html),
          `${name}: the prototype has no ${part}.`,
        );
    for (const [, id] of pictures.matchAll(/`([\w-]+)`/g))
      assert.ok(ids.has(id), `${name}: there's no screen called ${id}.`);
  }
});

test("the product guide has every screen, and each rule has its own name", () => {
  const guide = app("PRODUCT.md");
  for (const { id } of items)
    assert.ok(
      guide.includes(`"design/screens/${id}.jpg"`),
      `Add ${id} to PRODUCT.md, under the feature it belongs to.`,
    );
  const rules = [...guide.matchAll(/^\| \*\*([A-Z]+-\d+)\*\* \|/gm)];
  const names = rules.map(([, name]) => name);
  assert.ok(names.length > 0);
  assert.equal(new Set(names).size, names.length, "Two rules share a name.");
});

test("links in the design documents work", () => {
  for (const [name, text] of [
    ["DESIGN.md", app("DESIGN.md")],
    ["AGENTS.md", app("AGENTS.md")],
    ["PRODUCT.md", app("PRODUCT.md")],
    ["design/FLOWS.md", design.read("FLOWS.md")],
    ["design/COMPONENTS.md", design.read("COMPONENTS.md")],
  ])
    for (const [, link] of text.matchAll(/\]\(([^)#:]+)[^):]*\)/g))
      assert.ok(
        fs.existsSync(path.join(design.root, path.dirname(name), link)),
        `${name} links to ${link}, which doesn't exist.`,
      );
});

test("text can be read", () => {
  const parse = (name) => {
    const hex = tokens.color[name].$value.slice(1);
    const [r, g, b, a = 255] = hex.match(/../g).map((n) => parseInt(n, 16));
    return { rgb: [r, g, b], alpha: a / 255 };
  };
  const light = ([r, g, b]) =>
    [r, g, b]
      .map((n) => n / 255)
      .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
      .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
  const over = ({ rgb, alpha }, below) =>
    rgb.map((n, i) => n * alpha + below[i] * (1 - alpha));
  for (const [text, background, least] of tokens.contrast.pairs) {
    // Surfaces are nearly solid. Whichever window is behind them, text must pass.
    for (const behind of [
      [255, 255, 255],
      [0, 0, 0],
    ]) {
      const back = over(parse(background), behind);
      const [low, high] = [light(over(parse(text), back)), light(back)].sort(
        (a, b) => a - b,
      );
      const ratio = (high + 0.05) / (low + 0.05);
      assert.ok(
        ratio >= least,
        `${text} on ${background} is ${ratio.toFixed(2)}:1. It needs ${least}:1.`,
      );
    }
  }
  for (const [name, { $value }] of Object.entries(tokens.size))
    if (!name.startsWith("$") && name !== "system")
      assert.ok(parseFloat($value) >= 13, `${name} is smaller than 13px.`);
});

test("app styles gain no raw colors, text sizes or corners", () => {
  assert.equal(design.raw("a { color: #fff; border-radius: 4px }"), 2);
  assert.equal(design.raw("a { color: var(--color-text) }"), 0);
  const allowed = JSON.parse(design.read("legacy.json"));
  for (const [name, count] of Object.entries(design.countRaw())) {
    assert.ok(
      count <= allowed[name],
      `${name} has ${count} raw values and may have ${allowed[name]}. Use the names in app/tokens.css.`,
    );
    assert.equal(
      count,
      allowed[name],
      `${name} improved. Run \`npm run design\` to keep it that way.`,
    );
  }
  const styles = fs
    .readdirSync(path.join(design.root, "app"), { recursive: true })
    .filter((name) => /\.(css|html)$/.test(name))
    .map((name) => `app/${name.replaceAll("\\", "/")}`)
    .filter((name) => name !== "app/tokens.css");
  for (const name of styles)
    if (!(name in allowed))
      assert.equal(
        design.raw(app(name)),
        0,
        `${name} must use the names in app/tokens.css.`,
      );
});
