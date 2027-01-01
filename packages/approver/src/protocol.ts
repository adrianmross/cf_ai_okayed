import { jcs, KIND, sha256Hex, signEvent, type EventTemplate } from "@okayed/grant";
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
  /** What the action sends, such as a message's text, and what to call it. Without `text`, nobody has seen it. Not signed. */
  content?: { name: string; text?: string };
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

/** The Authorization header for a signed request (NIP-98), good for this URL and method for a minute. */
export function httpAuth(url: string, method: string, key: Uint8Array, at: number): string {
  const e = signEvent({ kind: 27235, created_at: at, tags: [["u", url], ["method", method]], content: "" }, key);
  return `Nostr ${btoa(JSON.stringify(e))}`;
}
