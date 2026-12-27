// Draws the pictures: node src/pictures.mjs [folder] [emoji|social|wallpaper …]. Needs the repository's Playwright with
// its Chromium, and ffmpeg for the GIFs. Wallpapers are large, so they go to out/, which isn't committed.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { CHECK, lines, solid } from "./print.ts";
import { sealArt, somePermissions } from "./seal.ts";
import { polyline } from "./path.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const KINDS = ["emoji", "social", "wallpaper"];
const kinds = args.filter((a) => KINDS.includes(a));
const wanted = kinds.length ? kinds : KINDS;
const dir = resolve(args.find((a) => !KINDS.includes(a)) ?? join(HERE, "../files"));
const large = resolve(HERE, "../out");

const BLUE = "#355cd4";
const RED = "#d01c25";
const GREEN = "#12965c";
const GREY = "#6f7683";
const LOOP = "M0 0C9.5 -13 24 -15 28 -7.5C31 0 28 11.5 18 11.5C10 11.5 6 6.5 0 0C-6 -6.5 -10 -11.5 -18 -11.5C-28 -11.5 -31 0 -28 7.5C-24 15 -9.5 13 0 0Z";
const LOGO = `<svg viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b78f5"/><stop offset="1" stop-color="#2f45c5"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#g)"/><path d="M17.5 33.5l10 10L47 22" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const require = createRequire(join(HERE, "../../design/package.json"));
const onest = readFileSync(require.resolve("@fontsource-variable/onest/files/onest-latin-wght-normal.woff2")).toString("base64");
const page = (w, h, body, css = "") => `<!doctype html><style>@font-face{font-family:Onest;src:url(data:font/woff2;base64,${onest});font-weight:100 900}*{box-sizing:border-box;margin:0}html{background:transparent}body{width:${w}px;height:${h}px;overflow:hidden;position:relative;font-family:Onest;-webkit-font-smoothing:antialiased}body>*{position:absolute}svg{display:block}${css}</style>${body}`;

const ease = (v) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
const spring = (v) => (v <= 0 ? 0 : 1 - Math.exp(-7 * v) * Math.cos(9 * v));

// ---------- chat emoji ----------

/** Asking, for one turn; or asking, then the answer and a rest on it. It's shown at 22 pixels, so it's solid shapes. */
const EMOJI = {
  "okayed-asking": { high: false },
  "okayed-asking-high": { high: true },
  "okayed-allowed": { answer: "check", colour: GREEN },
  "okayed-always": { answer: "loop", colour: GREEN },
  "okayed-denied": { answer: "cross", colour: GREY },
};
const FPS = 20;

function emojiFrame({ high, answer, colour }, t, seconds) {
  // It comes back onto itself after a twelfth of a turn, or an eighteenth with thorns.
  const turn = answer ? t * 0.9 : (t / seconds) * ((Math.PI * 2) / (high ? 18 : 12)) * 2;
  const shape = high ? { swell: 0.17, thorn: 1 } : { swell: 0.13 };
  const go = answer ? ease((t - 0.7) / 0.3) : 0;
  const ask = go < 1 ? `<g transform="scale(${1 - 0.9 * go})" opacity="${go > 0.92 ? 0 : 1}"><path d="${solid(61, { ...shape, turn })}" fill="${high ? RED : BLUE}"/>${high ? `<path d="M0 -25V6M0 24V24.1" stroke="#fff" stroke-width="13" stroke-linecap="round"/>` : `<path d="${solid(37, { swell: 0.16, turn: -turn })}" fill="#fff"/><path d="${solid(23, { swell: 0.13, turn })}" fill="${BLUE}"/>`}</g>` : "";
  const come = answer ? spring((t - 0.86) * 1.6) : 0;
  const d = answer === "check" ? CHECK : answer === "cross" ? "M-11 -11L11 11M11 -11L-11 11" : LOOP;
  const mark = come > 0.02 ? `<path d="${d}" transform="scale(${(answer === "loop" ? 1.55 : 2.9) * come})" fill="none" stroke="${colour}" stroke-width="${answer === "loop" ? 11 : 8}" stroke-linecap="round" stroke-linejoin="round"/>` : "";
  return `<svg viewBox="-64 -64 128 128" width="128" height="128">${ask}${mark}</svg>`;
}

async function emoji(browser) {
  const out = join(dir, "emoji");
  const frames = join(large, "frames");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const tab = await browser.newPage({ viewport: { width: 128, height: 128 } });
  await tab.setContent(page(128, 128, '<div id="at"></div>'));
  for (const [name, what] of Object.entries(EMOJI)) {
    rmSync(frames, { recursive: true, force: true });
    mkdirSync(frames, { recursive: true });
    const seconds = what.answer ? 3.4 : 1.6;
    for (let i = 0; i < seconds * FPS; i++) {
      await tab.evaluate((svg) => { document.getElementById("at").innerHTML = svg; }, emojiFrame(what, i / FPS, seconds));
      writeFileSync(join(frames, `${String(i).padStart(3, "0")}.png`), await tab.screenshot({ omitBackground: true }));
    }
    const made = spawnSync("ffmpeg", ["-v", "error", "-y", "-framerate", String(FPS), "-i", join(frames, "%03d.png"), "-filter_complex", "split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse=dither=none:alpha_threshold=128", "-loop", "0", join(out, `${name}.gif`)], { stdio: "inherit" });
    if (made.status !== 0) throw new Error(`ffmpeg couldn't make ${name}.gif`);
  }
  await tab.setContent(page(128, 128, LOGO, "svg{width:128px;height:128px}"));
  writeFileSync(join(out, "okayed.png"), await tab.screenshot({ omitBackground: true }));
  rmSync(frames, { recursive: true, force: true });
  await tab.close();
}

// ---------- social art and wallpapers ----------

const weave = (mood, r, colour, { x, y, width = 1, opacity = 1, count = 14 }) =>
  `<svg style="left:${x - r * 1.3}px;top:${y - r * 1.3}px" width="${r * 2.6}" height="${r * 2.6}" viewBox="${-r * 1.3} ${-r * 1.3} ${r * 2.6} ${r * 2.6}"><path d="${lines(mood, r, count)}" fill="none" stroke="${colour}" stroke-width="${width}" opacity="${opacity}"/></svg>`;

/** A wall of seals, as a month of permissions would be. */
function wall(w, h, size, skip = () => false) {
  let out = "";
  const cols = Math.ceil(w / size) + 1;
  const rows = Math.ceil(h / (size * 0.87)) + 1;
  const some = somePermissions(cols * rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const cx = x * size + (y % 2 ? size / 2 : 0);
      const cy = y * size * 0.87;
      if (skip(cx, cy)) continue;
      out += `<g transform="translate(${cx} ${cy}) scale(${(size * 0.44) / 100})">${sealArt({ ...some[y * cols + x], lines: 6 })}</g>`;
    }
  }
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none">${out}</svg>`;
}

/** The figure's two weaves laid out straight, for a rule between two sections. */
function ribbon(width, height, lines = 12) {
  const waves = Math.round(width / (height * 1.3));
  const steps = waves * 24;
  return [1, -1].flatMap((way) => Array.from({ length: lines }, (_, i) => polyline(Array.from({ length: steps + 1 }, (_, k) => [(k / steps) * width, (height / 2) * (1 + 0.98 * Math.cos((k / steps) * waves * Math.PI * 2 + (way * i * Math.PI) / lines))])))).join("");
}

const brand = (size, colour) => `<div style="display:flex;align-items:center;gap:${size * 0.3}px;color:${colour};font-weight:650;font-size:${size * 0.72}px;letter-spacing:-.03em"><i style="width:${size}px;height:${size}px;display:block">${LOGO}</i>okayed</div>`;
const headline = "font-weight:650;letter-spacing:-.04em;line-height:1.02";

const SOCIAL = {
  "link-preview": [1200, 630, `background:${BLUE}`, () => `${weave("medium", 400, "#fff", { x: 1130, y: 250, width: 1.1, opacity: 0.55, count: 18 })}<div style="left:72px;top:64px">${brand(56, "#fff")}</div><h1 style="left:68px;top:316px;color:#fff;font-size:96px;${headline}">Your okay,<br>made exact.</h1><p style="left:72px;top:538px;color:#dfe6ff;font-size:30px;font-weight:500">A new permission system for AI agents</p>`],
  "x-header": [1500, 500, "background:#f8fafe", () => `${wall(1500, 500, 176)}`],
  "square-high-risk": [1080, 1080, `background:${RED}`, () => `${weave("critical", 560, "#fff", { x: 540, y: 1105, width: 1.3, opacity: 0.6, count: 20 })}<h1 style="left:76px;top:76px;color:#fff;font-size:132px;${headline}">Your agent<br>asks first.</h1><div style="left:0;right:0;top:932px;display:grid;justify-items:center">${brand(76, "#fff")}</div>`],
  "square-allowed": [1080, 1080, "background:#0f1530", () => `${wall(1080, 1080, 216, (x, y) => Math.hypot(x - 540, y - 540) < 250)}<svg style="left:390px;top:390px" width="300" height="300" viewBox="-22 -22 44 44"><path d="${CHECK}" fill="none" stroke="#45bf82" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>`],
  "divider": [1600, 120, "background:transparent", () => `<svg width="1600" height="120" viewBox="0 0 1600 120"><path d="${ribbon(1600, 96)}" transform="translate(0 12)" fill="none" stroke="${BLUE}" stroke-width=".7"/></svg>`],
};

const WALLPAPERS = Object.fromEntries([["calm", BLUE, "#ffffff", "medium"], ["high-risk", RED, "#fff", "critical"], ["night", "#0b1024", "#7f9bff", "medium"], ["paper", "#f8fafe", BLUE, "low"]].flatMap(([name, ground, ink, mood]) => [
  [`${name}-phone`, [430, 932, `background:${ground}`, () => weave(mood, 400, ink, { x: 215, y: 830, width: 0.9, opacity: 0.62, count: 22 })]],
  [`${name}-desktop`, [1920, 1080, `background:${ground}`, () => weave(mood, 860, ink, { x: 1420, y: 900, width: 1, opacity: 0.6, count: 26 })]],
]));

async function stills(browser, set, out, scale) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  await Promise.all(Object.entries(set).map(async ([name, [width, height, ground, body]]) => {
    const tab = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale(name) });
    await tab.setContent(page(width, height, body(), `body{${ground}}`));
    await tab.evaluate(() => document.fonts.ready);
    writeFileSync(join(out, `${name}.png`), await tab.screenshot({ omitBackground: ground.includes("transparent") }));
    await tab.close();
  }));
}

const browser = await chromium.launch();
await Promise.all([
  wanted.includes("emoji") && emoji(browser),
  wanted.includes("social") && stills(browser, SOCIAL, join(dir, "social"), () => 1),
  wanted.includes("wallpaper") && stills(browser, WALLPAPERS, join(large, "wallpaper"), (name) => (name.endsWith("phone") ? 3 : 2)),
]);
await browser.close();
console.log(`okayed pictures: ${wanted.join(", ")}`);
