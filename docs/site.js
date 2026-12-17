// The view and the voice shape follow app/sky.js and app/wave.js, at any width.
const still = matchMedia("(prefers-reduced-motion: reduce)");
const $ = (query, from = document) => from.querySelector(query);
const $$ = (query, from = document) => [...from.querySelectorAll(query)];
const hash = (n) => {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
};
const noise = (x) => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
};
function ridge(x, seed) {
  let value = 0;
  let size = 0.56;
  let rate = 1;
  for (let octave = 0; octave < 6; octave++) {
    value +=
      size * (1 - Math.abs(2 * noise(x * rate + seed + octave * 17) - 1));
    size *= 0.46;
    rate *= 2.07;
  }
  return value;
}
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c, a = 1) => `rgba(${c.map(Math.round)},${a})`;
const smooth = (from, to, x) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

// Sky at the top, middle and horizon, and the color of the nearest peaks.
const light = [
  ["#050a1c", "#0e2554", "#3a72b4", "#040819"],
  ["#08205a", "#1d5dc0", "#8fcbf6", "#051233"],
  ["#0f5bd6", "#49a5f8", "#d9f2ff", "#123c86"],
].map((row) => row.map(hex));
const rows = [
  [292, 150, 0.011, 3],
  [342, 140, 0.0125, 41],
  [396, 128, 0.0105, 87],
  [462, 112, 0.0095, 133],
  [540, 96, 0.008, 211],
].map(([y, tall, rate, seed]) => ({ y, tall, rate, seed, heights: [] }));
const peak = (row, i) => (row.heights[i] ??= ridge(i * 3 * row.rate, row.seed));
function puff(seed, flat) {
  const canvas = document.createElement("canvas");
  canvas.width = 420;
  canvas.height = 200;
  const c = canvas.getContext("2d");
  for (const [color, drop] of [
    ["130,178,232", 14],
    ["255,255,255", 0],
  ])
    for (let i = 0; i < 64; i++) {
      const u = hash(seed + i) + hash(seed + i + 99) - 1;
      const x = 210 + u * 165;
      const r = (16 + hash(seed + i * 3) * 36) * (1 - Math.abs(u) * 0.5);
      const y =
        142 - hash(seed + i * 7) * (flat ? 20 : 74) * (1 - Math.abs(u)) + drop;
      const g = c.createRadialGradient(x, y - r * 0.25, 0, x, y, r);
      g.addColorStop(0, `rgba(${color},.5)`);
      g.addColorStop(1, `rgba(${color},0)`);
      c.fillStyle = g;
      c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  return canvas;
}
const clouds = [puff(5), puff(23), puff(61), puff(90, true)];

// `up` is how far the climb has come: 0 at night, 1 above the clouds.
function drawSky(canvas, up, time) {
  const { clientWidth, clientHeight } = canvas;
  if (!clientWidth) return;
  const ratio = Math.min(1.5, devicePixelRatio || 1);
  const w = Math.round(clientWidth * ratio);
  const h = Math.round(clientHeight * ratio);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const c = canvas.getContext("2d");
  const scale = h / 600;
  const width = w / scale;
  const half = up < 0.5 ? 0 : 1;
  const [top, middle, horizon, ink] = light[half].map((color, i) =>
    mix(color, light[half + 1][i], (up - half * 0.5) / 0.5),
  );
  c.setTransform(scale, 0, 0, scale, 0, 0);
  let g = c.createLinearGradient(0, 0, 0, 470);
  g.addColorStop(0, css(top));
  g.addColorStop(0.55, css(middle));
  g.addColorStop(1, css(horizon));
  c.fillStyle = g;
  c.fillRect(0, 0, width, 600);
  const stars = 1 - smooth(0.1, 0.5, up);
  if (stars > 0)
    for (let i = 0; i < width / 5; i++) {
      const y = hash(i + 9) * 340;
      const twinkle = 0.75 + 0.25 * Math.sin(time / 900 + i);
      const size = hash(i + 200) > 0.93 ? 1.6 : 0.9;
      c.fillStyle = `rgba(225,240,255,${stars * (0.2 + 0.7 * hash(i + 50)) * (1 - y / 400) * twinkle})`;
      c.fillRect(hash(i) * width, y + up * 90, size, size);
    }
  const glow = 330 - up * 60;
  const sun = width * 0.75;
  g = c.createRadialGradient(sun, glow, 0, sun, glow, 380);
  g.addColorStop(0, css(mix(horizon, [255, 255, 255], 0.5), 0.5));
  g.addColorStop(1, css(horizon, 0));
  c.fillStyle = g;
  c.fillRect(0, 0, width, 600);
  const fall = smooth(0.68, 1, up);
  for (const [depth, row] of rows.entries()) {
    const y = row.y + up * 26 * depth + fall * (120 + depth * 95);
    const color = mix(
      mix(horizon, middle, 0.35),
      ink,
      [0.2, 0.42, 0.63, 0.83, 0.97][depth],
    );
    c.beginPath();
    c.moveTo(0, 600);
    for (let i = 0; i * 3 <= width + 3; i++)
      c.lineTo(i * 3, y - (peak(row, i) - 0.42) * row.tall * 1.5);
    c.lineTo(width, 600);
    c.closePath();
    g = c.createLinearGradient(0, y - 80, 0, y + 130);
    g.addColorStop(0, css(color));
    g.addColorStop(
      1,
      css(mix(color, horizon, depth < 4 ? 0.42 - depth * 0.08 : 0)),
    );
    c.fillStyle = g;
    c.fill();
    c.strokeStyle = css(mix(color, [255, 255, 255], 0.5), 0.34 - depth * 0.06);
    c.lineWidth = 1;
    c.stroke();
    if (depth < 4 && up < 0.9) {
      const drift = ((time / 1000) * (0.4 + depth * 0.35)) % 390;
      c.globalAlpha = 0.13 * (1 - fall);
      for (let x = drift - 560; x < width; x += 390)
        c.drawImage(clouds[3], x, y - 70, 560, 150);
      c.globalAlpha = 1;
    }
  }
  const cover = smooth(0.66, 0.98, up);
  if (cover <= 0) return;
  c.globalAlpha = cover;
  const across = Math.ceil((width + 420) / 190) + 1;
  for (let r = 0; r < 5; r++)
    for (let i = 0; i < across; i++) {
      const size = (0.9 + r * 0.32) * 0.8;
      const x =
        ((i * 190 + r * 83 + (time / 1000) * (2 + r * 2.2)) % (across * 190)) -
        420;
      const y = 292 + r * 62 + (1 - cover) * 260;
      c.drawImage(clouds[(i + r) % 3], x, y, 420 * size, 200 * size);
    }
  c.globalAlpha = 1;
  g = c.createLinearGradient(0, 400, 0, 560);
  g.addColorStop(0, "rgba(236,247,255,0)");
  g.addColorStop(1, `rgba(236,247,255,${0.96 * cover})`);
  c.fillStyle = g;
  c.fillRect(0, 400, width, 200);
}
function drawWave(canvas, level, time) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width) return;
  const ratio = Math.min(2, devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const c = canvas.getContext("2d");
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.clearRect(0, 0, width, height);
  const base = height - 1.5;
  for (const [color, alpha, pace, stretch] of [
    ["#66d7ff", 0.35, 1.7, 1.12],
    ["#ffffff", 0.95, 1, 0.85],
  ]) {
    c.beginPath();
    c.moveTo(0, base);
    for (let x = 0; x <= width; x += 2) {
      const edge = Math.sin((Math.PI * x) / width);
      const rise = ridge((x / width) * 4.5 + time / (900 * pace), 5 + pace * 9);
      c.lineTo(
        x,
        base - edge * (2 + rise * (4 + level * 19) * (height / 26)) * stretch,
      );
    }
    c.lineTo(width, base);
    c.closePath();
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fill();
  }
  c.globalAlpha = 1;
}

// One clock draws whatever is on screen. With Reduce Motion it only draws when
// the page moves or changes size.
const summit = $(".summit");
const climbed = () => {
  const { top, height } = summit.getBoundingClientRect();
  const way = height - innerHeight;
  return Math.max(0, Math.min(1, -top / (way * 0.72)));
};
const views = [
  [$(".hero .sky"), () => 0],
  [$(".desk .sky"), () => 0.56],
  [$(".summit .sky"), climbed],
].map(([canvas, up]) => ({ canvas, up }));
const bars = $$(".bar").map((bar) => ({
  bar,
  canvas: $(".wave", bar),
  level: 0,
}));
const seen = new Set();
const watch = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries)
    seen[isIntersecting ? "add" : "delete"](target);
  run();
});
let frame;
let last = 0;
function draw(time) {
  for (const { canvas, up } of views)
    if (seen.has(canvas)) drawSky(canvas, up(), time);
  for (const part of bars) {
    if (!seen.has(part.bar)) continue;
    const talking = part.bar.classList.contains("talking");
    const target = talking ? 0.35 + 0.6 * noise(time / 130) : 0;
    part.level += (target - part.level) * 0.3;
    drawWave(part.canvas, part.level, time);
  }
}
function run() {
  if (frame || document.hidden || !seen.size) return;
  frame = requestAnimationFrame((time) => {
    frame = null;
    if (still.matches) return draw(52000);
    // 30 frames a second is enough for mist and stars.
    if (time - last > 30) {
      last = time;
      draw(time + 52000);
    }
    run();
  });
}
for (const { canvas } of views) watch.observe(canvas);
for (const { bar } of bars) watch.observe(bar);
addEventListener("resize", run);
addEventListener("scroll", run, { passive: true });
document.addEventListener("visibilitychange", run);
still.addEventListener("change", run);

// The scale on the left shows how far up the page you are.
const scale = $(".altimeter");
const ticks = Array.from({ length: 25 }, () =>
  scale.appendChild(document.createElement("i")),
).reverse();
function measure() {
  const way = document.documentElement.scrollHeight - innerHeight;
  const here = Math.round((scrollY / way) * (ticks.length - 1));
  ticks.forEach((tick, i) => {
    tick.classList.toggle("on", i < here);
    tick.classList.toggle("here", i === here);
  });
}
addEventListener("scroll", measure, { passive: true });
addEventListener("resize", measure);
measure();

// Types a request into a bar the way speech arrives. A newer one replaces it.
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const runs = new WeakMap();
async function say(bar, request, result) {
  const run = {};
  runs.set(bar, run);
  const current = () => runs.get(bar) === run;
  const words = $(".words", bar);
  bar.classList.remove("finished", "resting");
  if (!still.matches) {
    bar.classList.add("talking");
    words.textContent = "";
    const parts = request.split(" ");
    for (let i = 1; i <= parts.length; i++) {
      await wait(130 + parts[i - 1].length * 26);
      if (!current()) return false;
      words.textContent = parts.slice(0, i).join(" ");
    }
    await wait(700);
    if (!current()) return false;
    bar.classList.remove("talking");
  }
  words.textContent = result;
  return true;
}

const hero = $("#hero-bar");
(async () => {
  for (const [request, result] of [
    ["Put my screenshots in a folder", "12 screenshots moved"],
    ["Make the text bigger", "Text is larger"],
    ["What’s over budget this month?", "Groceries and eating out"],
  ]) {
    if (!(await say(hero, request, result))) return;
    hero.classList.add("finished");
    if (still.matches) return;
    await wait(2600);
  }
})();

const desk = $("#desk-bar");
const mark = $(".mark");
const answer = $(".answer");
const approve = $(".approve");
function outline() {
  const [first, second] = $$("tbody .over");
  mark.style.cssText = `left:10px;right:10px;top:${first.offsetTop + first.offsetParent.offsetTop}px;height:${first.offsetHeight + second.offsetHeight}px`;
}
const asks = {
  async answer() {
    if (!(await say(desk, "What’s over budget?", "Ask a follow-up…"))) return;
    desk.classList.add("resting", "open");
    answer.hidden = false;
  },
  async show() {
    if (!(await say(desk, "Show me where", "Marked two rows"))) return;
    desk.classList.add("finished");
    outline();
    mark.hidden = false;
  },
  async send() {
    if (!(await say(desk, "Tell Sam we’re over", "Waiting for you"))) return;
    approve.hidden = false;
    desk.classList.add("open");
  },
};
function ask(name) {
  desk.classList.remove("open");
  mark.hidden = answer.hidden = approve.hidden = true;
  for (const button of $$("[data-ask]"))
    button.setAttribute("aria-pressed", button.dataset.ask === name);
  asks[name]();
}
for (const button of $$("[data-ask]"))
  button.onclick = () => ask(button.dataset.ask);
for (const button of $$("[data-say]"))
  button.onclick = () => {
    const yes = button.dataset.say === "yes";
    desk.classList.remove("open");
    desk.classList.toggle("finished", yes);
    desk.classList.toggle("resting", !yes);
    $(".words", desk).textContent = yes ? "Sent to Sam" : "Not sent";
    $('[data-ask="send"]').focus({ preventScroll: true });
  };
addEventListener("resize", () => mark.hidden || outline());
desk.classList.add("resting", "open");

// Chapter links play in the video above them.
for (const link of $$(".chapters a"))
  link.onclick = (event) => {
    const video = $("#stargazing video");
    event.preventDefault();
    video.currentTime = Number(link.hash.slice(3));
    video.play();
  };

// Offer the right file first. This stays in the browser.
const agent = navigator.userAgent;
const system = /Android|iPhone|iPad|Mobile/.test(agent)
  ? null
  : /Mac/.test(agent)
    ? "mac"
    : /Windows/.test(agent)
      ? "win"
      : /Linux/.test(agent) && "linux";
const file = system && $(`[data-os="${system}"]`);
if (file) {
  file.classList.add("yours");
  $("#get").href = file.href;
  $("#get").textContent = `Download for ${$("b", file).textContent}`;
  $(".fits").textContent = {
    mac: "Free and open source. For Macs with Apple silicon.",
    win: "Free and open source. For 64-bit Windows PCs.",
    linux: "Free and open source. For x64 computers.",
  }[system];
}
