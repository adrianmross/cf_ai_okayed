import { CATALOG, defaultPolicy, describeRequestSentence } from "@okayed/engine";
import { OpenAICompatibleDrafter, chatCard, type Draft, type Drafter } from "../src/index.ts";
import { CASES, NOW, TARGETS, type Case } from "./interpret.cases.ts";

/**
 * Scores any `Drafter` on the interpretation cases, whatever model or provider is behind it. A reply the app can't
 * use is the model's miss. A call that never got a reply (bad credentials, rate limit, network) says nothing about
 * the model, so the drafter gets no score at all.
 */

export interface Run {
  intent: number;
  outcome: number;
  /** Replies that weren't a draft. In the app the heuristic answers these; here they miss both columns. */
  unusable: number;
}

export interface Row {
  drafter: string;
  runs: Run[];
  /** Average number of things the engine had to cut from correct drafts: lower means closer to the words. */
  cuts: number;
  p50: number;
  misses: string[];
  /** Why there is no score: a call failed. */
  incomplete?: string;
}

export interface ScoreOptions {
  /** Models aren't fully repeatable even at temperature 0, so each run is reported. Default 1. */
  runs?: number;
  /** Waits before retrying a failed call, in ms. */
  backoff?: number[];
  /** Longest to wait for one reply, in ms. */
  timeout?: number;
  cases?: Case[];
}

/** The reply arrived but wasn't a draft: not JSON, or Workers AI's JSON mode gave up on the schema. */
const isUnusable = (e: unknown) => e instanceof SyntaxError || (e instanceof Error && /^no draft$|JSON Mode couldn.t be met/i.test(e.message));

async function within<T>(ms: number, p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no reply in ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The draft, or null for an unusable reply. Throws once the retries are spent. */
async function ask(d: Drafter, c: Case, times: number[], backoff: number[], timeout: number): Promise<Draft | null> {
  const ctx = { now: NOW, targets: TARGETS, actions: Object.keys(CATALOG), pending: c.pending.map((r) => ({ id: r.id, sentence: describeRequestSentence(r), act: r.act, res: r.res })) };
  for (let attempt = 0; ; attempt++) {
    const t0 = performance.now();
    try {
      const draft = await within(timeout, d.draft(c.said, ctx));
      times.push(performance.now() - t0);
      return draft;
    } catch (e) {
      if (isUnusable(e)) {
        times.push(performance.now() - t0);
        return null;
      }
      const wait = backoff[attempt];
      if (wait === undefined) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

export async function score(d: Drafter, { runs = 1, backoff = [2_000, 10_000], timeout = 60_000, cases = CASES }: ScoreOptions = {}): Promise<Row> {
  const policy = defaultPolicy();
  const times: number[] = [];
  const misses = new Map<string, number>();
  const row: Row = { drafter: d.name, runs: [], cuts: 0, p50: 0, misses: [] };
  let cuts = 0;
  for (let i = 0; i < runs; i++) {
    const run: Run = { intent: 0, outcome: 0, unusable: 0 };
    for (const c of cases) {
      let draft: Draft | null;
      try {
        draft = await ask(d, c, times, backoff, timeout);
      } catch (e) {
        return { ...row, runs: [], incomplete: `run ${i + 1}, “${c.said}”: ${e instanceof Error ? e.message : String(e)}` };
      }
      let got = "an unusable reply";
      if (draft) {
        if (draft.intent === c.intent) run.intent++;
        const card = chatCard("c_eval", c.said, draft, { policy, targets: TARGETS, pending: c.pending, now: NOW });
        if (c.ok(card)) {
          run.outcome++;
          cuts += card.beyond.length;
          if (draft.intent === c.intent) continue;
          got = "the right outcome";
        } else got = `${card.kind}: ${card.sentence}`;
        if (draft.intent !== c.intent) got += ` (read as ${draft.intent}, not ${c.intent})`;
      } else run.unusable++;
      const miss = `“${c.said}” → expected ${c.expect}; got ${got}`;
      misses.set(miss, (misses.get(miss) ?? 0) + 1);
    }
    row.runs.push(run);
  }
  times.sort((a, b) => a - b);
  const correct = row.runs.reduce((n, r) => n + r.outcome, 0);
  row.cuts = correct ? cuts / correct : 0;
  row.p50 = times[Math.floor(times.length / 2)] ?? 0;
  row.misses = [...misses].map(([m, n]) => (runs > 1 ? `${m} [${n} of ${runs} runs]` : m));
  return row;
}

/** A Markdown table, one row per drafter; with several runs, each run's score in order. */
export function report(rows: Row[], n = CASES.length): string {
  const cell = (r: Row, k: keyof Run, of = "") => (r.incomplete ? "not scored" : r.runs.map((x) => `${x[k]}${of}`).join(", "));
  const lines = ["| Drafter | Intent | Outcome | Unusable replies | Cuts per correct draft | p50 |", "|---|---|---|---|---|---|"];
  for (const r of rows) {
    const rest = r.incomplete ? "– | –" : `${r.cuts.toFixed(2)} | ${r.p50 < 1 ? "<1" : Math.round(r.p50)} ms`;
    lines.push(`| ${r.drafter} | ${cell(r, "intent", `/${n}`)} | ${cell(r, "outcome", `/${n}`)} | ${cell(r, "unusable")} | ${rest} |`);
  }
  for (const r of rows) {
    if (r.incomplete) lines.push("", `${r.drafter} was not scored, because a call failed: ${r.incomplete}`);
    else if (r.misses.length) lines.push("", `${r.drafter} misses:`, ...r.misses.map((m) => `- ${m}`));
  }
  return lines.join("\n");
}

type Env = Record<string, string | undefined>;

export const env: Env = (globalThis as { process?: { env: Env } }).process?.env ?? {};

/** The specs in EVAL_MODELS: `<provider>:<model>`, comma-separated. */
export const specs = (e: Env = env): string[] => (e.EVAL_MODELS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

/** How many times to run each model: EVAL_RUNS, or `fallback`. */
export function runCount(fallback: number, e: Env = env): number {
  const n = Number(e.EVAL_RUNS || fallback);
  if (!Number.isInteger(n) || n < 1) throw new Error(`EVAL_RUNS must be a whole number from 1, not ${e.EVAL_RUNS}`);
  return n;
}

/** The drafter a spec names. A new provider goes here and is scored like the rest. */
export function drafterFor(spec: string, e: Env = env): Drafter {
  const need = (k: string) => {
    const v = e[k];
    if (!v) throw new Error(`${spec} needs ${k}`);
    return v;
  };
  const [provider, ...rest] = spec.split(":");
  const model = rest.join(":");
  if (!model) throw new Error(`EVAL_MODELS takes <provider>:<model>, not ${spec}`);
  switch (provider) {
    case "cf":
      return new OpenAICompatibleDrafter({ baseUrl: `https://api.cloudflare.com/client/v4/accounts/${need("CLOUDFLARE_ACCOUNT_ID")}/ai/v1`, apiKey: need("CLOUDFLARE_API_TOKEN"), model, name: model.replace(/^@cf\//, "") });
    case "openai":
      return new OpenAICompatibleDrafter({ baseUrl: "https://api.openai.com/v1", apiKey: need("OPENAI_API_KEY"), model, temperature: null });
    case "compat":
      return new OpenAICompatibleDrafter({ baseUrl: e.OPENAI_BASE_URL ?? "http://localhost:11434/v1", apiKey: e.OPENAI_API_KEY, model });
    case "workers-ai":
      throw new Error(`${spec} needs the Workers AI binding: run it with pnpm eval:interpret`);
    default:
      throw new Error(`unknown provider in EVAL_MODELS: ${spec}`);
  }
}
