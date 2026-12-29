// Two devices connect with nothing between them but two seals (docs/handoff.md, "Kind 10"). The one that checks shows
// a seal and looks for one at the same time. The one that holds a permission reads it, shows one back, and its person
// agrees before anything is sent.
import { actionMeta } from "@okayed/design/actions";
import { PlainSeal, SealScanner } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { answerLink, hand, openLink, take, type Link } from "@okayed/link";
import { ArrowLeftIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PERMISSIONS, type Permission } from "./data";
import { checkReceived, everything, RestResult, type CheckedRest } from "./handoff";

const said = (e: unknown) => (e instanceof Error ? e.message[0]!.toUpperCase() + e.message.slice(1) : "Something went wrong");

function Page({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-full max-w-md flex-col items-center gap-5 px-5 pt-4 pb-8">
      <header className="flex w-full items-center">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeftIcon /> Back
        </Button>
      </header>
      {children}
    </main>
  );
}

const Title = ({ children, more }: { children: ReactNode; more?: ReactNode }) => (
  <div className="text-center">
    <h1 className="text-xl font-semibold tracking-tight">{children}</h1>
    {more && <p className="mt-1 max-w-xs text-sm text-muted-foreground">{more}</p>}
  </div>
);

export function LinkPage({ onBack }: { onBack: () => void }) {
  const [side, setSide] = useState<"reader" | "holder">();
  const [name, setName] = useState("Front desk");
  const [run, setRun] = useState(0);
  const again = () => setRun((n) => n + 1);
  const leave = () => setSide(undefined);
  if (side === "reader") return <Reader key={run} who={name} onAgain={again} onBack={leave} />;
  if (side === "holder") return <Holder key={run} onAgain={again} onBack={leave} />;
  return (
    <Page onBack={onBack}>
      <Title more="Both devices need to be on the same Wi-Fi or hotspot. It doesn't need internet.">Connect two devices</Title>
      <div className="my-auto flex w-full flex-col gap-3">
        <Button size="lg" className="w-full" onClick={() => setSide("holder")}>Show a permission</Button>
        <Button size="lg" variant="secondary" className="w-full" onClick={() => setSide("reader")}>Check one</Button>
        <label className="mt-2 flex items-center gap-3 text-sm text-muted-foreground">
          <span className="shrink-0">When you check, you're</span>
          <Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
    </Page>
  );
}

function Failed({ why, onAgain }: { why: string; onAgain: () => void }) {
  return (
    <div role="alert" className="my-auto flex w-full flex-col items-center gap-5">
      <Title more={why}>Not connected</Title>
      <Button size="lg" className="w-full" onClick={onAgain}>Try again</Button>
    </div>
  );
}

function Reader({ who, onAgain, onBack }: { who: string; onAgain: () => void; onBack: () => void }) {
  const [seal, setSeal] = useState<Uint8Array>();
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<"showing" | "joining" | "asked" | "done">("showing");
  const [result, setResult] = useState<{ checked: CheckedRest; route?: string }>();
  const [why, setWhy] = useState<string>();
  const mine = useRef<ReturnType<typeof openLink>>(undefined);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      void mine.current?.then((m) => m.close(), () => {});
    };
  }, []);

  // Not before the camera is on: until then a browser keeps this device's address to itself.
  const open = () => {
    if (mine.current) return;
    mine.current = openLink();
    mine.current.then((m) => (gone.current ? m.close() : setSeal(m.seal)), (e) => setWhy(said(e)));
  };
  const onRead = async (bytes: Uint8Array) => {
    // Some other seal, or this device's own in a mirror: keep looking.
    if (bytes[0] !== 10 || bytes[1] !== 1 || !mine.current) return void setTimeout(() => setRound((n) => n + 1), 600);
    try {
      setStep("joining");
      const link = await (await mine.current).join(bytes);
      setStep("asked");
      const route = await link.route().catch(() => undefined);
      const got = await take(link, who);
      setResult({ checked: checkReceived(got), route });
      setStep("done");
      link.close();
    } catch (e) {
      setWhy(said(e));
    }
  };

  if (why) return <Page onBack={onBack}><Failed why={why} onAgain={onAgain} /></Page>;
  if (step === "done" && result)
    return (
      <Page onBack={onBack}>
        <div role="status" className="my-auto w-full rounded-3xl bg-card p-5 text-card-foreground shadow-sm">
          <RestResult checked={result.checked} />
          <p className="mt-4 text-xs text-muted-foreground">Straight from the other device{result.route ? `, at ${result.route}` : ""}.</p>
        </div>
        <Button size="lg" variant="secondary" className="w-full" onClick={onAgain}>Check another</Button>
      </Page>
    );
  return (
    <Page onBack={onBack}>
      <Title more={step === "showing" ? "Then hold their seal up to this camera." : undefined}>{step === "showing" ? "Let them scan this" : step === "joining" ? "Connecting" : "Waiting for them to agree"}</Title>
      {step === "showing" && (seal ? <PlainSeal bytes={seal} className="size-[min(80vw,46vh,24rem)]" /> : <div className="grid size-[min(80vw,46vh,24rem)] place-items-center text-sm text-muted-foreground">Getting ready</div>)}
      {step === "showing" && <SealScanner round={round} onSeen={open} onRead={onRead} className="w-[min(60vw,28vh,16rem)]" />}
    </Page>
  );
}

function Holder({ onAgain, onBack }: { onAgain: () => void; onBack: () => void }) {
  const [permission, setPermission] = useState<Permission>(PERMISSIONS[0]!);
  const [round, setRound] = useState(0);
  const [seal, setSeal] = useState<Uint8Array>();
  const [asking, setAsking] = useState<{ who: string; answer: (yes: boolean) => void }>();
  const [end, setEnd] = useState<"sent" | "kept">();
  const [why, setWhy] = useState<string>();
  const close = useRef<() => void>(undefined);
  const gone = useRef(false);
  const chosen = useRef(permission);
  chosen.current = permission;
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      close.current?.();
    };
  }, []);

  const onRead = async (bytes: Uint8Array) => {
    if (bytes[0] !== 10 || bytes[1] !== 0) return void setTimeout(() => setRound((n) => n + 1), 600);
    try {
      const mine = await answerLink(bytes, { connect: 120_000 });
      close.current = mine.close;
      if (gone.current) return mine.close();
      setSeal(mine.seal);
      const link: Link = await mine.link;
      const give = await everything(chosen.current);
      const yes = await hand(link, give, (who) => new Promise((answer) => setAsking({ who, answer })));
      setAsking(undefined);
      setEnd(yes ? "sent" : "kept");
    } catch (e) {
      if (!gone.current) setWhy(said(e));
    }
  };

  const meta = actionMeta(permission.grant.act);
  const card = (
    <div className="flex items-center gap-3">
      <span data-tone={meta.tone} className="okayed-tile grid size-10 shrink-0 place-items-center rounded-xl text-white">
        <meta.icon className="size-5" strokeWidth={2.2} />
      </span>
      <span>
        <span className="block font-medium">{permission.title}</span>
        <span className="block text-sm text-muted-foreground">{permission.where}</span>
      </span>
    </div>
  );

  if (why) return <Page onBack={onBack}><Failed why={why} onAgain={onAgain} /></Page>;
  if (end)
    return (
      <Page onBack={onBack}>
        <div role="status" className="my-auto flex flex-col items-center gap-5">
          <Title>{end === "sent" ? "Shown" : "Nothing was sent"}</Title>
          {end === "sent" && card}
        </div>
        <Button size="lg" variant="secondary" className="w-full" onClick={onAgain}>Start again</Button>
      </Page>
    );
  if (asking)
    return (
      <Page onBack={onBack}>
        <div className="my-auto flex w-full flex-col items-center gap-6">
          <Title more="They'll see all of it, with the words you approved it with.">{asking.who || "Someone"} is asking</Title>
          {card}
        </div>
        <div className="flex w-full gap-3">
          <Button size="lg" variant="secondary" className="flex-1" onClick={() => asking.answer(false)}>Don't show</Button>
          <Button size="lg" className="flex-1" onClick={() => asking.answer(true)}>Show it</Button>
        </div>
      </Page>
    );
  if (seal)
    return (
      <Page onBack={onBack}>
        <Title more="You'll be asked before anything is sent.">Hold this up to their camera</Title>
        <PlainSeal bytes={seal} className="my-auto size-[min(86vw,60vh,26rem)]" />
      </Page>
    );
  return (
    <Page onBack={onBack}>
      <Title>Scan their seal</Title>
      <SealScanner round={round} onRead={onRead} className="w-full max-w-sm" />
      {card}
      <div className="flex gap-2" role="group" aria-label="Permission">
        {PERMISSIONS.map((one) => {
          const m = actionMeta(one.grant.act);
          return (
            <button key={one.grant.id} type="button" data-tone={m.tone} aria-label={one.title} aria-pressed={one === permission} onClick={() => setPermission(one)} className="okayed-tile grid size-10 place-items-center rounded-full text-white opacity-45 transition aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-background">
              <m.icon className="size-4.5" strokeWidth={2.2} />
            </button>
          );
        })}
      </div>
    </Page>
  );
}
