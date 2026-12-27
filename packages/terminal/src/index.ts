import { advance, clamp, DARK_TONES, glyphPoint, glyphStrokes, LIGHT_TONES, mix, poseOf, type Mood, type Point, type Pose, type Tones } from "@okayed/design/figure";

/** Two by four dots in a character: the bit each lights in Unicode's braille block. */
const DOTS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]] as const;

const TAU = Math.PI * 2;
const ESC = "\x1b[";

/** The figure as rows of braille, `rows` tall and twice as wide. No colour: that's `pose.rgb`. */
export function picture(pose: Pose, rows = 8): string[] {
  const cols = rows * 2;
  const size = rows * 4;
  const cells = new Uint8Array(cols * rows);
  const dot = (x: number, y: number) => {
    const [px, py] = [Math.round(x), Math.round(y)];
    if (px < 0 || py < 0 || px >= size || py >= size) return;
    cells[(py >> 2) * cols + (px >> 1)]! |= DOTS[py & 3]![px & 1 as 0 | 1]!;
  };
  const middle = (size - 1) / 2;
  const reach = size / 2 - 0.5;
  const line = (points: number, at: (k: number) => Point, thick = 0) => {
    let [x, y] = at(0);
    for (let k = 1; k <= points; k++) {
      const [nx, ny] = at(k);
      const steps = Math.max(1, Math.ceil(Math.hypot(nx - x, ny - y) * 2));
      for (let i = 0; i <= steps; i++) {
        const [px, py] = [middle + mix(x, nx, i / steps), middle + mix(y, ny, i / steps)];
        dot(px, py);
        if (thick > 0.4) for (const [dx, dy] of [[thick, 0], [-thick, 0], [0, thick], [0, -thick]] as const) dot(px + dx, py + dy);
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
      const r = (reach / (1 + pose.swell * 1.3)) * base * (1 - pose.breath * 0.12) * (1 + swell * mix(petal, thorn * 1.3, pose.thorn));
      const a = t + way * pose.turn * 0.5;
      const [gx, gy] = glyphPoint(pose.glyph, t);
      return [mix(r * Math.cos(a), gx * mark, f), mix(r * Math.sin(a), gy * mark, f)];
    });
  }
  const solid = clamp((pose.form - 0.5) / 0.5);
  if (solid > 0) for (const stroke of glyphStrokes(pose.glyph)) line(stroke.length - 1, (k) => [stroke[k]![0] * mark, stroke[k]![1] * mark], Math.min(2, (size / 24) * solid));
  return Array.from({ length: rows }, (_, y) => String.fromCodePoint(...Array.from(cells.subarray(y * cols, (y + 1) * cols), (c) => 0x2800 + c)));
}

export type Answered = "allowed" | "always" | "denied" | "expired";

const SAID: Record<Answered, [mark: string, words: string]> = { allowed: ["✓", "Allowed"], always: ["∞", "Always allowed"], denied: ["✕", "Not allowed"], expired: ["–", "Expired"] };

export interface WaitOptions {
  /** What's being asked, in plain words: "Deploy example.com to production?" */
  ask: string;
  /** Under it, such as where to answer. */
  note?: string;
  risk?: "low" | "medium" | "high" | "critical";
  rows?: number;
  theme?: "dark" | "light";
  out?: { write(text: string): unknown; isTTY?: boolean; columns?: number };
  env?: Record<string, string | undefined>;
}

export interface Waiting {
  /** Turns the figure into the answer, and resolves once it has. What's left is one line. */
  settle(answer: Answered, words?: string): Promise<void>;
  /** Stops without an answer and clears up after itself. */
  stop(): void;
}

// What's asked can come from an agent. Without its control characters it can't move the cursor, or draw an answer of its own.
const plain = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, " ").trim();
const fit = (text: string, width: number) => ([...text].length > width ? `${[...text].slice(0, Math.max(0, width - 1)).join("")}…` : text);

/**
 * Shows the figure while a person decides somewhere else, such as on their phone. It only shows: it can't answer.
 * In a pipe, in CI or with TERM=dumb it's two plain lines, the question and the answer.
 */
export function waitForOkay({ ask, note, risk = "low", rows = 8, theme = "dark", out = process.stdout, env = process.env }: WaitOptions): Waiting {
  const question = plain(ask);
  const under = note && plain(note);
  const lively = !!out.isTTY && !env.CI && env.TERM !== "dumb";
  const coloured = lively && !env.NO_COLOR;
  const tones: Tones = theme === "light" ? LIGHT_TONES : DARK_TONES;
  const at = poseOf(risk, tones);
  const paint = (text: string) => (coloured ? `${ESC}38;2;${at.rgb.map(Math.round).join(";")}m${text}${ESC}39m` : text);
  const bold = (text: string) => (coloured ? `${ESC}1m${text}${ESC}22m` : text);
  const faint = (text: string) => (coloured ? `${ESC}2m${text}${ESC}22m` : text);
  const line = (answer: Answered, words?: string) => `${paint(SAID[answer][0])} ${bold(fit(question, (out.columns || 80) - 24))}  ${faint(words ? plain(words) : SAID[answer][1])}\n`;

  if (!lively) {
    out.write(`? ${question}${under ? `  ${under}` : ""}\n`);
    return { settle: async (answer, words) => void out.write(line(answer, words)), stop() {} };
  }

  let mood: Mood = risk;
  let drawn = false;
  let done = false;
  const up = () => (drawn ? `${ESC}${rows}A\r` : "");
  const draw = () => {
    const room = Math.max(8, (out.columns || 80) - rows * 2 - 4);
    const middle = Math.floor((rows - 1) / 2);
    const body = picture(at, rows).map((row, y) => {
      const beside = y === middle ? bold(fit(question, room)) : y === middle + 1 && under ? faint(fit(under, room)) : "";
      return `${ESC}2K ${paint(row)}  ${beside}\n`;
    });
    // Drawn in one piece, where the terminal can hold a frame back until it's whole.
    out.write(`${ESC}?2026h${up()}${body.join("")}${ESC}?2026l`);
    drawn = true;
  };
  const show = () => void out.write(`${ESC}?25h`);
  out.write(`${ESC}?25l`);
  let before = performance.now();
  const step = () => {
    const now = performance.now();
    // In small steps, so a slow terminal doesn't jump.
    for (let left = Math.min(0.2, (now - before) / 1000); left > 0; left -= 1 / 60) advance(at, { mood, tones }, Math.min(left, 1 / 60));
    before = now;
    draw();
  };
  draw();
  const timer = setInterval(step, 50);
  const end = () => {
    done = true;
    clearInterval(timer);
    process.off("exit", show);
    out.write(`${up()}${ESC}0J`);
    show();
  };
  process.once("exit", show);
  return {
    async settle(answer, words) {
      if (done) return;
      mood = answer;
      await new Promise((r) => setTimeout(r, 1300));
      if (done) return;
      end();
      out.write(line(answer, words));
    },
    stop() {
      if (!done) end();
    },
  };
}
