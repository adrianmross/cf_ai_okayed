import "./styles.css";
// How long a moving seal takes to read, timed the same way as the iPhone app times it (apple/App). One screen shows
// the seal at a size and pace that can be changed, and the other reads it over and over: `pace.html` and
// `pace.html#read`. Not linked from the site, since it's for whoever is tuning the reader.
import { proofInk, proofLines, proofModel, type ProofSize } from "@okayed/design/proof";
import { followSystemTheme } from "@okayed/design/lib/theme";
import { Button } from "@okayed/design/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { between, wholeView, type View } from "@okayed/weave";
import { StrictMode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { sealReader } from "../../../packages/design/src/okayed/seal-reader";
import { PERMISSIONS, sealBytes } from "./data";

/** Seconds a weave is held, and seconds it takes to become the next. */
const PACES = { now: [0.11, 0.06], twice: [0.05, 0.034], fastest: [0.034, 0.017] } as const;
const SIZES = ["even", "fine", "dense"] as const satisfies readonly ProofSize[];
const TIMES = 10;

function Show() {
  const [size, setSize] = useState<ProofSize>("even");
  const [pace, setPace] = useState<keyof typeof PACES>("now");
  const lines = useRef<SVGPathElement>(null);
  const model = useMemo(() => {
    const p = PERMISSIONS[0]!;
    return proofModel({ act: "", res: [], bytes: sealBytes(p, "grant", "good"), size, plain: true });
  }, [size]);
  useEffect(() => {
    const [hold, change] = PACES[pace];
    let frame = 0;
    const tick = (now: number) => {
      const turns = now / 1000 / (hold + change);
      const n = Math.floor(turns);
      const u = Math.max(0, ((turns - n) * (hold + change) - hold) / change);
      const signs = u ? between(model.signs(n), model.signs(n + 1), u * u * (3 - 2 * u)) : model.signs(n);
      const d = proofLines(model, signs).map((run) => `M${run.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L")}Z`).join("");
      lines.current?.setAttribute("d", d);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [model, pace]);
  return (
    <main className="flex min-h-full flex-col items-center justify-center gap-6 p-6">
      <svg viewBox="-102 -102 204 204" className="size-[min(88vw,72vh)]" fill="none" strokeLinejoin="round" aria-hidden="true">
        <circle r={100} className="fill-primary" />
        <path ref={lines} stroke="white" strokeWidth={proofInk(model)} />
        <circle r={100 * model.hub} className="fill-primary" stroke="white" strokeWidth={1.15 * model.reach} />
      </svg>
      <div className="flex flex-wrap justify-center gap-3">
        <ToggleGroup type="single" variant="outline" size="sm" value={size} aria-label="Size" onValueChange={(v) => v && setSize(v as ProofSize)}>
          {SIZES.map((s) => <ToggleGroupItem key={s} value={s} className="capitalize">{s}</ToggleGroupItem>)}
        </ToggleGroup>
        <ToggleGroup type="single" variant="outline" size="sm" value={pace} aria-label="Pace" onValueChange={(v) => v && setPace(v as keyof typeof PACES)}>
          <ToggleGroupItem value="now">As it is</ToggleGroupItem>
          <ToggleGroupItem value="twice">Twice as fast</ToggleGroupItem>
          <ToggleGroupItem value="fastest">Three times</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <p className="text-sm text-muted-foreground tabular-nums">{model.pieces} weaves</p>
    </main>
  );
}

const middle = (all: number[]) => [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;

/** The web scanner's own reader and camera settings, with nothing drawn, looking again as soon as a seal is read. */
function Read() {
  const video = useRef<HTMLVideoElement>(null);
  const [took, setTook] = useState<number[]>([]);
  const [camera, setCamera] = useState("");
  const [look, setLook] = useState(0);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let gone = false;
    let stream: MediaStream | undefined;
    const reader = sealReader();
    const part = document.createElement("canvas");
    const pixels = part.getContext("2d", { willReadFrequently: true })!;
    const run = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      const v = video.current;
      if (gone || !v) return stream.getTracks().forEach((t) => t.stop());
      v.srcObject = stream;
      await v.play();
      const track = stream.getVideoTracks()[0]!;
      const can = track.getCapabilities?.() as { focusMode?: string[] } | undefined;
      if (can?.focusMode?.includes("continuous")) void track.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
      const { width = 0, height = 0, frameRate = 0 } = track.getSettings();
      setCamera(`${width} by ${height}, ${Math.round(frameRate)} a second`);
      let next: View | undefined;
      let found: number | undefined;
      let times: number[] = [];
      let looks = 0;
      let spent = 0;
      while (!gone && times.length < TIMES) {
        await new Promise(requestAnimationFrame);
        const size = { width: v.videoWidth, height: v.videoHeight };
        if (!size.width) continue;
        const view = next && next.x + next.w <= size.width && next.y + next.h <= size.height ? next : wholeView(size.width, size.height);
        const from = performance.now();
        part.width = Math.max(1, Math.round(view.w / view.by));
        part.height = Math.max(1, Math.round(view.h / view.by));
        pixels.drawImage(v, view.x, view.y, view.w, view.h, 0, 0, part.width, part.height);
        const { seen, next: then } = await reader.look(pixels.getImageData(0, 0, part.width, part.height), view, size);
        next = then;
        spent += performance.now() - from;
        looks++;
        // From the first picture the seal was seen in to the one that finished it.
        if (seen.reading && seen.reading.match > 0.5) found ??= from;
        if (seen.message) {
          times = [...times, (performance.now() - found!) / 1000];
          setTook(times);
          setLook(spent / looks);
          reader.reset();
          next = found = undefined;
        }
      }
    };
    run().catch(() => gone || setCamera("The camera isn't available here."));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
      reader.close();
    };
  }, [round]);
  const again = () => {
    setTook([]);
    setRound((n) => n + 1);
  };
  return (
    <main className="flex min-h-full flex-col gap-4 p-5">
      <video ref={video} muted playsInline className="aspect-square w-full rounded-3xl bg-black object-cover" />
      <p className="text-3xl font-semibold tabular-nums">{took.length ? `${middle(took).toFixed(2)} s` : "Point at the seal"}</p>
      <p className="text-sm text-muted-foreground tabular-nums">{took.map((t) => t.toFixed(2)).join("  ")}</p>
      <p className="text-sm text-muted-foreground tabular-nums">{camera}{look ? `, ${look.toFixed(0)} ms a look` : ""}</p>
      {took.length === TIMES && <Button onClick={again}>Time ten more</Button>}
    </main>
  );
}

followSystemTheme();
addEventListener("hashchange", () => location.reload());
createRoot(document.getElementById("root")!).render(<StrictMode>{location.hash === "#read" ? <Read /> : <Show />}</StrictMode>);
