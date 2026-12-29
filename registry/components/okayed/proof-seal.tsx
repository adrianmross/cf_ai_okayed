"use client";

import { frameBits, hubOf, layoutOf, reachOf, signsOf, weaveLie, wholeView, zoomFor, type Reading, type Seen, type View } from "@/lib/okayed/weave";
import { ScanLineIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { actionMeta } from "@/components/okayed/actions";
import { Figure, type FigureProps, type Place } from "@/components/okayed/figure";
import { proofAt, proofInk, proofLie, proofLines, proofModel, type ProofOf } from "@/components/okayed/proof-model";
import { pathOf, type SealStatus } from "@/components/okayed/seal-model";
import { sealReader } from "@/components/okayed/seal-reader";

export interface ProofSealProps extends ProofOf {
  status?: SealStatus;
  /** Seen landing: it fills in under the lines that settled there. */
  lands?: boolean;
  className?: string;
}

const drawn = (lines: ReturnType<typeof proofLines>) => lines.map((l) => pathOf(l, true, 2)).join("");

/**
 * A permission's seal whose lines are a proof a camera reads: its id, its issuer's fresh signature, or the whole signed
 * grant, which takes a seal that moves. The colour, icon and edge are the permission's own, as `PermissionSeal` has
 * them. Give it room: about 180 pixels across for a short proof and 260 for the longer still one. A camera needs its
 * lines sharp, so don't lay anything over them or fade them. Decorative to a person: say the same in words beside it.
 */
export function ProofSeal({ status = "active", lands, className, ...of }: ProofSealProps) {
  const id = useId();
  const meta = actionMeta(of.act);
  const model = useMemo(() => proofModel(of), [of.bytes, of.size, of.cut, of.act, of.res.join("\n"), of.risk]);
  const lines = useRef<SVGPathElement>(null);
  const good = status === "active";
  const colour = status === "used" ? "color-mix(in oklab, var(--tile-from) 78%, var(--foreground))" : "var(--muted-foreground)";
  const r = 100 * model.hub;
  const Icon = status === "revoked" ? XIcon : meta.icon;

  // A seal that moves: each weave held for a moment, then leaning into the next. Under reduced motion it changes at once.
  useEffect(() => {
    if (model.pieces === 1) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const seconds = (now - from) / 1000;
      lines.current?.setAttribute("d", drawn(proofLines(model, still ? model.signs(Math.floor(seconds / 0.4)) : proofAt(model, seconds))));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [model]);

  return (
    <span data-tone={meta.tone} aria-hidden="true" className={cn("okayed-seal relative inline-grid size-48 shrink-0 place-items-center", lands && "okayed-seal-lands", className)}>
      <svg viewBox="-102 -102 204 204" className="absolute inset-0 size-full overflow-visible" fill="none" strokeLinejoin="round">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0.6" y2="1"><stop style={{ stopColor: "var(--tile-from)" }} /><stop offset="1" style={{ stopColor: "var(--tile-to)" }} /></linearGradient>
        </defs>
        <path d={pathOf(model.edge.map(([x, y]) => [x * 100, y * 100]))} style={good ? { fill: `url(#${id})` } : { stroke: colour, strokeWidth: 1.5 }} />
        <path ref={lines} d={drawn(proofLines(model, model.signs(0)))} style={{ stroke: good ? "white" : colour, strokeWidth: proofInk(model) }} />
        <circle r={r} style={{ fill: good ? "var(--tile-to)" : "none", stroke: good ? "white" : colour, strokeWidth: 1.15 * model.reach }} />
      </svg>
      <Icon className="relative" style={{ color: good ? "white" : colour, width: `${model.hub * 62}%`, height: `${model.hub * 62}%` }} strokeWidth={2.2} />
    </span>
  );
}

/**
 * A seal that isn't a permission's: lines only, in the text's colour, with a round edge. It's for what a reader shows
 * before it believes a seal, its challenge (`challengeSeal` in @okayed/grant), which the other device's camera reads.
 * Show the challenge's eight characters beside it, for a device with no camera to type.
 */
export function PlainSeal({ bytes, className }: { bytes: Uint8Array; className?: string }) {
  const model = useMemo(() => proofModel({ act: "", res: [], bytes, plain: true }), [bytes]);
  return (
    <span aria-hidden="true" className={cn("okayed-challenge relative inline-grid size-40 shrink-0 place-items-center", className)}>
      <svg viewBox="-102 -102 204 204" className="absolute inset-0 size-full" fill="none" stroke="currentColor" strokeLinejoin="round">
        <circle r={100} strokeWidth={1.5} />
        <path d={drawn(proofLines(model, model.signs(0)))} strokeWidth={proofInk(model)} />
        <circle r={100 * model.hub} strokeWidth={1.15 * model.reach} />
      </svg>
      <ScanLineIcon className="relative" style={{ width: `${model.hub * 62}%`, height: `${model.hub * 62}%` }} strokeWidth={2.2} />
    </span>
  );
}

/** Long enough for its lines to become the check and the check to be read; then for them to burst out and settle. */
const CHECKED = 1300;
const SETTLED = 1150;

export interface ProvingProps extends ProofSealProps, Pick<FigureProps, "mood" | "from" | "feel" | "busy"> {}

/**
 * One permission from the question to its proof, in one place, and all of it the same lines. While it's asked, the
 * figure turns with as many lines as the proof will have. Allowed, they run into the check; the check bursts back into
 * lines; and each of those settles as one line of the proof, which then fills in under them.
 */
export function Proving({ mood, from, feel, busy, className, ...seal }: ProvingProps) {
  const yes = mood === "allowed" || mood === "always";
  const [step, setStep] = useState<"asked" | "settling" | "landed">("asked");
  useEffect(() => {
    setStep("asked");
    if (!yes) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return setStep("landed");
    const all = [setTimeout(() => setStep("settling"), CHECKED), setTimeout(() => setStep("landed"), CHECKED + SETTLED)];
    return () => all.forEach(clearTimeout);
  }, [yes, mood]);
  const model = useMemo(() => proofModel(seal), [seal.bytes, seal.size, seal.cut, seal.act, seal.res.join("\n"), seal.risk]);
  // The figure's 1 is half its box; the seal's is a little inside its own.
  const into = useMemo(() => {
    const lie = proofLie(model, model.signs(0));
    return { lie: (weave: number, share: number, t: number) => lie(weave, share, t) / 1.02, colour: "--tile-to" };
  }, [model]);
  const landed = yes && step === "landed";
  return (
    <span data-tone={actionMeta(seal.act).tone} aria-hidden="true" className={cn("okayed-seal relative inline-grid size-48 shrink-0 place-items-center", className)}>
      <Figure mood={yes && step !== "asked" ? "sealed" : mood} from={from} feel={feel} busy={busy} lines={model.layout.profile.lines} petals={model.shape.petals} into={into} className={cn("absolute inset-[-19%] size-[138%] transition-opacity duration-500", landed && "opacity-0")} />
      {landed && <ProofSeal {...seal} lands className="size-full" />}
    </span>
  );
}

/** A seal in a scanner's own box: its middle, and how far out its lines reach, in pixels. */
export interface SealPlace {
  x: number;
  y: number;
  r: number;
}

export interface SealScannerProps {
  /**
   * A seal's bytes, once all of them are read: check them with `checkProof` from @okayed/grant. With them, where the
   * seal was in the scanner's box and what the last picture of it was read as.
   */
  onRead: (bytes: Uint8Array, seen: { place: SealPlace; reading: Reading }) => void;
  /** Each look, for showing how far along a moving seal is, and where in the scanner's box a seal is while one is found. */
  onSeen?: (seen: Seen, place?: SealPlace) => void;
  /**
   * Where a page may set the camera's zoom (Safari on iOS 17 and later), a seal that's small in the picture is brought
   * nearer without the person moving. Pass false to leave the zoom alone.
   */
  zoom?: boolean;
  /** Stop looking, and let go of the camera. */
  paused?: boolean;
  /** Change it to look for another seal with the same camera. Until then the picture a seal was read from stays up. */
  round?: number;
  className?: string;
}

/** The outline over the camera's picture is drawn no larger than this on its longer side. */
const OVER = 640;
/** The camera is zoomed no further than this many times its own start: past that it's making pixels up. */
const NEARER = 4;
/** Milliseconds a zoom is left to settle before another, and with no seal in sight before it goes back. */
const ZOOMED = 700;
const GONE = 1500;

/**
 * The camera, reading seals. It asks for the camera when it mounts, outlines the middle of a seal it has found, and
 * calls `onRead` once with the seal's bytes; a moving seal takes a second or two. Pictures are read in a worker, a
 * small part at a time, so the page stays smooth. Nothing leaves the device.
 */
export function SealScanner({ onRead, onSeen, zoom = true, paused, round = 0, className }: SealScannerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"asking" | "looking" | "refused">("asking");
  const told = useRef({ onRead, onSeen });
  told.current = { onRead, onSeen };
  const again = useRef<() => void>(undefined);

  useEffect(() => {
    if (paused) return;
    let stream: MediaStream | undefined;
    let frame = 0;
    let gone = false;
    const reader = sealReader();
    const part = document.createElement("canvas");
    const pixels = part.getContext("2d", { willReadFrequently: true });
    let done = false;
    // A picture is with the reader: the next waits for its answer, which also says what part to show it.
    let busy = false;
    let next: View | undefined;
    // Answers to pictures taken before the last "again" are for a seal that's no longer wanted.
    let turn = 0;
    // A video that was held shows its old picture until the camera's next ones arrive, so those are waited for.
    let fresh = true;
    // The camera's own zoom, where a page may set it: its range, where it started, and when it last changed.
    let lens: { track: MediaStreamTrack; min: number; max: number; rest: number; now: number; changed: number; found: number; hinted: number; wanting: number } | undefined;
    // Brings a seal that was found and not read nearer, or back into the picture, and says what's left to tell the person.
    const steer = (seen: Seen, width: number, height: number): Seen["hint"] => {
      if (!lens) return seen.hint;
      const l = lens;
      const now = performance.now();
      if (seen.reading) l.found = now;
      // One unread picture is no reason to move: a second soon after is, unless the seal was read in between.
      if (seen.reading?.frame || now - l.hinted > GONE) l.wanting = 0;
      if (seen.reading && seen.hint && seen.hint !== "light") {
        l.wanting++;
        l.hinted = now;
      }
      const settled = now - l.changed > ZOOMED;
      let to = l.now;
      if (l.wanting >= 2 && seen.reading) to = l.now * zoomFor(seen.reading, width, height);
      else if (!seen.reading && now - l.found > GONE) to = l.rest;
      to = Math.min(l.max, Math.max(l.min, to));
      if (settled && Math.abs(to - l.now) > l.now * 0.1) {
        l.now = to;
        l.changed = now;
        l.wanting = 0;
        // The seal is somewhere else in the next pictures. What's read of a moving one is kept.
        reader.moved();
        next = undefined;
        void l.track.applyConstraints({ advanced: [{ zoom: to } as MediaTrackConstraintSet] }).catch(() => (lens = undefined));
        return undefined;
      }
      // Nearer is the camera's to do while it can. If it can't from here, the seal is too far to one side.
      if (seen.hint === "closer" && l.now < l.max * 0.95) return settled && l.wanting >= 2 ? "centre" : undefined;
      return seen.hint;
    };
    // Where a pose is in the scanner's box: the video fills the box and is cut to fit.
    const placeOf = (reading: Reading, width: number, height: number): SealPlace | undefined => {
      const box = video.current?.getBoundingClientRect();
      if (!box) return undefined;
      const fit = Math.max(box.width / width, box.height / height);
      const p = reading.pose;
      return { x: p[2] * fit + (box.width - width * fit) / 2, y: p[5] * fit + (box.height - height * fit) / 2, r: reachOf(p) * fit };
    };
    again.current = () => {
      done = false;
      fresh = false;
      next = undefined;
      turn++;
      const v = video.current;
      let arrived = 0;
      const more = () => {
        if (++arrived < 2) v?.requestVideoFrameCallback(more);
        else fresh = true;
      };
      if (v && "requestVideoFrameCallback" in v) v.requestVideoFrameCallback(more);
      else setTimeout(() => (fresh = true), 250);
      reader.reset();
      over.current?.getContext("2d")?.clearRect(0, 0, over.current.width, over.current.height);
      void video.current?.play().catch(() => {});
    };
    const show = (seen: Seen, width: number, height: number) => {
      const v = video.current;
      const o = over.current;
      if (!v || !o) return;
      const hint = steer(seen, width, height);
      told.current.onSeen?.(hint === seen.hint ? seen : { ...seen, hint }, seen.reading && seen.reading.match > 0.5 ? placeOf(seen.reading, width, height) : undefined);
      // Round the middle of what it found: faint while it's only found, solid once its lines are read.
      const by = Math.min(1, OVER / Math.max(width, height));
      o.width = Math.round(width * by);
      o.height = Math.round(height * by);
      const ctx = o.getContext("2d");
      if (ctx && seen.reading && seen.reading.match > 0.5) {
        ctx.lineWidth = Math.max(3, o.width / 240);
        ctx.strokeStyle = "white";
        // A moving seal that's partly in is being read, also in the moment between two of its weaves.
        ctx.globalAlpha = seen.reading.frame || (seen.progress > 0 && seen.progress < 1) ? 1 : 0.45;
        ctx.beginPath();
        hubOf(seen.reading.pose).forEach(([x, y], k) => (k ? ctx.lineTo(x * by, y * by) : ctx.moveTo(x * by, y * by)));
        ctx.closePath();
        ctx.stroke();
      }
      if (seen.message && seen.reading) {
        done = true;
        // The picture stays up, cut to fit as the outline is.
        v.pause();
        told.current.onRead(seen.message, { place: placeOf(seen.reading, width, height)!, reading: seen.reading });
      }
    };
    const look = () => {
      const v = video.current;
      if (gone || !v || !pixels) return;
      if (v.videoWidth && !done && fresh && !busy) {
        const size = { width: v.videoWidth, height: v.videoHeight };
        // A phone turned on its side changes the picture's shape: a part asked for of the old shape is dropped.
        const view = next && next.x + next.w <= size.width && next.y + next.h <= size.height ? next : wholeView(size.width, size.height);
        part.width = Math.max(1, Math.round(view.w / view.by));
        part.height = Math.max(1, Math.round(view.h / view.by));
        pixels.drawImage(v, view.x, view.y, view.w, view.h, 0, 0, part.width, part.height);
        const asked = turn;
        busy = true;
        reader
          .look(pixels.getImageData(0, 0, part.width, part.height), view, size)
          .then((looked) => {
            busy = false;
            if (gone || asked !== turn || done) return;
            next = looked.next;
            show(looked.seen, size.width, size.height);
          })
          .catch(() => {
            busy = false;
            next = undefined;
          });
      }
      frame = requestAnimationFrame(look);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        // A seal is held close: keep focusing, where the camera lets a page say so.
        const track = s.getVideoTracks()[0];
        const can = track?.getCapabilities?.() as { focusMode?: string[]; zoom?: { min: number; max: number } } | undefined;
        if (can?.focusMode?.includes("continuous")) void track!.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
        const rest = (track?.getSettings?.() as { zoom?: number } | undefined)?.zoom;
        if (zoom && track && can?.zoom && rest && can.zoom.max > rest * 1.3) {
          lens = { track, min: can.zoom.min, max: Math.min(can.zoom.max, rest * NEARER), rest, now: rest, changed: 0, found: performance.now(), hinted: 0, wanting: 0 };
        }
        if (video.current) video.current.srcObject = s;
        setState("looking");
        frame = requestAnimationFrame(look);
      })
      .catch(() => setState("refused"));
    if (!navigator.mediaDevices) setState("refused");
    return () => {
      gone = true;
      again.current = undefined;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
      reader.close();
    };
  }, [paused, zoom]);

  const before = useRef(round);
  useEffect(() => {
    if (before.current !== round) again.current?.();
    before.current = round;
  }, [round]);

  return (
    <div className={cn("relative isolate aspect-square overflow-hidden rounded-3xl bg-black", className)}>
      <video ref={video} autoPlay muted playsInline className="absolute inset-0 size-full object-cover" />
      <canvas ref={over} aria-hidden="true" className="absolute inset-0 size-full object-cover" />
      {state !== "looking" && <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white/80">{state === "asking" ? "Allow the camera to scan a seal." : "The camera isn't available here."}</p>}
    </div>
  );
}

/** Good now; names a permission and says nothing of now; too old to go by; or not to be believed. */
export type Verdict = "good" | "named" | "old" | "bad";

export interface SealChecked {
  verdict: Verdict;
}

export interface SealCheckProps<T extends SealChecked = SealChecked> {
  /** What a seal's bytes prove to this reader: `checkProof` from @okayed/grant, and which of the four it comes to. */
  check: (bytes: Uint8Array) => T | Promise<T>;
  /** What was proved, in words, under the mark: the permission, who signed it, whether it's still good. */
  children: (checked: T) => ReactNode;
  /** Over the camera while it looks: a challenge to show the other device, say. */
  asking?: ReactNode;
  /** Pass false to leave the camera's zoom alone: see `SealScanner`. */
  zoom?: boolean;
  className?: string;
}

/** The seal's lines stand over its picture for this long, then turn in the middle for this long, in milliseconds. */
const LIFTED = 380;
const TURNED = 560;
/** The mark has formed enough by now for the words to come up under it. */
const WORDS = 420;
const WHITE = [255, 255, 255] as const;
const MOODS = { good: "allowed", named: "sealed", old: "expired", bad: "denied" } as const;
/** What to do about a seal that isn't being read, in the fewest words. */
const HINTS = { closer: "Move closer", centre: "Centre it", steady: "Hold still", light: "More light" } as const;
/** The ring goes round a seal this much wider than the seal's own lines reach. */
const HUGS = 1.06;

/**
 * Checking a seal, from the camera to the answer, in the seal's own lines. The camera looks; a seal it reads is
 * held still and its lines are drawn over it, as they were read; they lift off, turn while the proof is checked, and
 * run together into a check, a cross, or back into the seal if all it did was name a permission. What that means comes
 * up in words underneath, since the mark alone is decoration. It fills the box it's given: a whole phone screen suits it.
 */
export function SealCheck<T extends SealChecked>({ check, children, asking, zoom, className }: SealCheckProps<T>) {
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<"looking" | "lifted" | "turning" | "landed">("looking");
  const [seen, setSeen] = useState<{ found: boolean; progress: number; hint?: Seen["hint"]; hug?: CSSProperties }>({ found: false, progress: 0 });
  const ring = useRef<HTMLDivElement>(null);
  // The ring leaves its own place for the seal's while one is found, and goes round it wherever the hand takes it.
  const hugOf = (place: SealPlace | undefined): CSSProperties | undefined => {
    const el = ring.current;
    if (!el || !place) return undefined;
    const by = (place.r * 2 * HUGS) / (el.offsetWidth * (100 / 104));
    return { transform: `translate(${place.x - el.offsetLeft - el.offsetWidth / 2}px, ${place.y - el.offsetTop - el.offsetHeight / 2}px) scale(${by})`, translate: "none" };
  };
  const [read, setRead] = useState<{ place: SealPlace; reading: Reading }>();
  const [checked, setChecked] = useState<T>();
  const [words, setWords] = useState(false);
  const told = useRef(check);
  told.current = check;
  const at = useRef<{ step: typeof step; place?: SealPlace }>({ step });
  at.current = { step, place: read?.place };

  const onRead = (bytes: Uint8Array, from: { place: SealPlace; reading: Reading }) => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const started = performance.now();
    setRead(from);
    setStep(still ? "turning" : "lifted");
    if (!still) setTimeout(() => setStep((now) => (now === "lifted" ? "turning" : now)), LIFTED);
    // Checking takes a moment or none. Either way the lines get their turn first, so the answer is seen to arrive.
    void Promise.resolve()
      .then(() => told.current(bytes))
      .catch(() => ({ verdict: "bad" }) as T)
      .then((got) => {
        setTimeout(() => {
          setChecked(got);
          setStep("landed");
          navigator.vibrate?.(got.verdict === "good" ? 18 : [28, 70, 28]);
          setTimeout(() => setWords(true), still ? 0 : WORDS);
        }, still ? 0 : Math.max(0, LIFTED + TURNED - (performance.now() - started)));
      });
  };

  const another = () => {
    setStep("looking");
    setRead(undefined);
    setChecked(undefined);
    setWords(false);
    setSeen({ found: false, progress: 0 });
    setRound((n) => n + 1);
  };

  // The lines it read, for the figure to start from and, if a permission is only named, to settle back into.
  const into = useMemo(() => {
    if (!read) return undefined;
    const { profile, cut, frame, soft } = read.reading;
    const layout = layoutOf(profile, cut);
    // As the seal has them, mended; a seal read from several pictures added up has only what they made of each bit.
    const bits = frame ? frameBits(layout, frame) : Array.from(soft, (v) => +(v > 0));
    return { lines: profile.lines, lie: weaveLie(layout, signsOf(layout, bits)), colour: "--seal-ink" };
  }, [read]);
  // Over the seal where the camera saw it, then in the middle of what's above the words.
  const place = useMemo(() => (w: number, h: number): Place => (at.current.step === "lifted" && at.current.place ? at.current.place : { x: w / 2, y: h * 0.36, r: Math.min(w, h * 0.6) * 0.34 }), []);
  const verdict = checked?.verdict;
  const mood = step === "landed" && verdict ? MOODS[verdict] : step === "lifted" ? "sealed" : "checking";

  return (
    <div data-step={step} data-verdict={verdict} style={{ "--seal-ink": "white" } as CSSProperties} className={cn("okayed-seal-check dark relative isolate overflow-hidden bg-black text-white", className)}>
      <SealScanner round={round} zoom={zoom} onRead={onRead} onSeen={(s, place) => setSeen({ found: !!s.reading && s.reading.match > 0.5, progress: s.progress, hint: s.hint, hug: hugOf(place) })} className="absolute inset-0 aspect-auto rounded-none" />
      {/* Where to hold a seal, then round the seal itself, with how much of a moving one is in. */}
      <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 grid place-items-center transition-opacity duration-300", step !== "looking" && "opacity-0")}>
        <div ref={ring} style={seen.hug} className={cn("w-[62%] max-w-80 transition-transform duration-200 ease-out", asking ? "translate-y-[12%]" : "-translate-y-[14%]")}>
          {/* White with a dark edge, to show on a light page as on a dark one. */}
          <svg viewBox="-52 -52 104 104" className="block w-full overflow-visible drop-shadow-[0_0_2px_rgb(0_0_0/0.65)]" fill="none" stroke="white" strokeLinecap="round">
            <circle r="50" strokeWidth="0.6" opacity={seen.found ? 0.9 : 0.5} strokeDasharray={seen.found ? undefined : "1.5 5"} />
            {seen.progress > 0 && seen.progress < 1 && <circle r="50" strokeWidth="2.2" pathLength={100} strokeDasharray={`${seen.progress * 100} 100`} transform="rotate(-90)" className="transition-[stroke-dasharray] duration-200" />}
          </svg>
        </div>
      </div>
      <p className={cn("pointer-events-none absolute inset-x-0 bottom-[max(2rem,env(safe-area-inset-bottom))] text-center text-sm text-white/90 [text-shadow:0_1px_3px_rgb(0_0_0/0.7)] transition-opacity duration-300", step !== "looking" && "opacity-0")}>{seen.progress > 0 && seen.progress < 1 ? "Keep it there" : seen.hint ? HINTS[seen.hint] : seen.found ? "Hold still" : "Point at a seal"}</p>
      {step === "looking" && asking && <div className="absolute inset-x-0 top-0">{asking}</div>}
      {/* The picture it was read from goes dark and soft behind the lines. */}
      <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 bg-black/0 backdrop-blur-[0px] transition-[background-color,backdrop-filter] duration-500", step === "lifted" && "bg-black/40", (step === "turning" || step === "landed") && "bg-black/75 backdrop-blur-md")} />
      {into && <Figure key={round} arrived mood={mood} from="sealed" busy={step === "turning"} ink={step === "landed" ? undefined : (WHITE as unknown as [number, number, number])} lines={into.lines} into={into} place={place} colors={verdict === "bad" ? { quiet: "var(--deny)" } : undefined} className="absolute inset-0 size-full" />}
      <div role="status" className={cn("absolute inset-x-0 bottom-0 translate-y-full rounded-t-3xl bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-card-foreground shadow-2xl transition-transform duration-500 ease-[cubic-bezier(0.2,0.9,0.3,1)]", words && "translate-y-0")}>
        {checked && words && children(checked)}
        {checked && (
          <Button variant="secondary" size="lg" className="mt-4 w-full" onClick={another} tabIndex={words ? 0 : -1}>
            Check another
          </Button>
        )}
      </div>
    </div>
  );
}

/** A seal that came some other way than a camera draws itself, then stands whole for this long before it's checked. */
const WOVEN = 1250;

export interface SealArriveProps<T extends SealChecked = SealChecked> {
  /** The seal's bytes, once they're here. Until then the lines turn, waiting. */
  bytes?: Uint8Array;
  /** What they prove, once that's known. */
  checked?: T;
  /** What was proved, in words, under the mark. */
  children: (checked: T) => ReactNode;
  /** Under the lines while there's nothing yet. */
  waiting?: ReactNode;
  /** Shown under the words, for a way on from here. */
  after?: ReactNode;
  className?: string;
}

/**
 * A seal that arrived over a tap or a network, where no camera saw it. The lines weave into the very seal its bytes
 * draw, turn while it's checked, and run into the answer, as `SealCheck` ends. Give two screens the same bytes and
 * both show the same seal and the same answer.
 */
export function SealArrive<T extends SealChecked>({ bytes, checked, children, waiting, after, className }: SealArriveProps<T>) {
  const [step, setStep] = useState<"waiting" | "woven" | "turning" | "landed">("waiting");
  const [words, setWords] = useState(false);
  const known = useRef(checked);
  known.current = checked;
  const into = useMemo(() => {
    if (!bytes) return undefined;
    const model = proofModel({ act: "", res: [], bytes, plain: true });
    return { lines: model.layout.profile.lines, lie: weaveLie(model.layout, model.signs(0)), colour: "--seal-ink" };
  }, [bytes]);
  useEffect(() => {
    setWords(false);
    setStep(bytes ? "woven" : "waiting");
    if (!bytes) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const turn = setTimeout(() => setStep("turning"), still ? 0 : WOVEN);
    return () => clearTimeout(turn);
  }, [bytes]);
  const ready = !!checked;
  useEffect(() => {
    if (step !== "turning" || !ready) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const land = setTimeout(() => {
      setStep("landed");
      navigator.vibrate?.(known.current?.verdict === "good" ? 18 : [28, 70, 28]);
    }, still ? 0 : TURNED);
    return () => clearTimeout(land);
  }, [step, ready]);
  useEffect(() => {
    if (step !== "landed") return;
    const say = setTimeout(() => setWords(true), WORDS);
    return () => clearTimeout(say);
  }, [step]);
  const place = useMemo(() => (w: number, h: number): Place => ({ x: w / 2, y: h * 0.36, r: Math.min(w, h * 0.6) * 0.34 }), []);
  const verdict = step === "landed" ? checked?.verdict : undefined;
  const mood = verdict ? MOODS[verdict] : step === "woven" ? "sealed" : "checking";
  return (
    <div data-step={step} data-verdict={verdict} style={{ "--seal-ink": "white" } as CSSProperties} className={cn("okayed-seal-check dark relative isolate overflow-hidden bg-black text-white", className)}>
      <Figure mood={mood} busy={step === "turning"} ink={verdict && verdict !== "named" ? undefined : (WHITE as unknown as [number, number, number])} lines={into?.lines ?? 18} {...(into ? { into } : {})} place={place} colors={verdict === "bad" ? { quiet: "var(--deny)" } : undefined} className="absolute inset-0 size-full" />
      {step === "waiting" && waiting && <div className="absolute inset-x-0 top-[62%] bottom-0 flex flex-col items-center gap-4 px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center">{waiting}</div>}
      <div role="status" className={cn("absolute inset-x-0 bottom-0 translate-y-full rounded-t-3xl bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-card-foreground shadow-2xl transition-transform duration-500 ease-[cubic-bezier(0.2,0.9,0.3,1)]", words && "translate-y-0")}>
        {checked && words && children(checked)}
        {words && after}
      </div>
    </div>
  );
}
