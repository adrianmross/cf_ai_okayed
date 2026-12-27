"use client";

import { CheckIcon, FileJson2Icon, Undo2Icon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Risk } from "@/lib/okayed/engine";
import { AgentAvatar, KeyChip, agentName } from "@/components/okayed/primitives";
import { PermissionSeal, Sealing } from "@/components/okayed/seal";

export type ReceiptStatus = "active" | "used" | "expired" | "revoked";

export interface ReceiptCardProps {
  act: string;
  /** Its exact targets and risk, as in the grant: with the action, they make its seal. */
  res: readonly string[];
  risk?: Risk;
  /** "Merged PR #182 in adrianmross/okayed" */
  title: ReactNode;
  agent: string;
  /** "with a passkey", "by your rule" */
  how: string;
  at: number;
  grantId: string;
  used: number;
  uses: number;
  status: ReceiptStatus;
  simulated?: boolean;
  /** The person approved this one themselves. Just now, their check is seen becoming its seal. */
  sealed?: boolean;
  compact?: boolean;
  onShowEvent?: () => void;
  onRevoke?: () => void;
  className?: string;
}

const STATUS: Record<ReceiptStatus, { label: string; cls: string }> = {
  active: { label: "Active", cls: "bg-allow/14 text-allow" },
  used: { label: "Used", cls: "bg-muted text-muted-foreground" },
  expired: { label: "Expired", cls: "bg-muted text-muted-foreground" },
  revoked: { label: "Taken back", cls: "bg-deny/12 text-deny" },
};

function when(t: number): string {
  return new Date(t * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** A receipt for one permission: what it allowed, who, how it was okayed, and whether it's still active. */
export function ReceiptCard(p: ReceiptCardProps) {
  const [fresh] = useState(() => !!p.sealed && Math.abs(Date.now() / 1000 - p.at) < 15);
  const seal = { act: p.act, res: p.res, risk: p.risk, used: p.used, uses: p.uses, status: p.status, className: p.compact ? "size-12" : "size-14" };
  return (
    <div className={cn("relative w-full overflow-hidden rounded-2xl border bg-card", p.compact ? "max-w-md" : "", p.className)}>
      <div className="border-b border-dashed px-4 py-3">
        <div className="flex items-start gap-3">
          {fresh ? <Sealing mood="allowed" from={p.risk ?? "low"} {...seal} /> : <PermissionSeal {...seal} />}
          <div className="min-w-0 flex-1">
            <div className="font-semibold leading-snug">{p.title}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-muted-foreground text-sm">
              <AgentAvatar agent={p.agent} className="size-4 text-[9px]" />
              <span>{agentName(p.agent)}</span>
              <span aria-hidden="true">·</span>
              <span>{p.how}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular">{when(p.at)}</span>
            </div>
          </div>
          <Badge variant="secondary" className={cn("rounded-full", STATUS[p.status].cls)}>{STATUS[p.status].label}</Badge>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-xs">
        <span className="inline-flex items-center gap-1 whitespace-nowrap text-muted-foreground"><CheckIcon className="size-3.5 text-allow" />{p.used} of {p.uses} {p.uses === 1 ? "use" : "uses"}</span>
        <KeyChip value={p.grantId} className="bg-transparent px-0 text-muted-foreground" />
        {p.simulated && <span className="text-muted-foreground">· simulated</span>}
        <span className="ml-auto flex gap-1">
          {p.onShowEvent && <Button size="xs" variant="ghost" onClick={p.onShowEvent}><FileJson2Icon />Signed record</Button>}
          {p.onRevoke && p.status === "active" && <Button size="xs" variant="ghost" className="text-deny" onClick={p.onRevoke}><Undo2Icon />Take back</Button>}
        </span>
      </div>
    </div>
  );
}

export interface ReceiptMoreProps {
  at: number;
  grantId: string;
  used: number;
  uses: number;
  status: ReceiptStatus;
  /** The rules that allowed it, in words, when it was your rules and not you. */
  rules?: string[];
  className?: string;
}

/** Where a permission stands, in a few words: "used once", "3 of 30 uses, still active". */
export function usesOf(p: Pick<ReceiptMoreProps, "used" | "uses" | "status">): string {
  const spent = p.uses === 1 ? (p.used ? "used once" : "not used") : `${p.used} of ${p.uses} uses`;
  return p.status === "active" ? `${spent}, still active` : p.status === "revoked" ? `${spent}, taken back` : p.status === "expired" ? `${spent}, expired` : spent;
}

/**
 * What opens under a line that already says what was done and how it was okayed. Only what the line doesn't say: the
 * rule that allowed it, when, how much of it is used, and its id to copy.
 */
export function ReceiptMore(p: ReceiptMoreProps) {
  return (
    <div className={cn("space-y-0.5 text-muted-foreground text-sm", p.className)}>
      {p.rules?.map((r) => <p key={r}>Your rule: <span className="text-foreground">{r}</span></p>)}
      <p className="flex flex-wrap items-center gap-x-1.5">
        <span className="tabular">{when(p.at)}</span>
        <span aria-hidden="true">·</span>
        <span>{usesOf(p)}</span>
        <span aria-hidden="true">·</span>
        <KeyChip value={p.grantId} className="bg-transparent px-0 text-muted-foreground" />
      </p>
    </div>
  );
}
