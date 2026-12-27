import { lineRadius, poseOf, type Mood, type Point } from "@okayed/design/figure";
import { curve, polyline, strokesOf } from "./path.ts";
import { sealPath } from "./seal.ts";

const TAU = Math.PI * 2;
const BLUE = "#355cd4";
const RED = "#d01c25";
const GREEN = "#00814c";
export const CHECK = "M-14.5 1.5l10 10L15 -10";

/** The figure filled in, for where fine lines would be lost: a chat emoji, a browser tab, a sticker's edge. */
export function solid(r: number, { swell = 0.13, thorn = 0, turn = 0 } = {}): string {
  const points = 288;
  const reach = 1 + swell * (thorn ? 1.4 : 1);
  return curve(Array.from({ length: points + 1 }, (_, k): Point => {
    const t = (k / points) * TAU;
    const rad = (r / reach) * lineRadius(t, 0, swell, thorn, 0, 0);
    return [rad * Math.cos(t + turn), rad * Math.sin(t + turn)];
  }));
}

/** The figure's lines at a mood, as one path. */
export function lines(mood: Mood, r: number, count = 12): string {
  return strokesOf(poseOf(mood), { x: 0, y: 0, r, lines: count, points: poseOf(mood).thorn ? 216 : 120 })
    .filter((s) => s.alpha > 0.01)
    .map((s) => s.runs.map((run) => (run.length > 60 ? curve(run, 2) : polyline(run, false, 2))).join(""))
    .join("");
}

/**
 * Two pens, one line at a time, on A5 in millimetres: for a pen plotter, a laser or a foil press. Each weave is a layer
 * named for its pen, as Inkscape and most plotter software read them.
 */
export function plotterSvg(mood: "low" | "high"): string {
  const all = strokesOf(poseOf(mood), { x: 74, y: 92, r: 56, lines: 26, points: 216 });
  const layer = (n: number, name: string, colour: string) =>
    `<g inkscape:groupmode="layer" inkscape:label="${n + 1} ${name}" stroke="${colour}">${all.slice(n * 26, (n + 1) * 26).map((s) => `<path d="${curve(s.runs[0]!, 2)}"/>`).join("")}</g>`;
  const [a, b] = mood === "low" ? [BLUE, "#14b8c4"] : [RED, "#f2803a"];
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="148mm" height="210mm" viewBox="0 0 148 210" fill="none" stroke-width="0.3" stroke-linecap="round" stroke-linejoin="round"><title>okayed, for two pens</title>${layer(0, "first pen", a!)}${layer(1, "second pen", b!)}</svg>\n`;
}

/** Stickers on one A5 sheet, in millimetres. The layer named CutContour is where the blade goes, 2 mm outside the ink. */
export function stickersSvg(): string {
  const R = 27;
  const at = (x: number, y: number, art: string, cut: string) => ({ art: `<g transform="translate(${x} ${y})">${art}</g>`, cut: `<path transform="translate(${x} ${y})" d="${cut}"/>` });
  const weave = (mood: Mood, colour: string) => `<path d="${lines(mood, R * 0.86)}" fill="none" stroke="${colour}" stroke-width=".18" opacity=".75"/>`;
  const mark = (d: string, w = 6, scale = 0.62) => `<path d="${d}" transform="scale(${scale})" fill="none" stroke="#fff" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const all = [
    at(39, 40, `<path d="${solid(R)}" fill="${BLUE}"/>${weave("medium", "#c5d2ff")}`, solid(R + 2)),
    at(109, 40, `<path d="${solid(R, { swell: 0.17, thorn: 1 })}" fill="${RED}"/>${weave("critical", "#ffd0cc")}`, solid(R + 2.4, { swell: 0.15, thorn: 0.8 })),
    at(39, 105, `<rect x="-22" y="-22" width="44" height="44" rx="10.3" fill="url(#g)"/>${mark(CHECK, 7, 1.02)}`, "M-13.7 -24H13.7A10.3 10.3 0 0 1 24 -13.7V13.7A10.3 10.3 0 0 1 13.7 24H-13.7A10.3 10.3 0 0 1 -24 13.7V-13.7A10.3 10.3 0 0 1 -13.7 -24Z"),
    at(109, 105, `<circle r="25" fill="${GREEN}"/>${mark("M0 0C5.5 -8 14 -9 17 -4.5C19.5 0 17 7 11 7C6 7 3.5 4 0 0C-3.5 -4 -6 -7 -11 -7C-17 -7 -19.5 0 -17 4.5C-14 9 -5.5 8 0 0Z", 5, 0.95)}`, "M-27 0A27 27 0 0 1 27 0A27 27 0 0 1 -27 0Z"),
    at(39, 170, `<circle r="26" fill="#fff"/><path d="${sealPath("okayed", 25, 2)}" fill="none" stroke="${BLUE}" stroke-width=".22"/>`, "M-28 0A28 28 0 0 1 28 0A28 28 0 0 1 -28 0Z"),
    at(109, 170, `<circle r="26" fill="#0f1530"/><path d="${sealPath("your okay, made exact", 25, 2)}" fill="none" stroke="#9db4ff" stroke-width=".22"/>`, "M-28 0A28 28 0 0 1 28 0A28 28 0 0 1 -28 0Z"),
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="148mm" height="210mm" viewBox="0 0 148 210"><title>okayed stickers</title><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b78f5"/><stop offset="1" stop-color="#2f45c5"/></linearGradient></defs><g inkscape:groupmode="layer" inkscape:label="Ink">${all.map((s) => s.art).join("")}</g><g id="CutContour" inkscape:groupmode="layer" inkscape:label="CutContour" fill="none" stroke="#f0f" stroke-width=".1">${all.map((s) => s.cut).join("")}</g></svg>\n`;
}
