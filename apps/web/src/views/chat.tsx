import { useAgentChat } from "@cloudflare/ai-chat/react";
import type { Card, RequestRecord, Snapshot } from "@okayed/core";
import { Conversation, ConversationContent, ConversationKeepEnd, ConversationScrollButton } from "@okayed/design/ai/conversation";
import { Message, MessageContent, MessageResponse } from "@okayed/design/ai/message";
import { Shimmer } from "@okayed/design/ai/shimmer";
import type { ToolPart } from "@okayed/design/ai/tool";
import { ActionTile, ApprovalCard, ScopeChips, warningOf, Decided, Figure, ReceiptCard, ReceiptMore, Step, SwipeDecide, Token, type ApprovalState } from "@okayed/design/okayed";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@okayed/design/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@okayed/design/ui/popover";
import { Smooth } from "@okayed/design/ui/smooth";
import { Spinner } from "@okayed/design/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { describeRule, riskAtLeast, riskOf } from "@okayed/engine";
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { useAgent } from "agents/react";
import { ArrowUpIcon, CheckIcon, ChevronRightIcon, LightbulbIcon, MicIcon, SquareIcon, SquarePenIcon, XIcon } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { BoxAsk, LineAsk, MarkButton, ReplyAnswer, ReplyAnswers, ReplyQuestion, questionOf, type Ask } from "../components/approval-looks";
import { useRuleFromCard } from "../components/always-allow";
import { useLinger } from "../lib/linger";
import { useApprovalStyle } from "../lib/style";
import { useOkayed } from "../lib/okayed";
import { passkeysSupported } from "../lib/passkey";
import { useAboveKeyboard } from "../lib/keyboard";

/** How each of the assistant's tools reads in the chat: its action, and a title from its input. */
const TOOLS: Record<string, { act: string; title: (i: Record<string, unknown>) => string }> = {
  read_repository: { act: "github.read", title: (i) => `Read ${i.repo ?? "a repository"}` },
  comment_on_pull_request: { act: "github.pr.comment", title: (i) => `Comment on PR #${i.number ?? "?"}` },
  merge_pull_request: { act: "github.pr.merge", title: (i) => `Merge PR #${i.number ?? "?"} in ${i.repo ?? "?"}` },
  deploy_site: { act: "site.deploy", title: (i) => `Deploy ${i.site ?? "a site"} to ${i.environment ?? "?"}` },
  buy: { act: "spend.money", title: (i) => `Buy ${i.item ?? "something"} for $${i.amount_usd ?? "?"}` },
  propose_policy: { act: "policy", title: () => "Suggest a rule" },
};

const SUGGESTIONS: [string, string][] = [
  ["github.pr.merge", "Merge PR #182 in okayed"],
  ["site.deploy", "Deploy example to production"],
  ["github.pr.comment", "Comment on PR #182: ship it"],
  ["spend.money", "Buy example.org for $12"],
  ["policy", "Always allow merges in okayed for 2 weeks"],
  ["github.read", "Read the okayed repo"],
];

type View = "conversation" | "receipts" | "transcript";

/** Dispatched on window to clear the chat from anywhere in the app. */
export const RESET_CHAT = "okayed:reset-chat";

/** Where a request is asked in the message box's place. */
const BoxSlot = createContext<HTMLElement | null>(null);

export function ChatView() {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const { session } = useOkayed();
  const url = new URL(session.api);
  const agent = useAgent({
    agent: "okayed-chat",
    name: session.userId,
    host: url.host,
    protocol: url.protocol === "https:" ? "wss" : "ws",
    query: { token: session.ownerToken },
  } as never);
  const chat = useAgentChat({ agent: agent as never });
  // Settings clears the chat from another page; the chat's socket lives here.
  const clear = useRef(chat.clearHistory);
  clear.current = chat.clearHistory;
  useEffect(() => {
    const on = () => clear.current();
    addEventListener(RESET_CHAT, on);
    return () => removeEventListener(RESET_CHAT, on);
  }, []);
  const [view, setView] = useState<View>("conversation");
  const whole = useRef<HTMLDivElement>(null);
  useAboveKeyboard(whole);
  const busy = chat.status === "submitted" || chat.status === "streaming";
  // Until there's something of the reply to show.
  const last = chat.messages.at(-1);
  const thinking = chat.status === "submitted" || (chat.status === "streaming" && last?.role === "assistant" && !last.parts.some((p) => isToolUIPart(p) || (p.type === "text" && p.text.trim())));
  // Something is waiting for an answer: that comes first.
  const asking = !!last?.parts.some((p) => isToolUIPart(p) && p.state === "approval-requested");
  const send = (text: string) => text.trim() && chat.sendMessage({ text: text.trim() });

  return (
    <div ref={whole} className="flex h-[calc(100svh-3rem)] min-h-0 shrink-0 flex-col bg-background md:h-[calc(100svh-1rem)]">
      {/* A new chat has nothing to switch between or clear. */}
      {(chat.messages.length > 0 || view !== "conversation") && <div className="flex shrink-0 animate-rise items-center gap-3 border-b px-5 py-2.5 md:px-6">
        <div className="flex items-center gap-2">
          <ActionTile tone="policy" icon={<span className="font-semibold text-sm">A</span>} size="sm" />
          <div className="hidden font-semibold sm:block">Assistant</div>
        </div>
        <ToggleGroup type="single" variant="outline" size="sm" value={view} onValueChange={(v) => v && setView(v as View)} className="ml-auto">
          <ToggleGroupItem value="conversation">Chat</ToggleGroupItem>
          <ToggleGroupItem value="receipts">Receipts</ToggleGroupItem>
          <ToggleGroupItem value="transcript">Transcript</ToggleGroupItem>
        </ToggleGroup>
        <Button variant="ghost" size="sm" title="Clears the conversation. Rules, permissions and history stay." onClick={() => chat.clearHistory()}>
          <SquarePenIcon /><span className="hidden sm:inline">Reset chat</span><span className="sr-only sm:hidden">Reset chat</span>
        </Button>
      </div>}

      {/* A new chat starts at its top; only a conversation is kept at its end. */}
      {view === "conversation" && chat.messages.length === 0 && !thinking && (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-5 py-6 md:px-6"><Suggestions onPick={send} /></div>
        </div>
      )}
      {view === "conversation" && (chat.messages.length > 0 || thinking) && (
        <Conversation className="min-h-0">
          <ConversationContent className="mx-auto w-full max-w-3xl gap-6 px-5 pt-6 pb-16 md:px-6">
            <BoxSlot value={slot}>
              {chat.messages.map((m, i) => <ChatMessage key={m.id} message={m} latest={i === chat.messages.length - 1} respond={chat.addToolApprovalResponse} />)}
            </BoxSlot>
            {thinking && (
              <Message from="assistant">
                <span className="flex items-center gap-2.5"><Figure mood="thinking" lines={6} className="-ml-1 size-10" /><Shimmer className="text-sm">Thinking…</Shimmer></span>
              </Message>
            )}
          </ConversationContent>
          <ConversationKeepEnd sent={chat.messages.filter((m) => m.role === "user").length} />
          <ConversationScrollButton />
        </Conversation>
      )}
      {view === "receipts" && <ChatReceipts messages={chat.messages} />}
      {view === "transcript" && <Transcript messages={chat.messages} />}

      {/* A request asked here takes the box's place until it's answered or put aside; several take turns. */}
      <div className="group shrink-0">
        <div className="px-5 has-[[data-in-box]:first-child]:pt-2 has-[[data-in-box]:first-child]:pb-4 md:px-6"><Smooth className="mx-auto max-w-3xl"><div ref={setSlot} className="[&>*:not(:first-child)]:hidden" /></Smooth></div>
        <div className="group-has-[[data-in-box]:first-child]:hidden">
          <Composer busy={busy} quiet={view === "conversation" && chat.messages.length > 0 && !busy && !asking} onSend={send} onStop={chat.stop} />
        </div>
      </div>
    </div>
  );
}

function Suggestions({ onPick }: { onPick: (t: string) => void }) {
  return (
    <div className="flex flex-col items-center gap-6 py-4 text-center md:py-[8vh]">
      <h2 className="okayed-display text-4xl md:text-[44px]">What should we do?</h2>
      <SuggestionList onPick={onPick} className="max-w-2xl" />
    </div>
  );
}

function SuggestionList({ onPick, className }: { onPick: (t: string) => void; className?: string }) {
  return (
    <div className={cn("okayed-stagger grid w-full grid-cols-1 gap-2 sm:grid-cols-2", className)}>
      {SUGGESTIONS.map(([act, text]) => (
        <button
          key={text}
          type="button"
          onClick={() => onPick(text)}
          className="flex items-center gap-3 rounded-2xl border bg-card p-3 text-left text-sm okayed-press hover:border-primary/40 hover:shadow-sm"
        >
          <ActionTile act={act} size="sm" />
          <span>{text}</span>
        </button>
      ))}
    </div>
  );
}

/** How long the message box stays empty and untouched before it offers some ideas. */
const QUIET_MS = 5000;

/** A speech bubble over the message box that comes up when nothing has been typed for a while, and opens the suggestions. */
function Ideas({ quiet, onPick }: { quiet: boolean; onPick: (t: string) => void }) {
  const [due, setDue] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!quiet) return;
    const t = setTimeout(() => setDue(true), QUIET_MS);
    return () => {
      clearTimeout(t);
      setDue(false);
      setOpen(false);
    };
  }, [quiet]);
  if (!due) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="absolute bottom-full left-5 z-10 origin-bottom-left pb-1.5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-75 motion-safe:slide-in-from-bottom-2 motion-safe:duration-300 motion-safe:ease-spring md:left-6">
        <PopoverTrigger className="okayed-press relative flex h-10 items-center gap-2 rounded-full border bg-popover pr-4 pl-3.5 font-medium text-sm shadow-sheet outline-none hover:border-primary/40 focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <span aria-hidden="true" className="-bottom-[6px] absolute left-7 size-2.5 rotate-45 rounded-br-[3px] border-r border-b bg-popover" />
          <LightbulbIcon className="size-4 text-primary" />
          Suggestions
        </PopoverTrigger>
      </div>
      <PopoverContent side="top" align="start" collisionPadding={20} className="max-h-(--radix-popover-content-available-height) w-[min(36rem,calc(100vw-2.5rem))] overflow-y-auto rounded-3xl p-3" aria-label="Suggestions">
        <SuggestionList onPick={onPick} />
      </PopoverContent>
    </Popover>
  );
}

/** `quiet`: nothing is going on in the chat, so it may offer some ideas. */
function Composer({ busy, quiet, onSend, onStop }: { busy: boolean; quiet: boolean; onSend: (t: string) => void; onStop: () => void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const submit = () => {
    if (!text.trim() || busy) return;
    onSend(text);
    setText("");
  };
  return (
    <div className="shrink-0 px-5 pt-2 pb-4 md:px-6">
      <form className="relative mx-auto max-w-3xl" onSubmit={(e) => (e.preventDefault(), submit())}>
        <Ideas quiet={quiet && !text} onPick={onSend} />
        <InputGroup className="rounded-3xl bg-card shadow-sm md:shadow-sheet">
          <InputGroupTextarea
            ref={ref}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ask to merge, deploy or buy…"
            rows={1}
            aria-label="Message the assistant"
            className="max-h-[40svh] min-h-12 flex-none px-4 text-base md:text-[15px]"
          />
          <InputGroupAddon align="block-end" className="justify-between">
            <span className="flex items-center gap-2 text-muted-foreground text-xs">
              <Mic onText={(t) => setText((x) => (x ? `${x} ${t}` : t))} />
              Actions are simulated
            </span>
            {busy ? (
              <InputGroupButton variant="secondary" size="sm" className="rounded-full" onClick={onStop}>Stop</InputGroupButton>
            ) : (
              <InputGroupButton type="submit" variant="default" size="icon-sm" className="rounded-full" disabled={!text.trim()} aria-label="Send">
                <ArrowUpIcon />
              </InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    </div>
  );
}

/**
 * Say it instead of typing it: Whisper on Workers AI hears it, and the words land in the box for you to read before
 * sending. Nothing is sent or approved by voice alone.
 */
function Mic({ onText }: { onText: (t: string) => void }) {
  const okayed = useOkayed();
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [busy, setBusy] = useState(false);
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) return null;
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setBusy(true);
        try {
          const bytes = new Uint8Array(await new Blob(chunks, { type: r.mimeType }).arrayBuffer());
          let bin = "";
          for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          const { text } = await okayed.call<{ text: string }>("POST", "/transcribe", { audio: btoa(bin) });
          if (text) onText(text);
          else toast("I didn't catch that.");
        } catch (e) {
          toast.error((e as Error).message);
        } finally {
          setBusy(false);
        }
      };
      r.start();
      setRec(r);
    } catch {
      toast.error("The microphone isn't available.");
    }
  };
  const stop = () => {
    rec?.stop();
    setRec(null);
  };
  return (
    <InputGroupButton type="button" size="icon-xs" variant={rec ? "destructive" : "ghost"} className="rounded-full" disabled={busy} onClick={rec ? stop : start} aria-label={rec ? "Stop recording" : "Say it"} title={rec ? "Stop recording" : "Say it"}>
      {rec ? <SquareIcon /> : <MicIcon />}
    </InputGroupButton>
  );
}

type Respond = (r: { id: string; approved: boolean; reason?: string }) => unknown;

/** Whether words come right before this part, with only step marks between. */
function spokeBefore(parts: UIMessage["parts"], at: number): boolean {
  const before = parts.slice(0, at).reverse().find((p) => p.type !== "step-start" && !(p.type === "text" && !p.text.trim()));
  return before?.type === "text";
}

function ChatMessage({ message, latest, respond }: { message: UIMessage; latest: boolean; respond: Respond }) {
  return (
    <Message from={message.role} className={cn("animate-rise", message.role === "assistant" && "max-w-full")}>
      {message.parts.map((part, i) => {
        if (part.type === "text") {
          if (!part.text.trim()) return null;
          return message.role === "user" ? (
            <MessageContent key={i}>{part.text}</MessageContent>
          ) : (
            <MessageContent key={i}>
              <MessageResponse>{part.text}</MessageResponse>
            </MessageContent>
          );
        }
        if (isToolUIPart(part)) return <ToolCall key={part.toolCallId} part={part as ToolPart} spoke={spokeBefore(message.parts, i)} latest={latest} respond={respond} />;
        return null;
      })}
    </Message>
  );
}

function stateOf(card: Card | undefined): ApprovalState {
  switch (card?.status) {
    case "confirming":
      return "approving";
    case "confirmed":
      return "approved";
    case "denied":
      return "denied";
    case "lapsed":
    case "closed":
      return "expired";
    default:
      return "pending";
  }
}

/** How a permission was okayed, in a few words. */
function howOf(method: string | undefined): string {
  return method === "webauthn" ? "with a passkey" : method === "policy" ? "by your rules" : method === "approver" ? "on your phone" : "by you";
}

/** The rules a permission came from, in words, without how often each has been used. One removed since is left out. */
function rulesOf(ids: string[] | undefined, snap: Snapshot | null): string[] {
  const all = snap?.policy.described.flatMap((l) => l.rules) ?? [];
  return (ids ?? []).flatMap((id) => all.find((r) => r.id === id)?.text.replace(/, used \d+ times?\b/, "") ?? []);
}

/**
 * One tool call, as one line: what the assistant is doing and where it stands. While it needs you, the approval card
 * takes the line's place, in the look chosen in Settings; once decided it folds into the line. The receipt opens from the line, and the raw call is in
 * Transcript, so the conversation stays a conversation.
 */
function ToolCall({ part, spoke, latest, respond }: { part: ToolPart; /** The assistant said something just before it. */ spoke: boolean; latest: boolean; respond: Respond }) {
  const okayed = useOkayed();
  const name = getToolName(part);
  const meta = TOOLS[name] ?? { act: "*", title: () => name };
  const input = (part.input ?? {}) as Record<string, unknown>;
  const req = okayed.requestByRef(part.toolCallId);
  const card = okayed.card(req?.cardId);
  const output = (part.state === "output-available" ? part.output : undefined) as { done?: boolean; grant?: string; summary?: string; card?: string; reason?: string } | undefined;
  const approval = "approval" in part ? (part.approval as { id: string; approved?: boolean; reason?: string; isAutomatic?: boolean } | undefined) : undefined;
  const [approving, setApproving] = useState(false);
  const [open, setOpen] = useState(false);
  const { alwaysAllow, block, editor } = useRuleFromCard();
  const [style] = useApprovalStyle();
  const slot = useContext(BoxSlot);
  const grant = okayed.grant(output?.grant ?? req?.grantId);

  // Once okayed has issued the permission, tell the chat it was approved so the assistant carries on. One your rules
  // allowed was approved on the server already; answering it again started a second reply that raced the first.
  const respondedFor = useRef<string | null>(null);
  useEffect(() => {
    if (part.state !== "approval-requested" || !approval || approval.isAutomatic || respondedFor.current === approval.id) return;
    if (req?.status === "granted") {
      respondedFor.current = approval.id;
      void respond({ id: approval.id, approved: true });
    } else if (req?.status === "denied" || req?.status === "expired") {
      respondedFor.current = approval.id;
      void respond({ id: approval.id, approved: false, reason: req.reason ?? "You said no" });
    }
  }, [part.state, approval, req?.status, req?.reason, respond]);

  const approve = async (plain?: boolean) => {
    if (!card) return;
    setApproving(true);
    const ok = await okayed.approve(card.id, plain);
    if (!ok) setApproving(false);
  };

  // A request your rules already allowed passes through approval-requested for a moment before the chat is told; it
  // stays "working…" rather than flashing "needs you" and the card. Only a request whose card is still open asks (a
  // rule-allowed one starts out "confirming").
  const asks = part.state === "approval-requested" && !approval?.isAutomatic && req?.status === "pending" && card?.status === "open";
  const waiting = asks && !!card?.draft;
  // Once decided, the card stays a moment, so its mark is seen turning into the answer before it folds into the line.
  const asked = useRef(false);
  if (waiting) asked.current = true;
  const here = card?.draft && (waiting || (asked.current && card.status === "confirming")) ? [card.id] : [];
  // It folds at once when you say something else, so nothing moves under the next card while you're deciding on it.
  const lingers = useLinger(here, 2300).length > 0;
  const fading = useLinger(here, 2000).length === 0;
  // The look chosen in Settings, for this kind of request. One a line can't say in full, as okayed cut something from it
  // or it's for more than one use, is the card in any look.
  const what = card?.draft ?? req?.request;
  const pay = what?.act === "spend.money";
  const danger = !!what && !pay && riskAtLeast(card?.draft?.risk ?? riskOf(what.act, what.res), "high");
  const look = pay || danger ? style.highLook : style.look;
  const small = look !== "card" && !!what && !card?.beyond.length && (card?.draft?.uses ?? 1) === 1;
  const buying = pay ? String(input.item ?? "") : undefined;
  const shown = here.length > 0 || (lingers && latest && !small);
  const done = part.state === "output-available" && output?.done === true;
  const settled = part.state.startsWith("output-");
  const status =
    part.state === "input-streaming" || part.state === "input-available" || part.state === "approval-responded" || (part.state === "approval-requested" && !asks) ? (
      <span className="inline-flex items-center gap-1.5"><Spinner className="text-seal" /><Shimmer className="text-muted-foreground">working…</Shimmer></span>
    ) : part.state === "approval-requested" ? (
      <span className="text-[color-mix(in_oklch,var(--ask)_70%,var(--foreground))]">needs you</span>
    ) : done ? (
      <span className="text-muted-foreground">{grant ? howOf(grant.grant.assurance.method) : "done"}</span>
    ) : part.state === "output-denied" ? (
      <span className="text-muted-foreground">not allowed{approval?.reason ? `: ${approval.reason.replace(/\.$/, "")}` : ""}</span>
    ) : part.state === "output-available" && output?.done === false ? (
      <span className="text-muted-foreground">didn't run{output.reason ? `: ${output.reason}` : ""}</span>
    ) : part.state === "output-error" ? (
      <span className="text-deny">failed{/invalid input/i.test(part.errorText ?? "") ? ": the request wasn't understood" : ""}</span>
    ) : null;

  // A suggested rule's card says it all, and so does a card that asks: each stands in for the line, never under it.
  const proposal = part.state === "output-available" && name === "propose_policy" && okayed.card(output?.card)?.kind === "policy" ? output!.card : undefined;
  const line = (
    <button
      type="button"
      onClick={() => grant && setOpen((v) => !v)}
      aria-expanded={grant ? open : undefined}
      className={cn("flex w-full items-center gap-2.5 rounded-xl text-left text-sm", grant && "-mx-2 px-2 py-1 hover:bg-muted/60")}
      disabled={!grant}
    >
      <ActionTile act={meta.act} size="sm" />
      <span className="min-w-0 truncate font-medium">{meta.title(input)}</span>
      {done ? <CheckIcon className="size-4 shrink-0 animate-rise text-allow" /> : part.state === "output-denied" || (part.state === "output-available" && !output?.done && name !== "propose_policy") ? <XIcon className="size-4 shrink-0 animate-rise text-muted-foreground" /> : null}
      {/* Keyed by what it says, so each change eases in instead of swapping. */}
      <span key={settled ? part.state : asks ? "asks" : "working"} className="shrink-0 animate-rise whitespace-nowrap">{status}</span>
      {grant && settled && <span className="ml-auto flex shrink-0 animate-rise items-center gap-1 text-muted-foreground text-xs"><span className="max-sm:sr-only">Receipt</span><ChevronRightIcon className={cn("size-3.5 motion-safe:transition-transform", open && "rotate-90")} /></span>}
    </button>
  );

  const passkey = passkeysSupported() ? (okayed.snap?.passkeys.length ? "ready" : "setup") : "unsupported";
  const ask: Ask | undefined = small && shown && card?.draft ? {
    act: card.draft.act,
    question: questionOf(card.draft.act, card.draft.res, buying),
    note: pay ? "Demo card •••• 4242" : danger ? warningOf(card.draft.act, card.draft.res) : spoke ? undefined : req?.request.why,
    danger,
    swipe: pay || danger ? (passkey === "setup" ? "Swipe to set up a passkey" : pay ? "Swipe to pay" : "Swipe to allow") : undefined,
    busy: approving || card.status === "confirming",
    passkey,
    covers: (
      <div className="space-y-2">
        {spoke && req?.request.why && <p>{req.request.why}</p>}
        <ScopeChips res={card.draft.res} uses={card.draft.uses} ttl={card.ttl ?? card.draft.exp - card.draft.nbf} when={card.draft.when} />
      </div>
    ),
    allow: () => void approve(),
    always: (s) => alwaysAllow(card, s.seconds),
    block: (s) => block(card, s.seconds),
    deny: () => void okayed.deny(card.id),
  } : undefined;
  // In the Reply look what you answered stays as a question and your message. What your rules decided is a line.
  const yes = !!grant && grant.grant.assurance.method !== "policy";
  const replied = look === "reply" && small && !ask && (yes || card?.status === "denied");

  return (
    <div className="flex w-full flex-col gap-3">
      <Smooth>
      {ask ? (
        look === "line" ? <LineAsk ask={ask} /> : look === "reply" ? <div className="flex flex-col gap-4"><ReplyQuestion ask={ask} /><ReplyAnswers ask={ask} /></div> : slot && createPortal(<BoxAsk ask={ask} />, slot)
      ) : replied ? (
        <div className="flex flex-col gap-4">
          <ReplyQuestion ask={{ question: questionOf(what!.act, what!.res, buying) }} />
          <ReplyAnswer words={yes ? "Allow" : "Don't allow"}>
            {yes && done ? <MarkButton rule={false} open={open} onClick={() => setOpen(!open)} /> : yes && <span className="text-sm">{status}</span>}
          </ReplyAnswer>
        </div>
      ) : shown && card?.draft ? (
        <ApprovalCard
          className={cn("transition-opacity duration-300", fading && "opacity-0")}
          agent={card.draft.aud}
          act={card.draft.act}
          res={card.draft.res}
          uses={card.draft.uses}
          ttl={card.ttl ?? card.draft.exp - card.draft.nbf}
          when={card.draft.when}
          risk={card.draft.risk}
          why={req?.request.why}
          whySaid={spoke}
          cuts={card.beyond}
          what={name === "buy" ? String(input.item ?? "") : undefined}
          method={name === "buy" ? "Demo card •••• 4242" : undefined}
          state={approving && stateOf(card) === "pending" ? "approving" : stateOf(card)}
          passkey={passkey}
          onApprove={() => approve()}
          onApprovePlain={() => approve(true)}
          onAlwaysAllow={(t) => alwaysAllow(card, t)}
          onBlock={(t) => block(card, t)}
          layout={style.layout}
          flow={style.flow}
          approvedVia={grant ? howOf(grant.grant.assurance.method) : undefined}
          onDeny={() => card && okayed.deny(card.id)}
        />
      ) : proposal ? <RuleProposal cardId={proposal} /> : line}
      </Smooth>
      {editor}

      {open && grant && (
        <ReceiptMore
          className={cn("-mt-2 animate-rise", replied ? "self-end" : "pl-[38px]")}
          at={grant.grant.nbf}
          grantId={grant.grant.id}
          used={grant.used}
          uses={grant.grant.uses}
          status={grant.status}
          rules={rulesOf(grant.grant.assurance.policy, okayed.snap)}
        />
      )}
    </div>
  );
}

function ChatReceipt({ grantId, req, title, act }: { grantId: string; req?: RequestRecord; title: string; act: string }) {
  const okayed = useOkayed();
  const g = okayed.grant(grantId);
  if (!g) return null;
  const via = g.grant.assurance.method === "webauthn" ? "with a passkey" : g.grant.assurance.method === "policy" ? "by your rules" : "by you";
  return (
    <ReceiptCard
      compact
      act={act}
      res={g.grant.res}
      risk={g.grant.risk}
      title={title.replace(/\.$/, "")}
      agent={g.grant.aud}
      how={via}
      at={g.grant.nbf}
      grantId={g.grant.id}
      used={g.used}
      uses={g.grant.uses}
      status={g.status}
      simulated
      sealed={g.grant.assurance.method !== "policy"}
      className={req ? "" : "opacity-90"}
    />
  );
}

/** A rule the assistant suggested: its steps, as in the editor, and one decision. */
function RuleProposal({ cardId }: { cardId: string }) {
  const okayed = useOkayed();
  const card = okayed.card(cardId);
  if (!card || card.kind !== "policy") return card ? <p className="text-muted-foreground text-sm">{card.sentence}</p> : null;
  const now = okayed.snap?.now ?? Date.now() / 1000;
  return (
    <div className="w-full max-w-md animate-rise space-y-3 rounded-[26px] border bg-card p-5 shadow-sheet">
      <div className="flex items-center gap-3">
        <ActionTile act="policy" className="size-11 rounded-[13px]" />
        <span className="font-semibold text-[17px]">A new rule</span>
      </div>
      <div className="space-y-2">
        {(card.rules ?? []).map((r) => (
          <Step key={r.id} icon={<ActionTile act={r.act} size="sm" />} className="shadow-none">
            <Token tone={r.effect}>{r.effect === "ask" ? "Ask me" : r.effect === "allow" ? "Allow" : "Block"}</Token>
            <span className="text-muted-foreground"> · </span>
            {describeRule(r, now).replace(/^(Allow|Ask before|Block) /, "")}
          </Step>
        ))}
      </div>
      {card.status === "open" || card.status === "confirming" ? (
        <SwipeDecide title={card.status === "confirming" ? "Adding…" : "Add rule"} label="Add the rule" busy={card.status === "confirming"} onAllow={() => okayed.approve(card.id)} back={{ word: "Not now", onBack: () => okayed.deny(card.id) }} />
      ) : (
        <Decided ok={card.status === "confirmed"} mark={<Figure mood={card.status === "confirmed" ? "allowed" : "denied"} from="low" className="size-14 shrink-0" />}>
          <span className="text-muted-foreground">{card.status === "confirmed" ? "Added. It's in Rules." : "Not added."}</span>
        </Decided>
      )}
    </div>
  );
}

function ChatReceipts({ messages }: { messages: UIMessage[] }) {
  const okayed = useOkayed();
  const calls = messages.flatMap((m) => m.parts.filter(isToolUIPart)) as ToolPart[];
  const rows = calls
    .map((p) => ({ p, req: okayed.requestByRef(p.toolCallId) }))
    .filter((x) => x.req?.grantId);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-3xl space-y-3 px-4 py-6 md:px-6">
        {rows.length === 0 && <p className="py-16 text-center text-muted-foreground">No receipts yet.</p>}
        {rows.map(({ p, req }) => {
          const meta = TOOLS[getToolName(p)] ?? { act: "*", title: () => getToolName(p) };
          return <ChatReceipt key={p.toolCallId} grantId={req!.grantId!} req={req} act={meta.act} title={meta.title((p.input ?? {}) as Record<string, unknown>)} />;
        })}
      </div>
    </div>
  );
}

/** Everything that happened, as data: each message part, each tool's input and output, and okayed's request. */
function Transcript({ messages }: { messages: UIMessage[] }) {
  const okayed = useOkayed();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <ol className="mx-auto max-w-3xl space-y-4 px-4 py-6 font-mono text-xs md:px-6">
        {messages.length === 0 && <li className="py-16 text-center font-sans text-muted-foreground text-sm">Nothing yet.</li>}
        {messages.flatMap((m) =>
          m.parts.map((part, i) => {
            if (part.type === "text" && part.text.trim()) {
              return (
                <li key={`${m.id}-${i}`} className="grid grid-cols-[84px_1fr] gap-3">
                  <span className="text-muted-foreground">{m.role}</span>
                  <span className="whitespace-pre-wrap font-sans text-sm">{part.text}</span>
                </li>
              );
            }
            if (isToolUIPart(part)) {
              const req = okayed.requestByRef(part.toolCallId);
              const g = okayed.grant(req?.grantId);
              return (
                <li key={`${m.id}-${i}`} className="grid grid-cols-[84px_1fr] gap-3">
                  <span className="text-muted-foreground">tool</span>
                  <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-muted/60 p-3">
                    {JSON.stringify(
                      {
                        tool: getToolName(part),
                        call: part.toolCallId,
                        state: part.state,
                        input: part.input,
                        ...("approval" in part && part.approval ? { approval: part.approval } : {}),
                        ...(part.state === "output-available" ? { output: part.output } : {}),
                        ...(req ? { okayed: { request: req.request.id, status: req.status, act: req.request.act, res: req.request.res } } : {}),
                        ...(g ? { grant: { id: g.grant.id, assurance: g.grant.assurance.method, uses: `${g.used}/${g.grant.uses}`, event: g.event.id } } : {}),
                      },
                      null,
                      2,
                    )}
                  </pre>
                </li>
              );
            }
            return null;
          }),
        )}
      </ol>
    </div>
  );
}
