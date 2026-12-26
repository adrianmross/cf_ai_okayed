"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const MS = 380;

/**
 * Follows its content's height smoothly: details that open, a card that folds once it's decided. It only clips while
 * it's moving, so focus rings and anything held over the edge show the rest of the time. Under reduced motion it does
 * nothing.
 */
export function Smooth({ children, className }: { children: ReactNode; className?: string }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let last = content.offsetHeight;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const rest = () => {
      box.style.height = "";
      box.style.overflowY = "";
    };
    const observer = new ResizeObserver(() => {
      const next = content.offsetHeight;
      if (next === last) return;
      // From where it is now, which may be part of the way through the last move.
      const from = settle ? box.offsetHeight : last;
      last = next;
      clearTimeout(settle);
      box.style.transition = "none";
      box.style.height = `${from}px`;
      box.style.overflowY = "clip";
      void box.offsetHeight;
      box.style.transition = "";
      box.style.height = `${next}px`;
      settle = setTimeout(() => {
        settle = undefined;
        rest();
      }, MS);
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
      clearTimeout(settle);
      rest();
    };
  }, []);
  return (
    <div ref={outer} className={cn("transition-[height] ease-smooth", className)} style={{ transitionDuration: `${MS}ms` }}>
      {/* flow-root keeps the content's margins inside what's measured. */}
      <div ref={inner} className="flow-root">{children}</div>
    </div>
  );
}
