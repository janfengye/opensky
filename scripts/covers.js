// Draws the link preview and the README banner from the website's opening view.
const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const docs = join(__dirname, "../docs");
// The peaks from the icon, without its tile.
const logo = `<svg viewBox="18 26 92 70">${readFileSync(
  join(docs, "icon.svg"),
  "utf8",
)
  .match(/<path[^>]+>/g)
  .join("")}</svg>`;
const covers = [
  {
    file: "social.png",
    width: 1280,
    height: 640,
    // Centered, because apps crop the sides and put the link's title over the
    // bottom edge.
    css: `.hero { justify-content: flex-start; overflow: hidden; padding-top: 56px }
      .hero .sky { height: 1140px }
      .pitch { order: -1; padding: 0; text-align: center; width: auto }
      h1 { align-items: center; display: flex; font-size: 158px; gap: 30px; justify-content: center }
      h1 svg { fill: currentColor; height: 124px; stroke: none }
      .pitch p { color: #fff; font-size: 43px; margin: 20px 0 0; max-width: none }
      .stage { flex: none; min-height: 0; padding: 34px 0 0 }
      .more { color: #fff; font-size: 33px; font-weight: 560; letter-spacing: -0.01em; margin-top: 40px; text-align: center }
      .hero .bar { font-size: 33px; width: 19em }`,
    up: 0.24,
    mark: true,
    title: "Opensky",
    words: "Your computer, by voice",
    request: "Show me my next meeting",
    more: "Open source. Use your ChatGPT plan, your own key or local AI.",
  },
  {
    file: "banner.png",
    width: 1800,
    height: 563,
    css: `.hero { border-radius: 56px; overflow: hidden }
      .stage { place-items: start end; padding: 92px 110px 0 }
      .pitch { margin: 0 110px; padding-bottom: 72px; width: auto }
      h1 { font-size: 148px }
      .pitch p { font-size: 40px; max-width: none }
      .hero .bar { font-size: 38px; width: 20.5em }`,
    title: "Opensky",
    words: "Your computer, by voice. Free and open source.",
  },
];
async function draw({
  file,
  width,
  height,
  css,
  up = 0,
  mark,
  title,
  words,
  more,
  request = "Put my screenshots in a folder",
}) {
  const window = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: { offscreen: true },
  });
  await window.loadFile(join(docs, "index.html"));
  const style = `html { background: none } body { overflow: hidden }
    nav, main, .summit, .altimeter, .links, .fits { display: none !important }
    .hero { height: ${height}px; min-height: 0 } ${css}`;
  await window.webContents.executeJavaScript(`
    document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(style)} }));
    if (${!!more}) hero.parentElement.after(Object.assign(document.createElement("p"), { className: "more", textContent: ${JSON.stringify(more ?? "")} }));
    views[0].up = () => ${up};
    document.querySelector("h1").textContent = ${JSON.stringify(title)};
    if (${!!mark}) document.querySelector("h1").insertAdjacentHTML("afterbegin", ${JSON.stringify(logo)});
    document.querySelector(".pitch p").textContent = ${JSON.stringify(words)};
    hero.querySelector(".words").textContent = ${JSON.stringify(request)};
    runs.set(hero, {});
    hero.classList.remove("finished");
    hero.classList.add("talking");
    dispatchEvent(new Event("resize"));`);
  await new Promise((done) => setTimeout(done, 1200));
  const picture = await window.webContents.capturePage();
  writeFileSync(
    join(docs, file),
    picture.resize({ width, height, quality: "best" }).toPNG(),
  );
  window.destroy();
}
app.on("window-all-closed", () => {});
app
  .whenReady()
  .then(async () => {
    for (const cover of covers) await draw(cover);
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
