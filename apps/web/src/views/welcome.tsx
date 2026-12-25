import { ActionTile, ApprovalCard, RuleTile, Step, StepJoin, Token, type ApprovalState, type ApprovalWords } from "@okayed/design/okayed";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@okayed/design/ui/collapsible";
import { Spinner } from "@okayed/design/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import type { Risk } from "@okayed/engine";
import { BadgeCheckIcon, GitBranchIcon, KeyRoundIcon, PlugIcon, ScanFaceIcon, SlidersHorizontalIcon, Undo2Icon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";
import { Logo } from "../components/logo";
import { DEFAULT_API, TURNSTILE, accessSession, createUser, type Session } from "../lib/session";

/** The old name on purpose: GitHub redirects it once the repository is renamed, and it works before then. */
const REPO = "https://github.com/adrianmross/cf_ai_okayed";

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, o: { sitekey: string; callback: (t: string) => void; "expired-callback"?: () => void }) => string };
  }
}

/** Turnstile on the start button, when the deployment has a site key: a quiet check that a person is starting. */
function useTurnstile(el: RefObject<HTMLDivElement | null>): string | undefined {
  const [token, setToken] = useState<string>();
  useEffect(() => {
    const sitekey = TURNSTILE;
    if (!sitekey || !el.current) return;
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => el.current && window.turnstile?.render(el.current, { sitekey, callback: setToken, "expired-callback": () => setToken(undefined) });
    document.head.append(s);
    return () => s.remove();
  }, [el]);
  return token;
}

interface WelcomeProps {
  /** Whether this browser has an account already: the demo then opens as it was. */
  signedIn: boolean;
  onSession: (s: Session) => void;
  onOpen: () => void;
  note?: string;
}

/** The home page, whoever is looking: what okayed is, a card to try, and one button to the demo. */
export function Welcome({ signedIn, onSession, onOpen, note }: WelcomeProps) {
  const [busy, setBusy] = useState(false);
  const [api, setApi] = useState(DEFAULT_API);
  const [user, setUser] = useState("");
  const [token, setToken] = useState("");
  const challenge = useRef<HTMLDivElement>(null);
  const human = useTurnstile(challenge);
  const done = useRef(onSession);
  done.current = onSession;
  // Behind Cloudflare Access the person is known already, so there's no account to start.
  useEffect(() => {
    if (!signedIn) void accessSession(DEFAULT_API).then((s) => s && done.current(s));
  }, [signedIn]);
  const start = async () => {
    if (signedIn) return onOpen();
    setBusy(true);
    try {
      onSession(await createUser(api.replace(/\/$/, ""), human));
      onOpen();
    } catch (e) {
      toast.error(`Couldn't reach ${api}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-svh flex-col overflow-x-clip">
      <header className="mx-auto flex w-full max-w-6xl items-center gap-6 px-5 py-5 md:px-8">
        <span className="flex items-center gap-2 font-semibold text-lg tracking-tight"><Logo className="size-7" />okayed</span>
        <nav className="ml-auto flex items-center gap-5 text-muted-foreground text-sm [&_a:hover]:text-foreground" aria-label="okayed">
          <a href="/playground/">Playground</a>
          <a href={`${REPO}#documentation`} className="hidden sm:block">Docs</a>
          <a href={REPO}>GitHub</a>
        </nav>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid w-full max-w-6xl items-center gap-x-14 gap-y-24 px-5 pt-8 pb-20 md:px-8 lg:min-h-[720px] lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:pt-10">
          <div className="okayed-stagger">
            {note && <p className="mb-8 max-w-md rounded-2xl border bg-card px-4 py-3 text-sm shadow-sheet">{note}</p>}
            <h1 className="okayed-display text-[54px] leading-[1] sm:text-7xl md:text-[84px]">Your okay,<br />made exact.</h1>
            <p className="mt-6 font-semibold text-xl tracking-tight md:text-2xl">A new permission system for AI agents.</p>
            <p className="mt-3 max-w-[44ch] text-lg text-muted-foreground leading-relaxed">
              Your agent asks before it pushes, deploys or buys. Your okay becomes a signed permission for that one action, and nothing else.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Button size="lg" onClick={start} disabled={busy || (!signedIn && !!TURNSTILE && !human)}>
                {busy && <Spinner />}{signedIn ? "Open the demo" : "Start the demo"}
              </Button>
              {!note && <Button size="lg" variant="outline" asChild><a href="/playground/">Open the playground</a></Button>}
            </div>
            {!signedIn && TURNSTILE && <div ref={challenge} className="mt-5" />}
            {!signedIn && <Collapsible className="mt-6 max-w-md text-sm">
              <CollapsibleTrigger className="rounded-md text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">Use an existing account or another server</CollapsibleTrigger>
              <CollapsibleContent className="mt-3 space-y-2">
                <Input value={api} onChange={(e) => setApi(e.target.value)} aria-label="Server" />
                <Input value={user} onChange={(e) => setUser(e.target.value)} placeholder="User id" aria-label="User id" />
                <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Owner token (own_…)" aria-label="Owner token" />
                <Button variant="secondary" disabled={!user || !token} onClick={() => { onSession({ api: api.replace(/\/$/, ""), userId: user.trim(), ownerToken: token.trim() }); onOpen(); }}>Use this account</Button>
              </CollapsibleContent>
            </Collapsible>}
          </div>
          <TryCard />
        </section>

        {!note && (
          <>
            <Ask />
            <Exactly />
            <Rules />
          </>
        )}
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-8 text-muted-foreground text-sm md:px-8 [&_a:hover]:text-foreground">
          <span>Open source under the MIT license.</span>
          <a href={REPO} className="ml-auto">GitHub</a>
          <a href="/design">Approvals in chat</a>
          <a href={`${REPO}/blob/main/docs/design.md`}>Design notes</a>
          <a href={`${REPO}/blob/main/docs/grant-format.md`}>Grant format</a>
        </div>
      </footer>
    </div>
  );
}

type Try = { risk: Risk; word: string; act: string; res: string[]; why: string; after: string; service?: string; icon?: ReactNode; words?: ApprovalWords };

const TRIES: Try[] = [
  { risk: "low", word: "Low", act: "github.read", res: ["github:adrianmross/okayed"], why: "I want to read the code before I answer.", after: "In the demo, that signs a permission to read this one repository, once." },
  { risk: "medium", word: "Medium", act: "github.push", res: ["github:adrianmross/okayed/tree/feature/search"], why: "The fix is ready. I want to push it to my branch.", after: "Allowed: one push to this branch, and not to main.", service: "GitHub", icon: <GitBranchIcon />, words: { verb: "push to", target: "feature/search", in: "adrianmross/okayed" } },
  { risk: "high", word: "High", act: "site.deploy", res: ["site:example.com/production"], why: "I want to ship the latest build.", after: "In the demo, that signs a permission for this one deploy, good for 30 minutes." },
];

/** A real approval card to try before starting, at each risk. It stays on this page: nothing is signed or sent. */
function TryCard() {
  // A different one from visit to visit.
  const [at, setAt] = useState<Try>(() => TRIES[Math.floor(Math.random() * TRIES.length)]!);
  const [state, setState] = useState<ApprovalState>("pending");
  const [always, setAlways] = useState(false);
  // Without a mouse to hover with, a tap on the card shows the risks, and one anywhere else puts them away.
  const card = useRef<HTMLDivElement>(null);
  const [tapped, setTapped] = useState(false);
  useEffect(() => {
    const on = (e: PointerEvent) => e.pointerType !== "mouse" && setTapped(!!card.current?.contains(e.target as Node));
    addEventListener("pointerdown", on);
    return () => removeEventListener("pointerdown", on);
  }, []);
  const answer = (next: ApprovalState, rule = false) => {
    setAlways(rule);
    setState(next);
  };
  const says =
    state === "pending" ? "Try it. Nothing here is sent anywhere."
    : state === "denied" ? "In the demo, the assistant is told no and carries on without it."
    : always ? "In the demo, that also adds a rule, so requests like this stop asking."
    : at.after;
  return (
    <div className="mx-auto w-full max-w-[27rem]">
      {/* Room for the tallest of the three, so what's under it stays put. */}
      <div className="min-h-[22.5rem]">
      <div ref={card} className="group/try relative">
        <div
          className={cn(
            "-translate-x-1/2 absolute bottom-full left-1/2 z-10 origin-bottom pb-3.5 transition-[opacity,scale] duration-300 ease-spring motion-reduce:transition-none",
            "group-hover/try:pointer-events-auto group-hover/try:scale-100 group-hover/try:opacity-100 group-has-[:focus-visible]/try:pointer-events-auto group-has-[:focus-visible]/try:scale-100 group-has-[:focus-visible]/try:opacity-100",
            !tapped && "pointer-events-none scale-60 opacity-0",
          )}
        >
          <div className="relative flex items-center gap-2 rounded-full border bg-popover py-1.5 pr-1.5 pl-4 shadow-sheet">
            <span aria-hidden="true" className="-translate-x-1/2 -bottom-[7px] absolute left-1/2 size-3 rotate-45 rounded-br-[3px] border-r border-b bg-popover" />
            <span className="font-medium text-muted-foreground text-sm" id="try-risk">Risk</span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={at.risk}
              aria-labelledby="try-risk"
              onValueChange={(v) => {
                const next = TRIES.find((t) => t.risk === v);
                if (!next) return;
                setAt(next);
                answer("pending");
              }}
            >
              {TRIES.map((t) => <ToggleGroupItem key={t.risk} value={t.risk} className="px-3.5">{t.word}</ToggleGroupItem>)}
            </ToggleGroup>
          </div>
        </div>
        <ApprovalCard
          agent="agent:assistant"
          act={at.act}
          res={at.res}
          uses={1}
          ttl={1800}
          when={[]}
          risk={at.risk}
          service={at.service}
          serviceIcon={at.icon && <ActionTile tone="merge" icon={at.icon} className="size-11 rounded-[13px]" />}
          aura
          words={at.words}
          why={at.why}
          state={state}
          passkey="unsupported"
          approvedVia="only on this page"
          onApprove={() => answer("approved")}
          onDeny={() => answer("denied")}
          onAlwaysAllow={(s) => s !== undefined && answer("approved", true)}
        />
      </div>
      </div>
      <div className="mt-2.5 flex min-h-[4.5rem] items-start justify-center text-center text-muted-foreground text-sm">
        <p className="max-w-sm bg-[radial-gradient(closest-side,var(--background)_55%,transparent)] px-8 py-3" aria-live="polite">
        {says}{" "}
        {state !== "pending" && <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => answer("pending")}>Ask again</button>}
        </p>
      </div>
    </div>
  );
}

const FACTS: { icon: ReactNode; tone: "read" | "comment" | "merge" | "deploy" | "spend" | "policy"; term: string; text: string }[] = [
  { icon: <ScanFaceIcon />, tone: "policy", term: "Approve with Face ID", text: "Face ID, Touch ID or a security key signs that exact request, and the proof travels with the permission." },
  { icon: <SlidersHorizontalIcon />, tone: "merge", term: "Set rules for the rest", text: "Allow, ask or block by agent, action and target. okayed asks you only when no rule fits." },
  { icon: <Undo2Icon />, tone: "spend", term: "Take anything back", text: "Every permission runs out on its own. Take one back any time, or stop them all at once." },
  { icon: <BadgeCheckIcon />, tone: "deploy", term: "Once means once", text: "A tool checks the signature and spends the permission in one step, so it can’t be used twice." },
  { icon: <KeyRoundIcon />, tone: "read", term: "Your keys stay yours", text: "Agents never hold them. okayed’s connectors use the real key only under a live permission." },
  { icon: <PlugIcon />, tone: "comment", term: "Works with your agent", text: "Connect any MCP client by URL, or call the HTTP API or the small TypeScript client." },
];

function Heading({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cn("okayed-display text-[38px] leading-[1.06] md:text-[56px]", className)}>{children}</h2>;
}

function Ask() {
  return (
    <section className="mx-auto w-full max-w-6xl px-5 py-20 md:px-8 md:py-28">
      <Heading className="okayed-reveal max-w-[22ch]">Apps ask before they use your camera. <span className="text-muted-foreground">Your AI should ask before it acts.</span></Heading>
      <dl className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FACTS.map((f) => (
          <div key={f.term} className="okayed-reveal rounded-[22px] border bg-card p-5">
            <ActionTile tone={f.tone} icon={f.icon} />
            <dt className="mt-5 font-semibold text-[17px] tracking-tight">{f.term}</dt>
            <dd className="mt-1.5 text-[15px] text-muted-foreground leading-relaxed">{f.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The whole idea in one figure: a loose sentence, and the exact permission it becomes. */
function Exactly() {
  const icon = (act: string) => <ActionTile act={act} size="sm" />;
  return (
    <section className="mx-auto grid w-full max-w-6xl items-center gap-x-14 gap-y-12 px-5 py-20 md:px-8 md:py-28 lg:grid-cols-2">
      <div className="okayed-reveal">
        <Heading>You say it loosely. The permission is exact.</Heading>
        <p className="mt-6 max-w-[46ch] text-lg text-muted-foreground leading-relaxed">
          “I approve merging #182” leaves a lot open. A model drafts what you meant, plain, tested code cuts the draft down to what you said, and you confirm the result.
        </p>
        <p className="mt-4 max-w-[46ch] text-lg text-muted-foreground leading-relaxed">
          It isn’t good for another pull request, a newer commit, a second use or a different agent.
        </p>
      </div>
      <div className="okayed-reveal mx-auto w-full max-w-md">
        <p className="ml-auto w-fit rounded-3xl rounded-br-lg bg-primary px-4 py-2.5 text-primary-foreground">I approve merging #182</p>
        <div className="mt-6">
          <Step icon={icon("github.pr.merge")}>Allow <Token tone="ask">Assistant</Token> to merge <Token tone="merge">PR #182</Token> in <Token>adrianmross/okayed</Token></Step>
          <StepJoin />
          <Step icon={icon("github.read")}>Only at commit <Token tone="read">3f9a1c2</Token></Step>
          <StepJoin />
          <Step icon={icon("policy")}>Use it <Token tone="policy">once</Token>, within <Token tone="policy">15 minutes</Token></Step>
        </div>
      </div>
    </section>
  );
}

const RULES: { act: string; title: string; subtitle: string; effect: "allow" | "ask" | "deny" }[] = [
  { act: "github.read", title: "Read any repository", subtitle: "Assistant · until you remove it", effect: "allow" },
  { act: "github.pr.comment", title: "Comment on pull requests", subtitle: "Up to 20 a day", effect: "allow" },
  { act: "github.pr.merge", title: "Merge when checks pass", subtitle: "adrianmross/okayed", effect: "ask" },
  { act: "site.deploy", title: "Deploy to staging", subtitle: "example.com · for 30 days", effect: "allow" },
  { act: "spend.money", title: "Spend up to $25", subtitle: "Asks you every time", effect: "ask" },
  { act: "site.deploy", title: "Deploy on weekends", subtitle: "Every agent", effect: "deny" },
];

function Rules() {
  return (
    <section className="mx-auto w-full max-w-6xl px-5 pt-20 pb-28 md:px-8 md:pt-28 md:pb-36">
      <div className="okayed-reveal text-center">
        <Heading className="mx-auto max-w-[20ch]">Build a rule like you’d build a Shortcut.</Heading>
        <p className="mx-auto mt-5 max-w-[48ch] text-lg text-muted-foreground leading-relaxed">Say it in your own words or tap it together. What a rule covers goes through without a question, and everything else still asks.</p>
      </div>
      {/* Pictures of rules, not buttons: the real ones are in the demo. */}
      <div inert className="mt-12 grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
        {RULES.map((r) => <div key={r.title} className="okayed-reveal"><RuleTile {...r} /></div>)}
      </div>
    </section>
  );
}
