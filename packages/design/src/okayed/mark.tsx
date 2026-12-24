import { useId } from "react";
import { rosetteLine } from "./rosette";

const LINES = Array.from({ length: 4 }, (_, i) => [rosetteLine(128 + i * 15, 0.1, 12, (i * Math.PI) / 4, 180), rosetteLine(128 + i * 15, 0.1, 12, (-i * Math.PI) / 4, 180)]).flat();

/** The okayed mark: a check on the rosette, engraved on a cobalt tile. The same in both themes. */
export function Mark({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5b78f5" />
          <stop offset="1" stopColor="#2f45c5" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${id})`} />
      <g transform="translate(32 32) scale(.142) translate(-200 -200)" fill="none" stroke="#fff" strokeOpacity=".5" strokeWidth="5">
        {LINES.map((d, i) => <path key={i} d={d} />)}
      </g>
      <path d="M21.5 33l7.4 7.4L43 24.6" fill="none" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
