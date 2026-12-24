import { HeuristicDrafter } from "@okayed/core";
import { describe, expect, it } from "vitest";
import { WorkersAIDecider, WorkersAIDrafter, withWorkerDecisions } from "../src/adapters.ts";

const ctx = { now: 0, targets: { repos: [], prs: [], sites: [], agents: [] }, pending: [], actions: [] };

function fakeAi(response: unknown) {
  const calls: unknown[] = [];
  return { calls, ai: { run: async (_m: string, input: unknown) => (calls.push(input), { response }) } as unknown as Ai };
}

describe("WorkersAIDrafter", () => {
  it("asks Llama 3.3 for JSON and passes the draft through", async () => {
    const { ai, calls } = fakeAi({ intent: "grant", grant: { act: "github.pr.merge", res: ["github:a/b/pull/1@" + "a".repeat(40)] } });
    const d = await new WorkersAIDrafter(ai, "@cf/meta/llama-3.3-70b-instruct-fp8-fast").draft("I approve merging #1", ctx);
    expect(d).toMatchObject({ intent: "grant", grant: { act: "github.pr.merge" } });
    expect((calls[0] as { response_format: { type: string } }).response_format.type).toBe("json_schema");
  });

  it("parses string responses and policy intents", async () => {
    const { ai } = fakeAi(JSON.stringify({ intent: "policy", policy: { rules: [{ effect: "ask", act: "spend.money" }] } }));
    expect(await new WorkersAIDrafter(ai, "m").draft("ask me before spending", ctx)).toMatchObject({ intent: "policy" });
  });

  it("throws on junk so the fallback drafter takes over", async () => {
    const { ai } = fakeAi("not json");
    await expect(new WorkersAIDrafter(ai, "m").draft("x", ctx)).rejects.toThrow();
  });
});

describe("WorkersAIDecider", () => {
  const q = { intent: { instructions: "which?", criteria: { a: "A", b: "B" } } };
  const answers = { intent: { type: "choice", choice: "a", probabilities: { a: 0.9, b: 0.1 } } };
  const fake = (reply: () => Promise<unknown>) => {
    const calls: unknown[][] = [];
    return { calls, ai: { run: (...c: unknown[]) => (calls.push(c), reply()) } as unknown as Ai };
  };

  it("asks Clef on the binding, through the AI Gateway when there is one", async () => {
    const { ai, calls } = fake(async () => ({ answers }));
    expect(await new WorkersAIDecider(ai, undefined, "gw").choose("hi", q)).toEqual({ intent: { choice: "a", p: 0.9 } });
    expect(calls[0]).toEqual(["@cf/cloudflare/clef-flash", { model: "clef-flash", state: "hi", questions: { intent: { type: "choice", ...q.intent } } }, { gateway: { id: "gw" } }]);
  });

  it("asks Jev by its own id, and gives up on a slow reply", async () => {
    const { ai, calls } = fake(async () => ({ answers }));
    await new WorkersAIDecider(ai, "typesafe/jev").choose("hi", q);
    expect(calls[0]![1]).not.toHaveProperty("model");
    await expect(new WorkersAIDecider(fake(() => new Promise(() => {})).ai, undefined, undefined, 20).choose("hi", q)).rejects.toThrow("no reply in 20 ms");
  });

  it("is what DECISION_PROVIDER=cloudflare picks, and off without the binding", () => {
    const h = new HeuristicDrafter();
    expect(withWorkerDecisions(h, { AI: fake(async () => ({})).ai, DECISION_PROVIDER: "cloudflare" }).name).toBe("cloudflare/clef-flash (then: heuristic)");
    expect(withWorkerDecisions(h, { DECISION_PROVIDER: "cloudflare" })).toBe(h);
    expect(withWorkerDecisions(h, { DECISION_PROVIDER: "vercel" }).name).toBe("typesafe-ai/jev (then: heuristic)");
    expect(withWorkerDecisions(h, {})).toBe(h);
  });
});
