// How often does Opensky notice that a page scrolled? Made-up pages are drawn
// in a hidden window, scrolled and compressed like the pictures it takes.
// Nothing on the desktop is captured, clicked or sent anywhere.
//   npm run bench:scroll
const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const { scrollMoved } = require("../app/controls/outcome");

app.setPath("userData", process.argv[2]);
app.dock?.hide();
app.commandLine.appendSwitch("force-device-scale-factor", "1.25");

let seed = 11;
const random = () =>
  (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const some = (most) => Math.floor(random() * most);
const words =
  "the quick report shows sales for each region and month with notes about delivery times prices and stock that people asked for last week while the team was away".split(
    " ",
  );
const list = (length, make) => Array.from({ length }, make).join("");
const text = (n) => list(n, () => words[some(words.length)] + " ");
const article = () => list(120, () => `<p>${text(20 + some(40))}</p>`);
const page = (style, body) =>
  `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px/1.5 sans-serif;padding:24px 60px;${style}}td{border:1px solid #ddd;padding:4px}table{border-collapse:collapse}</style>${body}`;
const pages = {
  "black on white": page("color:#222", article()),
  "pale gray on white": page("color:#c4c4c4", article()),
  "dark gray on black": page("color:#3c3c3c;background:#1e1e1e", article()),
  "short lines, far apart": page(
    "color:#777",
    list(80, () => `<p style="margin:0 0 110px">${text(6)}</p>`),
  ),
  "a chat list": page(
    "color:#222",
    list(
      120,
      (_, i) =>
        `<div style="padding:14px;border-bottom:1px solid #eee"><b style="color:hsl(${i * 77} 50% 50%)">${text(2)}</b><br>${text(8)}</div>`,
    ),
  ),
  code: page(
    "color:#d4d4d4;background:#1e1e1e;font:13px/18px monospace;white-space:pre",
    list(500, () => " ".repeat(2 * some(5)) + text(2 + some(8)) + "\n"),
  ),
  pictures: page(
    "color:#222",
    `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:20px">${list(
      120,
      () =>
        `<div><div style="height:180px;background:hsl(${some(360)} 60% ${30 + some(40)}%)"></div>${text(5)}</div>`,
    )}</div>`,
  ),
  "a spreadsheet": page(
    "font-size:13px;padding:0",
    `<table>${list(400, (_, i) => `<tr><td>${i}</td>${list(12, (_, j) => `<td style="width:90px">${j < 5 ? some(99999) : ""}</td>`)}</tr>`)}</table>`,
  ),
  "a page with a fixed list beside it": page(
    "color:#333;padding:0 0 0 42%",
    `<div style="position:fixed;inset:0 60% 0 0;padding:20px;background:#f4f4f8">${text(300)}</div>${article()}`,
  ),
};
// Lists that scroll by themselves while everything around them stays.
const names = () => list(90, () => `<div>${text(2)}</div>`);
const small = (style, items) =>
  page(
    "color:#222",
    `${article()}<div id="list" style="position:fixed;overflow:hidden;background:#fff;border:1px solid #bbb;${style}">${items}</div>`,
  );
const lists = {
  "a menu with a list": small(
    "left:480px;top:220px;width:240px;height:210px",
    names(),
  ),
  "a small chat": small(
    "left:420px;top:180px;width:330px;height:300px;font-size:14px",
    list(60, () => `<p style="margin:12px">${text(4 + some(14))}</p>`),
  ),
  "a dark list": small(
    "left:440px;top:240px;width:300px;height:180px;background:#1e1e1e;color:#aaa;font-size:13px",
    names(),
  ),
  // Nothing around it tells where it ends.
  "a list on a plain desktop": page(
    "color:#222;background:#246",
    `<div id="list" style="position:fixed;overflow:hidden;background:#fff;left:430px;top:200px;width:380px;height:210px;font-size:15px">${list(90, (_, i) => `<div>${i} ${text(3)}of the list</div>`)}</div>`,
  ),
  "a wide list": small("left:60px;top:230px;width:900px;height:190px", names()),
};
// Changes on a page that stays where it is.
const changes = {
  nothing: "",
  "less light": 'document.body.style.filter = "brightness(.88)"',
  "something selected": "getSelection().selectAllChildren(document.body)",
  "other words": `const all = document.createTreeWalker(document.body, 4);
    while (all.nextNode()) all.currentNode.data = all.currentNode.data.split(" ").reverse().join(" ")`,
  "a menu": `const menu = document.createElement("div");
    menu.style = "position:fixed;left:480px;top:200px;width:260px;height:300px;background:#fff;color:#222";
    menu.textContent = document.body.innerText.slice(300, 800);
    document.body.append(menu)`,
};

async function main() {
  const win = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 1152,
    height: 648,
    webPreferences: {
      offscreen: true,
      sandbox: true,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  });
  const run = (code) =>
    win.webContents.executeJavaScript(
      `(() => { ${code} })(); new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60))))`,
    );
  const { nativeImage } = require("electron");
  const picture = async () => {
    const image = await win.webContents.capturePage();
    const small = nativeImage.createFromBuffer(
      image.resize({ width: 1440 }).toJPEG(78),
    );
    return { ...small.getSize(), bytes: small.toBitmap() };
  };
  const result = {};
  const count = (name, said, expected) => {
    const row = (result[name] ??= { right: 0, of: 0 });
    row.of++;
    if (said === expected) row.right++;
  };
  const points = [
    { x: 500, y: 500 },
    { x: 700, y: 650 },
  ];
  const seen = { noticed: 0, scrolls: 0, wrong: 0, others: 0 };
  // The mouse pointer rests in both pictures, or it isn't in them.
  const pointed = (picture, { x, y }) => {
    const { width, height } = picture;
    const bytes = Buffer.from(picture.bytes);
    const left = Math.round((x * (width - 1)) / 1000),
      top = Math.round((y * (height - 1)) / 1000);
    for (let row = 0; row < 18; row++)
      for (let i = 0; i <= Math.min(row, 12, 28 - row); i++) {
        const at = ((top + row) * width + left + i) * 4;
        if (top + row < height && left + i < width)
          bytes.fill(i && i < row && row < 16 ? 0 : 255, at, at + 3);
      }
    return { width, height, bytes };
  };
  const check = (before, after, at, expected, name) => {
    judge(before, after, at, expected, name);
    judge(pointed(before, at), pointed(after, at), at, expected, name);
    // The person's own mouse is close to where Opensky scrolled.
    const mouse = { x: at.x - 60, y: at.y - 15 };
    const both = [pointed(before, mouse), pointed(after, mouse)];
    judge(...both, { ...at, mouse }, expected, name);
  };
  const judge = (before, after, at, expected, name) => {
    const said = scrollMoved(before, after, at);
    count(name, said, expected);
    if (expected) {
      seen.scrolls++;
      if (said) seen.noticed++;
    } else {
      seen.others++;
      if (said) seen.wrong++;
    }
  };
  for (const [name, html] of Object.entries(pages)) {
    const load = () =>
      win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    await load();
    for (const dy of [100, 240, 420, -240]) {
      await run("scrollTo(0, 900)");
      const before = await picture();
      await run(`scrollTo(0, ${900 + dy})`);
      const after = await picture();
      for (const at of points) {
        check(before, after, { ...at, dy }, true, name);
        check(before, after, { ...at, dy: -dy }, false, "the other direction");
      }
      // The pointer is over the list, and something else moved.
      if (name.includes("beside"))
        for (const x of [60, 200, 340])
          check(before, after, { x, y: 500, dy }, false, "another pane");
    }
    for (const [change, code] of Object.entries(changes)) {
      await load();
      await run("scrollTo(0, 900)");
      const before = await picture();
      await run(code);
      const after = await picture();
      for (const at of points)
        for (const dy of [300, -300])
          check(before, after, { ...at, dy }, false, change);
    }
  }
  for (const [name, html] of Object.entries(lists)) {
    const load = () =>
      win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    await load();
    // Windows makes this window smaller when the screen is, so ask the page
    // where the list is.
    const box = await win.webContents.executeJavaScript(
      `(({ x, y, width, height }) => ({ x: x / innerWidth, y: y / innerHeight,
        w: width / innerWidth, h: height / innerHeight }))(list.getBoundingClientRect())`,
    );
    const inside = (right, down) => ({
      x: 1000 * (box.x + right * box.w),
      y: 1000 * (box.y + down * box.h),
    });
    for (const dy of [40, 90, 130, -90]) {
      await run("scrollTo(0, 900); list.scrollTop = 600");
      const before = await picture();
      await run(`list.scrollTop = ${600 + dy}`);
      const after = await picture();
      for (const at of [inside(0.3, 0.5), inside(0.5, 0.3)]) {
        check(before, after, { ...at, dy }, true, name);
        check(before, after, { ...at, dy: -dy }, false, "the other direction");
      }
      // The pointer is on the page, above or below the list.
      for (const down of name.includes("desktop") ? [] : [-0.5, 1.4])
        check(
          before,
          after,
          { ...inside(0.4, down), dy },
          false,
          "another pane",
        );
    }
    // The list shows something else, without a scroll.
    for (const [change, code] of Object.entries({
      "another choice": `list.children[32].style.background = "#cde"`,
      "a filtered list": `[...list.children].forEach((item, i) => (item.hidden = i % 3 > 0)); list.scrollTop = 200`,
      "a closed list": "list.remove()",
    })) {
      await load();
      await run("scrollTo(0, 900); list.scrollTop = 600");
      const before = await picture();
      await run(code);
      const after = await picture();
      for (const dy of [120, -120])
        check(before, after, { ...inside(0.4, 0.5), dy }, false, change);
    }
  }
  for (const [name, { right, of }] of Object.entries(result))
    console.log(`${right} of ${of}`.padEnd(12), name);
  console.log(JSON.stringify(seen));
  assert(seen.noticed >= seen.scrolls * 0.9, "It misses too many scrolls");
  assert.equal(seen.wrong, 0, "It sees scrolls that never were");
  win.destroy();
}
app
  .whenReady()
  .then(main)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error.message);
      app.exit(1);
    },
  );
