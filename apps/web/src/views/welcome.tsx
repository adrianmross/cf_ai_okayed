import { ApprovalCard, Rosette, type ApprovalState } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@okayed/design/ui/collapsible";
import { Spinner } from "@okayed/design/ui/spinner";
import { useEffect, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { Logo } from "../components/logo";
import { DEFAULT_API, accessSession, createUser, type Session } from "../lib/session";


/** The old name on purpose: GitHub redirects it once the repository is renamed, and it works before then. */
const REPO = "https://github.com/adrianmross/cf_ai_okayed";

const TURNSTILE = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

declare global {
  interface Window {
    turnstile?: { render: (el: HTMLElement, o: { sitekey: string; callback: (t: string) => void; "expired-callback"?: () => void }) => string };
  }
}

/** Turnstile on the start button, when the deployment has a site key: a quiet check that a person is starting. */
function useTurnstile(el: RefObject<HTMLDivElement | null>): string | undefined {
  const [token, setToken] = useState<string>();
  useEffect(() => {
    if (!TURNSTILE || !el.current) return;
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => el.current && window.turnstile?.render(el.current, { sitekey: TURNSTILE, callback: setToken, "expired-callback": () => setToken(undefined) });
    document.head.append(s);
    return () => s.remove();
  }, [el]);
  return token;
}

/** First visit: what okayed is, a card to try, and one button. Behind Cloudflare Access, nothing to do at all. */
export function Welcome({ onSession, note }: { onSession: (s: Session) => void; note?: string }) {
  const [busy, setBusy] = useState(false);
  const [api, setApi] = useState(DEFAULT_API);
  const [user, setUser] = useState("");
  const [token, setToken] = useState("");
  const challenge = useRef<HTMLDivElement>(null);
  const human = useTurnstile(challenge);
  const done = useRef(onSession);
  done.current = onSession;
  useEffect(() => {
    void accessSession(DEFAULT_API).then((s) => s && done.current(s));
  }, []);
  const start = async () => {
    setBusy(true);
    try {
      onSession(await createUser(api.replace(/\/$/, ""), human));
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
          <a href="playground/">Playground</a>
          <a href={`${REPO}#documentation`} className="hidden sm:block">Docs</a>
          <a href={REPO}>GitHub</a>
        </nav>
      </header>

      <main className="flex-1">
        <section className="mx-auto grid w-full max-w-6xl items-center gap-x-14 gap-y-20 px-5 pt-10 pb-20 sm:gap-y-36 md:px-8 lg:min-h-[640px] lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:pt-24 lg:pb-12">
          <div>
            {note && <p className="mb-8 max-w-md rounded-xl border bg-card px-4 py-3 text-sm">{note}</p>}
            <h1 className="okayed-display text-[52px] leading-[1.02] sm:text-7xl md:text-[84px]">Your okay,<br />made exact.</h1>
            <p className="mt-6 max-w-[46ch] text-lg text-muted-foreground leading-relaxed">
              Your AI agent asks before it merges, deploys or buys. You say yes to one exact thing, and okayed signs a permission that covers that and nothing else.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Button size="lg" onClick={start} disabled={busy || (!!TURNSTILE && !human)}>
                {busy && <Spinner />}Start the demo
              </Button>
              {!note && <Button size="lg" variant="outline" asChild><a href="playground/">Open the playground</a></Button>}
            </div>
            {TURNSTILE && <div ref={challenge} className="mt-5" />}
            <Collapsible className="mt-6 max-w-md text-sm">
              <CollapsibleTrigger className="rounded-md text-muted-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">Use an existing account or another server</CollapsibleTrigger>
              <CollapsibleContent className="mt-3 space-y-2">
                <Input value={api} onChange={(e) => setApi(e.target.value)} aria-label="Server" />
                <Input value={user} onChange={(e) => setUser(e.target.value)} placeholder="User id" aria-label="User id" />
                <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Owner token (own_…)" aria-label="Owner token" />
                <Button variant="secondary" disabled={!user || !token} onClick={() => onSession({ api: api.replace(/\/$/, ""), userId: user.trim(), ownerToken: token.trim() })}>Use this account</Button>
              </CollapsibleContent>
            </Collapsible>
          </div>
          <TryCard />
        </section>

        {!note && (
          <>
            <Exactly />
            <How />
          </>
        )}
      </main>

      <footer className="border-t">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-5 py-8 text-muted-foreground text-sm md:px-8 [&_a:hover]:text-foreground">
          <span>Open source under the MIT license.</span>
          <a href={REPO} className="ml-auto">GitHub</a>
          <a href={`${REPO}/blob/main/docs/design.md`}>Design notes</a>
          <a href={`${REPO}/blob/main/docs/grant-format.md`}>Grant format</a>
        </div>
      </footer>
    </div>
  );
}

/** A real approval card to try before starting. It stays on this page: nothing is signed or sent. */
function TryCard() {
  const [state, setState] = useState<ApprovalState>("pending");
  const [says, setSays] = useState("Try it. Nothing here is sent anywhere.");
  const decide = (next: ApprovalState, text: string) => {
    setState(next);
    setSays(text);
  };
  return (
    <div className="mx-auto w-full max-w-[27rem]">
      <div className="relative isolate">
        <Rosette className="-translate-x-1/2 -translate-y-1/2 -z-10 absolute top-1/2 left-1/2 w-[30rem] max-w-none sm:w-[39rem] opacity-50 dark:opacity-40" />
        <ApprovalCard
          agent="agent:assistant"
          act="site.deploy"
          res={["site:example.com/production"]}
          uses={1}
          ttl={1800}
          when={[]}
          risk="high"
          why="I want to ship the latest build to production."
          state={state}
          passkey="unsupported"
          approvedVia="only on this page"
          onApprove={() => decide("approved", "In the demo, that signs a permission for this one deploy, good for 30 minutes.")}
          onDeny={() => decide("denied", "In the demo, the assistant is told no and carries on without it.")}
          onAlwaysAllow={(s) => s !== undefined && decide("approved", "In the demo, that also adds a rule, so deploys like this stop asking.")}
        />
      </div>
      <p className="mx-auto mt-14 min-h-[2lh] max-w-sm text-center text-muted-foreground text-sm sm:mt-36" aria-live="polite">
        {says}{" "}
        {state !== "pending" && <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => decide("pending", "Try it. Nothing here is sent anywhere.")}>Ask again</button>}
      </p>
    </div>
  );
}

const TERMS: [string, string][] = [
  ["Who", "Assistant"],
  ["May", "Merge PR #182 in adrianmross/okayed"],
  ["At", "Commit 3f9a1c2"],
  ["Times", "Once"],
  ["Until", "15 minutes from now"],
];

/** The whole idea in one figure: a loose sentence, and the exact permission it becomes. */
function Exactly() {
  return (
    <section className="border-t bg-sidebar">
      <div className="mx-auto grid w-full max-w-6xl gap-x-14 gap-y-10 px-5 py-20 md:px-8 md:py-28 lg:grid-cols-2">
        <div>
          <p className="text-muted-foreground">You say</p>
          <p className="okayed-display mt-4 text-[40px] leading-[1.1] md:text-[56px]">“I approve merging #182.”</p>
          <p className="mt-6 max-w-[44ch] text-muted-foreground leading-relaxed">
            No tool can check a sentence like that. So a model drafts what you meant, tested code cuts the draft down to what you said, and you confirm the result.
          </p>
        </div>
        <div>
          <p className="text-muted-foreground">okayed grants</p>
          <dl className="mt-4 border-foreground border-t">
            {TERMS.map(([term, value]) => (
              <div key={term} className="grid grid-cols-[5rem_1fr] items-baseline gap-4 border-b py-3.5">
                <dt className="text-muted-foreground text-sm">{term}</dt>
                <dd className="font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-muted-foreground text-sm leading-relaxed">Not another pull request, a newer commit, a second use, or a different agent.</p>
        </div>
      </div>
    </section>
  );
}

const FACTS: [string, string][] = [
  ["Approve with a passkey", "Face ID, Touch ID or a security key signs that exact request, and the proof travels with the permission."],
  ["Set rules for the rest", "Allow, ask or block by agent, action and target, with limits and an end date. okayed asks you only when no rule fits."],
  ["Take anything back", "Every permission expires on its own. Take one back at any time, or stop them all at once."],
  ["Checked before it’s used", "A tool verifies the signature and spends the permission in one step, so once means once."],
  ["Your credentials stay yours", "Agents never hold them. okayed’s connectors use the real token only under a live permission."],
  ["Works with your agent", "Connect any MCP client by URL, or call the HTTP API or the small TypeScript client."],
];

function How() {
  return (
    <section className="mx-auto w-full max-w-6xl px-5 py-20 md:px-8 md:py-28">
      <h2 className="okayed-display max-w-[18ch] text-[40px] leading-[1.08] md:text-[56px]">A model drafts. Tested code decides.</h2>
      <dl className="mt-14 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
        {FACTS.map(([term, text]) => (
          <div key={term} className="border-t pt-4">
            <dt className="font-medium">{term}</dt>
            <dd className="mt-1.5 text-[15px] text-muted-foreground leading-relaxed">{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
