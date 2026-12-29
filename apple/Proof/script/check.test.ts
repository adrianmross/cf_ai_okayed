import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { alsoSign, bytesToHex, challengeSeal, newChallenge, packRest, statusEvent, signEvent, KIND } from "@okayed/grant";
import { describe, expect, it } from "vitest";
import { KEY, PERMISSIONS, sealBytes, STRANGER, unlinkedBytes, type Holds, type Stands } from "../../../apps/scan/src/data.ts";
import { bundled, OUT } from "./build.mjs";
import type { Answer } from "./check.ts";

// The script as the phone runs it: a context with JavaScript in it and nothing of a browser's or Node's.
const script = readFileSync(OUT, "utf8");
const context = createContext({ random: (n: number) => [...randomBytes(n)] });
runInContext(script, context);
const ask = <T = Answer>(call: string, ...args: (string | undefined)[]) =>
  new Promise<T>((done, failed) => {
    (context as { ask: (...a: unknown[]) => void }).ask(call, args, (json: string) => done(JSON.parse(json) as T), (why: string) => failed(new Error(why)));
  });
const [merge] = PERMISSIONS;
const seal = (holds: Holds, stands: Stands = "good") => ask("check", bytesToHex(sealBytes(merge!, holds, stands)));

it("is what the sources make", async () => {
  expect(script === (await bundled())).toBe(true);
}, 20_000);

it("has none of a browser's own things to lean on", () => {
  expect(runInContext("typeof process + typeof fetch + typeof Buffer", context)).toBe("undefined".repeat(3));
});

describe("a seal's bytes", () => {
  it("are told apart as the web tells them", async () => {
    expect(await seal("mark")).toMatchObject({ verdict: "named", title: "Merge a pull request" });
    for (const holds of ["stamp", "grant"] as const) {
      expect(await seal(holds)).toMatchObject({ verdict: "good", headline: "Still good", act: "github.pr.merge", where: "example/app, pull request 182" });
      expect(await seal(holds, "revoked")).toMatchObject({ verdict: "bad", headline: "Taken back" });
      expect(await seal(holds, "old")).toMatchObject({ verdict: "old" });
    }
    expect(await seal("stamp", "forged")).toMatchObject({ verdict: "bad" });
    for (const holds of ["fact", "group"] as const) {
      expect(await seal(holds)).toMatchObject({ verdict: "good", act: "github.pr.merge" });
      expect(await seal(holds, "forged")).toMatchObject({ verdict: "bad" });
    }
  });

  it("say a passkey approved it", async () => {
    expect((await seal("grant")).lines).toContainEqual({ mark: "yes", text: "Approved with a passkey" });
  });

  it("can't be matched with another showing, and still check", async () => {
    expect(await ask("check", bytesToHex(await unlinkedBytes(merge!, "good")))).toMatchObject({ verdict: "good" });
    expect(await ask("check", bytesToHex(await unlinkedBytes(merge!, "forged")))).toMatchObject({ verdict: "bad" });
  }, 20_000);

  it("have to answer when this phone asked", async () => {
    const mine = await ask<{ code: string }>("challenge");
    const answer = bytesToHex(sealBytes(merge!, "stamp", "good", mine));
    expect(await ask("check", answer, JSON.stringify(mine))).toMatchObject({ verdict: "good" });
    expect(await ask("check", answer, JSON.stringify(newChallenge()))).toMatchObject({ verdict: "bad" });
    expect(await ask("check", bytesToHex(sealBytes(merge!, "stamp", "good")), JSON.stringify(mine))).toMatchObject({ verdict: "bad", headline: "Not an answer to you" });
    expect(await ask("check", bytesToHex(challengeSeal(newChallenge("Ada"))))).toMatchObject({ verdict: "named" });
  });

  it("are refused when they're nothing", async () => {
    for (const hex of ["", "00", "ff".repeat(40), "03ff", "06", "07", "08"]) expect((await ask("check", hex).catch(() => ({ verdict: "bad" }))).verdict).toBe("bad");
  });
});

describe("what came another way", () => {
  const status = (key = KEY) => JSON.stringify(statusEvent({ v: 0, grant: merge!.grant.id, status: "active", used: 0, at: Math.floor(Date.now() / 1000) }, key));

  it("is good when all of it is, and this phone's own offers are", async () => {
    const rest = bytesToHex(packRest(await alsoSign(merge!.event, [])));
    expect(await ask("checkBehind", rest, status())).toMatchObject({ verdict: "good" });
    expect(await ask("checkBehind", rest)).toMatchObject({ verdict: "named" });
    expect(await ask("checkBehind", rest, status(STRANGER))).toMatchObject({ verdict: "bad" });
    const offers = await ask<{ rest: string; status: string }[]>("offers");
    // Asked again for a newer status, they're still what their seals open.
    expect((await ask<{ rest: string }[]>("offers")).map((o) => o.rest)).toEqual(offers.map((o) => o.rest));
    for (const o of offers) expect(await ask("checkBehind", o.rest, o.status)).toMatchObject({ verdict: "good" });
  });

  it("is bad when somebody else says they approved it", async () => {
    const rest = bytesToHex(packRest(await alsoSign(merge!.event, [])));
    const present = JSON.stringify(signEvent({ kind: KIND.presence, created_at: 0, tags: [], content: "" }, STRANGER));
    expect(await ask("checkBehind", rest, status(), present)).toMatchObject({ verdict: "bad" });
  });
});
