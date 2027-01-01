import type { Beyond, CapabilityPack, Facts, GrantDraft, Layer, Proposal, Request, Risk, Rule, SharedBudget, Targets, Usage, UseCode } from "@okayed/engine";
import type { Grant, NostrEvent } from "@okayed/grant";
import type { CheckView } from "./checks.ts";

/** Everything okayed stores for one person, and the snapshot their browser sees. */

export class OkayedError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Meta {
  userId: string;
  createdAt: number;
  ownerTokenHash: string;
  /** An identity provider this server trusts has said who this person is. */
  vouched?: true;
  /** Latest emergency stop. Grants issued at or before it are dead. */
  stoppedAt?: number;
  /** Auto-approval is off after a stop until the person resumes. */
  paused: boolean;
}

export interface AgentRecord {
  id: string;
  name: string;
  /** Empty for an agent that proves itself with a workload identity token instead. */
  tokenHash: string;
  createdAt: number;
  /** The workload identity this agent is: its issuer, subject pattern and audience. */
  workload?: { issuer: string; subject: string; audience: string };
  /** Groups it's in: rules and limits for `group:<name>` cover it. */
  groups?: string[];
  /** Its public key. Grants issued to it are tied to this key, so a copy of one is no use without it. */
  key?: string;
  /** The person lets it take permissions out of okayed as UCANs. */
  ucan?: true;
}

/** A gateway or an app that asks okayed on behalf of agents, over AuthZEN. Its token does nothing else. */
export interface GatewayRecord {
  id: string;
  name: string;
  tokenHash: string;
  /** The agents it may ask for. */
  agents: string[];
  createdAt: number;
}

export type GatewayView = Omit<GatewayRecord, "tokenHash">;

export type RequestStatus = "pending" | "granted" | "denied" | "expired";

export interface RequestRecord {
  request: Request;
  /** The caller's own id for the request (e.g. a tool call id). */
  ref?: string;
  /** What the agent says it will send: a message's text, a DNS record's new value. Our own tools hold it to that. */
  content?: string;
  status: RequestStatus;
  cardId?: string;
  grantId?: string;
  reason?: string;
}

export type CardStatus = "open" | "confirming" | "confirmed" | "denied" | "lapsed" | "closed";

/** Something shown to the person: a proposed grant, a proposed policy change, a question, or a refusal. */
export interface Card {
  id: string;
  kind: "grant" | "policy" | "question" | "refuse" | "reply";
  source: "chat" | "request";
  status: CardStatus;
  createdAt: number;
  utterance?: string;
  requestId?: string | null;
  /** The deterministic sentence the person confirms. */
  sentence: string;
  allows: string[];
  doesNot: string[];
  risk?: Risk;
  beyond: Beyond[];
  notes: string[];
  summary?: string;
  decision?: { verdict: string; reason: string; layers: { layer: string; verdict: string; why: string; unmet?: string }[] };
  /** The model's plain-words explanation, if any. Never what is confirmed. */
  explanation?: string | null;
  draft?: GrantDraft;
  /** What the action sends, and what that's called. Without the text, the person allows it unseen. */
  content?: { name: string; text?: string };
  /** What was looked up for your rules' conditions when this was asked. */
  facts?: Facts;
  ttl?: number;
  asked?: Proposal;
  rules?: Rule[];
  ruleTexts?: string[];
  warnings?: string[];
  question?: string;
  options?: string[];
  grantId?: string;
  closedReason?: string;
  /** Set when a standing policy's spent budget is why this asks: the rule to top up. */
  topUp?: string;
  drafter?: string;
}

export type GrantStatus = "active" | "expired" | "revoked" | "used";

export interface GrantRecord {
  grant: Grant;
  event: NostrEvent;
  cardId: string;
  used: number;
  status: GrantStatus;
  revokedAt?: number;
  /** The budgets this grant drew on when it was issued (rule ids and `budget:<id>`). */
  drew?: string[];
  revokeReason?: string;
}

export interface AuditEntry {
  at: number;
  type: string;
  text: string;
  ref?: string;
  event?: NostrEvent;
}

export interface ChatMessage {
  at: number;
  role: "person" | "okayed";
  text: string;
  cardId?: string;
}

export interface VerifyInput {
  event?: unknown;
  grantId?: string;
  aud: string;
  act: string;
  res: string;
  consume: boolean;
  facts?: Facts;
  /** The agent's signed request, for a grant tied to its key. */
  proof?: unknown;
  /** Set by okayed's own tools, where the agent has already signed in with its token. Never read from a request. */
  signedIn?: boolean;
}

export type VerifyResult =
  | { ok: true; grant: string; left: number; receipt?: NostrEvent }
  | { ok: false; code: UseCode | "unknown_grant" | "bad_event" | "bad_proof"; reason: string };

export interface Snapshot {
  userId: string;
  issuer: string;
  drafter: string;
  now: number;
  paused: boolean;
  stoppedAt?: number;
  policy: { budgets: SharedBudget[]; layers: Layer[]; described: { layer: string; rules: { id: string; text: string; effect: string; until?: number }[] }[]; warnings: string[] };
  cards: Card[];
  requests: RequestRecord[];
  grants: (GrantRecord & { sentence: string })[];
  audit: AuditEntry[];
  chat: ChatMessage[];
  agents: { id: string; name: string; createdAt: number; workload?: { issuer: string; subject: string; audience: string }; groups?: string[]; key?: string; ucan?: true }[];
  targets: Targets;
  /** What each standing policy has spent, by rule id. */
  usage: Usage;
  passkeys: { id: string; name: string; rpID: string; createdAt: number }[];
  /** Approver apps paired on other devices. */
  approvers: { pubkey: string; name: string; createdAt: number }[];
  /** Capability packs this deployment approves beyond the built-in ones, as data the browser registers too. */
  packs: CapabilityPack[];
  /** Your own checks, without their secrets. */
  checks: CheckView[];
  /** Gateways that may ask about your agents, without their tokens. */
  gateways: GatewayView[];
}

