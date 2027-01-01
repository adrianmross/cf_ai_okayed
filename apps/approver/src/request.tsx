import type { ApprovalCheck, CheckedApproval, Verdict } from "@okayed/approver";
import { ActionTile, ApprovalCard, Decided, SwipeDecide, type ApprovalState } from "@okayed/design/okayed";
import type { ReactNode } from "react";

export interface RequestProps {
  request: CheckedApproval;
  state: ApprovalState;
  onAnswer: (v: Verdict) => void;
}

/** One request: the card, then in full what an answer signs. Every word is made from the draft, not sent by okayed. */
export function Request(p: RequestProps) {
  const pending = p.state === "pending" || p.state === "approving";
  return (
    <div className="space-y-2">
      {p.request.what.kind === "grant" ? <GrantRequest {...p} /> : <RulesRequest {...p} />}
      {pending && <Signing request={p.request} />}
    </div>
  );
}

function GrantRequest({ request: r, state, onAnswer }: RequestProps) {
  if (r.what.kind !== "grant") return null;
  const d = r.what.draft;
  return (
    <ApprovalCard
      agent={d.aud}
      act={d.act}
      res={d.res}
      uses={d.uses}
      ttl={d.exp - d.nbf}
      when={d.when}
      risk={r.risk}
      why={r.why}
      content={r.content}
      state={state}
      passkey="unsupported"
      approvedVia="from this app"
      onApprove={() => onAnswer("allow")}
      onDeny={() => onAnswer("deny")}
      className="max-w-none"
    />
  );
}

function RulesRequest({ request: r, state, onAnswer }: RequestProps) {
  if (r.what.kind !== "rules") return null;
  return (
    <div className="rounded-[26px] border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <ActionTile act="policy" size="md" className="size-11 rounded-[13px]" />
        <span className="font-semibold text-[17px]">Your rules</span>
      </div>
      <h2 className="mt-4 font-semibold text-[22px] leading-snug tracking-tight">{r.what.texts.length === 1 ? "Add this rule?" : `Add these ${r.what.texts.length} rules?`}</h2>
      <ul className="mt-2 space-y-1 text-[17px] text-muted-foreground leading-relaxed">
        {r.what.texts.map((t, i) => <li key={i}>{t}</li>)}
      </ul>
      <div className="mt-5">
        {state === "pending" || state === "approving" ? (
          <SwipeDecide title={state === "approving" ? "Adding…" : "Swipe to add"} label="Add" busy={state === "approving"} onAllow={() => onAnswer("allow")} back={{ word: "Deny", onBack: () => onAnswer("deny") }} />
        ) : (
          <Decided ok={state === "approved"}>{state === "approved" ? "Added from this app" : "Denied. Your rules didn't change."}</Decided>
        )}
      </div>
    </div>
  );
}

function Signing({ request: r }: { request: CheckedApproval }) {
  const exact = r.what.kind === "grant" ? r.what.draft.res : r.what.rules.flatMap((x) => (x.res ? [x.res] : []));
  return (
    <div className="space-y-2 px-5 text-muted-foreground text-sm">
      <p><span className="font-medium text-foreground">You're signing:</span> {r.sentence}</p>
      {r.also.length > 0 && <p>Also in it: {r.also.map((a, i) => <Exact key={i}>{a}</Exact>)}</p>}
      {exact.length > 0 && <p>Exactly: {exact.map((x, i) => <Exact key={i}>{x}</Exact>)}</p>}
      {r.okayedSays && <p className="text-foreground">okayed worded this differently: “{r.okayedSays}” Only the words above are checked.</p>}
    </div>
  );
}

function Exact({ children }: { children: ReactNode }) {
  return <code className="mr-1.5 break-all font-mono text-xs">{children}</code>;
}

/** A request this app won't sign, and why. */
export function Unreadable({ request }: { request: Extract<ApprovalCheck, { ok: false }> }) {
  return (
    <div className="rounded-[26px] border border-deny/40 bg-card p-5">
      <p className="font-semibold">Can't answer this one here</p>
      <p className="mt-1 text-muted-foreground text-sm">{request.reason} Answer it in okayed instead.</p>
    </div>
  );
}
