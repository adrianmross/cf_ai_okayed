import { Mark } from "@okayed/design/okayed";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@okayed/design/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { DENY, REVIEW, apns, askFrom, discord, email, github, notification, several, slack, speech, teams, terminal, text, type Ask, type Detail, type Outcome } from "@okayed/messages";
import { CopyIcon, RotateCcwIcon, Volume2Icon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";

const url = `${location.origin}/activity`;
const own = (id: string, question: string, more: Partial<Ask> = {}): Ask => ({ id, agent: "Assistant", question, limits: "Once, within 15 minutes", url, ...more });

/** Things an agent might ask for, from okayed's own actions to ones it has never heard of. */
const DEPLOY = askFrom({ id: "deploy", agent: "agent:assistant", act: "site.deploy", res: ["site:example.com/production"], uses: 1, ttl: 1800, risk: "high", why: "Checks pass, and staging has been fine since this morning.", url });
const PAY: Ask = { ...askFrom({ id: "pay", agent: "agent:assistant", act: "spend.money", res: ["money:card-1/USD/12"], uses: 1, ttl: 900, risk: "critical", buying: "example.org", url }), warning: "Demo card •••• 4242", reason: "It's the last name on your list that's still free." };
const EMAIL = own("email", "Email 214 customers about Friday's outage?", { high: true, warning: "It can't be taken back once it's sent.", reason: "Support has had 31 questions about it today." });
const CASES: { id: string; name: string; ask: Ask }[] = [
  { id: "deploy", name: "Deploy", ask: DEPLOY },
  { id: "pay", name: "Payment", ask: PAY },
  { id: "email", name: "Email", ask: EMAIL },
  { id: "delete", name: "Delete", ask: own("delete", "Delete the folder Old photos?", { high: true, warning: "1,204 files. You can't undo this.", reason: "They're all in your backup from 3 May." }) },
  { id: "share", name: "Share", ask: own("share", "Share Budget 2027 with dana@example.com?", { reason: "Dana asked for it in the planning thread.", limits: "To view, for 7 days" }) },
  { id: "door", name: "Door", ask: own("door", "Unlock the front door for 10 minutes?", { agent: "Home", reason: "A courier is at the door with your parcel." }) },
  { id: "several", name: "Several", ask: several([DEPLOY, PAY, EMAIL], url) },
];

interface Shown {
  ask: Ask;
  detail: Detail;
  outcome?: Outcome;
  answer: (o: Outcome) => void;
}
type Place = { id: string; name: string; text: string; wide?: boolean; make: (s: Shown) => unknown; View: (s: Shown) => ReactNode };

const opts = ({ detail, outcome }: Shown) => ({ detail, outcome });

// Each picture is drawn from the message itself, so what's shown here is what arrives.

/** A pressable in a borrowed look: a place's own buttons aren't okayed's. */
function Press({ onClick, className, children }: { onClick: () => void; className?: string; children: ReactNode }) {
  return <button type="button" onClick={onClick} className={cn("min-h-9 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", className)}>{children}</button>;
}

const Lines = ({ children, className }: { children: string; className?: string }) => (
  <div className={cn("whitespace-pre-line break-words", className)}>{children}</div>
);

function Phone(s: Shown) {
  const { aps } = apns(s.ask, opts(s));
  const open = aps.category !== "okayed.answered";
  return (
    <div className="mx-auto max-w-[21rem] rounded-[36px] bg-[linear-gradient(170deg,#24367f,#6d4fa8_55%,#c98a86)] px-3 pt-8 pb-10 text-white">
      <div className="text-center font-semibold text-6xl tabular-nums tracking-tight">9:41</div>
      <div className="mt-8 rounded-[22px] bg-white/85 p-3.5 text-[#10131a] text-[15px] leading-snug backdrop-blur-xl">
        <div className="flex gap-3">
          <Mark className="size-9 shrink-0" />
          <div className="min-w-0 flex-1">
            {aps["interruption-level"] === "time-sensitive" && <div className="font-semibold text-[11px] text-black/50 uppercase">Time sensitive</div>}
            <div className="font-semibold">{aps.alert.title}</div>
            <Lines>{aps.alert.body}</Lines>
          </div>
        </div>
      </div>
      {open && (
        <div className="mt-2 divide-y divide-black/10 overflow-hidden rounded-[18px] bg-white/85 text-[#10131a] text-[15px]">
          <Press className="block h-11 w-full px-4 text-left" onClick={() => s.answer("allowed")}>{REVIEW}</Press>
          {aps.category === "okayed.ask" && <Press className="block h-11 w-full px-4 text-left text-[#c92a2a]" onClick={() => s.answer("denied")}>{DENY}</Press>}
        </div>
      )}
    </div>
  );
}

function Watch(s: Shown) {
  // A watch has room for the short form, whatever the phone shows.
  const { aps } = apns(s.ask, { ...opts(s), detail: s.detail === "private" ? "private" : "short" });
  return (
    <div className="mx-auto h-[17.5rem] w-56 rounded-[52px] border-[10px] border-[#2b2e35] bg-black">
      <div className="h-full space-y-2 overflow-y-auto rounded-[42px] px-3 pt-5 pb-6 text-[15px] text-white leading-snug [scrollbar-width:none]">
        <div className="flex items-center gap-1.5 px-2 font-semibold text-[13px] text-white/70"><Mark className="size-4" />{aps.alert.title}</div>
        <Lines className="px-2">{aps.alert.body}</Lines>
        {aps.category !== "okayed.answered" && <Press className="block h-10 w-full rounded-full bg-[#4f6bf0] font-medium" onClick={() => s.answer("allowed")}>{REVIEW}</Press>}
        {aps.category === "okayed.ask" && <Press className="block h-10 w-full rounded-full bg-white/18 font-medium" onClick={() => s.answer("denied")}>{DENY}</Press>}
      </div>
    </div>
  );
}

function Desktop(s: Shown) {
  const n = notification(s.ask, opts(s));
  return (
    <div className="flex min-h-56 items-start justify-end rounded-2xl bg-[linear-gradient(160deg,#cfd8f5,#e9dcf0)] p-3 dark:bg-[linear-gradient(160deg,#1b2446,#35264a)]">
      <div className="w-full max-w-sm rounded-2xl border bg-popover p-3.5 text-popover-foreground text-sm shadow-sheet">
        <div className="flex gap-3">
          <Mark className="size-9 shrink-0" />
          <div className="min-w-0 flex-1"><div className="font-semibold">{n.title}</div><Lines className="text-muted-foreground">{n.options.body}</Lines></div>
        </div>
        {n.options.actions.length > 0 && (
          <div className="mt-3 flex gap-2">
            {n.options.actions.map((a) => <Press key={a.action} className="h-9 flex-1 rounded-lg bg-muted font-medium" onClick={() => s.answer(a.action === "deny" ? "denied" : "allowed")}>{a.title}</Press>)}
          </div>
        )}
      </div>
    </div>
  );
}

/** A message from an app, in a chat that isn't ours. */
const Posted = ({ name, badge, children }: { name: string; badge: string; children: ReactNode }) => (
  <div className="flex gap-3 rounded-2xl border bg-card p-4 text-[15px] leading-snug">
    <Mark className="size-9 shrink-0" />
    <div className="min-w-0 flex-1">
      <div className="mb-1 flex items-center gap-1.5 font-semibold">{name}<span className="rounded bg-muted px-1 py-0.5 font-medium text-[10px] text-muted-foreground">{badge}</span></div>
      {children}
    </div>
  </div>
);

function Slack(s: Shown) {
  return (
    <Posted name="okayed" badge="APP">
      <div className="space-y-2">
        {slack(s.ask, opts(s)).blocks.map((b, i) => {
          if (b.type === "actions") {
            return (
              <div key={i} className="flex flex-wrap gap-2 pt-1">
                {b.elements.map((e) => <Press key={e.action_id} onClick={() => s.answer("url" in e ? "allowed" : "denied")} className={cn("rounded-lg border px-3 font-semibold text-sm", "url" in e && "border-transparent bg-[#007a5a] text-white")}>{e.text.text}</Press>)}
              </div>
            );
          }
          if (b.type === "context") return <div key={i} className="break-words text-[13px] text-muted-foreground">{b.elements[0]!.text}</div>;
          return <Lines key={i} className={b.type === "header" ? "font-bold text-lg" : undefined}>{b.text.text}</Lines>;
        })}
      </div>
    </Posted>
  );
}

const unescape = (t: string) => t.replace(/\\([\\*_~`|[\]()<:{}>!-])/g, "$1");

function Discord(s: Shown) {
  const { embeds: [e], components } = discord(s.ask, opts(s));
  return (
    <Posted name="okayed" badge="APP">
      <div className="space-y-2 rounded-md border-l-4 bg-muted/60 px-3 py-2.5" style={{ borderLeftColor: `#${e!.color.toString(16).padStart(6, "0")}` }}>
        <div className="font-medium text-[13px]">{e!.author.name}</div>
        <div className="break-words font-semibold">{unescape(e!.title)}</div>
        {e!.description?.split("\n\n").map((p, i) => {
          const bold = p.startsWith("**");
          return <Lines key={i} className={cn("text-sm", bold && "font-bold")}>{unescape(bold ? p.slice(2, -2) : p)}</Lines>;
        })}
        {e!.footer && <div className="text-muted-foreground text-xs">{e!.footer.text}</div>}
      </div>
      {components.map((row, i) => (
        <div key={i} className="mt-2 flex flex-wrap gap-2">
          {row.components.map((b) => <Press key={b.label} className="rounded-lg bg-muted px-4 font-medium text-sm" onClick={() => s.answer("url" in b ? "allowed" : "denied")}>{b.label}{"url" in b && " ↗"}</Press>)}
        </div>
      ))}
    </Posted>
  );
}

function Teams(s: Shown) {
  const card = teams(s.ask, opts(s));
  return (
    <Posted name="okayed" badge="Bot">
      <div className="space-y-2 rounded-md border bg-background p-3">
        {card.body.map(({ inlines: [t] }, i) => {
          const look = t as { text: string; size?: string; weight?: string; isSubtle?: boolean; color?: string };
          return <div key={i} className={cn("break-words text-sm", look.size === "Medium" && "text-[17px]", look.size === "Small" && "text-xs", look.weight && "font-bold", look.isSubtle && "text-muted-foreground", look.color && "text-deny")}>{look.text}</div>;
        })}
        {card.actions.length > 0 && <div className="flex flex-wrap gap-2 pt-1">{card.actions.map((a) => <Press key={a.type} className="rounded border px-3 font-semibold text-sm" onClick={() => s.answer("url" in a ? "allowed" : "denied")}>{a.title}</Press>)}</div>}
      </div>
    </Posted>
  );
}

function Email(s: Shown) {
  const m = email(s.ask, opts(s));
  const frame = useRef<HTMLIFrameElement>(null);
  // As tall as the email, which has no height while another place is shown.
  const fit = () => {
    const tall = frame.current?.contentDocument?.querySelector("table")?.offsetHeight;
    if (tall) frame.current!.style.height = `${tall}px`;
  };
  useEffect(() => {
    const size = new ResizeObserver(fit);
    size.observe(frame.current!);
    return () => size.disconnect();
  }, []);
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <div className="border-b px-4 py-3 text-sm"><div className="truncate font-semibold">{m.subject}</div><div className="text-muted-foreground text-xs">okayed</div></div>
      {/* The email as it is, with nothing in it able to run or lead anywhere. */}
      <iframe title="The email" sandbox="allow-same-origin" srcDoc={m.html} ref={frame} onLoad={fit} className="pointer-events-none block h-96 w-full" />
    </div>
  );
}

function Text(s: Shown) {
  return (
    <div className="rounded-2xl border bg-card p-4">
      <Lines className="w-fit max-w-[88%] rounded-[20px] rounded-bl-md bg-muted px-4 py-2.5 text-[15px] leading-snug">{text(s.ask, opts(s))}</Lines>
    </div>
  );
}

/** Enough of GitHub's markdown for the comment okayed writes. */
function GitHub(s: Shown) {
  const inline = (t: string) => t.split(/(\*\*.+?\*\*|\[[^\]\\]+\]\([^)]+\))/).map((p, i) => {
    if (p.startsWith("**")) return <strong key={i}>{unescape(p.slice(2, -2))}</strong>;
    if (/^\[[^\]\\]+\]\(/.test(p)) return <button key={i} type="button" onClick={() => s.answer("allowed")} className="text-primary underline underline-offset-2">{p.slice(1, p.indexOf("]"))}</button>;
    return unescape(p).replaceAll("@<!-- -->", "@");
  });
  return (
    <div className="overflow-hidden rounded-xl border bg-card text-[15px]">
      <div className="flex items-center gap-2 border-b bg-muted/60 px-4 py-2 text-muted-foreground text-sm"><Mark className="size-5" /><strong className="text-foreground">okayed</strong>commented</div>
      <div className="space-y-3 break-words p-4 leading-relaxed">
        {github(s.ask, opts(s)).split("\n\n").map((b, i) =>
          b.startsWith("> ") ? <blockquote key={i} className="border-l-4 pl-3 text-muted-foreground">{inline(b.slice(2))}</blockquote>
          : b.startsWith("- ") ? <ul key={i} className="list-disc pl-5">{b.split("\n").map((l) => <li key={l}>{inline(l.slice(2))}</li>)}</ul>
          : <p key={i}>{inline(b)}</p>)}
      </div>
    </div>
  );
}

const FRAMES = [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"];
const INK: Record<string, string> = { 1: "font-bold text-white", 2: "text-white/55", 31: "text-[#ff8787]", 32: "text-[#69db7c]", 34: "text-[#91a7ff]" };

/** The colours are the message's own ANSI codes. */
const Ansi = ({ children }: { children: string }) => (
  <>{children.split(/(\u001b\[\d+m[^\u001b]*\u001b\[0m)/).map((p, i) => {
    const m = /^\u001b\[(\d+)m([^\u001b]*)/.exec(p);
    return m ? <span key={i} className={INK[m[1]!]}>{m[2]}</span> : p;
  })}</>
);

function Terminal(s: Shown) {
  const [frame, setFrame] = useState(0);
  const still = !!s.outcome;
  useEffect(() => {
    if (still || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setInterval(() => setFrame((f) => f + 1), 90);
    return () => clearInterval(t);
  }, [still]);
  const o = { ...opts(s), color: true };
  const wide = innerWidth >= 768;
  return (
    <div className="space-y-4 rounded-2xl bg-[#0d1017] p-4 font-mono text-xs md:p-5 md:text-[13px] text-white/85 leading-relaxed">
      <pre className="overflow-x-auto [scrollbar-width:none]"><Ansi>{terminal(s.ask, { ...o, line: true, width: wide ? 88 : 43, mark: FRAMES[frame % FRAMES.length] })}</Ansi></pre>
      {!still && <pre className="overflow-x-auto border-white/10 border-t pt-4 [scrollbar-width:none]"><Ansi>{terminal(s.ask, { ...o, width: wide ? 72 : 43 })}</Ansi></pre>}
      {!still && (
        <div className="flex gap-2 font-sans">
          <Press className="rounded-lg bg-white/12 px-4" onClick={() => s.answer("allowed")}>r</Press>
          {!s.ask.items && <Press className="rounded-lg bg-white/12 px-4" onClick={() => s.answer("denied")}>n</Press>}
        </div>
      )}
    </div>
  );
}

function Voice(s: Shown) {
  const said = speech(s.ask, opts(s));
  useEffect(() => () => window.speechSynthesis?.cancel(), [said]);
  return (
    <div className="space-y-4 rounded-2xl border bg-card p-5">
      <p className="text-lg leading-relaxed">“{said}”</p>
      {"speechSynthesis" in window && <Button variant="secondary" onClick={() => { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(said)); }}><Volume2Icon />Hear it</Button>}
    </div>
  );
}

const PLACES: Place[] = [
  { id: "phone", name: "Phone", text: "On the lock screen.", make: (s) => apns(s.ask, opts(s)), View: Phone },
  { id: "watch", name: "Watch", text: "The phone's message, shorter.", make: (s) => apns(s.ask, { ...opts(s), detail: s.detail === "private" ? "private" : "short" }), View: Watch },
  { id: "desktop", name: "Desktop", text: "From a browser or an app.", make: (s) => notification(s.ask, opts(s)), View: Desktop },
  { id: "slack", name: "Slack", text: "In a channel or a direct message.", make: (s) => slack(s.ask, opts(s)), View: Slack },
  { id: "teams", name: "Teams", text: "An Adaptive Card.", make: (s) => teams(s.ask, opts(s)), View: Teams },
  { id: "discord", name: "Discord", text: "From a bot.", make: (s) => discord(s.ask, opts(s)), View: Discord },
  { id: "terminal", name: "Terminal", text: "On one line, or in full.", wide: true, make: (s) => terminal(s.ask, opts(s)), View: Terminal },
  { id: "github", name: "GitHub", text: "A comment on a pull request.", make: (s) => github(s.ask, opts(s)), View: GitHub },
  { id: "email", name: "Email", text: "One link, so a scanner can't answer.", make: (s) => email(s.ask, opts(s)).html, View: Email },
  { id: "text", name: "Text", text: "SMS, WhatsApp or Signal.", make: (s) => text(s.ask, opts(s)), View: Text },
  { id: "voice", name: "Voice", text: "A speaker, a car or a call.", make: (s) => speech(s.ask, opts(s)), View: Voice },
];

const DETAILS: { id: Detail; name: string }[] = [{ id: "full", name: "Full" }, { id: "short", name: "Short" }, { id: "private", name: "Private" }];

const Pick = <T extends string>({ label, value, onChange, items, className }: { label: string; value: T; onChange: (v: T) => void; items: readonly { id: T; name: string }[]; className?: string }) => (
  <ToggleGroup type="single" spacing={1} variant="outline" size="sm" value={value} onValueChange={(v) => v && onChange(v as T)} aria-label={label} className={cn("flex-wrap", className)}>
    {items.map((i) => <ToggleGroupItem key={i.id} value={i.id}>{i.name}</ToggleGroupItem>)}
  </ToggleGroup>
);

const Menu = ({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: readonly { id: string; name: string }[] }) => (
  <Select value={value} onValueChange={onChange}>
    <SelectTrigger aria-label={label} className="w-full"><SelectValue /></SelectTrigger>
    <SelectContent>{items.map((i) => <SelectItem key={i.id} value={i.id}>{i.name}</SelectItem>)}</SelectContent>
  </Select>
);

/** The same request wherever a person happens to be. Answer it in one place and it's answered in all of them. */
export function Elsewhere() {
  const [id, setId] = useState("deploy");
  const [place, setPlace] = useState("phone");
  const [detail, setDetail] = useState<Detail>("full");
  const [outcome, setOutcome] = useState<Outcome>();
  const { ask } = CASES.find((c) => c.id === id)!;
  const shown: Shown = { ask, detail, outcome, answer: setOutcome };
  const choose = (v: string) => { setId(v); setOutcome(undefined); };
  const copy = (p: Place) => {
    const made = p.make(shown);
    void navigator.clipboard.writeText(typeof made === "string" ? made : JSON.stringify(made, null, 2)).then(() => toast.success(`Copied for ${p.name}.`), () => toast.error("Couldn't copy."));
  };
  const show = (p: Place) => (
    <div key={p.id} data-place={p.id} className={cn("break-inside-avoid md:pb-10", p.id !== place && "max-md:hidden")}>
      <div className="mb-3 flex items-center gap-3 px-1">
        <div className="min-w-0 flex-1"><h3 className="font-semibold text-[17px]">{p.name}</h3><p className="text-muted-foreground text-sm">{p.text}</p></div>
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={`Copy the message for ${p.name}`} onClick={() => copy(p)}><CopyIcon /></Button>
      </div>
      <p.View {...shown} />
    </div>
  );
  return (
    <section id="elsewhere" className="mt-20 scroll-mt-6" aria-labelledby="elsewhere-title">
      <h2 id="elsewhere-title" className="font-semibold text-2xl">Elsewhere</h2>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
        <div className="grid w-full grid-cols-2 gap-2 md:hidden">
          <Menu label="The request" value={id} onChange={choose} items={CASES} />
          <Menu label="Where" value={place} onChange={setPlace} items={PLACES} />
        </div>
        <Pick label="The request" value={id} onChange={choose} items={CASES} className="max-md:hidden" />
        <div className="flex items-center gap-2">
          <Pick label="How much it shows" value={detail} onChange={setDetail} items={DETAILS} />
          {outcome && <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setOutcome(undefined)}><RotateCcwIcon />Ask again</Button>}
        </div>
      </div>
      <div className="mt-6 gap-x-8 md:mt-8 md:columns-2 lg:columns-3">{PLACES.filter((p) => !p.wide).map(show)}</div>
      {PLACES.filter((p) => p.wide).map(show)}
    </section>
  );
}
