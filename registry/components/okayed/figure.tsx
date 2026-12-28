"use client";

import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { advance, arriving, mix, trace, type Feel, type Lie, type Mood, type Pen, type Rgb, type FigureTone, type Tones } from "@/components/okayed/figure-model";

export type { Feel, Mood };

/** A canvas's pixels for each of the page's: all a phone has for a small mark, and no more than two for a large figure. */
const density = (width: number) => Math.min(width <= 240 ? 3 : 2, devicePixelRatio || 1);

const TONES = { calm: "--seal", danger: "--deny", allow: "--allow", quiet: "--muted-foreground" } as const satisfies Record<FigureTone, string>;

/** The theme's colours as RGB, whatever notation they're written in: painted on one pixel and read back. */
function readTones(el: Element, sealed?: string): Tones & { sealed?: Rgb } {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const style = getComputedStyle(el);
  const read = (name: string): Rgb => {
    if (!ctx) return [90, 110, 220];
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = style.getPropertyValue(name).trim();
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return [r!, g!, b!];
  };
  return { calm: read(TONES.calm), danger: read(TONES.danger), allow: read(TONES.allow), quiet: read(TONES.quiet), ...(sealed ? { sealed: read(sealed) } : {}) };
}

export interface Place {
  /** Its centre and radius, in pixels from the canvas's top left. */
  x: number;
  y: number;
  r: number;
  /** Fainter than its mood has it, where text sits over it. */
  fade?: number;
}

export interface FigureProps {
  mood: Mood;
  /** A swipe under way, read on every frame, so moving it costs no renders. */
  feel?: RefObject<Feel | null>;
  /** Working on the answer (the passkey, then signing): it turns faster. */
  busy?: boolean;
  /** The mood it starts from, so that one which arrives already answered is seen to turn into its answer. */
  from?: Mood;
  /** Once answered, take the answer's colour and draw in, leaving the answer to a mark elsewhere. */
  plain?: boolean;
  /** One colour throughout, for a coloured ground: white on a money card. */
  ink?: Rgb;
  /** Lines in each of the two weaves. */
  lines?: number;
  /** The number of petals and thorns, when it stands for one permission: `petals` from `sealShape`. */
  petals?: number;
  /** Once it's `sealed`, what its lines settle into (`sealLie`), and the CSS colour they take. */
  into?: { lie: Lie; colour: string };
  /** Where it is on its canvas; the middle, filling it, by default. Read on every frame: it glides to wherever this says. */
  place?: (width: number, height: number) => Place | null;
  className?: string;
}

/**
 * The rosette, alive. It draws itself while something loads; asked about something, it's calm and blue at low risk and
 * turns red and thorned at high; it follows a swipe, easing toward the answer it's going for; and answered, its lines
 * run together into a check, a cross, or an endless loop for always, and nothing else is left. Decorative: say the same in words beside it.
 * It rests while off screen, and under reduced motion it holds still and changes at once.
 */
export function Figure({ className, ...props }: FigureProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const now = useRef(props);
  now.current = props;
  const redraw = useRef<() => void>(undefined);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let tones = readTones(el, now.current.into?.colour);
    let w = 0;
    let h = 0;
    const at = arriving(now.current.from ?? now.current.mood, tones, now.current);
    const spot = { x: 0, y: 0, r: 0 };
    let placed = false;

    const step = (dt: number, jump: boolean) => {
      const p = now.current;
      at.petals = at.thorns = p.petals;
      at.into = p.into?.lie;
      const ink = p.mood === "sealed" && tones.sealed ? tones.sealed : p.ink;
      advance(at, { ...p, ink, feel: p.feel?.current, tones }, dt, jump);
      const near = (from: number, to: number) => (jump || !placed ? to : mix(from, to, 1 - Math.exp(-7.5 * dt)));
      const place = p.place?.(w, h) ?? { x: w / 2, y: h / 2, r: Math.min(w, h) / 2.76 };
      spot.x = near(spot.x, place.x);
      spot.y = near(spot.y, place.y);
      spot.r = near(spot.r, place.r);
      placed = w > 0;
      return (place as Place).fade ?? 1;
    };

    const pen: Pen = {
      begin(alpha, width) {
        ctx.globalAlpha = alpha;
        ctx.lineWidth = width;
        ctx.beginPath();
      },
      to(x, y, lift) {
        if (lift) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      },
      end: () => ctx.stroke(),
    };

    const draw = (fade: number) => {
      const p = now.current;
      const ratio = density(w);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!w || !h || spot.r <= 0) return;
      ctx.strokeStyle = `rgb(${at.rgb.join(" ")})`;
      ctx.lineCap = ctx.lineJoin = "round";
      trace(at, { ...spot, lines: p.lines, fade, plain: p.plain, whole: still.matches }, pen);
      ctx.globalAlpha = 1;
    };

    let frame = 0;
    let before = 0;
    let seen = true;
    const tick = (t: number) => {
      const dt = before ? Math.min(0.05, (t - before) / 1000) : 0.016;
      before = t;
      draw(step(dt, false));
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      before = 0;
      if (still.matches) draw(step(0, true));
      else if (seen) frame = requestAnimationFrame(tick);
    };
    redraw.current = () => {
      if (still.matches) draw(step(0, true));
    };

    const measure = () => {
      w = el.clientWidth;
      h = el.clientHeight;
      const ratio = density(w);
      el.width = Math.round(w * ratio);
      el.height = Math.round(h * ratio);
      // Resizing clears it, so it's drawn again before the browser paints.
      draw(step(0, still.matches));
    };
    const size = new ResizeObserver(measure);
    size.observe(el);
    const view = new IntersectionObserver(([e]) => {
      seen = e?.isIntersecting ?? true;
      run();
    });
    view.observe(el);
    const theme = new MutationObserver(() => {
      tones = readTones(el, now.current.into?.colour);
      redraw.current?.();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    still.addEventListener("change", run);
    measure();
    run();
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      view.disconnect();
      theme.disconnect();
      still.removeEventListener("change", run);
    };
  }, []);

  // Held still, it's drawn once for each change.
  useEffect(() => {
    redraw.current?.();
  }, [props.mood, props.busy]);

  return <canvas ref={canvas} aria-hidden="true" className={cn("pointer-events-none", className)} />;
}

export interface AuraProps extends Pick<FigureProps, "mood" | "feel" | "busy" | "ink"> {
  /** Whether the figure shows; without it, this is only the box. */
  on?: boolean;
  children: ReactNode;
  className?: string;
}

/**
 * Something that asks, with the figure behind it and only behind it: its petals or thorns show faintly past the edges.
 * Once it's answered they draw in under it and are gone. A phone has no room beside the card, so there a smaller one
 * rises whole from behind its top edge, where neither the screen nor what's under the card can cut it off.
 */
export function Aura({ on = true, children, className, ...figure }: AuraProps) {
  const box = useRef<HTMLDivElement>(null);
  const place = useCallback((w: number, h: number) => {
    const wide = box.current?.offsetWidth ?? w;
    // The same width as `max-sm`, which puts the canvas's middle on the card's top edge.
    if (matchMedia("(width < 40rem)").matches) return { x: w / 2, y: h / 2 + wide * 0.18, r: wide * 0.36 };
    return { x: w / 2, y: h / 2, r: wide * 0.61 };
  }, []);
  return (
    <div ref={box} className={cn("relative isolate w-full", className)}>
      {on && <Figure {...figure} plain lines={12} place={place} className="-translate-x-1/2 -translate-y-1/2 -z-10 absolute top-1/2 left-1/2 aspect-square w-[178%] max-w-none opacity-40 max-sm:top-0 max-sm:w-full dark:opacity-45" />}
      {children}
    </div>
  );
}

/** What shows while something loads: the rosette, drawing itself and breathing. */
export function Loading({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("grid min-h-64 flex-1 place-items-center", className)}>
      <Figure mood="loading" lines={9} className="size-28" />
    </div>
  );
}
