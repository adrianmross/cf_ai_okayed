import { useMemo } from "react";
import { cn } from "../lib/utils";

const POINTS = 360;

/** One engraved line: a circle whose radius swells `petals` times on its way round. */
function line(radius: number, swell: number, petals: number, phase: number): string {
  let d = "";
  for (let i = 0; i <= POINTS; i++) {
    const t = (i / POINTS) * Math.PI * 2;
    const r = radius * (1 + swell * Math.cos(petals * t + phase));
    d += `${i ? "L" : "M"}${(200 + r * Math.cos(t)).toFixed(1)} ${(200 + r * Math.sin(t)).toFixed(1)}`;
  }
  return `${d}Z`;
}

/**
 * The engraving behind a permission, as on a banknote or a certificate: fine lines woven in the seal's blue. It marks
 * the few places where someone is asked for their okay, so use it at most once on a page, behind the card and never
 * under text. Purely decorative; size and place it with `className`.
 */
export function Rosette({ className }: { className?: string }) {
  const lines = useMemo(() => {
    const out: string[] = [];
    // Two weaves turning against each other, then a tighter ring inside them.
    for (let i = 0; i < 15; i++) {
      out.push(line(108 + i * 4.6, 0.1, 12, (i * Math.PI) / 15));
      out.push(line(108 + i * 4.6, 0.1, 12, (-i * Math.PI) / 15));
    }
    for (let i = 0; i < 8; i++) out.push(line(74, 0.24, 9, (i * Math.PI) / 4));
    return out;
  }, []);
  return (
    <svg viewBox="0 0 400 400" className={cn("pointer-events-none text-seal", className)} fill="none" stroke="currentColor" strokeWidth="0.5" aria-hidden="true">
      {lines.map((d) => <path key={d.slice(0, 40)} d={d} />)}
    </svg>
  );
}
