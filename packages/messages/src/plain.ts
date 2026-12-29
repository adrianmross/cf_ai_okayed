import { DENY, REVIEW, linkOf, wordsOf, type Ask, type Options } from "./ask.ts";

/** A text message: SMS, WhatsApp, Signal. The question and a link. */
export function text(ask: Ask, o: Options = {}): string {
  const w = wordsOf(ask, o);
  if (!w.open) return `${w.title}: ${w.line}`;
  return [o.detail === "private" ? `okayed: ${w.line}.` : `${w.title}: ${w.line}`, w.warning, ...w.items.map((i) => `- ${i}`), linkOf(ask)].filter(Boolean).join("\n");
}

export interface TerminalOptions extends Options {
  /** Colours, as ANSI codes. Leave them out when the output isn't a terminal, or `NO_COLOR` is set. */
  color?: boolean;
  /** Columns to wrap at. */
  width?: number;
  /** All on one line, for a status that's redrawn in place. Too long for the width, the question is cut, not the keys. */
  line?: boolean;
  /** What stands at its start while it waits: a frame of a spinner, to redraw the line with. */
  mark?: string;
}

/** A terminal: the question, and the keys your program reads. `r` opens the link, `n` says no. */
export function terminal(ask: Ask, { color = false, width = 72, line = false, mark = "●", ...o }: TerminalOptions = {}): string {
  const w = wordsOf(ask, o);
  const paint = (code: string, s: string) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);
  const wrap = (s: string, code = "", first = "  ", rest = first) => {
    const lines: string[] = [];
    for (const word of s.split(" ")) {
      const last = lines.at(-1);
      if (last !== undefined && last.length + 1 + word.length <= width - rest.length) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    return lines.map((l, i) => (i ? rest : first) + (code ? paint(code, l) : l)).join("\n");
  };
  const keys = `${paint("1", "r")} ${REVIEW.toLowerCase()}${w.deny ? `  ${paint("1", "n")} ${line ? "no" : DENY.toLowerCase()}` : ""}`;
  const dot = paint(w.high ? "31" : "34", mark);
  if (!w.open) {
    const [sign, code] = o.outcome === "allowed" ? ["✓", "32"] : [o.outcome === "denied" ? "✗" : "–", "2"];
    return `${paint(code!, sign!)} ${w.line} ${paint("2", w.title.toLowerCase())}`;
  }
  if (line) {
    const high = w.high ? "high risk" : "";
    const left = width - [...mark].length - 1 - (high ? high.length + 2 : 0) - 2;
    // Short of room, the question matters more than the keys' names.
    const brief = left - "r review  n no".length < 24;
    const room = left - (w.deny ? (brief ? "r/n" : "r review  n no") : brief ? "r" : "r review").length;
    const letters = [...w.line];
    const said = letters.length > room ? `${letters.slice(0, Math.max(0, room - 1)).join("").trimEnd()}…` : w.line;
    return `${dot} ${paint("1", said)}${high ? `  ${paint("31", high)}` : ""}  ${brief ? paint("1", w.deny ? "r/n" : "r") : keys}`;
  }
  return [
    `${dot} ${paint("2", w.title)}`,
    wrap(w.line, "1"),
    w.warning && wrap(w.warning, "31"),
    ...w.items.map((i) => wrap(i, "", "  • ", "    ")),
    w.reason && wrap(`“${w.reason}”`),
    w.limits && wrap(w.limits, "2"),
    "",
    `  ${keys}`,
  ].filter((l) => typeof l === "string").join("\n");
}

/** For a voice: a speaker, a car, a call, a screen reader. It can take a no; a yes needs the passkey. */
export function speech(ask: Ask, o: Options = {}): string {
  const w = wordsOf(ask, o);
  const say = (s: string) => s.replace(/\bPRs? #(\d+)/g, "pull request $1").replace(/#(\d+)/g, "number $1").replace(/(\w)\/(?=\w)/g, "$1 ").replace(/[“”"]/g, "");
  if (!w.open) return say(`${w.line}: ${w.title.toLowerCase()}.`);
  const list = w.items.length ? `${w.items.map((i, n) => (n && n === w.items.length - 1 ? `and ${i}` : i)).join(", ")}.` : "";
  return say([o.detail === "private" ? `${w.line}.` : `${w.title}: ${w.line}`, w.warning, list, `To allow it, open okayed.${w.deny ? " To stop it, say no." : ""}`].filter(Boolean).join(" "));
}
