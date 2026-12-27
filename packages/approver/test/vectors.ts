/** The published test vectors. Fixed keys, times and signing randomness, so they never vary. */
import { bytesToHex, publicKeyOf, signEvent } from "@okayed/grant";
import { answerTemplate, bindingFor, challengeHex, checkApproval, type PushedApproval, type Verdict } from "../src/index.ts";

export function vectors() {
  const now = 1_761_735_600;
  const key = new Uint8Array(32).fill(7);
  const aux = new Uint8Array(32);
  const pr = "github:acme/web/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567";
  const merge = { aud: "agent:assistant", act: "github.pr.merge", res: [pr], when: [{ c: "checks.pass" }], nbf: now, exp: now + 900, uses: 1, risk: "high" as const, from: { utterance: "", request: "r_7d1e0a92c4b85f36" } };
  const sentence = "Lets assistant merge PR #182 in acme/web at 3f9a1c2, only if its checks pass, once, within the next 15 minutes.";
  const item: PushedApproval = { v: 0, card: "c_5b0e6f1a2c3d4e5f", binding: bindingFor("c_5b0e6f1a2c3d4e5f", merge, "b3a9e0f1c2d34e5f"), draft: merge, sentence, why: "Reviewed, CI is green", at: now, exp: now + 1800 };
  const send = (draft: unknown, over: Partial<PushedApproval> = {}): PushedApproval => ({ ...item, draft: draft as never, binding: bindingFor(item.card, draft, item.binding.nonce), ...over });

  const rules = [{ id: "p_1", effect: "allow" as const, act: "site.deploy", res: "site:*/staging", until: now + 14 * 86400 }];
  const cases: { name: string; item: unknown }[] = [
    { name: "a permission", item },
    { name: "rules", item: send(rules, { sentence: "Change your rules: Allow deploying sites in staging on any site for 14 days." }) },
    { name: "okayed's sentence says less than the draft", item: { ...item, sentence: "Lets assistant read acme/web, once, within the next 15 minutes." } },
    { name: "a member this version doesn't know", item: send({ ...merge, region: "eu" }) },
    { name: "the draft was changed", item: { ...item, draft: { ...merge, uses: 50 } } },
    { name: "the binding is for another card", item: { ...item, card: "c_0000000000000000" } },
    { name: "no draft", item: (({ draft: _d, ...rest }) => rest)(item) },
    { name: "expired", item: { ...item, exp: now } },
    { name: "a hidden character in a resource", item: send({ ...merge, res: ["site:example.com\u202e/production"] }) },
    { name: "no resources", item: send({ ...merge, res: [] }) },
  ];

  const answer = (verdict: Verdict) => signEvent(answerTemplate({ v: 0, binding: item.binding, verdict }, now + 5), key, aux);
  return {
    about: "Test vectors for docs/approver-standard.md. The key is public: never use it for anything else.",
    now,
    secretKey: bytesToHex(key),
    publicKey: publicKeyOf(key),
    challenge: challengeHex(item.binding),
    answers: { allow: answer("allow"), deny: answer("deny") },
    inboxAuth: signEvent({ kind: 27235, created_at: now, tags: [["u", "https://okayed.example/api/u/0123456789abcdef0123456789abcdef/approvers/inbox"], ["method", "GET"]], content: "" }, key, aux),
    checks: cases.map((c) => {
      const r = checkApproval(c.item, now);
      return { ...c, expect: r.ok ? { ok: true, sentence: r.sentence, risk: r.risk, also: r.also, wordingDiffers: r.okayedSays !== undefined } : { ok: false } };
    }),
  };
}

