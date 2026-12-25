import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hexToBytes, jcs, openGrantEvent, receiptTemplate, sha256Hex, signEvent, type NostrEvent } from "@okayed/grant";
import { openDelegation } from "@okayed/interop";
import { describe, expect, it } from "vitest";
import { Verifier, type Needs } from "../src/index.ts";

/** The public test kit, run against okayed's own code. testkit/check.py runs it against another implementation. */
const root = new URL("../../../testkit/", import.meta.url);
const kit = (name: string): { cases: Record<string, any>[]; [k: string]: any } => JSON.parse(readFileSync(new URL(`${name}.json`, root), "utf8"));
const requests = kit("requests");

type Case = { name: string; expect: string; now: number; needs: Needs; request: { method: string; url: string; body: string; headers: Record<string, string> } };
const check = (c: Case, okayed: (asked: { event: NostrEvent; proof: NostrEvent; act: string; res: string }) => unknown) =>
  new Verifier({ now: () => c.now, fetch: (async (_: string, i: RequestInit) => Response.json(okayed(JSON.parse(String(i.body))))) as typeof fetch }).check(
    new Request(c.request.url, c.request),
    { issuer: requests.issuer, url: "https://okayed.test" },
    c.needs,
  );

describe("the test kit", () => {
  it.each(kit("jcs").cases)("canonical JSON: $name", ({ value, canonical, sha256 }) => {
    expect(jcs(value)).toBe(canonical);
    expect(sha256Hex(canonical)).toBe(sha256);
  });

  it.each(kit("grants").cases)("grant: $name", ({ event, valid }) => {
    expect(openGrantEvent(event, [kit("grants").issuer]).ok).toBe(valid);
  });

  it.each(requests.cases as Case[])("request: $name", async (c) => {
    const yes = ({ event, proof, act, res }: { event: NostrEvent; proof: NostrEvent; act: string; res: string }) => ({
      ok: true,
      receipt: signEvent(receiptTemplate({ v: 0, grant: JSON.parse(event.content).id, use: 1, left: 0, act, res, at: c.now, proof: proof.id }), hexToBytes(requests.keys.person.secret)),
    });
    const got = await check(c, yes);
    expect(got.ok ? "ok" : got.code).toBe(c.expect);
  });

  it.each(kit("answers").cases)("okayed's answer: $name", async ({ answer, accept }) => {
    expect((await check(requests.cases[0] as Case, () => answer)).ok).toBe(accept);
  });

  it.each(kit("ucans").cases)("UCAN: $name", ({ token, valid }) => {
    const open = () => openDelegation(Uint8Array.from(atob(token as string), (c) => c.charCodeAt(0)));
    if (valid) expect(open()).toMatchObject({ iss: kit("ucans").issuer, aud: kit("ucans").agent });
    else expect(open).toThrow(/not a valid UCAN/);
  });

  it("is what generate.mjs writes", () => {
    const files = ["jcs", "grants", "requests", "answers", "ucans"];
    const before = files.map((f) => readFileSync(new URL(`${f}.json`, root), "utf8"));
    execFileSync("node", [new URL("generate.mjs", root).pathname], { stdio: "pipe" });
    expect(files.map((f) => readFileSync(new URL(`${f}.json`, root), "utf8"))).toEqual(before);
  });
});
