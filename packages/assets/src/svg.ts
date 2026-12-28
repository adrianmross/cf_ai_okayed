import { DARK_TONES, LIGHT_TONES, LOOKS, mix, poseOf, type Mood, type Rgb } from "@okayed/design/figure";
import { curve, polyline, strokesOf } from "./path.ts";
import { ANSWER_SECONDS, BOTH_TONES, answerPoses, loopPose, movement, period, repeat, shiftOf, type Answer, type Loop } from "./scenes.ts";

/** Every file is drawn in a square this size, with room for the thorns. */
export const BOX = 240;
const SPOT = { x: 0, y: 0, r: BOX / 2.76 };
/** How long a finished answer stays before a repeating file starts again. */
const REST = 2.2;

const rgb = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const num = (v: number, places = 3) => String(Number(v.toFixed(places)));

const open = (title: string, style: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}" width="${BOX}" height="${BOX}" role="img" fill="none" stroke-linecap="round" stroke-linejoin="round"><title>${title}</title><style>${style}</style>`;

const TITLES: Record<Mood, string> = { loading: "Loading", thinking: "Thinking", checking: "Checking", waiting: "Waiting for you", signing: "Signing", working: "Working", paused: "Paused", sealed: "Sealed", low: "Asking, low risk", medium: "Asking, medium risk", high: "Asking, high risk", critical: "Asking, critical risk", allowed: "Allowed", always: "Always allowed", denied: "Not allowed", expired: "Expired" };

/** A mood that goes round until it's answered. Its colour follows the reader's light or dark theme. */
export function loopSvg(mood: Loop, lines = 14): string {
  const tone = LOOKS[mood].tone;
  // At turn 0 the second weave is the first one's mirror image, so it's the same paths again.
  const weave = strokesOf(loopPose(mood), { ...SPOT, lines, points: LOOKS[mood].thorn ? 216 : 96 }).slice(0, lines);
  const move = movement(mood);
  const style = [
    `svg{stroke:${rgb(LIGHT_TONES[tone])};stroke-width:.8;opacity:${LOOKS[mood].alpha}}`,
    `@media(prefers-color-scheme:dark){svg{stroke:${rgb(DARK_TONES[tone])}}}`,
    `.a{animation:t ${num(period(mood))}s linear infinite}.b{animation:t ${num(period(mood))}s linear infinite reverse}`,
    `@keyframes t{to{transform:rotate(${repeat(mood)}deg)}}`,
    move?.kind === "breath" ? `path{animation:b ${num(move.seconds / 2)}s ease-in-out infinite alternate}@keyframes b{to{transform:scale(var(--s))}}` : "",
    move?.kind === "comb" ? `path{animation:c ${num(move.seconds)}s linear infinite}@keyframes c{${steps(12, (u) => `transform:rotate(calc(var(--s)*${num(shiftOf(mood, 1, u).turn / shiftOf(mood, 1, 0).turn, 2)}))`)}}` : "",
    // Each line starts further along, by how far out it is.
    move?.kind === "flow" ? `path{animation:f ${num(move.seconds)}s linear infinite}@keyframes f{${steps(12, (u) => `opacity:${num(shiftOf(mood, 0, Math.min(u, 0.9999)).alpha, 2)}`, `transform:scale(calc(.4*var(--s)))`, `transform:scale(calc(1.06*var(--s)))`)}}` : "",
    "@media(prefers-reduced-motion:reduce){.a,.b,path{animation:none}}",
  ].join("");
  const own = (share: number, i: number) => {
    if (move?.kind === "breath") return ` style="--s:${num(shiftOf(mood, share, 0.5).scale)}"`;
    if (move?.kind === "comb") return ` style="--s:${num(shiftOf(mood, share, 0).turn)}deg"`;
    if (move?.kind === "flow") return ` style="--s:${num(1 / mix(0.62, 1, share))};animation-delay:-${num((move.seconds * i) / lines)}s"`;
    return "";
  };
  // Only a wave changes the lines themselves. Straight steps between eight of them are as good as the curve.
  const waves = move?.kind === "wave" ? Array.from({ length: 9 }, (_, k) => strokesOf(loopPose(mood, k / 8), { ...SPOT, lines, points: 72 }).slice(0, lines)) : [];
  const paths = weave.map((s, i) => {
    const d = waves.length ? waves.map((w) => polyline(w[i]!.runs[0]!, true)) : [curve(s.runs[0]!)];
    return `<path d="${d[0]}"${own(i / lines, i)}${waves.length ? `><animate attributeName="d" dur="${num(move!.seconds, 2)}s" repeatCount="indefinite" values="${d.join(";")}"/></path>` : "/>"}`;
  }).join("");
  return `${open(TITLES[mood], style)}<g class="a"><g id="w">${paths}</g></g><g class="b"><use href="#w" transform="scale(1 -1)"/></g></svg>\n`;
}

/** Keyframes at even steps, with something more at the first and the last. */
const steps = (count: number, at: (u: number) => string, first = "", last = "") =>
  Array.from({ length: count + 1 }, (_, k) => `${num((k / count) * 100, 1)}%{${at(k / count)}${k === 0 && first ? `;${first}` : k === count && last ? `;${last}` : ""}}`).join("");

/** A mood or an answer, still, in one colour or the theme's. */
export function stillSvg(mood: Mood, lines = 14, colour?: string): string {
  const pose = poseOf(mood);
  const { tone } = LOOKS[mood];
  const style = colour ? `svg{stroke:${colour}}` : `svg{stroke:${rgb(LIGHT_TONES[tone])}}@media(prefers-color-scheme:dark){svg{stroke:${rgb(DARK_TONES[tone])}}}`;
  const body = strokesOf(pose, { ...SPOT, lines, points: LOOKS[mood].thorn ? 216 : 96 })
    .map((s) => `<path stroke-width="${num(s.width, 2)}" opacity="${num(s.alpha, 2)}" d="${s.runs.map((run) => (run.length > 60 ? curve(run) : polyline(run))).join("")}"/>`)
    .join("");
  return `${open(TITLES[mood], style)}${body}</svg>\n`;
}

/**
 * An answer arriving: the lines run together into its mark. It plays with SMIL, which works inside an <img>, so in a
 * README too. `repeats` rests on the mark, then asks again; otherwise it plays once and stays.
 */
export function answerSvg(answer: Answer, { lines = 9, repeats = true } = {}): string {
  const STEPS = 17;
  const times = Array.from({ length: STEPS }, (_, k) => (k / (STEPS - 1)) * ANSWER_SECONDS);
  const total = ANSWER_SECONDS + (repeats ? REST : 0);
  const keys = [...times.map((t) => num(t / total, 4)), ...(repeats ? ["1"] : [])].join(";");
  const poses = answerPoses(answer, times, BOTH_TONES);
  const points = LOOKS[answer.from].thorn ? 108 : 72;
  const frames = poses.map((p) => strokesOf(p, { ...SPOT, lines, points, every: true }));
  const held = <T,>(v: T[]) => (repeats ? [...v, v.at(-1)!] : v);
  const animate = (name: string, values: string[]) =>
    values.every((v) => v === values[0]) ? "" : `<animate attributeName="${name}" dur="${num(total, 2)}s" ${repeats ? 'repeatCount="indefinite"' : 'fill="freeze"'} keyTimes="${keys}" values="${held(values).join(";")}"/>`;
  const body = frames[0]!.map((first, i) => {
    const line = frames.map((f) => f[i]!);
    const mark = i === lines * 2;
    // Once a line can't be seen, its shape needn't change.
    let shape = "";
    const shapes = line.map((s) => {
      if (s.alpha > 0.005 || !shape) shape = s.runs.map((run) => polyline(run, !mark && run.length > 60)).join("");
      return shape;
    });
    const alphas = line.map((s) => num(s.alpha, 2));
    const widths = line.map((s) => num(s.width, 2));
    // Its first frame is what shows where nothing plays.
    return `<path d="${shapes[0]}" opacity="${num(first.alpha, 2)}" stroke-width="${num(first.width, 2)}">${animate("d", shapes)}${animate("opacity", alphas)}${mark ? animate("stroke-width", widths) : ""}</path>`;
  }).join("");
  const tint = poses.map((p) => rgb(p.rgb));
  return `${open(TITLES[answer.to], "")}<g stroke="${tint[0]}">${animate("stroke", tint)}${body}</g></svg>\n`;
}
