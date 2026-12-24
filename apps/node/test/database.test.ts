import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDatabase } from "../src/database.ts";
import { PG, READ, boot, people } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "okayed-"));
afterAll(() => rmSync(dir, { recursive: true }));
const unique = () => Math.random().toString(16).slice(2);

describe.each([["sqlite", ":memory:"], ...(PG ? [["postgres", PG]] : [])])("%s", (_kind, url) => {
  const db = openDatabase(url!);
  afterAll(() => db.close());

  it("keeps people apart, lists in key order, and commits whole or not at all", async () => {
    const [a, b] = [db.store(unique()), db.store(unique())];
    await a.put("k", { n: 1, s: "a\u0000é" });
    expect(await a.get("k")).toEqual({ n: 1, s: "a\u0000é" });
    expect(await b.get("k")).toBeUndefined();
    await expect(
      a.transaction(async (tx) => {
        await tx.put("k", 2);
        await tx.put("p:%_", 3);
        expect(await tx.get("k")).toBe(2);
        throw new Error("nope");
      }),
    ).rejects.toThrow("nope");
    expect(await a.get("k")).toMatchObject({ n: 1 });
    await a.transaction(async (tx) => {
      for (const k of ["p:b", "p:B", "p:a_", "q:1"]) await tx.put(k, k);
      await tx.delete("k");
      expect([...(await tx.list("p:")).keys()]).toEqual(["p:B", "p:a_", "p:b"]);
    });
    expect([...(await a.list("p:")).keys()]).toEqual(["p:B", "p:a_", "p:b"]);
    expect(await a.get("k")).toBeUndefined();
  });

  it("tells whoever is watching when something changes, and not when it only reads", async () => {
    const [me, other] = [unique(), unique()];
    let heard = 0;
    const stop = db.watch(me, () => heard++);
    await expect.poll(async () => (await db.store(me).put("k", 1), heard)).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 50));
    heard = 0;
    await db.store(other).put("k", 1);
    await db.store(me).transaction((tx) => tx.get("k"));
    await new Promise((r) => setTimeout(r, 50));
    expect(heard).toBe(0);
    await db.store(me).transaction((tx) => tx.put("k", 2));
    await expect.poll(() => heard).toBe(1);
    stop();
  });

  it("keeps one timer per flow, soonest first", async () => {
    const [u, w] = [unique(), unique()];
    await db.timers.set({ at: 20, user: u, id: "x" });
    await db.timers.set({ at: 10, user: w, id: "y" });
    await db.timers.set({ at: 5, user: u, id: "x" });
    const mine = async (now: number) => (await db.timers.due(now, 1000)).filter((t) => [u, w].includes(t.user));
    expect(await mine(10)).toEqual([{ at: 5, user: u, id: "x" }, { at: 10, user: w, id: "y" }]);
    await db.timers.clear(u, "x");
    await db.timers.clear(w, "y");
    expect(await mine(1000)).toEqual([]);
  });
});

describe("SQLite in a file", () => {
  it("refuses a second process on the same file", async () => {
    const path = join(dir, "one.sqlite");
    const first = openDatabase(path);
    expect(() => openDatabase(path)).toThrow(/in use by another okayed/);
    await first.close();
    await openDatabase(path).close();
  });

  it("carries an approval over a restart", async () => {
    const db = join(dir, "restart.sqlite");
    const a = await boot({ db });
    const p = await people(a);
    const { body: asked } = await a.call("POST", `${p.u}/requests`, p.agent.token, READ);
    await a.stop();
    const b = await boot({ db });
    await b.call("POST", `${p.u}/cards/${asked.cardId}/confirm`, p.owner);
    expect((await b.call("GET", `${p.u}/requests/${asked.request.id}`, p.agent.token)).body.status).toBe("granted");
    await b.stop();
  });
});

describe.runIf(PG)("two servers on one Postgres", () => {
  it("act as one: asked on one, okayed on the other, live on both, used once", async () => {
    const [a, b] = [await boot({ db: PG! }), await boot({ db: PG! })];
    const p = await people(a);
    const live = await fetch(`${b.base}${p.u}/live`, { headers: { authorization: `Bearer ${p.owner}` } });
    const reader = live.body!.pipeThrough(new TextDecoderStream()).getReader();
    let seen = "";
    const until = async (what: string) => {
      while (!seen.includes(what)) seen += (await reader.read()).value;
    };
    await until("data: ");
    const { body: asked } = await a.call("POST", `${p.u}/requests`, p.agent.token, READ);
    await until(asked.cardId);

    await b.call("POST", `${p.u}/cards/${asked.cardId}/confirm`, p.owner);
    const { body: st } = await a.call("GET", `${p.u}/requests/${asked.request.id}`, p.agent.token);
    expect(st.status).toBe("granted");

    const uses = JSON.parse(st.grant.content).uses as number;
    const use = { event: st.grant, aud: p.agent.id, act: READ.act, res: READ.res[0], consume: true };
    const tries = await Promise.all(Array.from({ length: uses + 20 }, (_, i) => (i % 2 ? a : b).call("POST", `${p.u}/verify`, undefined, use)));
    expect(tries.filter((t) => t.body.ok)).toHaveLength(uses);
    await Promise.all([a.stop(), b.stop()]);
  });

  it("holds a rule's limit when both decide at once", async () => {
    const [a, b] = [await boot({ db: PG! }), await boot({ db: PG! })];
    const p = await people(a);
    await a.call("PUT", `${p.u}/policy`, p.owner, { rules: [{ id: "reads", effect: "allow", act: "github.read", budget: { uses: 3 } }] });
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).call("POST", `${p.u}/requests`, p.agent.token, READ)));
    const got = await Promise.all(all.map((r) => a.call("GET", `${p.u}/requests/${r.body.request.id}`, p.agent.token)));
    expect(got.filter((r) => r.body.status === "granted")).toHaveLength(3);
    await Promise.all([a.stop(), b.stop()]);
  });
});
