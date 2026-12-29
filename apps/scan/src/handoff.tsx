// What's behind a small seal: a permission with three more signatures on it, about 6,000 bytes. An online seal leaves
// it with this site's server, locked, and a link (link.tsx) sends it straight to the other device.
import { actionMeta } from "@okayed/design/actions";
import type { SealChecked, Verdict } from "@okayed/design/okayed";
import { alsoSign, checkHandoff, checkRest, fetchHandoff, handOver, handoffAddress, handoffOf, holderOf, packRest, restHash, statusEvent, toB64, withAlso, type Challenge, type KeyHolder, type Received, type RestCheck } from "@okayed/grant";
import "@okayed/grant/pq";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ISSUER, KEY, PERMISSIONS, STRANGER, type Permission, type Stands } from "./data";
import { Line } from "./line";

/** This site's other keys, made from the one that's in the page for anyone to read. */
let made: KeyHolder[] | undefined;
const others = () =>
  (made ??= (["p256", "falcon-512", "ml-dsa-44"] as const).map((alg) => {
    const seed = concatBytes(sha256(concatBytes(KEY, utf8ToBytes(alg))), sha256(concatBytes(KEY, utf8ToBytes(`${alg} 2`))));
    return holderOf(alg, seed.subarray(0, alg === "falcon-512" ? 48 : 32));
  }));
const NAMES: Record<string, string> = { bip340: "Schnorr", p256: "P-256", "falcon-512": "Falcon-512", "ml-dsa-44": "ML-DSA-44" };

const rests = new Map<string, Promise<Uint8Array>>();
function restOf(p: Permission): Promise<Uint8Array> {
  let rest = rests.get(p.grant.id);
  if (!rest) rests.set(p.grant.id, (rest = alsoSign(p.event, others()).then((signed) => packRest(signed))));
  return rest;
}

/** Everything there is about a permission, with a status signed just now. */
export async function everything(p: Permission, stands: Stands = "good"): Promise<Received> {
  const at = Math.floor(Date.now() / 1000) - (stands === "old" ? 300 : 0);
  const status = statusEvent({ v: 0, grant: p.grant.id, status: stands === "revoked" ? "revoked" : "active", used: 1, at }, stands === "forged" ? STRANGER : KEY);
  return { rest: await restOf(p), status: await withAlso(status, others()) };
}

/** Leaves it all with this site's server, locked, and gives the seal that finds it. */
export async function onlineSeal(p: Permission, stands: Stands): Promise<Uint8Array> {
  const { rest, status } = await everything(p, stands);
  const hash = restHash(rest);
  const r = await fetch(new URL(`/handoff/${handoffAddress(hash)}`, location.origin), { method: "PUT", body: JSON.stringify(await handOver(rest, status)) });
  if (!r.ok) throw new Error("it couldn't be kept");
  return handoffOf(hash);
}

export interface CheckedRest extends SealChecked {
  /** Nothing when it couldn't be fetched, and then nothing was checked. */
  behind: RestCheck | undefined;
  bytes?: number;
  /** Fetched by a seal's hash, so held against it. What a link brings is only as good as its signatures. */
  fetched?: boolean;
}

const wants = (challenge?: Challenge) => ({ now: Math.floor(Date.now() / 1000), trusted: [ISSUER], keys: others().map((h) => ({ alg: h.alg, key: toB64(h.key) })), need: "all" as const, ...(challenge ? { challenge } : {}) });
const verdictOf = (c: RestCheck): Verdict => (!c.ok || !c.known || c.now.good === false ? "bad" : c.now.good ? "good" : "old");

/** What came over a link. */
export function checkReceived(got: Received): CheckedRest {
  const behind = checkRest(got, wants());
  return { behind, bytes: got.rest.length, verdict: verdictOf(behind) };
}

/** What an online seal means, once it's fetched from this site. */
export async function checkBehind(seal: Uint8Array, challenge?: Challenge): Promise<CheckedRest> {
  let got: Received;
  try {
    // This site's seals name no host, and one that does is some other okayed's, which this trial knows nothing about.
    got = await fetchHandoff(seal, { allow: () => false, base: location.origin });
  } catch {
    return { behind: undefined, verdict: "named" };
  }
  const behind = checkHandoff(seal, got, wants(challenge));
  return { behind, fetched: true, bytes: got.rest.length, verdict: verdictOf(behind) };
}

const TITLES: Record<Verdict, string> = { good: "Still good", old: "Not known to be good now", bad: "Not good", named: "Found, not checked" };
const WHY: Record<string, string> = { revoked: "Taken back", expired: "Run out", used: "Used up" };

export function RestResult({ checked: { behind, bytes, fetched, verdict } }: { checked: CheckedRest }) {
  const found = behind?.ok ? behind : undefined;
  const permission = found && PERMISSIONS.find((p) => p.grant.id === found.id);
  const meta = found && actionMeta(found.grant.act);
  return (
    <div>
      <p className={`text-2xl font-semibold tracking-tight ${verdict === "good" ? "text-allow" : verdict === "bad" ? "text-deny" : ""}`}>{found?.now.good === false ? (WHY[found.now.reason] ?? "No longer good") : TITLES[verdict]}</p>
      {meta && (
        <div className="mt-3 flex items-center gap-3">
          <span data-tone={meta.tone} className="okayed-tile grid size-10 shrink-0 place-items-center rounded-xl text-white">
            <meta.icon className="size-5" strokeWidth={2.2} />
          </span>
          <span>
            <span className="block font-medium">{permission?.title ?? meta.title}</span>
            {permission && <span className="block text-sm text-muted-foreground">{permission.where}</span>}
          </span>
        </div>
      )}
      <ul className="mt-4 space-y-2">
        {!behind && <Line mark="none">What the seal points at couldn't be fetched, so nothing is proved</Line>}
        {behind && !behind.ok && <Line mark="no">{/challenge/.test(behind.reason) ? "You asked first, and this is to someone else or no one" : behind.reason[0]!.toUpperCase() + behind.reason.slice(1)}</Line>}
        {found && (
          <>
            <Line mark={found.known ? "yes" : "no"}>{found.known ? "Signed by okayed" : "Signed by a key this device doesn't know"}</Line>
            <Line mark="yes">{found.also.algs.map((a) => NAMES[a] ?? a).join(", ")}</Line>
            {found.passkey.ok && <Line mark="yes">Approved with a passkey</Line>}
            {found.now.good && <Line mark="yes">{found.now.left} {found.now.left === 1 ? "use" : "uses"} left</Line>}
            {found.now.good === undefined && <Line mark="none">Nobody has said so in the last minute</Line>}
            <Line mark="none">{bytes?.toLocaleString("en")} bytes{fetched ? ", and what the seal said they would be" : ""}</Line>
          </>
        )}
      </ul>
    </div>
  );
}
