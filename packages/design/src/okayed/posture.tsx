import type { Rule } from "@okayed/engine";
import { Slider } from "radix-ui";
import { useEffect, useState } from "react";
import { cn } from "../lib/utils";
import { POSTURES, moveTo, postureOf } from "./posture-model";

export interface PostureSliderProps {
  rules: Rule[];
  /** Once the slider is let go on another stop: the rules it leaves, with the person's own still in them. */
  onMove: (next: Rule[], name: string) => void;
  className?: string;
}

/** How much goes ahead without asking, from nothing to most things. It moves the presets' rules and leaves yours alone. */
export function PostureSlider({ rules, onMove, className }: PostureSliderProps) {
  const { at, own, partial } = postureOf(rules);
  const [held, setHeld] = useState(at);
  useEffect(() => setHeld(at), [at, rules]);
  const stop = POSTURES[held]!;
  const last = POSTURES.length - 1;
  const go = (i: number) => {
    setHeld(i);
    if (i !== at) onMove(moveTo(rules, i), POSTURES[i]!.name);
  };
  const also = [partial && held === at && "some removed", own > 0 && `${own} of your own`].filter(Boolean).join(", ");
  return (
    <div className={cn("rounded-3xl border bg-card px-5 pt-4 pb-5", className)}>
      <p className="mb-4 text-sm" aria-live="polite">
        {stop.says}
        {also && <span className="text-muted-foreground"> Plus {also}.</span>}
      </p>
      <Slider.Root min={0} max={last} step={1} value={[held]} onValueChange={([v]) => setHeld(v!)} onValueCommit={([v]) => go(v!)} className="relative flex h-8 touch-none select-none items-center">
        <Slider.Track className="relative h-2 w-full rounded-full bg-muted">
          <Slider.Range className="absolute h-full rounded-full bg-primary/70 motion-safe:transition-[right] motion-safe:duration-200" />
        </Slider.Track>
        <Slider.Thumb aria-label="How much goes ahead" aria-valuetext={stop.name} className="block size-7 cursor-grab rounded-full border bg-background shadow-md outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50 active:cursor-grabbing" />
      </Slider.Root>
      <div className="mt-1 grid grid-cols-3 text-sm">
        {POSTURES.map((p, i) => (
          <button
            key={p.id}
            type="button"
            tabIndex={-1}
            onClick={() => go(i)}
            className={cn("py-1 transition-colors first:text-left last:text-right", i === held ? "font-medium" : "text-muted-foreground hover:text-foreground")}
          >
            {p.name}
          </button>
        ))}
      </div>
    </div>
  );
}
