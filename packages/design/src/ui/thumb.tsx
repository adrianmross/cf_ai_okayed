import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../lib/utils";

type Box = { x: number; y: number; w: number; h: number };

/** Where `el` sits inside `list`, whatever is positioned between them and however either is scaled. */
function boxIn(list: HTMLElement, el: HTMLElement): Box {
  let x = 0;
  let y = 0;
  for (let at: HTMLElement | null = el; at && at !== list; at = at.offsetParent as HTMLElement | null) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

const same = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);

/**
 * The selected item's ground, which slides to the next one instead of jumping. Put it first inside a `relative` list, its nearest positioned ancestor;
 * it follows the item that is on (`data-state` on or active, or `data-active`). It appears in place, then moves.
 */
export function Thumb({ className }: { className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [moves, setMoves] = useState(false);
  useLayoutEffect(() => {
    const list = ref.current?.offsetParent ?? ref.current?.parentElement;
    if (!(list instanceof HTMLElement)) return;
    const measure = () => {
      const on = list.querySelector<HTMLElement>('[data-state="on"], [data-state="active"], [data-active="true"]');
      const next = on && on.offsetWidth > 0 ? boxIn(list, on) : null;
      setBox((b) => (same(b, next) ? b : next));
    };
    measure();
    const attributes = new MutationObserver(measure);
    attributes.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-state", "data-active"] });
    const size = new ResizeObserver(measure);
    size.observe(list);
    for (const item of Array.from(list.children)) if (item !== ref.current) size.observe(item);
    return () => {
      attributes.disconnect();
      size.disconnect();
    };
  }, []);
  const shown = box !== null;
  useLayoutEffect(() => {
    if (!shown) return setMoves(false);
    const id = requestAnimationFrame(() => setMoves(true));
    return () => cancelAnimationFrame(id);
  }, [shown]);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className={cn("pointer-events-none absolute top-0 left-0", moves && "motion-safe:transition-[transform,width,height] motion-safe:duration-350 motion-safe:ease-smooth", className)}
      style={box ? { width: box.w, height: box.h, transform: `translate(${box.x}px, ${box.y}px)` } : { opacity: 0 }}
    />
  );
}
