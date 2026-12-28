import type { GrantRecord } from "@okayed/core";
import { PlainSeal, ProofSeal, SealCheck, SealScanner, type SealChecked, type Verdict } from "@okayed/design/okayed";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@okayed/design/ui/sheet";
import { Switch } from "@okayed/design/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { actionMeta } from "@okayed/design/actions";
import { answerOf, challengeSeal, checkFacts, checkProof, factsOf, grantProof, markOf, newChallenge, readChallenge, stampOf, type Challenge, type FactName, type FactsCheck, type NostrEvent, type ProofCheck, type Shown } from "@okayed/grant";
import { CheckIcon, MinusIcon, ScanLineIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useOkayed } from "../lib/okayed";

// A permission's seal as a proof, and the camera that checks one (docs/weave.md).

type Holds = "mark" | "stamp" | "grant" | "part";

const SAYS: Record<Holds, string> = {
  mark: "Says which permission this is.",
  stamp: "Signed as still good, again every 15 seconds.",
  grant: "The whole signed permission. It moves, and needs no server.",
  part: "Only the parts you pick. The rest stays hidden.",
};

/** The parts of a permission a seal can show by themselves, as a person would name them. */
const PARTS: [FactName, string][] = [["act", "What"], ["res", "Where"], ["aud", "Who"], ["exp", "Until"]];

/** A stamp is signed again this often, in seconds. A reader stops trusting one after a minute. */
const RENEW = 15;

/** K7QM 2X9D: a challenge as a person reads it out. */
const spaced = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

/** One permission's seal, for a camera: what it holds is the person's to choose, and it can answer a reader. */
export function GrantProof({ record }: { record: GrantRecord }) {
  const okayed = useOkayed();
  const id = record.grant.id;
  const [holds, setHolds] = useState<Holds>("mark");
  const [status, setStatus] = useState<NostrEvent | null>(null);
  const [parts, setParts] = useState<FactName[]>(["act"]);
  const [part, setPart] = useState<{ status: NostrEvent; shown: Shown[] } | null>(null);
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState<Challenge | null>(null);
  const [answer, setAnswer] = useState<NostrEvent | null>(null);
  const [scanning, setScanning] = useState(false);
  const [wrong, setWrong] = useState("");

  // A stamp is only as good as it is new, so it's signed again while it's on show.
  const picked = parts.join(" ");
  useEffect(() => {
    if (holds === "mark" || asked) return;
    let gone = false;
    const sign = () =>
      holds === "part"
        ? okayed.call<{ status: NostrEvent; shown: Shown[] }>("POST", `/grants/${id}/stamp`, { show: picked ? picked.split(" ") : [] }).then((r) => !gone && setPart(r), () => {})
        : okayed.call<{ status: NostrEvent }>("POST", `/grants/${id}/stamp`, {}).then((r) => !gone && setStatus(r.status), () => {});
    sign();
    const timer = setInterval(sign, RENEW * 1000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [holds, picked, asked, id, okayed.call]);

  // An answer is signed once, for the reader that asked, and goes in the record.
  const answerTo = async (challenge: Challenge) => {
    setWrong("");
    setScanning(false);
    try {
      const r = await okayed.call<{ status: NostrEvent }>("POST", `/grants/${id}/stamp`, { challenge });
      setAnswer(r.status);
      setAsked(challenge);
      setTyped("");
    } catch (e) {
      setWrong((e as Error).message);
    }
  };
  const read = (from: Uint8Array | string) => {
    try {
      void answerTo(readChallenge(from));
    } catch {
      setScanning(false);
      setWrong(typeof from === "string" ? "A reader's code is eight letters and digits." : "That seal isn't a reader's challenge.");
    }
  };

  const bytes = useMemo(() => {
    try {
      if (asked && answer) return answerOf(answer, holds === "grant" ? record.event : undefined);
      if (holds === "part") return part ? factsOf(part.status, part.shown) : undefined;
      if (holds === "mark" || !status) return markOf(record.grant);
      return holds === "stamp" ? stampOf(status) : grantProof(record.event, status);
    } catch {
      // More uses than a stamp counts, or a grant too long to pack: the mark always fits.
      return markOf(record.grant);
    }
  }, [holds, status, part, asked, answer, record]);
  // A seal's icon and edge are drawn from what, where and how risky. One that hides those is drawn without them.
  const hides = holds === "part" && !asked;
  const drawn = hides ? { act: parts.includes("act") ? record.grant.act : "", res: parts.includes("res") ? record.grant.res : [] } : { act: record.grant.act, res: record.grant.res, risk: record.grant.risk };

  return (
    <div className="flex flex-col items-center gap-3">
      {bytes ? <ProofSeal {...drawn} status={record.status} bytes={bytes} className="size-72" /> : <div className="size-72" />}
      {asked ? (
        <>
          <p className="text-center text-muted-foreground text-sm">Answering <span className="font-mono text-foreground">{spaced(asked.code)}</span>{asked.who ? <> for <span className="text-foreground">{asked.who}</span></> : null}.</p>
          <Button size="sm" variant="secondary" onClick={() => (setAsked(null), setAnswer(null))}>Done</Button>
        </>
      ) : scanning ? (
        <>
          <SealScanner onRead={read} className="w-full max-w-72" />
          <Button size="sm" variant="ghost" onClick={() => setScanning(false)}>Cancel</Button>
        </>
      ) : (
        <>
          <ToggleGroup type="single" variant="outline" size="sm" value={holds} aria-label="What the seal holds" onValueChange={(v) => v && setHolds(v as Holds)}>
            <ToggleGroupItem value="mark">Mark</ToggleGroupItem>
            <ToggleGroupItem value="stamp">Stamp</ToggleGroupItem>
            <ToggleGroupItem value="grant">Everything</ToggleGroupItem>
            <ToggleGroupItem value="part">Part</ToggleGroupItem>
          </ToggleGroup>
          <p className="text-center text-muted-foreground text-sm">{SAYS[holds]}</p>
          {holds === "part" && (
            <ToggleGroup type="multiple" variant="outline" size="sm" value={parts} aria-label="Which parts it shows" onValueChange={(v) => setParts(PARTS.map(([name]) => name).filter((name) => v.includes(name)))}>
              {PARTS.map(([name, label]) => <ToggleGroupItem key={name} value={name}>{label}</ToggleGroupItem>)}
            </ToggleGroup>
          )}
          <form
            className="flex w-full max-w-72 items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              read(typed);
            }}
          >
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Reader's code" aria-label="Reader's code" autoCapitalize="characters" autoComplete="off" spellCheck={false} className="h-8 font-mono" />
            <Button type="submit" size="sm" variant="secondary" disabled={!typed.trim()}>Answer</Button>
            <Button type="button" size="icon-sm" variant="ghost" aria-label="Scan the reader's challenge" onClick={() => (setWrong(""), setScanning(true))}><ScanLineIcon /></Button>
          </form>
        </>
      )}
      {wrong && <p role="alert" className="text-center text-deny text-sm">{wrong}</p>}
    </div>
  );
}

const MARKS = { yes: [CheckIcon, "bg-allow"], no: [XIcon, "bg-deny"], none: [MinusIcon, "bg-muted-foreground"] } as const;

function Line({ mark, children }: { mark: keyof typeof MARKS; children: React.ReactNode }) {
  const [Icon, colour] = MARKS[mark];
  return (
    <li className="flex items-start gap-2.5 text-sm">
      <span className={cn("mt-0.5 grid size-4.5 shrink-0 place-items-center rounded-full text-white", colour)}><Icon className="size-3" strokeWidth={3} /></span>
      <span>{children}</span>
    </li>
  );
}

/** What a read seal showed, in a few lines. */
function Checked({ check, title }: { check: ProofCheck; title: string | undefined }) {
  if (!check.ok) return <ul className="space-y-2"><Line mark="no">It was read, and it doesn't check: {check.reason}.</Line></ul>;
  if (!check.found) return <ul className="space-y-2"><Line mark="none">Not one of your permissions. It names {check.id.slice(0, 12)}.</Line></ul>;
  const n = check.now;
  return (
    <div className="space-y-3">
      <p className="font-semibold text-lg leading-snug">{title ?? check.grant.act}</p>
      <ul className="space-y-2">
        {check.known ? <Line mark="yes">Signed by your okayed.</Line> : <Line mark="none">Signed by a key this okayed doesn't know.</Line>}
        {check.passkey.ok && <Line mark="yes">Approved with a passkey.</Line>}
        {check.approver.ok && (check.approver.known ? <Line mark="yes">Approved in a paired app.</Line> : <Line mark="none">Approved in an app this okayed hasn't paired.</Line>)}
        {check.kind === "answer" && <Line mark="yes">Answered this reader's challenge.</Line>}
        {n.good === true ? (
          <Line mark="yes">Still good, with {n.left} {n.left === 1 ? "use" : "uses"} left.</Line>
        ) : n.good === false ? (
          <Line mark="no">No longer good: {n.reason}.</Line>
        ) : (
          <Line mark="none">{n.reason === "this code is old" ? "Over a minute old, so it may be a picture of a seal." : "A mark doesn't say whether it's still good."}</Line>
        )}
      </ul>
    </div>
  );
}

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** What a seal of parts showed. The rest of the permission isn't looked up, even where this okayed holds it. */
function Parts({ facts }: { facts: FactsCheck }) {
  if (!facts.ok) return <ul className="space-y-2"><Line mark="no">It was read, and it doesn't check: {facts.reason}.</Line></ul>;
  const { act, res, aud, exp } = facts.shown;
  const n = facts.now;
  return (
    <div className="space-y-3">
      {typeof act === "string" && <p className="font-semibold text-lg leading-snug">{actionMeta(act).title}</p>}
      <ul className="space-y-2">
        <Line mark="yes">Signed by your okayed.</Line>
        {Array.isArray(res) && <Line mark="yes">On {res.join(", ")}.</Line>}
        {typeof aud === "string" && <Line mark="yes">For {aud.replace(/^agent:/, "")}.</Line>}
        {typeof exp === "number" && <Line mark="yes">Until {WHEN.format(exp * 1000)}.</Line>}
        {n.good === true ? <Line mark="yes">Still good.</Line> : n.good === false ? <Line mark="no">No longer good: {n.reason}.</Line> : <Line mark="none">Over a minute old, so it may be a picture of a seal.</Line>}
        <Line mark="none">{facts.hidden} other {facts.hidden === 1 ? "part" : "parts"} kept back.</Line>
      </ul>
    </div>
  );
}

/** Which of the four a check comes to, for the mark its lines run into. A signer this okayed doesn't know proves nothing. */
function verdictOf(c: ProofCheck): Verdict {
  if (!c.ok) return "bad";
  if (!c.found) return "named";
  if (!c.known || c.now.good === false) return "bad";
  if (c.now.good) return "good";
  return c.kind === "mark" ? "named" : "old";
}

/** A camera that checks a seal against the person's own permissions. It can ask first, so a filmed seal won't do. */
export function CheckSeal({ titleOf }: { titleOf: (g: GrantRecord) => string }) {
  const okayed = useOkayed();
  const [open, setOpen] = useState(false);
  const [asks, setAsks] = useState(false);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const ask = () => newChallenge(location.host.slice(0, 34));
  useEffect(() => setChallenge(open && asks ? ask() : null), [open, asks]);

  // The camera's callback outlives a render, so it reads what's current from here.
  const now = useRef({ snap: okayed.snap, challenge });
  now.current = { snap: okayed.snap, challenge };
  const check = (bytes: Uint8Array): SealChecked & ({ proof: ProofCheck } | { facts: FactsCheck }) => {
    const { snap, challenge } = now.current;
    // A seal of parts is checked by what it shows. A reader that asked first still takes nothing but an answer.
    if (bytes[0] === 6 && snap && !challenge) {
      const facts = checkFacts(bytes, { now: Math.floor(Date.now() / 1000), trusted: [snap.issuer] });
      return { facts, verdict: !facts.ok || facts.now.good === false ? "bad" : facts.now.good ? "good" : "old" };
    }
    const proof: ProofCheck = snap
      ? checkProof(bytes, { now: Math.floor(Date.now() / 1000), trusted: [snap.issuer], approvers: (snap.approvers ?? []).map((a) => a.pubkey), held: snap.grants.map((g) => g.event), ...(challenge ? { challenge } : {}) })
      : { ok: false, reason: "this okayed hasn't loaded yet" };
    // A challenge is for one seal. The next check gets a new one.
    if (challenge) setChallenge(ask());
    return { verdict: verdictOf(proof), proof };
  };
  const shown = useMemo(() => challenge && challengeSeal(challenge), [challenge]);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline"><ScanLineIcon />Check a seal</Button>
      </SheetTrigger>
      <SheetContent className="dark w-full gap-0 overflow-hidden bg-black text-white sm:max-w-md">
        <SheetHeader className="sr-only">
          <SheetTitle>Check a seal</SheetTitle>
          <SheetDescription>Point the camera at a permission's seal. Nothing leaves this device.</SheetDescription>
        </SheetHeader>
        {open && (
          <SealCheck
            className="h-full"
            check={check}
            asking={
              <div className="flex flex-col gap-3 bg-linear-to-b from-black/80 to-transparent px-4 pt-4 pb-10">
                <label className="mr-10 flex items-center gap-3 text-sm">
                  <Switch checked={asks} onCheckedChange={setAsks} aria-label="Ask first" />
                  <span>Ask first, so a filmed seal won't do</span>
                </label>
                {challenge && shown && (
                  <div className="flex items-center gap-4 rounded-2xl bg-neutral-950 p-3">
                    <PlainSeal bytes={shown} className="size-36 sm:size-48" />
                    <div className="min-w-0">
                      <p className="font-mono font-semibold text-2xl tracking-wider">{spaced(challenge.code)}</p>
                      <p className="text-sm text-white/70">Show or read this to the other device.</p>
                    </div>
                  </div>
                )}
              </div>
            }
          >
            {(checked) => {
              if ("facts" in checked) return <Parts facts={checked.facts} />;
              const { proof } = checked;
              const mine = proof.ok && proof.found ? okayed.snap?.grants.find((g) => g.grant.id === proof.grant.id) : undefined;
              return <Checked check={proof} title={mine && titleOf(mine)} />;
            }}
          </SealCheck>
        )}
      </SheetContent>
    </Sheet>
  );
}
