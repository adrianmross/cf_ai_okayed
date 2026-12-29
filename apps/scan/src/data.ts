// Three permissions to show and check, signed with keys that are written here for anyone to read. They're the same on
// every device for a day, so a phone that opens this site holds the permissions a laptop shows, as two devices signed
// in to one okayed would. Nothing here is a real permission.
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  answerOf,
  answerTo,
  buildGrant,
  factsOf,
  factStatus,
  grantEvent,
  grantProof,
  hexToBytes,
  jcs,
  markOf,
  publicKeyOf,
  saltFacts,
  sha256Hex,
  showFacts,
  stampOf,
  statusEvent,
  type Assurance,
  type Challenge,
  type Grant,
  type GrantStatus,
  type NostrEvent,
} from "@okayed/grant";
import type { GrantDraft } from "@okayed/engine";
import { groupSeal, unlinkedKey, unlinkedSeal, vouchUnlinked } from "@okayed/proofs";

export const KEY = hexToBytes("5e".repeat(32));
export const STRANGER = hexToBytes("7a".repeat(32));
const DEVICE = hexToBytes("33".repeat(32));
export const ISSUER = publicKeyOf(KEY);
/** A group the reader knows: this site's okayed and two more. A group's seal could be from any of the three. */
const OTHERS = [hexToBytes("11".repeat(32)), hexToBytes("c3".repeat(32))].map(publicKeyOf);
export const GROUP = [ISSUER, ...OTHERS];

const DAY = Math.floor(Date.now() / 86400000) * 86400;
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** What a passkey returns for an approval, from a key of this site's own. */
function passkey(proposed: GrantDraft, at: number): Assurance {
  const binding = { v: 0, card: "c_0123456789abcdef", draft: sha256Hex(jcs(proposed)), nonce: "a1b2c3d4e5f60718" };
  const client = utf8ToBytes(`{"type":"webauthn.get","challenge":"${b64(sha256(utf8ToBytes(jcs(binding))))}","origin":"https://okayed.example","crossOrigin":false}`);
  const auth = concatBytes(sha256(utf8ToBytes("okayed.example")), Uint8Array.of(5, 0, 0, 0, 7));
  const point = p256.getPublicKey(DEVICE, false);
  const signature = p256.sign(concatBytes(auth, sha256(client)), DEVICE, { format: "der", lowS: false });
  return {
    method: "webauthn",
    at,
    proof: {
      credential: b64(hexToBytes("44".repeat(16))),
      publicKey: b64(concatBytes(hexToBytes("a5010203262001215820"), point.slice(1, 33), hexToBytes("225820"), point.slice(33))),
      rpID: "okayed.example",
      origin: "https://okayed.example",
      binding,
      response: { clientDataJSON: b64(client), authenticatorData: b64(auth), signature: b64(signature) },
    },
  } as Assurance;
}

export interface Permission {
  title: string;
  where: string;
  grant: Grant;
  event: NostrEvent;
}

const DRAFTS: { title: string; where: string; draft: Omit<GrantDraft, "nbf" | "exp"> }[] = [
  { title: "Merge a pull request", where: "example/app, pull request 182", draft: { aud: "agent:assistant", act: "github.pr.merge", res: ["github:example/app/pull/182@3f9a1c2e4b5d6f708192a3b4c5d6e7f801234567"], when: [{ c: "checks.pass" }], uses: 2, risk: "medium", from: { utterance: "merge 182 once the checks pass", request: "r_7d1e2f3a4b5c6d7e" } } },
  { title: "Deploy a site", where: "example.com", draft: { aud: "agent:assistant", act: "site.deploy", res: ["site:example.com"], when: [], uses: 2, risk: "high", from: { utterance: "ship it to example.com", request: "r_1a2b3c4d5e6f7081" } } },
  { title: "Spend money", where: "up to 40 dollars", draft: { aud: "agent:assistant", act: "spend.money", res: ["usd:40"], when: [], uses: 3, risk: "medium", from: { utterance: "you can spend up to 40 dollars on the domain", request: "r_9f8e7d6c5b4a3921" } } },
];

export const PERMISSIONS: Permission[] = DRAFTS.map(({ title, where, draft: d }) => {
  const draft = { ...d, nbf: DAY, exp: DAY + 2 * 86400 } as GrantDraft;
  // The passkey signed the draft as it was put to the person, a few seconds before the permission was issued.
  const grant = buildGrant(draft, ISSUER, passkey({ ...draft, nbf: draft.nbf - 6, exp: draft.exp - 6 }, DAY), "b3a9e0f1c2d34e5f");
  return { title, where, grant, event: grantEvent(grant, KEY) };
});

/** What the seal carries, and how the permission stands: good, taken back, signed a while ago, or signed by a stranger. */
export type Holds = "mark" | "stamp" | "grant" | "fact" | "group" | "unlinked" | "online";
export type Stands = "good" | "revoked" | "old" | "forged";

/** A seal's bytes for a permission, signed just now. With a challenge it's an answer to it, whatever `holds` says. */
export function sealBytes(p: Permission, holds: Holds, stands: Stands, challenge?: Challenge): Uint8Array {
  const now = Math.floor(Date.now() / 1000);
  const said: GrantStatus = { v: 0, grant: p.grant.id, status: stands === "revoked" ? "revoked" : "active", used: 1, at: stands === "old" ? now - 300 : now };
  const key = stands === "forged" ? STRANGER : KEY;
  if (challenge) return answerOf(statusEvent(answerTo(said, challenge), key));
  if (holds === "mark") return markOf(p.grant);
  if (holds === "fact" || holds === "group") {
    // What it allows and nothing else. The salts come from this site's key, so they're the same on every drawing.
    const salted = saltFacts(p.grant, (name) => sha256(concatBytes(KEY, utf8ToBytes(`${p.grant.id} ${name}`))).subarray(0, 16));
    if (holds === "fact") return factsOf(statusEvent(factStatus(said, salted), key), showFacts(salted, ["act"]));
    // Signed so that it could be any of the group. A stranger can only sign for a group with the stranger in it.
    return groupSeal(stands === "forged" ? [publicKeyOf(STRANGER), ...OTHERS] : GROUP, key, { status: said.status, at: said.at }, salted, ["act"]);
  }
  const status = statusEvent(said, key);
  // "online" is made in handoff.ts, which takes a moment: a stamp stands in until then.
  if (holds === "online") return stampOf(status);
  return holds === "stamp" ? stampOf(status) : grantProof(p.event, status);
}

/** This site's second key, for seals that can't be matched with one another, and a stranger's. */
const UNLINKED_KEY = unlinkedKey(sha256(concatBytes(KEY, utf8ToBytes("unlinked"))));
const UNLINKED_STRANGER = unlinkedKey(sha256(concatBytes(STRANGER, utf8ToBytes("unlinked"))));
export const UNLINKED_ISSUER = UNLINKED_KEY.then((key) => key.publicKey);

/**
 * A seal that shows what a permission allows and can't be matched with the last one. It takes a moment to make, and
 * it answers a challenge by itself.
 */
export async function unlinkedBytes(p: Permission, stands: Stands, challenge?: Challenge): Promise<Uint8Array> {
  const now = Math.floor(Date.now() / 1000);
  const vouching = await vouchUnlinked(await (stands === "forged" ? UNLINKED_STRANGER : UNLINKED_KEY), p.grant, { status: stands === "revoked" ? "revoked" : "active", at: stands === "old" ? now - 300 : now });
  return unlinkedSeal(vouching, ["act"], challenge);
}
