import { DEFAULT_POSTURE, type Rule } from "@okayed/engine";

export interface PostureStop {
  id: "ask" | "cautious" | "balanced";
  name: string;
  /** What it does, in a few words. */
  says: string;
  rules: Rule[];
}

/** Where a person can start from, strictest first. */
export const POSTURES: PostureStop[] = [
  { id: "ask", name: "Ask always", says: "Everything asks you.", rules: [] },
  {
    id: "cautious",
    name: "Cautious",
    says: "Only reading goes ahead.",
    rules: [
      { id: "cautious:read", effect: "allow", act: "github.read", note: "reading is allowed" },
      { id: "cautious:spend", effect: "ask", act: "spend.money", note: "spending asks" },
    ],
  },
  { id: "balanced", name: "Balanced", says: "Only production and money ask you.", rules: DEFAULT_POSTURE },
];

/** The same whatever order its fields are in, so a rule that has been to the server and back still matches. */
const key = (x: unknown): string =>
  JSON.stringify(x, (_, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

const PRESET = new Set(POSTURES.flatMap((p) => p.rules.map(key)));

/** The rules a person wrote or changed: everything that isn't a preset's rule just as it came. */
export const ownRules = (rules: Rule[]): Rule[] => rules.filter((r) => !PRESET.has(key(r)));

/** Which stop these rules are at, how many are the person's own, and whether some of the stop's own rules were removed. */
export function postureOf(rules: Rule[]): { at: number; own: number; partial: boolean } {
  const ids = new Set(rules.map((r) => r.id));
  const as = new Set(rules.map(key));
  const kept = POSTURES.map((p) => p.rules.filter((r) => as.has(key(r))).length);
  // A stop whose rules are all here, as they came or changed, comes before one with only some of them.
  const whole = POSTURES.map((p, i) => kept[i]! > 0 && p.rules.every((r) => ids.has(r.id)));
  let at = 0;
  for (let i = 1; i < POSTURES.length; i++) {
    if (!kept[i]) continue;
    if (at === 0 || (whole[i] && !whole[at]) || (whole[i] === whole[at] && kept[i]! >= kept[at]!)) at = i;
  }
  return { at, own: ownRules(rules).length, partial: at > 0 && !whole[at] };
}

/** The rules after moving to a stop. Only presets' untouched rules are swapped; the person's own stay, and stand in for the one they changed. */
export function moveTo(rules: Rule[], stop: number): Rule[] {
  const own = ownRules(rules);
  const ids = new Set(own.map((r) => r.id));
  return [...POSTURES[stop]!.rules.filter((r) => !ids.has(r.id)), ...own];
}
