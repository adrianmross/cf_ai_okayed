import { describe, expect, it } from "vitest";
import { HeuristicDrafter, type Draft, type Drafter } from "../src/index.ts";
import { CASES } from "./interpret.cases.ts";
import { drafterFor, report, runCount, score, specs } from "./interpret.score.ts";

/**
 * Compares drafters on the same cases. The heuristic always runs and guards a baseline; models run when configured:
 *
 *   EVAL_MODELS="openai:gpt-5-mini" OPENAI_API_KEY=… pnpm --filter @okayed/core test interpret
 *   EVAL_MODELS="compat:llama3.3" OPENAI_BASE_URL=http://localhost:11434/v1 …
 *
 * `pnpm eval:interpret` (apps/worker/eval) scores the deployed model through the Workers AI binding.
 */
describe("interpreting people", () => {
  it("the heuristic holds its baseline", async () => {
    const r = await score(new HeuristicDrafter());
    console.log(report([r]));
    expect(r.runs[0]!.outcome).toBeGreaterThanOrEqual(BASELINE.outcome);
    expect(r.runs[0]!.intent).toBeGreaterThanOrEqual(BASELINE.intent);
  });

  const models = specs();
  it.skipIf(models.length === 0)("models, side by side", { timeout: 1_800_000 }, async () => {
    const drafters = models.map((s) => drafterFor(s));
    const rows = [await score(new HeuristicDrafter())];
    for (const d of drafters) rows.push(await score(d, { runs: runCount(1) }));
    console.log(report(rows));
    expect(rows.filter((r) => r.incomplete).map((r) => r.incomplete)).toEqual([]);
  });
});

describe("scoring a drafter", () => {
  const fake = (draft: (said: string) => Promise<Draft>): Drafter => ({ name: "fake", draft, explain: async () => null });

  it("gives no score when a call fails, rather than counting the failure as an answer", async () => {
    let calls = 0;
    const r = await score(fake(async () => { calls++; throw new Error("fake: HTTP 401"); }), { backoff: [0, 0] });
    expect(calls).toBe(3);
    expect(r).toMatchObject({ runs: [], incomplete: expect.stringContaining("HTTP 401") });
    expect(report([r])).toContain("| fake | not scored | not scored | not scored |");
  });

  it("retries a call that failed once", async () => {
    let calls = 0;
    const h = new HeuristicDrafter();
    const flaky = fake(async (said) => { if (calls++ === 0) throw new Error("fake: HTTP 429"); return h.draft(said, { now: 0, targets: { repos: [], prs: [], sites: [], agents: [] }, actions: [], pending: [] }); });
    expect((await score(flaky, { backoff: [0], cases: CASES.slice(0, 1) })).runs).toEqual([{ intent: 1, outcome: 1, unusable: 0 }]);
  });

  it("gives up on a call that never answers", async () => {
    const r = await score(fake(() => new Promise(() => {})), { backoff: [], timeout: 5 });
    expect(r.incomplete).toContain("no reply in 5 ms");
  });

  it("counts an unusable reply as a miss in both columns, even where no grant is the right outcome", async () => {
    for (const e of [new SyntaxError("Unexpected token"), new Error("no draft"), new Error("5024: JSON Mode couldn't be met")]) {
      const r = await score(fake(async () => { throw e; }));
      expect(r.runs).toEqual([{ intent: 0, outcome: 0, unusable: CASES.length }]);
    }
  });

  it("reports every run, and how often each miss happened", async () => {
    let calls = 0;
    const r = await score(fake(async () => (calls++ === 1 ? { intent: "other", reply: "Sure." } : { intent: "grant", grant: {} })), { runs: 3, cases: CASES.slice(0, 1) });
    expect(r.runs.map((x) => x.outcome)).toEqual([1, 0, 1]);
    expect(r.misses).toEqual([expect.stringContaining("(read as other, not grant) [1 of 3 runs]")]);
    expect(report([r], 1)).toContain("| fake | 1/1, 0/1, 1/1 | 1/1, 0/1, 1/1 | 0, 0, 0 |");
  });

  it("refuses a model it can't run as asked", () => {
    expect(() => drafterFor("cf:@cf/meta/llama", {})).toThrow("needs CLOUDFLARE_ACCOUNT_ID");
    expect(() => drafterFor("nope:model", {})).toThrow("unknown provider");
    expect(() => drafterFor("gpt-5-mini", {})).toThrow("<provider>:<model>");
    expect(() => runCount(3, { EVAL_RUNS: "0" })).toThrow("EVAL_RUNS");
  });
});

/** What the heuristic gets today; raise it when it improves. */
const BASELINE = { outcome: 17, intent: 18 };
