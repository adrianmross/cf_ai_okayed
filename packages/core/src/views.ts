import { describeRule, lint, riskOf, sentenceFor, type Layer, type Policy, type Risk, type Targets, type Usage } from "@okayed/engine";
import { draftOf } from "./cards.ts";
import type { Store } from "./ports.ts";
import type { AgentRecord, AuditEntry, Card, ChatMessage, GrantRecord, Meta, RequestRecord, Snapshot } from "./records.ts";

const SHOWN = 60;
/** Live ones are never left out for being old, up to a number no honest agent reaches. */
const LIVE = 300;
const RISKS: Risk[] = ["low", "medium", "high", "critical"];

/** The newest few, and every live one whatever its age. `xs` is newest first. Past `LIVE`, the riskiest stay. */
function shown<T>(xs: T[], live: (x: T) => boolean, risk: (x: T) => Risk | undefined): T[] {
  const weight = (x: T) => RISKS.indexOf(risk(x) ?? "low");
  const keep = new Set([...xs.filter(live)].sort((a, b) => weight(b) - weight(a)).slice(0, LIVE));
  for (const x of xs) if (keep.size >= SHOWN) break; else if (!live(x)) keep.add(x);
  return xs.filter((x) => keep.has(x));
}

async function all<T>(store: Pick<Store, "list">, prefix: string): Promise<T[]> {
  return [...(await store.list<T>(prefix)).values()];
}

/** What the person's browser sees: newest first, with lapsed items shown as expired even before the Workflow catches up. */
export async function buildSnapshot(
  store: Pick<Store, "get" | "list">,
  who: { userId: string; issuer: string; drafter: string },
  meta: Meta,
  policy: Policy,
  targets: Targets,
  usage: Usage,
  now: number,
): Promise<Omit<Snapshot, "passkeys" | "approvers" | "packs" | "checks" | "gateways">> {
  const expiredIf = <T extends { status: string }>(r: T, lapsed: boolean): T => (lapsed ? { ...r, status: "expired" } : r);
  const cards = (await all<Card>(store, "card:")).sort((a, b) => b.createdAt - a.createdAt);
  const requests = (await all<RequestRecord>(store, "req:"))
    .map((r) => expiredIf(r, r.status === "pending" && r.request.exp <= now))
    .sort((a, b) => b.request.at - a.request.at);
  const grants = (await all<GrantRecord>(store, "grant:"))
    .map((g) => ({ ...expiredIf(g, g.status === "active" && g.grant.exp <= now), sentence: sentenceFor(draftOf(g.grant)) }))
    .sort((a, b) => b.grant.nbf - a.grant.nbf);
  const audit = [...((await store.get<AuditEntry[]>("audit")) ?? []).slice(-150), ...((await store.get<AuditEntry[]>("refused")) ?? [])];
  const agents = (await all<AgentRecord>(store, "agent:")).map(({ id, name, createdAt, workload, groups, key, ucan }) => ({ id, name, createdAt, ...(workload ? { workload } : {}), ...(groups?.length ? { groups } : {}), ...(key ? { key } : {}), ...(ucan ? { ucan } : {}) }));
  const describe = (l: Layer) => ({
    layer: l.name,
    rules: l.rules.map((r) => ({ id: r.id, text: describeRule(r, now, usage), effect: r.effect, ...(r.until !== undefined ? { until: r.until } : {}) })),
  });
  return {
    ...who,
    now,
    paused: meta.paused,
    ...(meta.stoppedAt !== undefined ? { stoppedAt: meta.stoppedAt } : {}),
    policy: { layers: policy.layers, budgets: policy.budgets ?? [], described: policy.layers.map(describe), warnings: lint(policy, now).map((w) => `${w.layer}/${w.rule}: ${w.message}`) },
    cards: shown(cards, (c) => c.status === "open" || c.status === "confirming", (c) => c.risk),
    requests: shown(requests, (r) => r.status === "pending", (r) => riskOf(r.request.act, r.request.res)),
    grants: shown(grants, (g) => g.status === "active", (g) => g.grant.risk),
    // Newest first; in the same second, in the order they were written.
    audit: audit.sort((a, b) => a.at - b.at).reverse(),
    chat: (await store.get<ChatMessage[]>("chat")) ?? [],
    agents,
    targets,
    usage,
  };
}
