import { Message, MessageContent } from "@okayed/design/ai/message";
import { ALWAYS_SPANS, ActionTile, ApprovalCard, ReceiptMore, type Span } from "@okayed/design/okayed";
import { SiteHeader } from "@okayed/design/site";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { Smooth } from "@okayed/design/ui/smooth";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { ArrowUpIcon, CheckIcon, ChevronRightIcon, MicIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { APPROVAL_LOOKS, BoxAsk, LineAsk, MarkButton, ReplyAnswer, ReplyAnswers, ReplyQuestion, type ApprovalLook, type Ask } from "../components/approval-looks";
import { useApprovalStyle } from "../lib/style";
import { Components } from "./components";
import { Elsewhere } from "./elsewhere";

/** One thing the assistant did, and how it was okayed. */
interface Done {
  act: string;
  /** "Merge PR #182" */
  title: string;
  /** The rule that allowed it; without one, you did. */
  rule?: string;
}

/** A request to try each look with: what you said, what a rule let through first, and what then needs your okay. */
interface Scene {
  id: string;
  word: string;
  you: string;
  /** Its reply to what it read, before it asks. Replies add something, as a real agent's would: the row says what was done. */
  before?: Done & { said: string };
  ask: Done & {
    said: string;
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
    what?: string;
  };
}

const READ: Done = { act: "github.read", title: "Read adrianmross/okayed", rule: "Allow reading any repository" };

const SCENES: Scene[] = [
  {
    id: "everyday",
    word: "Everyday",
    you: "Put #182 on staging if checks pass",
    before: { ...READ, said: "Checks pass. The one open comment is about a typo." },
    ask: {
      act: "site.deploy", res: ["site:example.com/staging"], risk: "medium", ttl: 900,
      title: "Deploy example.com to staging", question: "Deploy example.com to staging?", said: "The new sign-in works there. The page takes about 2 seconds to load.",
      refused: "Okay, staging stays as it was. Do you want the typo fixed first?",
    },
  },
  {
    id: "high",
    word: "High risk",
    you: "Ship #182 to production",
    before: { ...READ, said: "Checks pass, and it has been on staging since this morning with no errors." },
    ask: {
      act: "site.deploy", res: ["site:example.com/production"], risk: "high", ttl: 1800,
      title: "Deploy example.com to production", question: "Deploy example.com to production?", said: "The home page loads normally. If you need to go back, the last version was #179.",
      warning: "This goes live to everyone who visits.", swipe: "Swipe to deploy", refused: "Okay, production stays on #179. You can still look at it on staging.",
    },
  },
  {
    id: "pay",
    word: "Payment",
    you: "Buy example.org for $12",
    ask: {
      act: "spend.money", res: ["money:card-1/USD/12"], risk: "medium", ttl: 900,
      title: "Buy example.org for $12", question: "Buy example.org for $12?", said: "It's yours for a year. It renews on its own unless you turn that off.",
      warning: "Demo card •••• 4242", swipe: "Swipe to pay", refused: "Okay. It's still free for now, but I can't hold it for you.", what: "example.org, for a year",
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

/** One request, from asked to answered. Nothing is sent: the passkey here is a short wait. */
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

/** Words in a reply that name something done, with how it was okayed as a small mark after them. */
function Marked({ done, children }: { done: Done; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children} <MarkButton rule={!!done.rule} open={open} onClick={() => setOpen(!open)} />
      {open && <More done={done} className="py-1" />}
    </>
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
        <span className="shrink-0 text-muted-foreground">{status ?? (done.rule ? "by your rules" : "with a passkey")}</span>
        {!status && <ChevronRightIcon className={cn("ml-auto size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform", open && "rotate-90")} />}
      </button>
      {open && <More done={done} className="pl-[38px]" />}
    </div>
  );
}

/** Something done, and what the assistant has to say about it. */
const Did = ({ done, children }: { done: Done & { said: string }; children?: ReactNode }) => (
  <div className="flex flex-col gap-2"><Row done={done} /><Said>{done.said}{children}</Said></div>
);

/** The scene's request, as the smaller looks take it. */
const askOf = ({ scene: { ask }, answer, allow, deny }: Asked): Ask => ({
  act: ask.act, question: ask.question, note: ask.warning, danger: ask.risk === "high", swipe: ask.swipe, busy: answer === "checking",
  covers: `Allow on its own is for this one, once, in the next ${ask.ttl / 60} minutes.`, allow: () => allow(), always: allow, deny,
});

const open = (a: Asked) => a.answer === "asking" || a.answer === "checking";
/** An Always answer says so in the reply: the mark only says how it was okayed. */
const lasting = (a: Asked) => (a.span ? ` I won't ask again ${a.span.seconds === null ? "until you remove the rule" : a.span.words.toLowerCase()}.` : "");

/** The question, answered: it becomes the action's row, and the reply follows. */
const Answered = ({ asked }: { asked: Asked }) => {
  const { ask } = asked.scene;
  if (asked.answer === "allowed") return <Did done={ask}>{lasting(asked)}</Did>;
  return <div className="flex flex-col gap-2"><Row done={ask} status="not allowed" /><Said>{ask.refused}</Said></div>;
};

// ——— The looks ———

/** The card, in the action's place until it's answered, then the row and the reply. */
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
      {before && <Did done={before} />}
      <div className="flex flex-col gap-3">
        <Smooth>
          {folded ? <Row done={ask} status={asked.answer === "denied" ? "not allowed" : undefined} /> : (
            <ApprovalCard
              agent="agent:assistant" act={ask.act} res={ask.res} uses={1} ttl={ask.ttl} when={[]} risk={ask.risk} what={ask.what}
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

function LineLook({ asked }: { asked: Asked }) {
  const { you, before } = asked.scene;
  return (
    <>
      <You>{you}</You>
      {before && <Did done={before} />}
      <Smooth>{open(asked) ? <LineAsk ask={askOf(asked)} /> : <Answered asked={asked} />}</Smooth>
    </>
  );
}

function ReplyLook({ asked }: { asked: Asked }) {
  const { you, before, ask } = asked.scene;
  const [more, setMore] = useState(false);
  return (
    <>
      <You>{you}</You>
      {before && <Did done={before} />}
      <ReplyQuestion ask={askOf(asked)} />
      {open(asked) ? <ReplyAnswers ask={askOf(asked)} /> : (
        <>
          <ReplyAnswer words={asked.answer === "denied" ? "Don't allow" : asked.span ? `Always allow, ${asked.span.words.toLowerCase()}` : "Allow"}>
            {asked.answer === "allowed" && <MarkButton rule={false} open={more} onClick={() => setMore(!more)} />}
            {more && <More done={ask} />}
          </ReplyAnswer>
          <Said>{asked.answer === "denied" ? ask.refused : ask.said}</Said>
        </>
      )}
    </>
  );
}

/** The conversation stays words; the question is asked in the message box's place. */
function BoxLook({ asked }: { asked: Asked }) {
  const { you, before } = asked.scene;
  return (
    <>
      <You>{you}</You>
      {before && <Did done={before} />}
      {!open(asked) && <Answered asked={asked} />}
    </>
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

const LOOKS: Record<ApprovalLook, (p: { asked: Asked }) => ReactNode> = { card: CardLook, line: LineLook, reply: ReplyLook, box: BoxLook };

function Heading({ name, now, children, onAgain }: { name: string; now?: boolean; children: ReactNode; onAgain?: () => void }) {
  return (
    <div className="flex items-center gap-3 px-1">
      <div className="min-w-0 flex-1">
        <h3 className="flex items-center gap-2 font-semibold text-[17px]">{name}{now && <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground text-xs">Now</span>}</h3>
        <p className="mt-0.5 text-muted-foreground text-sm">{children}</p>
      </div>
      {onAgain && <Button variant="ghost" size="sm" className="-mr-2 text-muted-foreground" onClick={onAgain}><RotateCcwIcon />Ask again</Button>}
    </div>
  );
}

/** One look, in a chat of its own to try it in. */
function Try({ look, now, scene, onAgain }: { look: (typeof APPROVAL_LOOKS)[number]; now: boolean; scene: Scene; onAgain: () => void }) {
  const asked = useAsked(scene);
  const Look = LOOKS[look.id];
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
      <Heading name={look.name} now={now} onAgain={open(asked) ? undefined : onAgain}>{look.text}</Heading>
      <div data-look={look.id} className="mt-3 flex h-[34rem] flex-col overflow-hidden border bg-background max-md:-mx-5 max-md:border-x-0 md:h-[37rem] md:rounded-[28px]">
        <div ref={thread} role="log" aria-label={`${look.name}, a chat to try`} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div ref={inside} className="mt-auto flex flex-col gap-6 px-5 pt-6 pb-5">
            <Look asked={asked} />
          </div>
        </div>
        <div className="px-5 pb-4 md:px-4"><Smooth className="group">{look.id === "box" && open(asked) && <BoxAsk ask={askOf(asked)} />}<div className="group-has-[[data-in-box]:first-child]:hidden"><Box /></div></Smooth></div>
      </div>
    </>
  );
}

// ——— Once it's answered ———

const RUN: Done[] = [
  READ,
  { act: "github.pr.comment", title: "Comment on PR #182", rule: "Allow commenting on any pull request" },
  { act: "github.pr.merge", title: "Merge PR #182" },
  { act: "site.deploy", title: "Deploy example.com to staging", rule: "Allow deploying any site to staging" },
];

/** The rest of the reply, the same in each: what a real agent would add. */
const REST = "The new sign-in works there, but the page takes about 2 seconds to load. Should I look into that before production?";

function Summary() {
  const [all, setAll] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="-ml-2 inline-flex h-9 items-center gap-2 self-start rounded-full px-2 text-muted-foreground text-sm outline-none hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <CheckIcon className="size-4 text-allow" />
        4 actions, 1 okayed by you
        <ChevronRightIcon className={cn("size-3.5 motion-safe:transition-transform", all && "rotate-90")} />
      </button>
      <Smooth>{all && <div className="flex flex-col gap-1 pb-2">{RUN.map((d) => <Row key={d.title} done={d} tick={false} />)}</div>}</Smooth>
      <Said>#182 is on staging. {REST}</Said>
    </div>
  );
}

const RECORDS = [
  { id: "rows", name: "Rows", now: true, text: "A row for every action.", view: <div className="flex flex-col gap-2.5"><div className="flex flex-col gap-1">{RUN.map((d) => <Row key={d.title} done={d} />)}</div><Said>#182 is on staging. {REST}</Said></div> },
  {
    id: "marks", name: "Marks", text: "Only what the reply mentions.",
    view: (
      <Message from="assistant" className="animate-rise">
        <MessageContent className="block overflow-visible">
          <Marked done={RUN[2]!}>I merged #182</Marked> <Marked done={RUN[3]!}>and put it on staging.</Marked> {REST}
        </MessageContent>
      </Message>
    ),
  },
  { id: "summary", name: "Summary", text: "One line for all of it.", view: <Summary /> },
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

const PARTS = [["chat", "In a chat"], ["answered", "Answered"], ["elsewhere", "Elsewhere"], ["card", "Card"], ["pieces", "Pieces"]] as const;

/**
 * How okayed looks: an approval in a chat, to try side by side, then the card and its pieces, with the command that
 * installs each. The playground is about how a permission is decided; this is only about how it's shown.
 */
export function DesignView() {
  const [style] = useApprovalStyle();
  const [scene, setScene] = useState(SCENES[0]!);
  const [look, setLook] = useState(style.look);
  const [record, setRecord] = useState<RecordId>("rows");
  // The page loads after its address is read, so a link to a part of it is followed here.
  useEffect(() => document.getElementById(location.hash.slice(1))?.scrollIntoView(), []);
  const [rounds, setRounds] = useState<Partial<Record<ApprovalLook, number>>>({});
  return (
    <div className="min-h-svh">
      <SiteHeader here="design" />
      <main className="mx-auto w-full max-w-6xl animate-view px-5 pt-6 pb-24 md:px-8 md:pt-12">
        <h1 className="okayed-display text-4xl md:text-5xl">Design</h1>
        <nav aria-label="On this page" className="-mx-3 mt-3 flex flex-wrap text-sm">
          {PARTS.map(([id, name]) => <a key={id} href={`#${id}`} className="rounded-full px-3 py-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">{name}</a>)}
        </nav>

        <section id="chat" className="mt-10 scroll-mt-6" aria-labelledby="asking">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <h2 id="asking" className="font-semibold text-2xl">In a chat</h2>
            <ToggleGroup type="single" variant="outline" size="sm" value={scene.id} aria-label="What it asks for" onValueChange={(v) => setScene((s) => SCENES.find((x) => x.id === v) ?? s)}>
              {SCENES.map((s) => <ToggleGroupItem key={s.id} value={s.id} className="px-3.5">{s.word}</ToggleGroupItem>)}
            </ToggleGroup>
          </div>
          <div className="mt-5"><Tabs label="Look" value={look} onChange={setLook} items={APPROVAL_LOOKS} /></div>
          <div className="mt-5 grid gap-x-8 gap-y-12 md:mt-8 md:grid-cols-2">
            {APPROVAL_LOOKS.map((l) => (
              <div key={l.id} className={cn("min-w-0", l.id !== look && "max-md:hidden")}>
                <Try key={`${scene.id}-${rounds[l.id] ?? 0}`} look={l} now={l.id === (scene.id === "everyday" ? style.look : style.highLook)} scene={scene} onAgain={() => setRounds((r) => ({ ...r, [l.id]: (r[l.id] ?? 0) + 1 }))} />
              </div>
            ))}
          </div>
        </section>

        <section id="answered" className="mt-20 scroll-mt-6" aria-labelledby="after">
          <h2 id="after" className="font-semibold text-2xl">Once it's answered</h2>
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

        <Elsewhere />
        <Components />
      </main>
    </div>
  );
}
