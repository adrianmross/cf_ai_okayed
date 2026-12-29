// What a tapped card opens, and a screen that shows the same seal when somebody taps one (docs/tap.md). This site's
// server knows its cards (tapper.ts); this page checks what comes back as it checks any seal.
import { SealArrive, type Verdict } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { fromB64 } from "@okayed/grant";
import { useEffect, useState } from "react";
import { checkSeal, SealResult } from "./check";
import { Line } from "./line";

/** How a permission got here: a card's own link, or a plain sticker's, which anyone can copy. */
export type Tap = { tap: string } | { sticker: number };

/** The tap in this page's address, if a card opened it. */
export function readTap(): Tap | undefined {
  const tap = /^#tap=([0-9a-f]{48})$/i.exec(location.hash)?.[1];
  if (tap) return { tap };
  const sticker = /^#sticker=(\d)$/.exec(location.hash)?.[1];
  return sticker ? { sticker: Number(sticker) } : undefined;
}

interface Came {
  bytes?: Uint8Array;
  /** The server's reason for not believing it. */
  refused?: string;
  copyable?: boolean;
}
type Answer = { proof?: string; copyable?: boolean; error?: string; n?: number };

const ask = async (path: string, body?: unknown, signal?: AbortSignal): Promise<Answer> => {
  const r = await fetch(new URL(path, location.origin), { ...(body ? { method: "POST", body: JSON.stringify(body) } : {}), ...(signal ? { signal } : {}), cache: "no-store" });
  return (await r.json()) as Answer;
};
const cameFrom = ({ proof, copyable, error }: Answer): Came => (proof ? { bytes: fromB64(proof), ...(copyable ? { copyable } : {}) } : { refused: error ?? "It couldn't be checked" });

/** Only a mark is drawn for one that was refused, so the lines still have somewhere to come from. */
const NOTHING = Uint8Array.of(1, ...new Uint8Array(32));

interface Read {
  verdict: Verdict;
  came: Came;
  seal?: Awaited<ReturnType<typeof checkSeal>>;
}

export function TapPage({ tapped, onTapped, onBack }: { tapped: Tap | undefined; onTapped: (tap: Tap | undefined) => void; onBack: () => void }) {
  const [came, setCame] = useState<Came>();
  const [read, setRead] = useState<Read>();
  const [last, setLast] = useState<Tap>();

  // This phone read a card.
  useEffect(() => {
    setCame(undefined);
    if (!tapped) return;
    setLast(tapped);
    let stale = false;
    ask("/tap", tapped).then((a) => stale || setCame(cameFrom(a)), () => stale || setCame({ refused: "It couldn't be checked: there's no connection" }));
    return () => {
      stale = true;
    };
  }, [tapped]);

  // Or somebody else's did, and this screen is the other side of it.
  const waiting = !tapped && !came;
  useEffect(() => {
    if (!waiting) return;
    const stop = new AbortController();
    void (async () => {
      let after = -1;
      while (!stop.signal.aborted) {
        try {
          const a = await ask(`/tap/next?after=${after}`, undefined, stop.signal);
          if (a.proof || a.error) return setCame(cameFrom(a));
          after = a.n ?? after;
        } catch {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    })();
    return () => stop.abort();
  }, [waiting]);

  useEffect(() => {
    setRead(undefined);
    if (!came) return;
    if (!came.bytes) return setRead({ came, verdict: "bad" });
    let stale = false;
    // A sticker's link is only a name for a permission, however good that permission is.
    void checkSeal(came.bytes).then((seal) => stale || setRead({ came, seal, verdict: came.copyable && seal.verdict === "good" ? "named" : seal.verdict }));
    return () => {
      stale = true;
    };
  }, [came]);

  const pretend = async () => {
    const r = (await (await fetch(new URL("/tap/pretend", location.origin), { method: "POST" })).json()) as { tap: string };
    onTapped({ tap: r.tap });
  };
  const again = () => {
    setCame(undefined);
    onTapped(undefined);
  };

  return (
    <SealArrive<Read>
      className="h-dvh"
      {...(came ? { bytes: came.bytes ?? NOTHING } : {})}
      {...(read ? { checked: read } : {})}
      waiting={
        tapped ? (
          <p className="text-white/80">Checking the card</p>
        ) : (
          <>
            <p className="text-lg font-medium">Waiting for a tap</p>
            <p className="max-w-xs text-sm text-white/70">Open this on two screens. Tap on one and both show the seal.</p>
            <Button size="lg" className="w-full max-w-64" onClick={() => void pretend()}>Tap a pretend card</Button>
            <div className="flex gap-2">
              {last && "tap" in last && <Button variant="ghost" size="sm" onClick={() => onTapped({ ...last })}>Use the last link again</Button>}
              <Button variant="ghost" size="sm" onClick={() => onTapped({ sticker: 0 })}>A plain sticker</Button>
              <Button variant="ghost" size="sm" onClick={onBack}>Back</Button>
            </div>
          </>
        )
      }
      after={<Button variant="secondary" size="lg" className="mt-4 w-full" onClick={again}>Done</Button>}
    >
      {({ came, seal }) =>
        !seal ? (
          <div>
            <p className="text-2xl font-semibold tracking-tight text-deny">Not proved</p>
            <ul className="mt-4"><Line mark="no">{came.refused}</Line></ul>
          </div>
        ) : came.copyable ? (
          <div>
            <p className="text-2xl font-semibold tracking-tight">Named, not proved</p>
            <ul className="mt-4 space-y-2">
              <Line mark={seal.verdict === "good" ? "yes" : "no"}>{seal.verdict === "good" ? "The permission is still good" : "The permission isn't good now"}</Line>
              <Line mark="no">Anyone could have copied this sticker</Line>
            </ul>
          </div>
        ) : (
          <>
            <SealResult checked={seal} />
            <ul className="mt-2"><Line mark="yes">The card's chip signed this tap</Line></ul>
          </>
        )
      }
    </SealArrive>
  );
}
