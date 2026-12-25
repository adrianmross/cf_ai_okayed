import type { Rule } from "@okayed/engine";
import { Slider } from "radix-ui";
import { useEffect, useState, type CSSProperties, type KeyboardEvent } from "react";
import { cn } from "../lib/utils";
import { POSTURES, moveTo, postureOf } from "./posture-model";

export interface PostureSliderProps {
  rules: Rule[];
  /** Once the slider is let go on another stop: the rules it leaves, with the person's own still in them. */
  onMove: (next: Rule[], name: string) => void;
  className?: string;
}

const LAST = POSTURES.length - 1;
/** How far a key takes the knob: a stop at a time, though a finger moves it freely. */
const KEYS: Record<string, (at: number) => number> = {
  ArrowRight: (at) => at + 1,
  ArrowUp: (at) => at + 1,
  PageUp: (at) => at + 1,
  ArrowLeft: (at) => at - 1,
  ArrowDown: (at) => at - 1,
  PageDown: (at) => at - 1,
  Home: () => 0,
  End: () => LAST,
};

/** Specks of light on the filled track at the last stop: where each sits, its size, and when it sets off. */
const SPECKS = [
  [9, 34, 4, 0], [17, 66, 3, 1.7], [25, 28, 3, 3.1], [33, 58, 4, 0.8], [42, 74, 3, 2.4],
  [50, 30, 4, 3.8], [58, 60, 3, 1.2], [66, 24, 3, 2.9], [73, 68, 4, 0.4], [80, 40, 3, 2.1],
] as const;

/**
 * How much goes ahead without asking, from nothing to most things. The knob follows the finger and settles on the
 * nearest stop when it's let go. It moves the presets' rules and leaves yours alone.
 */
export function PostureSlider({ rules, onMove, className }: PostureSliderProps) {
  const { at, own, partial } = postureOf(rules);
  const [knob, setKnob] = useState(at);
  const [held, setHeld] = useState(false);
  useEffect(() => setKnob(at), [at, rules]);
  const near = Math.round(knob);
  const stop = POSTURES[near]!;
  const go = (i: number) => {
    setHeld(false);
    setKnob(i);
    if (i !== at) onMove(moveTo(rules, i), POSTURES[i]!.name);
  };
  const onKey = (e: KeyboardEvent) => {
    const to = KEYS[e.key]?.(near);
    if (to === undefined) return;
    e.preventDefault();
    go(Math.min(LAST, Math.max(0, to)));
  };
  const also = [partial && near === at && "some removed", own > 0 && `${own} of your own`].filter(Boolean).join(", ");
  const settles = !held && "motion-safe:duration-350 motion-safe:ease-spring";
  return (
    <div className={cn("rounded-3xl border bg-card px-5 pt-5 pb-5 text-center", className)}>
      <div className={cn("font-semibold text-xl tracking-tight transition-colors duration-300", near === LAST && "text-(--posture-far)")}>
        <span key={stop.id} className="inline-block motion-safe:animate-rise">{stop.name}</span>
      </div>
      <Slider.Root
        min={0}
        max={LAST}
        step={0.01}
        value={[knob]}
        onPointerDown={() => setHeld(true)}
        onValueChange={([v]) => setKnob(v!)}
        // Let go, or taken away by a scroll, it always settles on a stop.
        onLostPointerCapture={() => go(near)}
        onKeyDownCapture={onKey}
        style={{ "--at": knob / LAST } as CSSProperties}
        className={cn("relative mx-auto my-4 flex h-13 w-full max-w-md cursor-pointer touch-none select-none items-center [--knob:3.25rem]", settles && "motion-safe:[&>span:last-child]:transition-[left] motion-safe:[&>span:last-child]:duration-350 motion-safe:[&>span:last-child]:ease-spring")}
      >
        <Slider.Track className="relative h-11 w-full overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--muted),var(--foreground)_7%)]">
          <span
            className={cn("absolute inset-0 bg-linear-to-r from-(--posture-near) via-primary via-45% to-(--posture-far)", settles && "motion-safe:transition-[clip-path]", settles)}
            style={{ clipPath: "inset(0 calc((1 - var(--at)) * (100% - var(--knob)) + var(--knob) / 2) 0 0)" }}
          >
            <span aria-hidden="true" className={cn("absolute inset-0 transition-opacity duration-700", near === LAST ? "opacity-100" : "opacity-0")}>
              {SPECKS.map(([x, y, size, wait]) => (
                <span key={x} className="okayed-speck absolute rounded-full bg-white" style={{ left: `${x}%`, top: `${y}%`, width: size, height: size, animationDelay: `${-wait}s` }} />
              ))}
            </span>
          </span>
          {POSTURES.map((p, i) => (
            <span
              key={p.id}
              aria-hidden="true"
              className={cn("-translate-1/2 absolute top-1/2 size-2 rounded-full transition-[opacity,background-color] duration-300", i <= knob ? "bg-white/60" : "bg-card dark:bg-foreground/30", near === LAST && "opacity-0")}
              style={{ left: `calc(var(--knob) / 2 + ${i / LAST} * (100% - var(--knob)))` }}
            />
          ))}
        </Slider.Track>
        <Slider.Thumb
          aria-label="How much goes ahead"
          aria-valuetext={stop.name}
          className="block size-(--knob) cursor-grab rounded-full bg-white shadow-[0_0_0_1px_oklch(0_0_0/0.08),0_3px_10px_oklch(0_0_0/0.2)] outline-none transition-[scale,box-shadow] duration-200 focus-visible:ring-[3px] focus-visible:ring-ring/60 active:scale-95 active:cursor-grabbing"
        />
      </Slider.Root>
      <p className="text-muted-foreground text-sm" aria-live="polite">
        {stop.says}
        {also && ` Plus ${also}.`}
      </p>
    </div>
  );
}
