"use client";

import { Scanner, hubOf, type Seen } from "@/lib/okayed/weave";
import { ScanLineIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { actionMeta } from "@/components/okayed/actions";
import { Figure, type FigureProps } from "@/components/okayed/figure";
import { proofAt, proofLie, proofLines, proofModel, type ProofOf } from "@/components/okayed/proof-model";
import { pathOf, type SealStatus } from "@/components/okayed/seal-model";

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
        <path ref={lines} d={drawn(proofLines(model, model.signs(0)))} style={{ stroke: good ? "white" : colour, strokeWidth: 1.15 * model.reach }} />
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
        <path d={drawn(proofLines(model, model.signs(0)))} strokeWidth={1.15 * model.reach} />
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

export interface SealScannerProps {
  /** A seal's bytes, once all of them are read: check them with `checkProof` from @okayed/grant. */
  onRead: (bytes: Uint8Array) => void;
  /** Each look, for showing how far along a moving seal is. */
  onSeen?: (seen: Seen) => void;
  /** Stop looking, and let go of the camera. */
  paused?: boolean;
  className?: string;
}

/** The longest side of what's read, in pixels. A look costs by the seal's size, not the picture's, so it's all of it. */
const LOOK = 1920;
/** Milliseconds a look may take before the picture is left for the next one, so the camera's view keeps moving. */
const WITHIN = 350;

/**
 * The camera, reading seals. It asks for the camera when it mounts, outlines the middle of a seal it has found, and
 * calls `onRead` once with the seal's bytes; a moving seal takes a second or two. Nothing leaves the device.
 */
export function SealScanner({ onRead, onSeen, paused, className }: SealScannerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"asking" | "looking" | "refused">("asking");
  const told = useRef({ onRead, onSeen });
  told.current = { onRead, onSeen };

  useEffect(() => {
    if (paused) return;
    let stream: MediaStream | undefined;
    let frame = 0;
    let gone = false;
    const scanner = new Scanner({ within: WITHIN });
    const small = document.createElement("canvas");
    const pixels = small.getContext("2d", { willReadFrequently: true });
    let done = false;
    const look = () => {
      const v = video.current;
      const o = over.current;
      if (gone || !v || !o || !pixels) return;
      if (v.videoWidth && !done) {
        const by = Math.min(1, LOOK / Math.max(v.videoWidth, v.videoHeight));
        small.width = Math.round(v.videoWidth * by);
        small.height = Math.round(v.videoHeight * by);
        pixels.drawImage(v, 0, 0, small.width, small.height);
        const seen = scanner.see(pixels.getImageData(0, 0, small.width, small.height));
        told.current.onSeen?.(seen);
        // Round the middle of what it found: faint while it's only found, solid once its lines are read.
        o.width = small.width;
        o.height = small.height;
        const ctx = o.getContext("2d");
        if (ctx && seen.reading && seen.reading.match > 0.5) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = "white";
          ctx.globalAlpha = seen.reading.frame ? 1 : 0.45;
          ctx.beginPath();
          hubOf(seen.reading.pose).forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.closePath();
          ctx.stroke();
        }
        if (seen.message) {
          done = true;
          told.current.onRead(seen.message);
        }
      }
      frame = requestAnimationFrame(look);
    };
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })
      .then((s) => {
        if (gone) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        if (video.current) video.current.srcObject = s;
        setState("looking");
        frame = requestAnimationFrame(look);
      })
      .catch(() => setState("refused"));
    if (!navigator.mediaDevices) setState("refused");
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [paused]);

  return (
    <div className={cn("relative isolate aspect-square overflow-hidden rounded-3xl bg-black", className)}>
      <video ref={video} autoPlay muted playsInline className="absolute inset-0 size-full object-cover" />
      <canvas ref={over} aria-hidden="true" className="absolute inset-0 size-full object-cover" />
      {state !== "looking" && <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white/80">{state === "asking" ? "Allow the camera to scan a seal." : "The camera isn't available here."}</p>}
    </div>
  );
}
