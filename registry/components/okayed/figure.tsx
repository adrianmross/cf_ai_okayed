"use client";

import type { Risk } from "@/lib/okayed/engine";
import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/utils";
import type { Mode } from "@/components/okayed/swipe-model";

/** What the figure is doing: loading, asking at a risk, or how it was answered. */
export type Mood = "loading" | Risk | "allowed" | "always" | "denied" | "expired";

/** A swipe under way: which answer it's going for, and how far along it is (0 to 1). */
export interface Feel {
  mode: Mode;
  progress: number;
}

type Rgb = [number, number, number];
export type Point = [number, number];
export type Glyph = "check" | "cross" | "forever";

const TAU = Math.PI * 2;
const PETALS = 12;
const THORNS = 18;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};

/** Along a stroke's points, by length: 0 is its start, 1 its end. */
function along(points: Point[], u: number): Point {
  const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1]));
  let left = u * lengths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i]! || i === lengths.length - 1) {
      const t = clamp(left / lengths[i]!);
      return [mix(points[i]![0], points[i + 1]![0], t), mix(points[i]![1], points[i + 1]![1], t)];
    }
    left -= lengths[i]!;
  }
  return points[0]!;
}

// A check, on a circle of radius 1.
const CHECK: Point[] = [[-0.42, 0.04], [-0.124, 0.336], [0.44, -0.296]];
const ARM = 0.33;
/** How much larger than its place in the logo a mark is drawn, on its own. */
const GLYPH = 2;

/** Where the angle `t` of a closed line lands once the line has become a check, a cross or an endless loop. */
export function glyphPoint(glyph: Glyph, t: number): Point {
  const turn = (((t / TAU) % 1) + 1) % 1;
  if (glyph === "check") {
    // Out along the check and back. It starts on the left, where a circle's own left side already is.
    const from = (turn + 0.5) % 1;
    return along(CHECK, 1 - Math.abs(from * 2 - 1));
  }
  if (glyph === "cross") {
    // Out to each corner and back through the middle.
    const reach = Math.abs(Math.cos(2 * (t - Math.PI / 4))) ** 1.5;
    const quarter = Math.PI / 4 + Math.floor((turn * TAU) / (Math.PI / 2)) * (Math.PI / 2);
    return [Math.cos(quarter) * reach * ARM * Math.SQRT2, Math.sin(quarter) * reach * ARM * Math.SQRT2];
  }
  const d = 1 + Math.sin(t) ** 2;
  return [(0.56 * Math.cos(t)) / d, (0.86 * Math.sin(t) * Math.cos(t)) / d];
}

/** The finished mark's own strokes. The lines that gather into it run over each other, so only this has a clean edge. */
function glyphStrokes(glyph: Glyph): Point[][] {
  if (glyph === "check") return [CHECK];
  if (glyph === "cross") return [[[-ARM, -ARM], [ARM, ARM]], [[ARM, -ARM], [-ARM, ARM]]];
  return [Array.from({ length: 121 }, (_, k) => glyphPoint(glyph, (k / 120) * TAU))];
}

/** A canvas's pixels for each of the page's: all a phone has for a small mark, and no more than two for a large figure. */
const density = (width: number) => Math.min(width <= 240 ? 3 : 2, devicePixelRatio || 1);

/** A line's radius at an angle: soft petals, or thorns as `thorn` goes to 1, with a tremble on top. */
export function lineRadius(t: number, phase: number, swell: number, thorn: number, tremble: number, clock: number): number {
  const petal = Math.cos(PETALS * t + phase);
  const point = thorn > 0.001 ? 2 * ((1 + Math.cos(THORNS * t + phase)) / 2) ** 3 - 0.6 : 0;
  const shake = tremble > 0.001 ? tremble * (Math.sin(5 * t + clock * 9) * Math.sin(3 * t - clock * 13)) : 0;
  return 1 + swell * mix(petal, point, thorn) + shake;
}

interface Look {
  /** How far petals swell, how pointed they are, how much they shake, how fast the weaves turn. */
  swell: number;
  thorn: number;
  tremble: number;
  spin: number;
  size: number;
  alpha: number;
  tone: "calm" | "danger" | "allow" | "quiet";
  glyph?: Glyph;
}

const LOOKS: Record<Mood, Look> = {
  loading: { swell: 0.16, thorn: 0, tremble: 0, spin: 1.1, size: 0.9, alpha: 1, tone: "calm" },
  low: { swell: 0.07, thorn: 0, tremble: 0, spin: 0.1, size: 0.96, alpha: 0.8, tone: "calm" },
  medium: { swell: 0.11, thorn: 0, tremble: 0.003, spin: 0.18, size: 0.98, alpha: 0.85, tone: "calm" },
  high: { swell: 0.15, thorn: 0.8, tremble: 0.008, spin: 0.32, size: 0.98, alpha: 0.85, tone: "danger" },
  critical: { swell: 0.19, thorn: 1, tremble: 0.013, spin: 0.45, size: 1, alpha: 0.9, tone: "danger" },
  allowed: { swell: 0.1, thorn: 0, tremble: 0, spin: 0.06, size: 0.92, alpha: 1, tone: "allow", glyph: "check" },
  always: { swell: 0.1, thorn: 0, tremble: 0, spin: 0.06, size: 0.92, alpha: 1, tone: "allow", glyph: "forever" },
  denied: { swell: 0.02, thorn: 0, tremble: 0, spin: 0, size: 0.84, alpha: 0.9, tone: "quiet", glyph: "cross" },
  expired: { swell: 0.02, thorn: 0, tremble: 0, spin: 0, size: 0.8, alpha: 0.45, tone: "quiet" },
};

const TONES = { calm: "--seal", danger: "--deny", allow: "--allow", quiet: "--muted-foreground" } as const;

/** The theme's colours as RGB, whatever notation they're written in: painted on one pixel and read back. */
function readTones(el: Element): Record<Look["tone"], Rgb> {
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
  return { calm: read(TONES.calm), danger: read(TONES.danger), allow: read(TONES.allow), quiet: read(TONES.quiet) };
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
    let tones = readTones(el);
    let w = 0;
    let h = 0;
    const first = LOOKS[now.current.from ?? now.current.mood];
    const at = { swell: first.swell, thorn: first.thorn, tremble: first.tremble, spin: first.spin, size: first.size * 0.7, alpha: 0, form: first.glyph && !now.current.plain ? 1 : 0, pulse: 0, x: 0, y: 0, r: 0, rgb: [...(now.current.ink ?? tones[first.tone])] as Rgb };
    let glyph: Glyph = first.glyph ?? "check";
    let turn = 0;
    let clock = 0;
    let placed = false;
    let born = 0;
    let mood = now.current.from ?? now.current.mood;

    const step = (dt: number, jump: boolean) => {
      const p = now.current;
      // One that starts from another mood shows it for a moment first.
      const target = p.from && born < 0.22 && !jump ? p.from : p.mood;
      if (target !== mood) {
        mood = target;
        if (LOOKS[mood].glyph) at.pulse = 1;
      }
      born += dt;
      const look = LOOKS[mood];
      const near = (from: number, to: number, rate: number) => (jump ? to : mix(from, to, 1 - Math.exp(-rate * dt)));
      const asking = !look.glyph && mood !== "expired" && mood !== "loading";
      const feel = asking ? p.feel?.current : null;
      const go = feel ? smooth(feel.progress) : 0;
      const yes = feel && feel.mode !== "deny" ? go : 0;
      const no = feel && feel.mode === "deny" ? go : 0;
      const hold = feel && feel.mode === "deny" ? 0.35 : 0;

      at.swell = near(at.swell, look.swell * (1 - 0.45 * yes - 0.8 * no), 9);
      at.thorn = near(at.thorn, look.thorn * (1 - yes) * (1 - no), 9);
      at.tremble = near(at.tremble, look.tremble * (1 - yes) * (1 - no), 9);
      at.spin = near(at.spin, look.spin * (1 - no) + yes * 0.9 + (p.busy ? 1.6 : 0), 5);
      // A ground that's been answered draws in and goes, as the mark it becomes arrives.
      const gone = !!p.plain && !asking && mood !== "loading";
      at.size = near(at.size, look.size * (1 - 0.18 * no + 0.03 * yes) * (gone ? 0.55 : 1), gone ? 2.6 : 7);
      at.alpha = near(at.alpha, gone ? 0 : look.alpha, gone ? 3.2 : 5);
      at.pulse = near(at.pulse, 0, 3.4);

      const answered = !!look.glyph && !p.plain;
      if (answered) glyph = look.glyph!;
      else if (yes > 0 && at.form < 0.2) glyph = feel!.mode === "always" ? "forever" : "check";
      // Answered, it runs to its shape in half a second, faster as it closes; a swipe only pulls at it.
      const goal = answered ? 1 : p.plain ? 0 : yes * yes * 0.3;
      at.form = jump ? goal : answered ? Math.min(1, at.form + dt * (0.9 + 2.6 * at.form)) : near(at.form, goal, 10);

      const tone = p.ink ?? tones[look.tone];
      const pull = Math.max(yes, no, hold);
      const toward = p.ink ?? tones[yes > 0 ? "allow" : "quiet"];
      for (let i = 0; i < 3; i++) at.rgb[i] = near(at.rgb[i]!, mix(tone[i]!, toward[i]!, Math.min(1, pull * 1.6)), 8);

      const middle: Place = { x: w / 2, y: h / 2, r: Math.min(w, h) / 2.76 };
      const place = p.place?.(w, h) ?? middle;
      at.x = placed ? near(at.x, place.x, 7.5) : place.x;
      at.y = placed ? near(at.y, place.y, 7.5) : place.y;
      at.r = placed ? near(at.r, place.r, 7.5) : place.r;
      placed = w > 0;
      turn += at.spin * dt;
      clock += dt;
      return place.fade ?? 1;
    };

    const draw = (fade: number) => {
      const p = now.current;
      const ratio = density(w);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!w || !h || at.r <= 0) return;
      const n = p.lines ?? 14;
      const points = at.r > 160 ? 540 : at.r > 90 ? 360 : 192;
      const r = at.r * at.size * (1 + at.pulse * 0.1);
      const [red, green, blue] = at.rgb;
      ctx.strokeStyle = `rgb(${red} ${green} ${blue})`;
      ctx.lineCap = ctx.lineJoin = "round";
      const breath = mood === "loading" ? 0.5 + 0.5 * Math.sin(clock * 2.6) : 0;
      // At a small size, fewer lines keep the weave open.
      const crowd = smooth((at.r - 34) / 60);
      for (const weave of [1, -1]) {
        for (let i = 0; i < n; i++) {
          const spare = i % 3 !== 0;
          const share = i / n;
          const base = mix(0.62, 1, share) * (1 - breath * 0.16 * (1 - share)) * r;
          const phase = weave * share * Math.PI;
          const spun = weave * turn * 0.5;
          // One weave becomes the answer, line after line; the other goes.
          const f = weave > 0 ? clamp(at.form * 1.5 - share * 0.5) ** 1.5 : 0;
          const swell = weave < 0 ? mix(at.swell, 0.1, at.form) : at.swell;
          // Drawn in as it arrives, and quicker when it's small.
          const age = at.r < 40 ? born * 4 : born;
          const reveal = age < 1.3 && !still.matches ? smooth((age * 1.5 - share * 0.6) / 0.9) : 1;
          const ringed = weave < 0 && !p.plain ? 1 - smooth(at.form * 1.3) : 1;
          const alpha = clamp(at.alpha * fade * ringed * (spare && f < 0.5 ? mix(0.12, 1, crowd) : 1) * mix(0.62, 1, f) * (1 - smooth((f - 0.7) / 0.3)));
          if (alpha < 0.01 || reveal <= 0) continue;
          ctx.globalAlpha = alpha;
          ctx.lineWidth = at.r > 90 ? 0.7 : 0.9;
          ctx.beginPath();
          const last = Math.round(points * reveal);
          for (let k = 0; k <= last; k++) {
            const t = (k / points) * TAU;
            const rad = base * lineRadius(t, phase, swell, at.thorn, at.tremble, clock);
            const a = t + spun * (1 - f);
            let x = rad * Math.cos(a);
            let y = rad * Math.sin(a);
            if (f > 0) {
              const [gx, gy] = glyphPoint(glyph, t);
              x = mix(x, gx * r * GLYPH, f);
              y = mix(y, gy * r * GLYPH, f);
            }
            if (k) ctx.lineTo(at.x + x, at.y + y);
            else ctx.moveTo(at.x + x, at.y + y);
          }
          ctx.stroke();
        }
      }
      // The mark itself, as the lines arrive: it fills out to its full weight, and is all that's left.
      const solid = p.plain ? 0 : clamp((at.form - 0.5) / 0.5);
      if (solid > 0) {
        ctx.globalAlpha = clamp(at.alpha * 1.2) * fade * smooth(solid * 2);
        ctx.lineWidth = r * GLYPH * 0.2 * solid ** 1.5;
        ctx.beginPath();
        for (const stroke of glyphStrokes(glyph)) {
          stroke.forEach(([x, y], k) => {
            const to: Point = [at.x + x * r * GLYPH, at.y + y * r * GLYPH];
            if (k) ctx.lineTo(...to);
            else ctx.moveTo(...to);
          });
        }
        ctx.stroke();
      }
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
      tones = readTones(el);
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
