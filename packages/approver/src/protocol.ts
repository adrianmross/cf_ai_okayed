import { hexToBytes, jcs, KIND, sha256Hex, signEvent, type EventTemplate, type ListedKey } from "@okayed/grant";
import type { GrantDraft, Risk, Rule } from "@okayed/engine";

/** The approver protocol's messages (docs/approver-standard.md). okayed and approver apps share this file. */

/** What an approval signs: the card, a hash of its draft, and a nonce. */
export interface ApprovalBinding {
  v: 0;
  card: string;
  draft: string;
  nonce: string;
}

export function bindingFor(cardId: string, draft: unknown, nonce: string): ApprovalBinding {
  return { v: 0, card: cardId, draft: sha256Hex(jcs(draft)), nonce };
}

/** The challenge for a binding, hex: sha256 of its JCS form. WebAuthn takes the same bytes. */
export function challengeHex(b: ApprovalBinding): string {
  return sha256Hex(jcs(b));
}

/** One approval waiting in an app's inbox. */
export interface PushedApproval {
  v: 0;
  card: string;
  binding: ApprovalBinding;
  /** Exactly what `binding.draft` is the hash of: a permission, or the rules being added. */
  draft?: GrantDraft | Rule[];
  /** okayed's own wording of the draft. Not signed: an app words the draft itself. */
  sentence: string;
  /** The agent's reason, as it gave it. Not signed. */
  why?: string;
  act?: string;
  res?: string[];
  risk?: Risk;
  /** When it was asked, Unix seconds. A rule's "for 2 weeks" counts from here. */
  at?: number;
  /** Unix seconds after which the answer is refused. */
  exp: number;
}

export type Verdict = "allow" | "deny";

/** The answer an approver app signs. */
export interface ApprovalAnswer {
  v: 0;
  binding: ApprovalBinding;
  verdict: Verdict;
}

/** The approval event (kind 4845): content is the JCS answer; `x` is the challenge, `card` the card it answers. */
export function answerTemplate(a: ApprovalAnswer, at: number): EventTemplate {
  return {
    kind: KIND.approval,
    created_at: at,
    tags: [
      ["x", challengeHex(a.binding)],
      ["card", a.binding.card],
      ["verdict", a.verdict],
    ],
    content: jcs(a),
  };
}

/** The Authorization header for a signed request (NIP-98), good for this URL and method for a minute. Covers `body` if given. */
export function httpAuth(url: string, method: string, key: Uint8Array, at: number, body?: string): string {
  const e = signEvent({ kind: 27235, created_at: at, tags: [["u", url], ["method", method], ...(body === undefined ? [] : [["payload", sha256Hex(body)]])], content: "" }, key);
  return `Nostr ${btoa(JSON.stringify(e))}`;
}

// ---------- a second key, in the phone's hardware or behind a face ----------

/**
 * The second keys an app may pair: a P-256 key the app holds itself (a Secure Enclave's or a StrongBox's), or a
 * passkey. Once one is paired, an allow counts only if it signed too.
 */
export const SECOND_KEYS = ["p256", "webauthn-p256"] as const;
export type SecondKey = ListedKey & { alg: (typeof SECOND_KEYS)[number] };

/** What an app sends to pair itself with a code. */
export interface JoinBody {
  code: string;
  name?: string;
  keys?: SecondKey[];
}

/**
 * The challenge to make a second key with, so that what the phone says about the key can't be used for another
 * pairing. It doesn't name the key: Android wants the challenge before there is one.
 */
export function pairChallenge(o: { url: string; pubkey: string; code: string; alg: string }): Uint8Array<ArrayBuffer> {
  return new Uint8Array(hexToBytes(sha256Hex(`okayed/v0/pair\n${o.url}\n${o.pubkey}\n${o.code}\n${o.alg}`)));
}
