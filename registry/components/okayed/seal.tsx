"use client";

import type { Risk } from "@/lib/okayed/engine";
import { XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { actionMeta } from "@/components/okayed/actions";
import { Figure, type FigureProps } from "@/components/okayed/figure";
import { pathOf, SEAL_MIDDLE, sealChain, sealEdge, sealRing, sealShape, sealWeave, type SealStatus } from "@/components/okayed/seal-model";

export interface PermissionSealProps {
  act: string;
  res: readonly string[];
  risk?: Risk;
  used?: number;
  /** How many times it can be used; null for a rule, which doesn't run out. */
  uses?: number | null;
  status?: SealStatus;
  /** Lines in the engraving. Leave them out below about 40 pixels, where they'd blur. */
  lines?: number;
  /** Seen landing: it opens from its middle, and its ring runs round. */
  lands?: boolean;
  className?: string;
}

/**
 * A permission's seal, in place of its action's tile. The colour and icon say what kind of action, thorns say high risk,
 * the engraving belongs to that exact action on that exact target, and the ring is the uses it has left. While it's good
 * it's filled; used up, expired or taken back, only its lines are left. Decorative: say the same in words beside it.
 */
export function PermissionSeal({ act, res, risk, used = 0, uses = 1, status = "active", lines = 5, lands, className }: PermissionSealProps) {
  const id = useId();
  const meta = actionMeta(act);
  const key = res.join("\n");
  const [edge, weave] = useMemo(() => {
    const shape = sealShape({ act, res: key.split("\n"), risk });
    return [pathOf(sealEdge(shape)), sealWeave(shape, 100, lines).map((l) => pathOf(l)).join("")];
  }, [act, key, risk, lines]);
  const good = status === "active";
  const { left, pieces } = sealRing({ used, uses });
  const r = 100 * SEAL_MIDDLE;
  const gap = pieces > 1 ? 0.22 : 0;
  const Icon = status === "revoked" ? XIcon : meta.icon;
  const colour = status === "used" ? "color-mix(in oklab, var(--tile-from) 78%, var(--foreground))" : "var(--muted-foreground)";
  return (
    <span data-tone={meta.tone} aria-hidden="true" className={cn("okayed-seal relative inline-grid size-14 shrink-0 place-items-center", lands && "okayed-seal-lands", !good && status !== "used" && "opacity-70", className)}>
      <svg viewBox="-102 -102 204 204" className="absolute inset-0 size-full overflow-visible" fill="none" strokeLinejoin="round">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0.6" y2="1"><stop style={{ stopColor: "var(--tile-from)" }} /><stop offset="1" style={{ stopColor: "var(--tile-to)" }} /></linearGradient>
        </defs>
        <path d={edge} style={good ? { fill: `url(#${id})` } : { stroke: colour, strokeWidth: 3, fill: `color-mix(in oklab, ${colour} 7%, transparent)` }} />
        {lines > 0 && <path d={weave} style={{ stroke: good ? "white" : colour, strokeWidth: 0.9, opacity: good ? 0.5 : 0.55 }} />}
        {good && <circle r={r + 4} style={{ fill: "var(--tile-to)" }} />}
        {good && uses === null && <g className="okayed-seal-ring" style={{ stroke: "white", strokeWidth: 3.4 }}>{sealChain(r - 3).map((strand, i) => <path key={i} d={pathOf(strand)} />)}</g>}
        {good && uses !== null && (
          <g transform="rotate(-90)" style={{ strokeWidth: 6.5, stroke: "white" }}>
            {Array.from({ length: pieces }, (_, i) => {
              const full = 1 / pieces;
              // Pieces are spent one by one; an uncut ring runs down.
              const lit = pieces > 1 ? (i >= used ? 1 : 0) : left;
              const d = (share: number) => ({ pathLength: 1, strokeDasharray: `${Math.max(0, full * share * (1 - gap))} 1`, strokeDashoffset: -(i * full + (full * gap) / 2) });
              return (
                <g key={i}>
                  <circle r={r - 3} opacity={0.28} {...d(1)} />
                  <circle r={r - 3} className="okayed-seal-ring transition-[stroke-dasharray] duration-500 ease-smooth" {...d(lit)} />
                </g>
              );
            })}
          </g>
        )}
      </svg>
      <Icon className="relative size-[27%]" style={{ color: good ? "white" : colour }} strokeWidth={2.2} />
    </span>
  );
}

/** Long enough for its lines to become the check, and for the check to be read. */
const CHECKED = 1500;

export interface SealingProps extends PermissionSealProps, Pick<FigureProps, "mood" | "from" | "feel" | "busy"> {}

/**
 * One permission from the question to its seal, in one place. While it's asked, the figure turns with that seal's own
 * number of petals. Allowed, its lines run into the check, and the seal opens from the check. Anything else after that
 * bursts it back into lines.
 */
export function Sealing({ mood, from, feel, busy, className, ...seal }: SealingProps) {
  const yes = mood === "allowed" || mood === "always";
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    if (!yes) return setLanded(false);
    const t = setTimeout(() => setLanded(true), matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : CHECKED);
    return () => clearTimeout(t);
  }, [yes, mood]);
  const { petals } = useMemo(() => sealShape(seal), [seal.act, seal.res.join("\n"), seal.risk]);
  return (
    <span aria-hidden="true" className={cn("relative inline-grid size-14 shrink-0 place-items-center", className)}>
      <Figure mood={mood} from={from} feel={feel} busy={busy} petals={petals} className={cn("absolute inset-[-19%] size-[138%] transition-[opacity,scale] duration-300 ease-smooth", landed && "scale-50 opacity-0")} />
      {landed && <PermissionSeal {...seal} lands className="size-full" />}
    </span>
  );
}
