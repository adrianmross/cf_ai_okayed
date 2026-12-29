import { actionMeta } from "@okayed/design/actions";
import { ProofSeal } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { readChallenge, type Challenge } from "@okayed/grant";
import { Link2Icon, NfcIcon, ScanLineIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { PERMISSIONS, sealBytes, unlinkedBytes, type Holds, type Stands } from "./data";
import { onlineSeal } from "./handoff";

/** A stamp is signed again this often, in seconds: a picture of an old one is only a picture. */
const RENEW = 15;

const SAYS: Record<Holds, string> = {
  mark: "Says which permission this is.",
  stamp: "Signed again every 15 seconds to say it's still good.",
  grant: "The whole signed permission. It moves, since one still seal can't hold it.",
  fact: "Only what it allows. Where, for whom and how often stay hidden. Finer lines: hold it close.",
  group: "One of three signed it. It doesn't say which. Finer lines: hold it close.",
  unlinked: "Only what it allows, and new every time. Two of these can't be matched.",
  online: "Four signatures, about 6,000 bytes. The seal says where they are, and what they have to be.",
};

export function Show({ onCheck, onLink, onTap }: { onCheck: () => void; onLink: () => void; onTap: () => void }) {
  const [which, setWhich] = useState(0);
  const [holds, setHolds] = useState<Holds>("stamp");
  const [stands, setStands] = useState<Stands>("good");
  const [code, setCode] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = setInterval(() => setTick((n) => n + 1), RENEW * 1000);
    return () => clearInterval(again);
  }, []);

  const p = PERMISSIONS[which]!;
  const challenge = useMemo((): Challenge | undefined => {
    try {
      return readChallenge(code);
    } catch {
      return undefined;
    }
  }, [code]);
  const drawn = useMemo(() => sealBytes(p, holds === "unlinked" ? "stamp" : holds, stands, challenge), [p, holds, stands, challenge, tick]);
  // One that can't be matched takes a moment to make. Until it's there the seal keeps the lines it had.
  const [made, setMade] = useState<Uint8Array>();
  useEffect(() => {
    const online = holds === "online" && !challenge;
    if (holds !== "unlinked" && !online) return setMade(undefined);
    let stale = false;
    void (online ? onlineSeal(p, stands) : unlinkedBytes(p, stands, challenge)).then((bytes) => stale || setMade(bytes), () => stale || setMade(undefined));
    return () => {
      stale = true;
    };
  }, [p, holds, stands, challenge, tick]);
  const last = useRef(drawn);
  const bytes = holds === "unlinked" || (holds === "online" && !challenge) ? (made ?? last.current) : drawn;
  last.current = bytes;
  const hides = holds === "unlinked" || ((holds === "fact" || holds === "group") && !challenge);
  // These two fit one still seal in the finest size, which is the size there is to try. Longer, they'd move.
  const fine = (holds === "fact" || holds === "group") && !challenge && bytes.length <= 239;

  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col items-center gap-5 px-5 pt-4 pb-8">
      <header className="flex w-full items-center justify-between">
        <span className="text-sm font-medium text-muted-foreground">okayed</span>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={onLink}>
          <Link2Icon /> Connect
        </Button>
        <Button variant="ghost" size="sm" onClick={onTap}>
          <NfcIcon /> Tap
        </Button>
        <Button variant="ghost" size="sm" onClick={onCheck}>
          <ScanLineIcon /> Check one
        </Button>
      </header>

      {/* A seal's edge is drawn from where and how risky, so one that hides those is drawn without them. */}
      <ProofSeal act={p.grant.act} res={hides ? [] : p.grant.res} {...(hides ? {} : { risk: p.grant.risk })} bytes={bytes} {...(fine ? { size: "dense" as const } : {})} status={stands === "revoked" ? "revoked" : "active"} className="my-2 size-[min(78vw,54vh,26rem)]" />

      <div className="text-center">
        <h1 className="text-xl font-semibold tracking-tight">{p.title}</h1>
        <p className="text-sm text-muted-foreground">{p.where}</p>
      </div>

      <div className="flex gap-2" role="group" aria-label="Permission">
        {PERMISSIONS.map((one, i) => {
          const meta = actionMeta(one.grant.act);
          return (
            <button key={one.grant.id} type="button" data-tone={meta.tone} aria-label={one.title} aria-pressed={i === which} onClick={() => setWhich(i)} className="okayed-tile grid size-10 place-items-center rounded-full text-white opacity-45 transition aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-background">
              <meta.icon className="size-4.5" strokeWidth={2.2} />
            </button>
          );
        })}
      </div>

      {challenge ? (
        <p className="text-sm">
          Answering <span className="font-mono">{challenge.code.slice(0, 4)} {challenge.code.slice(4)}</span>
        </p>
      ) : (
        <>
          <ToggleGroup type="single" variant="outline" size="sm" className="max-w-full overflow-x-auto" value={holds} aria-label="What the seal holds" onValueChange={(v) => v && setHolds(v as Holds)}>
            <ToggleGroupItem className="px-2! min-[400px]:px-3!" value="mark">Mark</ToggleGroupItem>
            <ToggleGroupItem className="px-2! min-[400px]:px-3!" value="stamp">Stamp</ToggleGroupItem>
            <ToggleGroupItem className="px-2! min-[400px]:px-3!" value="grant">All</ToggleGroupItem>
            <ToggleGroupItem className="px-2! min-[400px]:px-3!" value="fact">Part</ToggleGroupItem>
            <ToggleGroupItem className="px-2! min-[400px]:px-3!" value="group">Group</ToggleGroupItem>
            <ToggleGroupItem className="px-2! min-[400px]:px-3!" value="unlinked">Private</ToggleGroupItem>
            <ToggleGroupItem className="px-2! min-[400px]:px-3!" value="online">Online</ToggleGroupItem>
          </ToggleGroup>
          <p className="-mt-2 max-w-xs text-center text-sm text-muted-foreground">{SAYS[holds]}</p>
        </>
      )}

      <div className="mt-auto flex w-full flex-col items-center gap-3 pt-4">
        <ToggleGroup type="single" variant="outline" size="sm" value={stands} aria-label="How it stands" onValueChange={(v) => v && setStands(v as Stands)}>
          <ToggleGroupItem value="good">Good</ToggleGroupItem>
          <ToggleGroupItem value="revoked">Taken back</ToggleGroupItem>
          <ToggleGroupItem value="old">Old</ToggleGroupItem>
          <ToggleGroupItem value="forged">Forged</ToggleGroupItem>
        </ToggleGroup>
        <Input value={code} onChange={(e) => setCode(e.target.value)} aria-label="Reader's code" placeholder="Reader's code" autoCapitalize="characters" autoComplete="off" spellCheck={false} className="max-w-64 text-center font-mono" />
      </div>
    </main>
  );
}
