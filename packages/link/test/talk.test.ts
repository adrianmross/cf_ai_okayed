import { buildGrant, grantEvent, hexToBytes, packRest, publicKeyOf } from "@okayed/grant";
import { describe, expect, it } from "vitest";
import { hand, take, type Link } from "../src/link.ts";

const KEY = hexToBytes("11".repeat(32));
const APP = hexToBytes("42".repeat(32));
const draft = { aud: "agent:assistant", act: "site.deploy", res: ["site:example.com/production"], when: [], nbf: 1, exp: 900, uses: 1, risk: "high" as const, from: { utterance: "ship it", request: null } };
const grant = buildGrant(draft, publicKeyOf(KEY), { method: "approver", at: 1, proof: { approver: publicKeyOf(APP), event: {} } } as never, "b3a9e0f1c2d34e5f");
const rest = packRest({ event: grantEvent(grant, KEY) });

/** Two ends of a link. With different ids, somebody stands between them and has a link to each. */
function pair(a = "aa", b = a): [Link, Link] {
  const queues: [unknown[], unknown[]] = [[], []];
  const waiting: [((m: unknown) => void)[], ((m: unknown) => void)[]] = [[], []];
  const end = (i: 0 | 1, id: string): Link => ({
    id,
    send(m) {
      const w = waiting[1 - i]!.shift();
      if (w) w(m);
      else queues[1 - i]!.push(m);
    },
    next: () => (queues[i].length ? Promise.resolve(queues[i].shift()) : new Promise((yes) => waiting[i].push(yes))),
    route: async () => undefined,
    close() {},
  });
  return [end(0, a), end(1, b)];
}

describe("what's said over a link", () => {
  it("shows who's asking, then hands over the rest, signed for by the device that approved", async () => {
    const [reader, holder] = pair();
    let asked = "";
    const [got, gave] = await Promise.all([take(reader, "Front desk"), hand(holder, { rest, approver: APP }, (who) => ((asked = who), true))]);
    expect([asked, gave]).toEqual(["Front desk", true]);
    expect(got).toEqual({ rest, present: publicKeyOf(APP) });
  });

  it("sends nothing when the person says no", async () => {
    const [reader, holder] = pair();
    await expect(Promise.all([take(reader, "Someone"), hand(holder, { rest }, () => false)])).rejects.toThrow(/said no/);
  });

  it("notices somebody in between, and a device that isn't the one that approved", async () => {
    const between = pair("aa", "bb");
    await expect(Promise.all([take(between[0], "Front desk"), hand(between[1], { rest, approver: APP }, () => true)])).rejects.toThrow(/another link/);
    const other = pair();
    await expect(Promise.all([take(other[0], "Front desk"), hand(other[1], { rest, approver: KEY }, () => true)])).rejects.toThrow(/isn't the one/);
  });

  it("claims nobody's presence when nobody signed", async () => {
    const [reader, holder] = pair("aa", "bb");
    const [got] = await Promise.all([take(reader, "Front desk"), hand(holder, { rest }, () => true)]);
    expect(got.present).toBeUndefined();
  });
});
