import { Message, MessageContent } from "@okayed/design/ai/message";
import { ALWAYS_SPANS, ActionTile, ApprovalCard, ReceiptMore, SwipeDecide, actionMeta, type Span } from "@okayed/design/okayed";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@okayed/design/ui/popover";
import { Smooth } from "@okayed/design/ui/smooth";
import { Spinner } from "@okayed/design/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { ArrowUpIcon, CheckIcon, ChevronRightIcon, EllipsisIcon, MicIcon, PencilIcon, RotateCcwIcon, ScanFaceIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent, type ReactNode } from "react";
import { Logo } from "../components/logo";

/** One thing the assistant did, and how it was okayed. */
interface Done {
  act: string;
  /** "Merge PR #182" */
  title: string;
  /** "Merged PR #182 in adrianmross/okayed." */
  said: string;
  /** The rule that allowed it; without one, you did. */
  rule?: string;
}

/** A request to try each look with: what you said, what a rule let through first, and what then needs your okay. */
interface Scene {
  id: string;
  word: string;
  you: string;
  before?: Done;
  ask: Done & {
    res: string[];
    risk: "medium" | "high";
    ttl: number;
    /** "Merge PR #182 in adrianmross/okayed?" */
    question: string;
    /** What it means, when that needs saying. */
    warning?: string;
    /** It's swiped rather than tapped: high risk, or money. */
    swipe?: string;
    refused: string;
    why: string;
    what?: string;
  };
}

const READ: Done = { act: "github.read", title: "Read adrianmross/okayed", said: "Checks pass on PR #182.", rule: "Allow reading any repository" };

const SCENES: Scene[] = [
  {
    id: "everyday",
    word: "Everyday",
    you: "Merge PR #182 if checks pass",
    before: READ,
    ask: {
      act: "github.pr.merge", res: ["github:adrianmross/okayed/pull/182"], risk: "medium", ttl: 900,
      title: "Merge PR #182", question: "Merge PR #182 in adrianmross/okayed?", said: "Merged PR #182 in adrianmross/okayed.",
      refused: "Okay, I won't merge it.", why: "Checks pass, so it's ready to merge.",
    },
  },
  {
    id: "high",
    word: "High risk",
    you: "Ship #182 to production",
    before: READ,
    ask: {
      act: "site.deploy", res: ["site:example.com/production"], risk: "high", ttl: 1800,
      title: "Deploy example.com to production", question: "Deploy example.com to production?", said: "Deployed example.com to production.",
      warning: "This goes live to everyone who visits.", swipe: "Swipe to deploy", refused: "Okay, I won't deploy it.", why: "You asked me to ship it.",
    },
  },
  {
    id: "pay",
    word: "Payment",
    you: "Buy example.org for $12",
    ask: {
      act: "spend.money", res: ["money:card-1/USD/12"], risk: "medium", ttl: 900,
      title: "Buy example.org for $12", question: "Buy example.org for $12?", said: "Bought example.org for $12.",
      warning: "Demo card •••• 4242", swipe: "Swipe to pay", refused: "Okay, I won't buy it.", why: "You asked me to buy it.", what: "example.org, for a year",
    },
  },
];

type Answer = "asking" | "checking" | "allowed" | "denied";

interface Asked {
  scene: Scene;
  answer: Answer;
  /** Always, for this long. */
  span?: Span;
  allow: (span?: Span) => void;
  deny: () => void;
}

/** One request, from asked to answered. Nothing is sent: Face ID here is a short wait. */
function useAsked(scene: Scene): Asked {
  const [answer, setAnswer] = useState<Answer>("asking");
  const [span, setSpan] = useState<Span>();
  useEffect(() => {
    if (answer !== "checking") return;
    const t = setTimeout(() => setAnswer("allowed"), 900);
    return () => clearTimeout(t);
  }, [answer]);
  return { scene, answer, span, allow: (s) => { setSpan(s); setAnswer("checking"); }, deny: () => setAnswer("denied") };
}

// ——— What every look shares ———

const Said = ({ children }: { children: ReactNode }) => <Message from="assistant" className="animate-rise"><MessageContent>{children}</MessageContent></Message>;
const You = ({ children }: { children: ReactNode }) => <Message from="user" className="animate-rise"><MessageContent>{children}</MessageContent></Message>;

const LOADED = Math.floor(Date.now() / 1000);

function More({ done, className }: { done: Done; className?: string }) {
  return <ReceiptMore className={cn("animate-rise", className)} at={LOADED} grantId="ded1d29a77c04be19f3e5821" used={1} uses={1} status="used" rules={done.rule ? [done.rule] : undefined} />;
}

/** What was done, with how it was okayed as a small mark at its end. A tap shows the rest. */
function Marked({ done, children }: { done: Done; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Message from="assistant" className="animate-rise gap-1">
      <MessageContent className="block overflow-visible">
        {children ?? done.said}{" "}
        <MarkButton rule={!!done.rule} open={open} onClick={() => setOpen(!open)} />
      </MessageContent>
      {open && <More done={done} />}
    </Message>
  );
}

function MarkButton({ rule, open, onClick }: { rule: boolean; open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={rule ? "Allowed by your rules, details" : "Allowed with Face ID, details"}
      onClick={onClick}
      className={cn("relative inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 align-baseline text-[13px] text-muted-foreground outline-none after:absolute after:-inset-2.5 hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50", open && "bg-muted text-foreground")}
    >
      <CheckIcon className={cn("size-3.5", !rule && "text-allow")} strokeWidth={2.6} />
      {rule ? "your rules" : "Face ID"}
    </button>
  );
}

/** Today's line for something done. */
function Row({ done, status, tick = true }: { done: Done; status?: ReactNode; tick?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex w-full flex-col gap-1">
      <button type="button" disabled={!!status} aria-expanded={status ? undefined : open} onClick={() => setOpen(!open)} className="-mx-2 flex items-center gap-2.5 rounded-xl px-2 py-1 text-left text-sm outline-none enabled:hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <ActionTile act={done.act} size="sm" />
        <span className="min-w-0 truncate font-medium">{done.title}</span>
        {!status && tick && <CheckIcon className="size-4 shrink-0 text-allow" />}
        <span className="shrink-0 text-muted-foreground">{status ?? (done.rule ? "by your rules" : "with Face ID")}</span>
        {!status && <ChevronRightIcon className={cn("ml-auto size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform", open && "rotate-90")} />}
      </button>
      {open && <More done={done} className="pl-[38px]" />}
    </div>
  );
}

/** What else you can say to a small request: always, for how long, and what a plain yes covers. */
function Options({ asked, children }: { asked: Asked; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { ask } = asked.scene;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className="w-72 space-y-3 rounded-2xl text-sm">
        <div className="space-y-2">
          <div className="font-medium">Always allow {actionMeta(ask.act).noun}</div>
          <div className="flex flex-wrap gap-1.5">
            {ALWAYS_SPANS.map((s) => (
              <Button key={s.id} size="sm" variant="secondary" onClick={() => { setOpen(false); asked.allow(s); }}>{s.words}</Button>
            ))}
          </div>
        </div>
        <p className="text-muted-foreground">Allow on its own is for this one, once, in the next {ask.ttl / 60} minutes.</p>
      </PopoverContent>
    </Popover>
  );
}

/**
 * An answer to tap, or to press and swipe the way it points: a thumb is often moving as it lands, and a plain button
 * drops that press. Drag it back, or well off the line, and it does nothing.
 */
function Press({ way, onAnswer, className, ...props }: Omit<ComponentProps<typeof Button>, "onClick"> & { way: "left" | "right"; onAnswer: () => void }) {
  const at = useRef<{ id: number; x: number; y: number } | null>(null);
  /** The click that follows a press the pointer already settled. */
  const settled = useRef(false);
  const [slid, setSlid] = useState(0);
  const sign = way === "right" ? 1 : -1;
  const on = (e: PointerEvent) => at.current?.id === e.pointerId;
  return (
    <Button
      {...props}
      className={cn("relative touch-none after:absolute after:-inset-x-1 after:-inset-y-2.5", className)}
      style={slid ? { transform: `translateX(${slid}px)` } : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        at.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        settled.current = false;
      }}
      onPointerMove={(e) => on(e) && setSlid(sign * Math.min(20, Math.max(0, sign * (e.clientX - at.current!.x)) / 3))}
      onPointerUp={(e) => {
        if (!on(e)) return;
        const [ahead, off] = [sign * (e.clientX - at.current!.x), Math.abs(e.clientY - at.current!.y)];
        at.current = null;
        settled.current = true;
        setTimeout(() => { settled.current = false; }, 400);
        setSlid(0);
        if (ahead > -20 && off < 48) onAnswer();
      }}
      onPointerCancel={() => { at.current = null; setSlid(0); }}
      onClick={() => {
        // A key or a screen reader clicks without a pointer.
        if (!settled.current) onAnswer();
        settled.current = false;
      }}
    />
  );
}

/** The two answers, sized for a line of chat. Allow goes on to Face ID, so a stray tap allows nothing. */
function Answers({ asked, wide }: { asked: Asked; wide?: boolean }) {
  const { ask } = asked.scene;
  const busy = asked.answer === "checking";
  if (ask.swipe) {
    return <SwipeDecide title={busy ? "Face ID…" : ask.swipe} label={ask.title} danger={ask.risk === "high"} busy={busy} onAllow={() => asked.allow()} back={{ word: "Deny", onBack: asked.deny }} />;
  }
  return (
    <div className="flex items-center gap-2">
      <Press way="left" variant="secondary" className={cn("h-10 px-4", wide && "flex-1")} disabled={busy} onAnswer={asked.deny}>Don't allow</Press>
      <Press way="right" className={cn("h-10 min-w-28 px-5", wide && "flex-1")} disabled={busy} onAnswer={() => asked.allow()}>
        {busy ? <><Spinner />Face ID…</> : <><ScanFaceIcon />Allow</>}
      </Press>
      <Options asked={asked}>
        <Button variant="ghost" size="icon-lg" disabled={busy} aria-label="More ways to answer" className="text-muted-foreground"><EllipsisIcon /></Button>
      </Options>
    </div>
  );
}

const Warning = ({ asked }: { asked: Asked }) =>
  asked.scene.ask.warning ? <p className={cn("text-sm", asked.scene.ask.risk === "high" ? "font-medium text-deny" : "text-muted-foreground")}>{asked.scene.ask.warning}</p> : null;

const Question = ({ asked }: { asked: Asked }) => (
  <div className="flex min-w-0 flex-1 items-start gap-3">
    <ActionTile act={asked.scene.ask.act} size="sm" />
    <div className="min-w-0 flex-1 space-y-1 pt-0.5">
      <p className="font-medium text-[15px] leading-snug">{asked.scene.ask.question}</p>
      <Warning asked={asked} />
    </div>
  </div>
);

const open = (a: Asked) => a.answer === "asking" || a.answer === "checking";
/** An Always answer says so in the reply: the mark only says how it was okayed. */
const lasting = (a: Asked) => (a.span ? ` I won't ask again ${a.span.seconds === null ? "until you remove the rule" : a.span.words.toLowerCase()}.` : "");

// ——— The looks ———

/** Today: a line, the card under it, and the reply. */
function CardLook({ asked }: { asked: Asked }) {
  const { you, before, ask } = asked.scene;
  // The answered card stays long enough to be seen settling, as it does in the demo.
  const [folded, setFolded] = useState(false);
  const answered = !open(asked);
  useEffect(() => {
    if (!answered) return;
    const t = setTimeout(() => setFolded(true), 2000);
    return () => clearTimeout(t);
  }, [answered]);
  return (
    <>
      <You>{you}</You>
      {before && <div className="flex flex-col gap-2"><Row done={before} /><Said>{before.said}</Said></div>}
      <div className="flex flex-col gap-3">
        <Row done={ask} status={open(asked) ? "needs you" : asked.answer === "denied" ? "not allowed" : undefined} />
        <Smooth className={folded ? "-mt-3" : undefined}>
          {!folded && (
            <ApprovalCard
              agent="agent:assistant" act={ask.act} res={ask.res} uses={1} ttl={ask.ttl} when={[]} risk={ask.risk} why={ask.why} what={ask.what}
              method={ask.act === "spend.money" ? ask.warning : undefined}
              state={asked.answer === "asking" ? "pending" : asked.answer === "checking" ? "approving" : asked.answer === "allowed" ? "approved" : "denied"}
              passkey="ready"
              onApprove={() => asked.allow()}
              onDeny={asked.deny}
              onAlwaysAllow={(s) => s !== undefined && asked.allow(ALWAYS_SPANS.find((x) => x.seconds === s))}
            />
          )}
        </Smooth>
        {answered && <Said>{asked.answer === "denied" ? ask.refused : ask.said + lasting(asked)}</Said>}
      </div>
    </>
  );
}

/** One line of the conversation: the question, and its two answers under it. No frame. */
function LineLook({ asked }: { asked: Asked }) {
  const { you, before, ask } = asked.scene;
  return (
    <>
      <You>{you}</You>
      {before && <Marked done={before} />}
      <Smooth>
        {open(asked) ? (
          <div className="max-w-sm animate-rise space-y-3">
            <Question asked={asked} />
            <div className={ask.swipe ? undefined : "pl-10"}><Answers asked={asked} /></div>
          </div>
        ) : asked.answer === "allowed" ? <Marked done={ask}>{ask.said}{lasting(asked)}</Marked> : <Said>{ask.refused}</Said>}
      </Smooth>
    </>
  );
}

/** A question like any other in the chat, and your answer as a message of yours. */
function ReplyLook({ asked }: { asked: Asked }) {
  const { you, before, ask } = asked.scene;
  const busy = asked.answer === "checking";
  const [more, setMore] = useState(false);
  const chip = "h-10 border-primary/40 bg-transparent px-4 text-primary hover:bg-primary/8 hover:text-primary";
  return (
    <>
      <You>{you}</You>
      {before && <Marked done={before} />}
      <Said>
        <span className="font-medium">{ask.question}</span>
        <Warning asked={asked} />
      </Said>
      {open(asked) ? (
        ask.swipe ? <div className="ml-auto w-full max-w-sm animate-rise"><Answers asked={asked} /></div> : (
          <div className="flex animate-rise flex-wrap justify-end gap-2">
            <Press way="left" variant="outline" className={chip} disabled={busy} onAnswer={asked.deny}>Don't allow</Press>
            <Options asked={asked}><Button variant="outline" className={chip} disabled={busy}>Always…</Button></Options>
            <Press way="right" variant="outline" className={chip} disabled={busy} onAnswer={() => asked.allow()}>{busy ? <><Spinner />Face ID…</> : "Allow"}</Press>
          </div>
        )
      ) : (
        <>
          <div className="flex flex-col items-end gap-1">
            <You>{asked.answer === "denied" ? "Don't allow" : asked.span ? `Always allow, ${asked.span.words.toLowerCase()}` : "Allow"}</You>
            {asked.answer === "allowed" && <MarkButton rule={false} open={more} onClick={() => setMore(!more)} />}
            {more && <More done={ask} />}
          </div>
          <Said>{asked.answer === "denied" ? ask.refused : ask.said}</Said>
        </>
      )}
    </>
  );
}

/** The conversation stays words; the question is asked where you were about to type. */
function BoxLook({ asked }: { asked: Asked }) {
  const { you, before, ask } = asked.scene;
  return (
    <>
      <You>{you}</You>
      {before && <Marked done={before} />}
      {asked.answer === "allowed" ? <Marked done={ask}>{ask.said}{lasting(asked)}</Marked> : asked.answer === "denied" ? <Said>{ask.refused}</Said> : null}
    </>
  );
}

function AskingBox({ asked }: { asked: Asked }) {
  const { ask } = asked.scene;
  // You can still type: the question waits above the box.
  const [aside, setAside] = useState(false);
  if (!open(asked)) return <Box />;
  if (aside) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={() => setAside(false)} className="okayed-press flex h-10 w-full animate-rise items-center gap-2.5 rounded-full border bg-card pr-4 pl-1.5 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <ActionTile act={ask.act} size="sm" className="rounded-full" />
          <span className="min-w-0 flex-1 truncate font-medium">{ask.question}</span>
          <span className="text-muted-foreground">Answer</span>
        </button>
        <Box />
      </div>
    );
  }
  return (
    <div className={cn("animate-rise space-y-3.5 rounded-3xl border bg-card p-4 shadow-sheet", ask.risk === "high" && "border-deny/35 shadow-danger")}>
      <div className="flex items-start gap-3">
        <Question asked={asked} />
        <Button variant="ghost" size="icon-sm" className="-mt-0.5 -mr-1 text-muted-foreground" aria-label="Type a message instead" title="Type a message instead" onClick={() => setAside(true)}><PencilIcon /></Button>
      </div>
      <Answers asked={asked} wide />
    </div>
  );
}

/** A picture of the message box. */
function Box() {
  return (
    <div inert className="flex items-center gap-3 rounded-3xl border bg-card py-2.5 pr-2.5 pl-4 text-muted-foreground shadow-sm">
      <span className="flex-1 text-[15px]">Ask to merge, deploy or buy…</span>
      <MicIcon className="size-4" />
      <span className="grid size-8 place-items-center rounded-full bg-primary/50 text-primary-foreground"><ArrowUpIcon className="size-4" /></span>
    </div>
  );
}

const LOOKS = [
  { id: "card", name: "Card", now: true, text: "Every request gets a full card. Hard to miss, and it fills most of a phone.", Look: CardLook },
  { id: "line", name: "Line", text: "The question is a line of the chat with its answers under it. Works in anyone's chat.", Look: LineLook },
  { id: "reply", name: "Reply", text: "Tap an answer and it becomes your message, so the chat reads back as what was said.", Look: ReplyLook },
  { id: "box", name: "Message box", text: "The message box asks, then turns back. Nothing in the chat moves, and it can't scroll away.", Look: BoxLook },
] as const;
type LookId = (typeof LOOKS)[number]["id"];

function Heading({ name, now, children, onAgain }: { name: string; now?: boolean; children: ReactNode; onAgain?: () => void }) {
  return (
    <div className="flex items-start gap-3 px-1">
      <div className="min-w-0 flex-1 md:min-h-[4.25rem]">
        <h3 className="flex items-center gap-2 font-semibold text-[17px]">{name}{now && <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground text-xs">Now</span>}</h3>
        <p className="mt-0.5 text-muted-foreground text-sm">{children}</p>
      </div>
      {onAgain && <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" onClick={onAgain}><RotateCcwIcon />Ask again</Button>}
    </div>
  );
}

/** One look, in a chat of its own to try it in. */
function Try({ look, scene, onAgain }: { look: (typeof LOOKS)[number]; scene: Scene; onAgain: () => void }) {
  const asked = useAsked(scene);
  const thread = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  // The chat stays at its end while a card folds or a reply arrives, as a real one does.
  useLayoutEffect(() => {
    const el = thread.current;
    if (!el || !inside.current) return;
    const end = () => { el.scrollTop = el.scrollHeight; };
    end();
    const size = new ResizeObserver(end);
    size.observe(inside.current);
    size.observe(el);
    return () => size.disconnect();
  }, []);
  return (
    <>
      <Heading name={look.name} now={"now" in look} onAgain={open(asked) ? undefined : onAgain}>{look.text}</Heading>
      <div data-look={look.id} className="mt-3 flex h-[34rem] flex-col overflow-hidden border bg-background max-md:-mx-5 max-md:border-x-0 md:h-[37rem] md:rounded-[28px]">
        <div ref={thread} role="log" aria-label={`${look.name}, a chat to try`} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div ref={inside} className="mt-auto flex flex-col gap-6 px-5 pt-6 pb-5">
            <look.Look asked={asked} />
          </div>
        </div>
        <div className="px-5 pb-4 md:px-4">{look.id === "box" ? <Smooth><AskingBox asked={asked} /></Smooth> : <Box />}</div>
      </div>
    </>
  );
}

// ——— Once it's answered ———

const RUN: Done[] = [
  { ...READ, said: "Read adrianmross/okayed." },
  { act: "github.pr.comment", title: "Comment on PR #182", said: "Commented on PR #182.", rule: "Allow commenting on any pull request" },
  { act: "github.pr.merge", title: "Merge PR #182", said: "Merged PR #182." },
  { act: "site.deploy", title: "Deploy example.com to staging", said: "Deployed example.com to staging.", rule: "Allow deploying any site to staging" },
];

function Summary() {
  const [all, setAll] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <Said>PR #182 is merged and on staging.</Said>
      <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="-ml-2 inline-flex h-9 items-center gap-2 self-start rounded-full px-2 text-muted-foreground text-sm outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <CheckIcon className="size-4 text-allow" />
        4 actions, 1 okayed by you
        <ChevronRightIcon className={cn("size-3.5 motion-safe:transition-transform", all && "rotate-90")} />
      </button>
      <Smooth>{all && <div className="flex flex-col gap-1">{RUN.map((d) => <Row key={d.title} done={d} tick={false} />)}</div>}</Smooth>
    </div>
  );
}

const RECORDS = [
  { id: "rows", name: "Rows", now: true, text: "Each action has a row, and often a sentence that says it again.", view: <>{RUN.map((d) => <div key={d.title} className="flex flex-col gap-1.5"><Row done={d} /><Said>{d.said}</Said></div>)}</> },
  { id: "marks", name: "Marks", text: "The sentence is the record. A small mark says who okayed it.", view: <div className="flex flex-col gap-3">{RUN.map((d) => <Marked key={d.title} done={d} />)}</div> },
  { id: "summary", name: "Summary", text: "The answer first, then one line for everything it took.", view: <Summary /> },
] as const;
type RecordId = (typeof RECORDS)[number]["id"];

/** On a phone, one at a time; side by side where there's room. */
function Tabs<T extends string>({ label, value, onChange, items }: { label: string; value: T; onChange: (v: T) => void; items: readonly { id: T; name: string }[] }) {
  return (
    <ToggleGroup type="single" variant="outline" size="sm" value={value} onValueChange={(v) => v && onChange(v as T)} aria-label={label} className="w-full md:hidden">
      {items.map((i) => <ToggleGroupItem key={i.id} value={i.id} className="flex-auto px-2">{i.name}</ToggleGroupItem>)}
    </ToggleGroup>
  );
}

/** Ways an approval can look in a chat, to try side by side. The playground is about how a permission is decided; this is only about how it's shown. */
export function DesignView() {
  const [scene, setScene] = useState(SCENES[0]!);
  const [look, setLook] = useState<LookId>("card");
  const [record, setRecord] = useState<RecordId>("rows");
  const [rounds, setRounds] = useState<Partial<Record<LookId, number>>>({});
  return (
    <div className="min-h-svh">
      <header className="mx-auto flex h-16 w-full max-w-5xl items-center gap-4 px-5 md:px-8">
        <a href="/" className="flex items-center gap-2 font-semibold text-lg tracking-tight"><Logo className="size-7" />okayed</a>
        <nav className="ml-auto flex items-center gap-5 text-muted-foreground text-sm [&_a:hover]:text-foreground" aria-label="okayed">
          <a href="/playground/">Playground</a>
          <a href="/chat">Demo</a>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-5xl animate-view px-5 pt-6 pb-24 md:px-8 md:pt-12">
        <h1 className="okayed-display text-4xl md:text-5xl">Approvals in chat</h1>
        <p className="mt-3 max-w-[56ch] text-muted-foreground">Four ways an agent can ask for your okay in the middle of a conversation. Answer each one. Nothing here is real or sent anywhere.</p>

        <section className="mt-12" aria-labelledby="asking">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <h2 id="asking" className="font-semibold text-2xl">While it asks</h2>
            <ToggleGroup type="single" variant="outline" size="sm" value={scene.id} aria-label="What it asks for" onValueChange={(v) => setScene((s) => SCENES.find((x) => x.id === v) ?? s)}>
              {SCENES.map((s) => <ToggleGroupItem key={s.id} value={s.id} className="px-3.5">{s.word}</ToggleGroupItem>)}
            </ToggleGroup>
          </div>
          <div className="mt-5"><Tabs label="Look" value={look} onChange={setLook} items={LOOKS} /></div>
          <div className="mt-5 grid gap-x-8 gap-y-12 md:mt-8 md:grid-cols-2">
            {LOOKS.map((l) => (
              <div key={l.id} className={cn("min-w-0", l.id !== look && "max-md:hidden")}>
                <Try key={`${scene.id}-${rounds[l.id] ?? 0}`} look={l} scene={scene} onAgain={() => setRounds((r) => ({ ...r, [l.id]: (r[l.id] ?? 0) + 1 }))} />
              </div>
            ))}
          </div>
        </section>

        <section className="mt-20" aria-labelledby="after">
          <h2 id="after" className="font-semibold text-2xl">Once it's answered</h2>
          <p className="mt-1.5 max-w-[56ch] text-muted-foreground">Most actions pass on your rules and never ask, so this is what a chat fills up with. Opening one shows only what isn't already on screen.</p>
          <div className="mt-5"><Tabs label="Record" value={record} onChange={setRecord} items={RECORDS} /></div>
          <div className="mt-5 grid gap-x-8 gap-y-10 md:mt-8 md:grid-cols-2 md:grid-rows-[auto_1fr]">
            {RECORDS.map((r) => (
              <div key={r.id} data-record={r.id} className={cn("min-w-0", r.id === "rows" && "md:row-span-2", r.id !== record && "max-md:hidden")}>
                <Heading name={r.name} now={"now" in r}>{r.text}</Heading>
                <div className="mt-3 flex flex-col gap-5 border px-5 py-6 max-md:-mx-5 max-md:border-x-0 md:rounded-[28px]">
                  <You>Get #182 onto staging</You>
                  {r.view}
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
