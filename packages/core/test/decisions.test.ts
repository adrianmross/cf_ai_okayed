import { defaultPolicy, type Request } from "@okayed/engine";
import { describe, expect, it } from "vitest";
import { DECISION_PROVIDERS, DecisionDrafter, HeuristicDrafter, HttpDecider, chatCard, withDecisions, type ChoiceAnswer, type Decider, type Draft, type Drafter } from "../src/index.ts";
import { NOW, PR, TARGETS } from "./interpret.cases.ts";

const req = (id: string, act: string, res: string): Request => ({ id, aud: "agent:assistant", act, res: [res], why: "", at: NOW - 60, exp: NOW + 1800 });
const MERGE = req("r_182", "github.pr.merge", PR);
const STAGING = req("r_stg", "site.deploy", "site:okayed.dev/staging");
const PROD = req("r_prod", "site.deploy", "site:okayed.dev/production");

const ctx = (pending: Request[]) => ({ now: NOW, targets: TARGETS, actions: [], pending: pending.map((r) => ({ id: r.id, sentence: `${r.act} ${r.res}`, act: r.act, res: r.res })) });
const card = (said: string, draft: Draft, pending: Request[]) => chatCard("c", said, draft, { policy: defaultPolicy(), targets: TARGETS, pending, now: NOW });

function says(answers: Record<string, ChoiceAnswer> | Error) {
  const asked: Parameters<Decider["choose"]>[1][] = [];
  const decider: Decider = {
    name: "fake",
    choose: async (_s, q) => {
      asked.push(q);
      if (answers instanceof Error) throw answers;
      return answers;
    },
  };
  return { decider, asked };
}

function nextDrafter(draft: Draft) {
  const calls: string[] = [];
  const next: Drafter = { name: "next", draft: async (u) => (calls.push(u), draft), explain: async () => "because" };
  return { next, calls };
}

describe("DecisionDrafter", () => {
  it("a sure okay needs no other drafter, and picks among several requests", async () => {
    const { decider, asked } = says({ intent: { choice: "grant", p: 0.95 }, request: { choice: "request_2", p: 0.9 } });
    const { next, calls } = nextDrafter({ intent: "other", reply: "no" });
    const d = await new DecisionDrafter(decider, next).draft("okay, the live one", ctx([STAGING, PROD]));
    expect(d).toEqual({ intent: "grant", grant: { request: "r_prod" } });
    expect(calls).toEqual([]);
    expect(Object.keys(asked[0]!.request!.criteria)).toEqual(["request_1", "request_2", "unclear"]);
  });

  it("leaves an unclear or unsure request for the engine to ask about", async () => {
    for (const request of [{ choice: "unclear", p: 0.99 }, { choice: "request_2", p: 0.6 }]) {
      const pending = [STAGING, PROD];
      const d = await new DecisionDrafter(says({ intent: { choice: "grant", p: 0.95 }, request }).decider).draft("approve the deploy", ctx(pending));
      expect(d).toEqual({ intent: "grant", grant: {} });
      expect(card("approve the deploy", d, pending)).toMatchObject({ kind: "question" });
    }
  });

  it("hands over when it is unsure, silent or down", async () => {
    const unsure: (Record<string, ChoiceAnswer> | Error)[] = [{ intent: { choice: "other", p: 0.5 } }, {}, new Error("down")];
    for (const a of unsure) {
      const { next, calls } = nextDrafter({ intent: "grant", grant: { ttl: 60 } });
      expect(await new DecisionDrafter(says(a).decider, next).draft("x", ctx([]))).toEqual({ intent: "grant", grant: { ttl: 60 } });
      expect(calls).toEqual(["x"]);
    }
  });

  it("reads a rule from the words, and asks the next drafter only when they don't give one", async () => {
    const decider = says({ intent: { choice: "policy", p: 0.9 } }).decider;
    const plain = nextDrafter({ intent: "grant", grant: {} });
    expect(await new DecisionDrafter(decider, plain.next).draft("block all spending", ctx([]))).toEqual({ intent: "policy", policy: { rules: [{ effect: "deny", act: "spend.money" }] } });
    expect(plain.calls).toEqual([]);
    const rules: Draft = { intent: "policy", policy: { rules: [{ effect: "ask", act: "site.deploy" }] } };
    const vague = "from now on be careful with the website";
    expect(await new DecisionDrafter(decider, nextDrafter(rules).next).draft(vague, ctx([]))).toEqual(rules);
    expect(await new DecisionDrafter(decider, plain.next).draft(vague, ctx([]))).toEqual({ intent: "policy", policy: { rules: [] } });
  });

  it("answers small talk without another drafter", async () => {
    const { next, calls } = nextDrafter({ intent: "grant", grant: {} });
    expect(await new DecisionDrafter(says({ intent: { choice: "other", p: 0.9 } }).decider, next).draft("thanks!", ctx([MERGE]))).toMatchObject({ intent: "other" });
    expect(calls).toEqual([]);
  });

  it("a wrong answer can't widen anything", async () => {
    // It points at the production deploy, but the words say merge #182.
    const pending = [MERGE, PROD];
    const wrong = await new DecisionDrafter(says({ intent: { choice: "grant", p: 1 }, request: { choice: "request_2", p: 1 } }).decider).draft("I approve merging #182", ctx(pending));
    const c = card("I approve merging #182", wrong, pending);
    expect(c.draft).toMatchObject({ act: "github.pr.merge", res: [PR], uses: 1 });
    expect(c.beyond).toMatchObject([{ field: "request", asked: "r_prod" }]);
    // It calls small talk an okay, and a one-off okay a rule.
    const okay = await new DecisionDrafter(says({ intent: { choice: "grant", p: 1 } }).decider).draft("thanks!", ctx([MERGE]));
    expect(card("thanks!", okay, [MERGE]).kind).not.toBe("grant");
    const rule = await new DecisionDrafter(says({ intent: { choice: "policy", p: 1 } }).decider).draft("I approve merging #182", ctx([MERGE]));
    expect(card("I approve merging #182", rule, [MERGE]).rules ?? []).toEqual([]);
  });

  it("explains with the next drafter", async () => {
    expect(await new DecisionDrafter(says({}).decider, nextDrafter({ intent: "grant", grant: {} }).next).explain("f")).toBe("because");
  });
});

describe("HttpDecider", () => {
  const url = "http://localhost:8100/v1/systemone";
  /** A stand-in for the model's server, honoring the caller's timeout. */
  function serve(status: number, reply: unknown, delay = 0) {
    const seen: { headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const fake = (_url: string, init: RequestInit) => {
      seen.push({ headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) });
      return new Promise<Response>((ok, no) => {
        init.signal!.addEventListener("abort", () => no(init.signal!.reason));
        setTimeout(() => ok(Response.json(reply, { status })), delay);
      });
    };
    return { fetch: fake as unknown as typeof fetch, seen };
  }
  const q = { intent: { instructions: "which?", criteria: { a: "A", b: "B" } } };
  const answer = { answers: { intent: { type: "choice", choice: "a", probabilities: { a: 0.8, b: 0.2 }, confidence: 0.6 } } };

  it("sends state and a bearer key, and takes the option's probability over `confidence`", async () => {
    const { fetch, seen } = serve(200, answer);
    expect(await new HttpDecider({ url, model: "m", apiKey: "k", fetch }).choose("hi", q)).toEqual({ intent: { choice: "a", p: 0.8 } });
    expect(seen[0]!.headers.authorization).toBe("Bearer k");
    expect(seen[0]!.body).toEqual({ model: "m", state: "hi", questions: { intent: { type: "choice", instructions: "which?", criteria: { a: "A", b: "B" } } } });
  });

  it("speaks Gemini's variant", async () => {
    const { fetch, seen } = serve(200, answer);
    await new HttpDecider({ ...DECISION_PROVIDERS.gemini!, apiKey: "k", fetch }).choose("hi", q);
    expect(seen[0]!.headers).toMatchObject({ "x-goog-api-key": "k" });
    expect(seen[0]!.headers).not.toHaveProperty("authorization");
    expect(seen[0]!.body).toMatchObject({ model: "gemini-decision-1", input: "hi" });
    expect(seen[0]!.body).not.toHaveProperty("state");
  });

  it("speaks OpenAI's variant, with lists both ways", async () => {
    const { fetch, seen } = serve(200, { answers: [{ type: "choice", name: "intent", choice: "b", probabilities: [{ value: "a", probability: 0.1 }, { value: "b", probability: 0.9 }], confidence: 0.8 }] });
    expect(await new HttpDecider({ ...DECISION_PROVIDERS.openai!, apiKey: "k", fetch }).choose("hi", q)).toEqual({ intent: { choice: "b", p: 0.9 } });
    expect(seen[0]!.headers.authorization).toBe("Bearer k");
    expect(seen[0]!.body).toEqual({
      model: "gpt-6-luna",
      input: "hi",
      questions: [{ type: "choice", name: "intent", instructions: "which?", choices: [{ value: "a", description: "A" }, { value: "b", description: "B" }] }],
    });
    const refused = serve(200, { answers: [{ type: "refusal", name: "intent" }] });
    expect(await new HttpDecider({ ...DECISION_PROVIDERS.openai!, fetch: refused.fetch }).choose("hi", q)).toEqual({});
  });

  it("drops answers it can't use", async () => {
    for (const a of [{ choice: "zzz", probabilities: { zzz: 1 } }, { choice: "a" }, { choice: "a", probabilities: { a: 7 } }, { type: "choice", error: "invalid_question" }]) {
      const { fetch } = serve(200, { answers: { intent: a } });
      expect(await new HttpDecider({ url, model: "m", fetch }).choose("hi", q)).toEqual({});
    }
  });

  it("throws on errors and when it is too slow, so the next drafter reads the message", async () => {
    const down = serve(500, { error: "x" });
    await expect(new HttpDecider({ url, model: "m", fetch: down.fetch }).choose("hi", q)).rejects.toThrow("HTTP 500");
    const slow = serve(200, answer, 2000);
    await expect(new HttpDecider({ url, model: "m", fetch: slow.fetch, timeoutMs: 50 }).choose("hi", q)).rejects.toThrow();
  });
});

describe("withDecisions", () => {
  const h = new HeuristicDrafter();
  it("is off until a provider, or a URL and a model, are set", () => {
    expect(withDecisions(h, {})).toBe(h);
    expect(withDecisions(h, { DECISION_URL: "http://localhost:1/v1/systemone" })).toBe(h);
    expect(withDecisions(h, { DECISION_URL: "http://localhost:1/v1/systemone", DECISION_MODEL: "m" }).name).toBe("m (then: heuristic)");
  });

  it("takes a provider by name, with its model or another, and refuses an unknown one", () => {
    expect(withDecisions(h, { DECISION_PROVIDER: "typesafe" }).name).toBe("jev-latest (then: heuristic)");
    expect(withDecisions(h, { DECISION_PROVIDER: "decision-1", DECISION_MODEL: "Decision-1.0-Lux-9B" }).name).toBe("Decision-1.0-Lux-9B (then: heuristic)");
    expect(() => withDecisions(h, { DECISION_PROVIDER: "nope" })).toThrow("known: decision-1, openai, typesafe, gemini, vercel, openrouter");
  });
});
