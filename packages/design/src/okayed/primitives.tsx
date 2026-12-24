import { ChevronDownIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/utils";
import { actionMeta, type Tone } from "./actions";

const TILE_SIZES = { sm: "size-7 rounded-lg [&_svg]:size-3.5", md: "size-10 rounded-[10px] [&_svg]:size-[18px]", lg: "size-14 rounded-2xl [&_svg]:size-6" };

/** An action's mark: its icon on a quiet tint of its family's tone. */
export function ActionTile({ act, tone, icon, size = "md", className }: { act?: string; tone?: Tone; icon?: ReactNode; size?: keyof typeof TILE_SIZES; className?: string }) {
  const meta = actionMeta(act ?? "*");
  const Icon = meta.icon;
  return (
    <span data-tone={tone ?? meta.tone} className={cn("okayed-tile inline-grid shrink-0 place-items-center", TILE_SIZES[size], className)} aria-hidden="true">
      {icon ?? <Icon strokeWidth={1.9} />}
    </span>
  );
}

const AGENT_HUES = [266, 200, 150, 30, 330, 90];

/** An agent id as people read it: `agent:assistant` → "Assistant". */
export function agentName(agent: string): string {
  const name = agent.replace(/^agent:/, "");
  return name.slice(0, 1).toUpperCase() + name.slice(1);
}

/** An agent's round badge: its initial, in a tint derived from its name. */
export function AgentAvatar({ agent, className }: { agent: string; className?: string }) {
  const name = agent.replace(/^agent:/, "");
  const hue = AGENT_HUES[[...name].reduce((h, c) => h + c.charCodeAt(0), 0) % AGENT_HUES.length];
  return (
    <span
      className={cn("inline-grid size-7 shrink-0 place-items-center rounded-full font-semibold text-[13px]", className)}
      style={{ background: `color-mix(in oklch, oklch(0.6 0.11 ${hue}) 20%, var(--card))`, color: `color-mix(in oklch, oklch(0.55 0.12 ${hue}) 65%, var(--foreground))` }}
      aria-hidden="true"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const TOKEN_TONES: Record<Tone | "allow" | "ask" | "deny" | "plain", string> = {
  read: "bg-[color-mix(in_oklch,var(--tone-read)_11%,transparent)] text-[var(--tone-read)]",
  comment: "bg-[color-mix(in_oklch,var(--tone-comment)_11%,transparent)] text-[var(--tone-comment)]",
  merge: "bg-[color-mix(in_oklch,var(--tone-merge)_11%,transparent)] text-[var(--tone-merge)]",
  deploy: "bg-[color-mix(in_oklch,var(--tone-deploy)_11%,transparent)] text-[var(--tone-deploy)]",
  spend: "bg-[color-mix(in_oklch,var(--tone-spend)_11%,transparent)] text-[var(--tone-spend)]",
  policy: "bg-seal/9 text-seal",
  any: "bg-secondary text-foreground",
  allow: "bg-allow/14 text-allow",
  ask: "bg-ask/18 text-[color-mix(in_oklch,var(--ask)_70%,var(--foreground))]",
  deny: "bg-deny/12 text-deny",
  plain: "bg-secondary text-foreground",
};

export type TokenTone = keyof typeof TOKEN_TONES;

/**
 * A value inside a sentence, as Shortcuts shows variables: tinted, bold, and tappable when it can change.
 * Render inside text; pass `onClick` (or use as a popover trigger via `asButton`) to make it interactive.
 */
export function Token({ tone = "plain", children, className, interactive, ...props }: ComponentProps<"button"> & { tone?: TokenTone; interactive?: boolean }) {
  const cls = cn(
    "mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 align-baseline font-medium leading-snug",
    TOKEN_TONES[tone],
    interactive && "cursor-pointer outline-none transition hover:brightness-97 dark:hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring",
    className,
  );
  if (!interactive && !props.onClick) return <span className={cls}>{children}</span>;
  return (
    <button type="button" className={cls} {...props}>
      <span className="truncate">{children}</span>
      <ChevronDownIcon className="size-3 opacity-60" />
    </button>
  );
}

/**
 * An id or a key, the one way they're shown everywhere: monospace, its start and end, the whole value on hover, and
 * copied on a tap.
 */
export function KeyChip({ value, head = 8, tail = 4, className }: { value: string; head?: number; tail?: number; className?: string }) {
  const short = value.length > head + tail + 1 ? `${value.slice(0, head)}…${value.slice(-tail)}` : value;
  return (
    <button
      type="button"
      title={value}
      aria-label={`${value}, copy`}
      onClick={() => void navigator.clipboard?.writeText(value).catch(() => undefined)}
      className={cn("inline-flex max-w-full items-center rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground/80 outline-none transition hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      <span className="truncate">{short}</span>
    </button>
  );
}

/** The okayed seal: pressed onto something you approved. */
export function Seal({ className, label = "Okayed" }: { className?: string; label?: string }) {
  return (
    <span className={cn("inline-grid size-16 animate-seal place-items-center rounded-full border-2 border-seal text-seal", className)} role="img" aria-label={label}>
      <svg viewBox="0 0 48 48" className="size-14" aria-hidden="true">
        <circle cx="24" cy="24" r="19" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2 2.6" />
        <path d="M15 24.5l6 6L33.5 18" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

/** The three decisions, worded the same everywhere: a rule allows, asks you, or blocks. */
export const VERDICT = { allow: { label: "Allowed", cls: "text-allow" }, ask: { label: "Asks you", cls: "text-[color-mix(in_oklch,var(--ask)_70%,var(--foreground))]" }, deny: { label: "Blocked", cls: "text-deny" } } as const;

export function VerdictPill({ verdict, children, className }: { verdict: keyof typeof VERDICT; children?: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-medium text-xs", VERDICT[verdict].cls, className)}>
      <span className="size-1.5 rounded-full" style={{ background: `var(--${verdict})` }} aria-hidden="true" />
      {children ?? VERDICT[verdict].label}
    </span>
  );
}

/** A Shortcuts editor block: an icon on the left, a sentence of tokens on the right, stacked into a flow. */
export function Step({ icon, children, className, ...props }: ComponentProps<"div"> & { icon: ReactNode }) {
  return (
    <div className={cn("relative flex items-start gap-3 rounded-xl border bg-card p-3.5", className)} {...props}>
      <span className="mt-0.5">{icon}</span>
      <div className="min-w-0 flex-1 text-[15px] leading-8">{children}</div>
    </div>
  );
}

/** The thin connector between Steps. */
export const StepJoin = () => <div className="ml-[30px] h-3 w-px bg-input" aria-hidden="true" />;
