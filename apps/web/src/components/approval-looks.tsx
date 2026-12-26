import { ALWAYS_SPANS, ActionTile, BLOCK_SPANS, SwipeDecide, actionMeta, amountOf, type Span } from "@okayed/design/okayed";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@okayed/design/ui/popover";
import { Spinner } from "@okayed/design/ui/spinner";
import { labelRes, parseRes } from "@okayed/engine";
import { CheckIcon, EllipsisIcon, PencilIcon, UserRoundKeyIcon } from "lucide-react";
import { useRef, useState, type ComponentProps, type PointerEvent, type ReactNode } from "react";

/** How a request can look in the chat. Settings has one choice for everyday requests, and one for high risk and payments. */
export const APPROVAL_LOOKS = [
  { id: "card", name: "Card", text: "A full card for every request." },
  { id: "line", name: "Line", text: "A line of the chat, with its answers." },
  { id: "reply", name: "Reply", text: "Your answer becomes a message." },
  { id: "box", name: "Message box", text: "Asked where you type." },
] as const;
export type ApprovalLook = (typeof APPROVAL_LOOKS)[number]["id"];

/** One request, as the smaller looks show it. */
export interface Ask {
  act: string;
  /** "Merge PR #182 in adrianmross/okayed?" */
  question: string;
  /** What it means, or the agent's reason, when that needs saying. */
  note?: ReactNode;
  danger?: boolean;
  /** It's swiped rather than tapped, with these words on the track. */
  swipe?: string;
  busy: boolean;
  /** What the main button starts. A plain okay has no passkey behind it. */
  passkey?: "ready" | "setup" | "unsupported";
  /** What a plain yes covers, behind "…". */
  covers: ReactNode;
  allow: () => void;
  always: (span: Span) => void;
  block?: (span: Span) => void;
  deny: () => void;
}

/** The question in a few words, from exactly what would be allowed: "Merge PR #182 in adrianmross/okayed?" A payment says what it's `buying`. */
export function questionOf(act: string, res: string[], buying?: string): string {
  const amount = amountOf(res);
  if (amount) return `Pay ${amount}${buying ? ` for ${buying}` : ""}?`;
  const { verb } = actionMeta(act);
  const targets = res.map((r) => {
    const x = parseRes(r);
    if (x?.kind === "github.pr") return `PR #${x.number} in ${x.owner}/${x.repo}`;
    if (x?.kind === "site") return `${x.host} to ${x.env}`;
    return labelRes(r);
  });
  return `${verb[0]!.toUpperCase()}${verb.slice(1)} ${targets.join(" and ")}?`;
}

const Spans = ({ title, spans, onPick }: { title: string; spans: Span[]; onPick: (s: Span) => void }) => (
  <div className="space-y-2">
    <div className="font-medium">{title}</div>
    <div className="flex flex-wrap gap-1.5">
      {spans.map((s) => <Button key={s.id} size="sm" variant="secondary" onClick={() => onPick(s)}>{s.words}</Button>)}
    </div>
  </div>
);

/** What else you can say to a small request: always, for how long, and what a plain yes covers. */
function Options({ ask, children }: { ask: Ask; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pick = (then: (s: Span) => void) => (s: Span) => {
    setOpen(false);
    then(s);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className="w-72 space-y-3 rounded-2xl text-sm">
        <Spans title="Always allow this" spans={ALWAYS_SPANS} onPick={pick(ask.always)} />
        {ask.block && <Spans title="Always block this" spans={BLOCK_SPANS} onPick={pick(ask.block)} />}
        <div className="text-muted-foreground">{ask.covers}</div>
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

/** The two answers, sized for a line of chat. Allow goes on to the passkey, so a stray tap allows nothing. */
function Answers({ ask, wide }: { ask: Ask; wide?: boolean }) {
  if (ask.swipe) {
    return <SwipeDecide title={ask.busy ? "Passkey…" : ask.swipe} label={ask.question.replace(/\?$/, "")} danger={ask.danger} busy={ask.busy} onAllow={ask.allow} back={{ word: "Deny", onBack: ask.deny }} />;
  }
  return (
    <div className="flex items-center gap-2">
      <Press way="left" variant="secondary" className={cn("h-10 px-4", wide && "flex-1")} disabled={ask.busy} onAnswer={ask.deny}>Don't allow</Press>
      <Press way="right" className={cn("h-10 min-w-28 px-5", wide && "flex-1")} disabled={ask.busy} onAnswer={ask.allow}><AllowWords ask={ask} icon /></Press>
      <Options ask={ask}>
        <Button variant="ghost" size="icon-lg" disabled={ask.busy} aria-label="More ways to answer" className="text-muted-foreground"><EllipsisIcon /></Button>
      </Options>
    </div>
  );
}

function AllowWords({ ask, icon }: { ask: Ask; icon?: boolean }) {
  if (ask.busy) return <><Spinner />{ask.passkey === "unsupported" ? "Allowing…" : "Passkey…"}</>;
  return <>{icon && ask.passkey !== "unsupported" && <UserRoundKeyIcon />}{ask.passkey === "setup" ? "Set up a passkey" : "Allow"}</>;
}

const Note = ({ ask }: { ask: Ask }) =>
  ask.note ? <p className={cn("text-sm", ask.danger ? "font-medium text-deny" : "text-muted-foreground")}>{ask.note}</p> : null;

const Question = ({ ask }: { ask: Ask }) => (
  <div className="flex min-w-0 flex-1 items-start gap-3">
    <ActionTile act={ask.act} size="sm" />
    <div className="min-w-0 flex-1 space-y-1 pt-0.5">
      <p className="break-words font-medium text-[15px] leading-snug">{ask.question}</p>
      <Note ask={ask} />
    </div>
  </div>
);

/** One line of the conversation: the question, and its two answers under it. No frame. */
export function LineAsk({ ask }: { ask: Ask }) {
  return (
    <div role="group" aria-label={ask.question} className="max-w-sm animate-rise space-y-3">
      <Question ask={ask} />
      <div className={ask.swipe ? undefined : "pl-10"}><Answers ask={ask} /></div>
    </div>
  );
}

/** The question as the assistant says it, for the Reply look. It stays in the chat once it's answered. */
export const ReplyQuestion = ({ ask }: { ask: Pick<Ask, "question" | "note" | "danger"> }) => (
  <div className="space-y-2 text-[15px] leading-relaxed">
    <p className="break-words font-medium">{ask.question}</p>
    <Note ask={ask as Ask} />
  </div>
);

/** Its answers, on your side of the chat, where the one you pick becomes your message. */
export function ReplyAnswers({ ask }: { ask: Ask }) {
  const chip = "h-10 border-primary/40 bg-transparent px-4 text-primary hover:bg-primary/8 hover:text-primary";
  if (ask.swipe) return <div className="ml-auto w-full max-w-sm animate-rise"><Answers ask={ask} /></div>;
  return (
    <div role="group" aria-label={ask.question} className="flex animate-rise flex-wrap justify-end gap-2">
      <Press way="left" variant="outline" className={chip} disabled={ask.busy} onAnswer={ask.deny}>Don't allow</Press>
      <Options ask={ask}><Button variant="outline" className={chip} disabled={ask.busy}>Always…</Button></Options>
      <Press way="right" variant="outline" className={chip} disabled={ask.busy} onAnswer={ask.allow}><AllowWords ask={ask} /></Press>
    </div>
  );
}

/** Your answer, as a message of yours, and what goes under it. */
export const ReplyAnswer = ({ words, children }: { words: string; children?: ReactNode }) => (
  <div className="flex animate-rise flex-col items-end gap-1">
    <div className="w-fit rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-[15px] text-primary-foreground leading-relaxed">{words}</div>
    {children}
  </div>
);

/**
 * The question where you were about to type. You can still type: put aside, it waits above the box. While it's in the
 * box's place it carries `data-in-box`, so the box around it can step out.
 */
export function BoxAsk({ ask }: { ask: Ask }) {
  const [aside, setAside] = useState(false);
  if (aside) {
    return (
      <button type="button" onClick={() => setAside(false)} className="okayed-press mb-2 flex h-10 w-full animate-rise items-center gap-2.5 rounded-full border bg-card pr-4 pl-1.5 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <ActionTile act={ask.act} size="sm" className="rounded-full" />
        <span className="min-w-0 flex-1 truncate font-medium">{ask.question}</span>
        <span className="text-muted-foreground">Answer</span>
      </button>
    );
  }
  return (
    <div data-in-box role="group" aria-label={ask.question} className={cn("animate-rise space-y-3.5 rounded-3xl border bg-card p-4 shadow-sheet", ask.danger && "border-deny/35 shadow-danger")}>
      <div className="flex items-start gap-3">
        <Question ask={ask} />
        <Button variant="ghost" size="icon-sm" className="-mt-0.5 -mr-1 text-muted-foreground" aria-label="Type a message instead" title="Type a message instead" onClick={() => setAside(true)}><PencilIcon /></Button>
      </div>
      <Answers ask={ask} wide />
    </div>
  );
}

/** How something was okayed, as a small mark that opens its details. */
export function MarkButton({ rule, open, onClick }: { rule: boolean; open: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={rule ? "Allowed by your rules, details" : "Allowed with a passkey, details"}
      onClick={onClick}
      className={cn("relative inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 align-baseline text-[13px] text-muted-foreground outline-none after:absolute after:-inset-2.5 hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50", open && "bg-muted text-foreground")}
    >
      <CheckIcon className={cn("size-3.5", !rule && "text-allow")} strokeWidth={2.6} />
      {rule ? "your rules" : "passkey"}
    </button>
  );
}
