"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";

/** One engraved line: a circle round (200, 200) whose radius swells `petals` times on its way. */
export function rosetteLine(radius: number, swell: number, petals: number, phase: number, points = 300): string {
  let d = "";
  for (let i = 0; i < points; i++) {
    const t = (i / points) * Math.PI * 2;
    const r = radius * (1 + swell * Math.cos(petals * t + phase));
    d += `${i ? "L" : "M"}${(200 + r * Math.cos(t)).toFixed(1)} ${(200 + r * Math.sin(t)).toFixed(1)}`;
  }
  return `${d}Z`;
}

/** The two weaves, turning against each other. */
function weaves(count: number): [string[], string[]] {
  const out: [string[], string[]] = [[], []];
  for (let i = 0; i < count; i++) {
    out[0].push(rosetteLine(108 + i * (68 / count), 0.1, 12, (i * Math.PI) / count));
    out[1].push(rosetteLine(108 + i * (68 / count), 0.1, 12, (-i * Math.PI) / count));
  }
  return out;
}

/**
 * okayed's figure: fine lines woven into a rosette, as on a banknote. With a check on it, it's the logo and the seal;
 * on its own, it's the ground behind a card that asks for an okay. The weaves turn slowly against each other
 * (`still` stops them, as does reduced motion). Purely decorative; size and place it with `className`.
 */
export function Rosette({ className, still }: { className?: string; still?: boolean }) {
  const [a, b] = useMemo(() => weaves(15), []);
  return (
    <svg viewBox="0 0 400 400" className={cn("pointer-events-none text-seal", className)} fill="none" stroke="currentColor" strokeWidth="0.55" aria-hidden="true">
      <g className={still ? undefined : "okayed-turn"}>{a.map((d, i) => <path key={i} d={d} />)}</g>
      <g className={still ? undefined : "okayed-turn-back"}>{b.map((d, i) => <path key={i} d={d} />)}</g>
    </svg>
  );
}
