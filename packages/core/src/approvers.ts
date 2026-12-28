import { challengeHex, type ApprovalAnswer, type ApprovalBinding } from "@okayed/approver";
import { checkAlso, fromB64, hexToBytes, jcs, KIND, sha256Hex, tag, verifyEvent, type Also, type NostrEvent } from "@okayed/grant";
import { readAssertion } from "@okayed/grant/webauthn";
import type { PinnedKey } from "./attest.ts";

/**
 * Approvers: where the person says yes. Every approver signs the same thing, a card's binding, whose JCS hash is the
 * challenge, so a proof can only okay that exact draft.
 *
 * - Local: the device the person is looking at. Today that's a passkey (`passkeys.ts`): the browser asks for the
 *   challenge and returns a WebAuthn assertion.
 * - Pushed: an approver app the person paired on another device, such as their phone. okayed keeps the approval in
 *   that person's inbox and may wake the app (`Notifier`); the app fetches it with a signed request, shows it, and
 *   answers with an approval event (kind 4845) signed by its own key. The transport is never trusted, only that
 *   signature. The messages are in `@okayed/approver`, which apps use too (docs/approver-standard.md).
 */

export { answerTemplate, bindingFor, challengeHex, type ApprovalAnswer, type ApprovalBinding, type PushedApproval } from "@okayed/approver";

export function challengeFor(b: ApprovalBinding): Uint8Array<ArrayBuffer> {
  return new Uint8Array(hexToBytes(challengeHex(b)));
}

/** An approver app paired with this person, known by its BIP-340 public key. */
export interface PairedApprover {
  pubkey: string;
  name: string;
  createdAt: number;
  /** Where to nudge the app when something waits (an empty POST), if it wants waking. */
  wake?: string;
  /** Its second keys. When it has any, each must sign an allow beside the app's own key. */
  keys?: PinnedKey[];
}

/**
 * Wakes a paired approver app when something is waiting for it. The nudge carries nothing; the app fetches its
 * inbox. A relay subscription, a push gateway or a webhook fits here.
 */
export interface Notifier {
  readonly name: string;
  notify(approver: PairedApprover): Promise<void>;
}

/** `also` has the second keys' signatures on an allow, when the app has second keys. */
export type AnswerCheck = { ok: true; answer: ApprovalAnswer; approver: PairedApprover; also?: Also[] } | { ok: false; reason: string };

/**
 * Checks an approval event against the paired approvers and the binding okayed is waiting on, and an allow against
 * the app's second keys. A deny doesn't need them: saying no should never wait for a fingerprint.
 */
export function readAnswer(e: unknown, approvers: PairedApprover[], expected: ApprovalBinding, also?: unknown): AnswerCheck {
  if (!verifyEvent(e) || e.kind !== KIND.approval) return { ok: false, reason: "not a signed approval event" };
  const approver = approvers.find((a) => a.pubkey === e.pubkey);
  if (!approver) return { ok: false, reason: "that approver isn't paired" };
  let answer: ApprovalAnswer;
  try {
    answer = JSON.parse(e.content) as ApprovalAnswer;
  } catch {
    return { ok: false, reason: "the approval is not JSON" };
  }
  if (answer.v !== 0 || (answer.verdict !== "allow" && answer.verdict !== "deny")) return { ok: false, reason: "unknown approval format" };
  if (jcs(answer.binding) !== jcs(expected) || tag(e, "x") !== challengeHex(expected)) return { ok: false, reason: "the approval is for something else" };
  if (answer.verdict === "deny" || !approver.keys?.length) return { ok: true, answer, approver };
  const second = readSecond(e, approver.keys, also);
  return second.ok ? { ok: true, answer, approver, also: second.also } : second;
}

function readSecond(event: NostrEvent, keys: PinnedKey[], also: unknown): { ok: true; also: Also[] } | { ok: false; reason: string } {
  const given = Array.isArray(also) ? (also as Also[]) : [];
  // One signature by each paired key, and nothing else that came along.
  const ours = keys.flatMap((k) => given.find((a) => a?.alg === k.alg && a.key === k.key) ?? []);
  if (ours.length < keys.length) return { ok: false, reason: "this app was paired with a second key, and an allow needs its signature too" };
  const check = checkAlso({ event, also: ours }, { keys, need: "all" });
  if (!check.ok) return { ok: false, reason: `the second key's signature doesn't check: ${check.reason}` };
  for (const k of keys) {
    if (k.origin && readAssertion(fromB64(ours.find((a) => a.key === k.key)!.sig)).origin !== k.origin) return { ok: false, reason: "the passkey was used on another site" };
  }
  return { ok: true, also: ours.map(({ alg, key, sig }) => ({ alg, key, sig })) };
}

/**
 * Signed HTTP requests from approver apps (NIP-98): a kind-27235 event naming the URL and method, signed within the
 * last minute. With `body`, the signature must cover it too (`payload`). Returns the signer's public key, or why not.
 */
export function readHttpAuth(header: string | null, url: string, method: string, now: number, body?: string): { ok: true; pubkey: string } | { ok: false; reason: string } {
  if (!header?.startsWith("Nostr ")) return { ok: false, reason: "sign the request (NIP-98)" };
  let e: unknown;
  try {
    e = JSON.parse(atob(header.slice(6).trim()));
  } catch {
    return { ok: false, reason: "the signed request is not valid" };
  }
  if (!verifyEvent(e) || e.kind !== 27235) return { ok: false, reason: "the signed request is not valid" };
  if (Math.abs(now - e.created_at) > 60) return { ok: false, reason: "the signed request is too old" };
  if (tag(e, "u") !== url || tag(e, "method")?.toUpperCase() !== method.toUpperCase()) return { ok: false, reason: "the signed request is for another URL" };
  if (body !== undefined && tag(e, "payload") !== sha256Hex(body)) return { ok: false, reason: "the signed request has another body" };
  return { ok: true, pubkey: e.pubkey };
}

export type { NostrEvent };
