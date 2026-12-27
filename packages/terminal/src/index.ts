import { advance, clamp, DARK_TONES, glyphPoint, glyphStrokes, LIGHT_TONES, mix, poseOf, type Point, type Pose, type Tones } from "@okayed/design/figure";
import { sealShape, type SealOf } from "@okayed/design/seal";
import { Dots } from "./braille.ts";
import { answerLine, ARRIVES, line, MARKS, type Answered, type Asking, type LineOptions } from "./line.ts";

export * from "./line.ts";

const TAU = Math.PI * 2;
const ESC = "\x1b[";

/** The figure as rows of braille, `rows` tall and twice as wide. No colour: that's `pose.rgb`. */
export function picture(pose: Pose, rows = 8): string[] {
  const dots = new Dots(rows * 2, rows);
  const size = dots.width;
  const middle = (size - 1) / 2;
  const reach = size / 2 - 0.5;
  const line = (points: number, at: (k: number) => Point, thick = 0) => {
    let [x, y] = at(0);
    for (let k = 1; k <= points; k++) {
      const [nx, ny] = at(k);
      const steps = Math.max(1, Math.ceil(Math.hypot(nx - x, ny - y) * 2));
      for (let i = 0; i <= steps; i++) {
        const [px, py] = [middle + mix(x, nx, i / steps), middle + mix(y, ny, i / steps)];
        dots.set(px, py);
        if (thick > 0.4) for (const [dx, dy] of [[thick, 0], [-thick, 0], [0, thick], [0, -thick]] as const) dots.set(px + dx, py + dy);
      }
      [x, y] = [nx, ny];
    }
  };
  // A dot is on or off and there are few of them, so it's two lines, not twenty-eight, with fewer and deeper petals.
  const f = clamp(pose.form * 1.4) ** 1.5;
  const mark = reach * 1.6;
  for (const [base, way] of [[1, 1], [0.52, -1]] as const) {
    if (way < 0 && pose.form > 0.3) continue;
    if (f >= 1) continue;
    const swell = pose.swell * (way > 0 ? 1.15 : 1.5);
    line(240, (k) => {
      const t = (k / 240) * TAU;
      const petal = Math.cos(8 * t);
      const thorn = 2 * ((1 + Math.cos(8 * t)) / 2) ** 3 - 0.6;
      const lift = 1 + pose.wave * 0.8 * Math.cos(t - way * pose.sway);
      const r = (reach / (1 + pose.swell * 1.3)) * base * (1 - pose.breath * pose.depth * 0.7) * (1 + swell * lift * mix(petal, thorn * 1.3, pose.thorn));
      const a = t + way * pose.turn * 0.5;
      const [gx, gy] = glyphPoint(pose.glyph, t);
      return [mix(r * Math.cos(a), gx * mark, f), mix(r * Math.sin(a), gy * mark, f)];
    });
  }
  const solid = clamp((pose.form - 0.5) / 0.5);
  if (solid > 0) for (const stroke of glyphStrokes(pose.glyph)) line(stroke.length - 1, (k) => [stroke[k]![0] * mark, stroke[k]![1] * mark], Math.min(2, (size / 24) * solid));
  return dots.toLines();
}

const SAID: Record<Answered, string> = { allowed: "Allowed", always: "Always allowed", denied: "Not allowed", expired: "Expired" };

export interface WaitOptions extends LineOptions {
  /** What's being asked, in plain words: "Deploy example.com to production?" */
  ask: string;
  /** After it, quieter, such as where to answer. */
  note?: string;
  /** What it's doing: asking at a risk ("low" unless you say), or something under way. */
  mood?: Asking;
  /** The action and its exact targets. The line then has that permission's own number of waves. */
  of?: SealOf;
  /** The round figure, this many rows tall, instead of one line. */
  tall?: number;
  theme?: "dark" | "light";
  out?: { write(text: string): unknown; isTTY?: boolean; columns?: number };
  env?: Record<string, string | undefined>;
}

export interface Waiting {
  /** Moves on to something else under way, with other words if you like: "checking", then "high", then "working". */
  now(mood: Asking, words?: { ask?: string; note?: string }): void;
  /** Turns it into the answer, and resolves once it has. What's left is one line. */
  settle(answer: Answered, words?: string): Promise<void>;
  /** Stops without an answer and clears up after itself. */
  stop(): void;
}

// What's asked can come from an agent. Without its control characters it can't move the cursor, or draw an answer of its own.
const plain = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").trim();
/** How many columns a character takes: two for East Asian ones and emoji. */
const wide = (c: string) => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u.test(c) ? 2 : /\p{Mark}/u.test(c) ? 0 : 1);
const widthOf = (text: string) => [...text].reduce((n, c) => n + wide(c), 0);
function fit(text: string, width: number): string {
  if (widthOf(text) <= width) return text;
  let out = "";
  let n = 1;
  for (const c of text) {
    if ((n += wide(c)) > width) break;
    out += c;
  }
  return width > 0 ? `${out}…` : "";
}

/** Whole waves for a permission: more petals, more waves. */
export const wavesOf = (of: SealOf): number => 1 + (sealShape(of).petals % 5) * 0.5;

/**
 * Shows the figure while a person decides somewhere else, such as on their phone: one line that moves, then its answer.
 * It only shows: it can't answer. In a pipe, in CI or with TERM=dumb it's two plain lines, the question and the answer.
 */
export function waitForOkay({ ask, note, mood = "low", of, tall, theme = "dark", out = process.stdout, env = process.env, cells = 8, waves = of ? wavesOf(of) : 2 }: WaitOptions): Waiting {
  let question = plain(ask);
  let under = note ? plain(note) : "";
  const lively = !!out.isTTY && !env.CI && env.TERM !== "dumb";
  const coloured = lively && !env.NO_COLOR;
  const tones: Tones = theme === "light" ? LIGHT_TONES : DARK_TONES;
  const at = poseOf(mood, tones);
  const shape = { cells, waves };
  const paint = (text: string) => (coloured ? `${ESC}38;2;${at.rgb.map(Math.round).join(";")}m${text}${ESC}39m` : text);
  const bold = (text: string) => (coloured ? `${ESC}1m${text}${ESC}22m` : text);
  const faint = (text: string) => (coloured ? `${ESC}2m${text}${ESC}22m` : text);
  // One column is left free: a full line would wrap, and then it couldn't be drawn over.
  const columns = () => (out.columns || 80) - 1;
  const beside = (lead: string, taken: number, end: string) => {
    const words = fit(question, columns() - taken);
    const rest = fit(end, columns() - taken - widthOf(words) - 2);
    return `${lead}${bold(words)}${rest.length > 1 ? `  ${faint(rest)}` : ""}`;
  };
  const last = (answer: Answered, words?: string) => `${beside(`${paint(MARKS[answer])} `, 2, words ? plain(words) : SAID[answer])}\n`;

  if (!lively) {
    out.write(`? ${question}${under ? `  ${under}` : ""}\n`);
    return {
      now() {},
      settle: async (answer, words) => void out.write(`${MARKS[answer]} ${question}  ${words ? plain(words) : SAID[answer]}\n`),
      stop() {},
    };
  }

  const began = performance.now();
  let state: Asking = mood;
  let answered: { as: Answered; at: number; words: string } | undefined;
  let drawn = false;
  let done = false;
  const rows = tall ? Math.max(3, Math.round(tall)) : 1;
  const up = () => (drawn && tall ? `${ESC}${rows}A\r` : "\r");
  const draw = () => {
    const t = (performance.now() - began) / 1000;
    let body: string;
    if (tall) {
      const middle = Math.floor((rows - 1) / 2);
      const room = columns() - rows * 2 - 3;
      body = picture(at, rows).map((row, y) => `${ESC}2K ${paint(row)}  ${y === middle ? bold(fit(question, room)) : y === middle + 1 ? faint(fit(answered?.words ?? under, room)) : ""}\n`).join("");
    } else {
      const strip = answered ? answerLine(answered.as, (t - answered.at) / ARRIVES[answered.as], state, t, shape) : line(state, t, shape);
      body = `${beside(`${paint(strip)} `, cells + 1, answered?.words ?? under)}${ESC}K`;
    }
    // Drawn in one piece, where the terminal can hold a frame back until it's whole.
    out.write(`${ESC}?2026h${up()}${body}${ESC}?2026l`);
    drawn = true;
  };
  const show = () => void out.write(`${ESC}?25h`);
  out.write(`${ESC}?25l`);
  let before = performance.now();
  const step = () => {
    const now = performance.now();
    // In small steps, so a slow terminal doesn't jump.
    for (let left = Math.min(0.2, (now - before) / 1000); left > 0; left -= 1 / 60) advance(at, { mood: answered?.as ?? state, tones }, Math.min(left, 1 / 60));
    before = now;
    draw();
  };
  draw();
  const timer = setInterval(step, 60);
  const end = () => {
    done = true;
    clearInterval(timer);
    process.off("exit", show);
    out.write(`${up()}${ESC}0J`);
    show();
  };
  process.once("exit", show);
  return {
    now(next, words) {
      if (done || answered) return;
      state = next;
      if (words?.ask) question = plain(words.ask);
      if (words?.note !== undefined) under = plain(words.note);
    },
    async settle(answer, words) {
      if (done || answered) return;
      answered = { as: answer, at: (performance.now() - began) / 1000, words: words ? plain(words) : SAID[answer] };
      await new Promise((r) => setTimeout(r, (tall ? 1.3 : ARRIVES[answer]) * 1000));
      if (done) return;
      end();
      // The colour it was on its way to, whatever the clock did.
      at.rgb = [...tones[answer === "allowed" || answer === "always" ? "allow" : "quiet"]];
      out.write(last(answer, words));
    },
    stop() {
      if (!done) end();
    },
  };
}
