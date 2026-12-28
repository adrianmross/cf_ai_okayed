import { describe, expect, it } from "vitest";
import { DurableLifecycle, HeuristicDrafter, KeySigner, ManualClock, MemoryStore, MemoryTimers, OkayedService, cryptoRandom, type Snapshot } from "../src/index.ts";

/** A process: its own service and lifecycle, over a store and timers it shares with the others. */
function world() {
  const store = new MemoryStore();
  const timers = new MemoryTimers();
  const clock = new ManualClock(1_800_000_000);
  const boot = () => {
    const lifecycle = new DurableLifecycle({ userId: "u", store, timers, clock, random: cryptoRandom });
    const svc = new OkayedService({ userId: "u", store, clock, signer: KeySigner.forUser("44".repeat(32), "u"), drafter: new HeuristicDrafter(), lifecycle, random: cryptoRandom });
    lifecycle.target = svc;
    const tick = async () => {
      for (const t of await timers.due(clock.now(), 100)) await lifecycle.advance(t.id);
    };
    return { svc, lifecycle, tick };
  };
  return { store, timers, clock, boot };
}

const READ = { act: "github.read", res: ["github:acme/web"], why: "notes" };

async function asked() {
  const w = world();
  const a = w.boot();
  await a.svc.claim();
  await a.svc.setRules([]);
  const { id: agent } = await a.svc.addAgent("ci");
  const out = await a.svc.submitRequest(agent, READ);
  expect(out.status).toBe("pending");
  return { ...w, a, agent, card: out.cardId!, request: out.request.id };
}

const grants = (s: Snapshot) => s.grants.map((g) => g.status);

describe("DurableLifecycle", () => {
  it("issues on one process what another was asked, and expires it on a third", async () => {
    const w = await asked();
    const b = w.boot();
    await b.svc.confirm(w.card);
    const st = await b.svc.requestStatus(w.agent, w.request);
    expect(st?.status).toBe("granted");
    const exp = (JSON.parse(st!.grant!.content) as { exp: number }).exp;
    await w.clock.advance(exp - w.clock.now());
    const c = w.boot();
    await c.tick();
    expect(grants(await c.svc.snapshot())).toEqual(["expired"]);
    // Nothing is left behind.
    expect((await w.store.list("flow")).size).toBe(0);
    expect(await w.timers.due(Number.MAX_SAFE_INTEGER, 10)).toEqual([]);
  });

  it("lapses a request nobody answered, after a restart", async () => {
    const w = await asked();
    await w.clock.advance(30 * 60);
    const b = w.boot();
    await b.tick();
    expect((await b.svc.snapshot()).cards.map((c) => c.status)).toEqual(["lapsed"]);
    expect((await b.svc.requestStatus(w.agent, w.request))?.status).toBe("expired");
  });

  it("declines, and ends when a grant is taken back", async () => {
    const w = await asked();
    await w.a.svc.deny(w.card);
    expect((await w.a.svc.requestStatus(w.agent, w.request))?.status).toBe("denied");
    const again = await w.a.svc.submitRequest(w.agent, READ);
    await w.a.svc.confirm(again.cardId!);
    await w.boot().svc.stop();
    expect(grants(await w.a.svc.snapshot())).toEqual(["revoked"]);
    expect((await w.store.list("flow")).size).toBe(0);
  });

  it("issues once when several processes carry the same flow on at once", async () => {
    const w = await asked();
    const procs = [w.boot(), w.boot(), w.boot()];
    await Promise.all([w.a.svc.confirm(w.card), ...procs.flatMap((p) => [p.lifecycle.advance(w.card), p.lifecycle.advance(w.card)])]);
    expect(grants(await w.a.svc.snapshot())).toEqual(["active"]);
    expect((await w.a.svc.snapshot()).audit.filter((e) => e.type === "grant")).toHaveLength(1);
  });

  it("picks up a decision whose process died before acting on it", async () => {
    const w = await asked();
    const dying = w.boot();
    dying.lifecycle.advance = async () => undefined;
    await dying.svc.confirm(w.card);
    expect((await w.a.svc.requestStatus(w.agent, w.request))?.status).toBe("pending");
    await w.boot().tick();
    expect((await w.a.svc.requestStatus(w.agent, w.request))?.status).toBe("granted");
  });

  it("waits out a dead holder's lease, then carries on", async () => {
    const w = await asked();
    const flow = (await w.store.get<Record<string, unknown>>(`flow:${w.card}`))!;
    await w.store.put(`flow:${w.card}`, { ...flow, lease: { by: "dead", until: w.clock.now() + 30 } });
    await w.a.svc.confirm(w.card);
    expect((await w.a.svc.requestStatus(w.agent, w.request))?.status).toBe("pending");
    await w.clock.advance(31);
    await w.boot().tick();
    expect((await w.a.svc.requestStatus(w.agent, w.request))?.status).toBe("granted");
  });

  it("tries again after a step fails", async () => {
    const w = await asked();
    const b = w.boot();
    const issue = b.svc.issue.bind(b.svc);
    let fails = 1;
    b.svc.issue = async (...a) => {
      if (fails-- > 0) throw new Error("the database went away");
      return issue(...a);
    };
    const error = console.error;
    console.error = () => undefined;
    await b.svc.confirm(w.card);
    console.error = error;
    await w.clock.advance(10);
    await b.tick();
    expect((await b.svc.requestStatus(w.agent, w.request))?.status).toBe("granted");
  });

  it("keeps a decision that arrives before its flow has started", async () => {
    const w = await asked();
    await w.store.delete(`flow:${w.card}`);
    await w.a.svc.confirm(w.card);
    await w.a.lifecycle.start(w.card, { userId: "u", proposalId: w.card, waitSeconds: 60, auto: false });
    expect((await w.a.svc.requestStatus(w.agent, w.request))?.status).toBe("granted");
  });
});
