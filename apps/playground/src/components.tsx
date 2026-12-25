import { ALWAYS_SPANS, ApprovalCard, BLOCK_SPANS, Figure, HOLD_DURATIONS, HoldSlide, Info, SlideToConfirm, SwipeDecide, type ApprovalFlow, type ApprovalLayout, type ApprovalState, type Mood } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Switch } from "@okayed/design/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import type { Risk } from "@okayed/engine";
import { BanIcon, CopyIcon, RepeatIcon, UserRoundKeyIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PR } from "./data";

const REGISTRY = `${(import.meta.env.VITE_WEB_URL as string | undefined) ?? (import.meta.env.DEV ? "http://localhost:8787" : location.origin)}/r`;
const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success("Copied."), () => toast.error("Couldn't copy."));
type Passkey = "ready" | "setup" | "unsupported";

const lasting = (s: number | null | undefined) =>
  s === undefined ? "open the editor" : s === null ? "until removed" : (HOLD_DURATIONS.find((d) => d.seconds === s)?.label ?? ALWAYS_SPANS.find((d) => d.seconds === s)?.words.toLowerCase() ?? `${s} s`);

/** What the showcase card asks for. */
const ASKS = {
  deploy: { act: "site.deploy", res: ["site:example.com/production"], ttl: 1800, when: [], why: "I want to ship the latest build to production." },
  merge: { act: "github.pr.merge", res: [PR], ttl: 900, when: [{ c: "checks.pass" }], why: "Checks are green on #182, so it's ready to merge." },
  pay: { act: "spend.money", res: ["money:card-1/USD/12"], ttl: 900, when: [], why: "I want to buy example.org for you." },
} as const;
const MOODS: Mood[] = ["loading", "low", "medium", "high", "critical", "allowed", "always", "denied", "expired"];
type Ask = keyof typeof ASKS;

/** The registry's showcase: every way to lay out and make the decision, with what each one calls. */
export function ComponentsView() {
  const [layout, setLayout] = useState<ApprovalLayout>("stack");
  const [flow, setFlow] = useState<ApprovalFlow>("swipe");
  const [ask, setAsk] = useState<Ask>("deploy");
  const [risk, setRisk] = useState<Risk>("high");
  const [mood, setMood] = useState<Mood>("low");
  const [block, setBlock] = useState(false);
  const [passkey, setPasskey] = useState<Passkey>("ready");
  const [state, setState] = useState<ApprovalState>("pending");
  const [log, setLog] = useState<{ n: number; text: string }[]>([]);
  const say = (text: string) => setLog((l) => [{ n: (l[0]?.n ?? 0) + 1, text }, ...l].slice(0, 8));

  const buttons = flow !== "swipe";
  const example = flow === "swipe" ? (ask === "pay" ? "approval-card-pay" : "approval-card-swipe") : flow === "hold" ? "approval-card-hold" : layout === "row" ? "approval-card-row" : "approval-card";
  const props = [flow !== "swipe" && `flow="${flow}"`, buttons && layout !== "stack" && `layout="${layout}"`, block && "onBlock={…}"].filter(Boolean).join(" ");
  const command = `npx shadcn add ${REGISTRY}/${example}.json`;

  return (
    <main className="animate-view overflow-x-clip mx-auto max-w-6xl space-y-8 px-5 py-6 md:px-8 md:py-8">
      <section className="space-y-1">
        <h1 className="okayed-display text-3xl md:text-[40px]">Components</h1>
        <p className="text-muted-foreground">They install into any shadcn app.</p>
      </section>

      <section className="grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        <div className="space-y-5">
          <Control label="Request">
            <ToggleGroup type="single" variant="outline" size="sm" value={ask} onValueChange={(v) => v && (setAsk(v as Ask), setState("pending"))}>
              <ToggleGroupItem value="deploy">Deploy</ToggleGroupItem>
              <ToggleGroupItem value="merge">Merge</ToggleGroupItem>
              <ToggleGroupItem value="pay">Payment</ToggleGroupItem>
            </ToggleGroup>
          </Control>
          {ask !== "pay" && (
            <Control label="Risk">
              <ToggleGroup type="single" variant="outline" size="sm" value={risk} onValueChange={(v) => v && (setRisk(v as Risk), setState("pending"))}>
                <ToggleGroupItem value="low">Low</ToggleGroupItem>
                <ToggleGroupItem value="medium">Medium</ToggleGroupItem>
                <ToggleGroupItem value="high">High</ToggleGroupItem>
                <ToggleGroupItem value="critical">Critical</ToggleGroupItem>
              </ToggleGroup>
            </Control>
          )}
          <Control label="Flow">
            <ToggleGroup type="single" variant="outline" size="sm" value={flow} onValueChange={(v) => v && (setFlow(v as ApprovalFlow), setState("pending"))}>
              <ToggleGroupItem value="swipe">Swipe</ToggleGroupItem>
              <ToggleGroupItem value="tap">Tap</ToggleGroupItem>
              <ToggleGroupItem value="hold">Hold</ToggleGroupItem>
            </ToggleGroup>
          </Control>
          {buttons && (
            <Control label="Layout">
              <ToggleGroup type="single" variant="outline" size="sm" value={layout} onValueChange={(v) => v && (setLayout(v as ApprovalLayout), setState("pending"))}>
                <ToggleGroupItem value="stack">Stack</ToggleGroupItem>
                <ToggleGroupItem value="row">Row</ToggleGroupItem>
              </ToggleGroup>
            </Control>
          )}
          <Control label="Block">
            <Switch checked={block} onCheckedChange={setBlock} aria-label="Offer blocking" />
          </Control>
          <Control label="Passkey">
            <ToggleGroup type="single" variant="outline" size="sm" value={passkey} onValueChange={(v) => v && setPasskey(v as Passkey)}>
              <ToggleGroupItem value="ready">Ready</ToggleGroupItem>
              <ToggleGroupItem value="setup">Not set up</ToggleGroupItem>
              <ToggleGroupItem value="unsupported">None</ToggleGroupItem>
            </ToggleGroup>
          </Control>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-sm">Install</span>
              <Button size="xs" variant="ghost" onClick={() => copy(command)}>
                <CopyIcon />Copy
              </Button>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-muted/60 p-3 font-mono text-xs leading-relaxed" data-testid="install">{command}</pre>
            <pre className="overflow-x-auto rounded-xl bg-muted/60 p-3 font-mono text-xs">{`<ApprovalCard ${props ? `${props} ` : ""}… />`}</pre>
          </div>
        </div>

        <div className="space-y-3">
          <div className={buttons ? "pt-28" : "max-sm:pt-24"}>
            <ApprovalCard
              aura
              layout={layout}
              flow={flow}
              agent="agent:assistant"
              act={ASKS[ask].act}
              res={[...ASKS[ask].res]}
              uses={1}
              ttl={ASKS[ask].ttl}
              when={[...ASKS[ask].when]}
              risk={risk}
              why={ASKS[ask].why}
              what={ask === "pay" ? "example.org, for a year" : undefined}
              method={ask === "pay" ? "Visa •••• 4242" : undefined}
              state={state}
              passkey={passkey}
              onApprove={() => (say("onApprove()"), setState("approved"))}
              onApprovePlain={() => say("onApprovePlain()")}
              onDeny={() => (say("onDeny()"), setState("denied"))}
              onAlwaysAllow={(s) => say(`onAlwaysAllow(${s === undefined ? "" : String(s)}) · ${lasting(s)}`)}
              {...(block ? { onBlock: (s?: number | null) => say(`onBlock(${s === undefined ? "" : String(s)}) · ${lasting(s)}`) } : {})}
            />
          </div>
          {state !== "pending" && <Button size="sm" variant="secondary" onClick={() => setState("pending")}>Ask again</Button>}
          {log.length > 0 && <Log entries={log} />}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center gap-1.5">
          <h2 className="font-semibold text-lg">The pieces</h2>
          <Info>Build your own decision area from these and pass it to the card as actions.</Info>
        </div>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <Piece name="swipe-decide" title="SwipeDecide">
            <SwipeDecide
              onAllow={() => say("SwipeDecide: onAllow()")}
              back={{ word: "Deny", onBack: () => say("SwipeDecide: onBack()"), spans: BLOCK_SPANS, onSpan: (s) => say(`SwipeDecide: onSpan(${s.id})`) }}
              always={{ spans: ALWAYS_SPANS, onAlways: (s) => say(`SwipeDecide: onAlways(${s.id})`) }}
            />
          </Piece>
          <Piece name="swipe-decide" title="SwipeDecide, one row">
            <SwipeDecide title="Swipe to connect" onAllow={() => say("SwipeDecide (row): onAllow()")} back={{ word: "Not now", onBack: () => say("SwipeDecide (row): onBack()") }} />
          </Piece>
          <Piece name="figure" title="Figure">
            <Figure mood={mood} className="mx-auto size-56" />
            <ToggleGroup type="multiple" spacing={1} variant="outline" size="sm" value={[mood]} onValueChange={(v) => setMood((v.find((m) => m !== mood) as Mood | undefined) ?? mood)} className="flex-wrap justify-center" aria-label="Mood">
              {MOODS.map((m) => <ToggleGroupItem key={m} value={m}>{m[0]!.toUpperCase() + m.slice(1)}</ToggleGroupItem>)}
            </ToggleGroup>
          </Piece>
          <Piece name="slide-to-confirm" title="SlideToConfirm">
            <SlideToConfirm icon={<UserRoundKeyIcon />} onConfirm={() => say("SlideToConfirm: onConfirm()")} />
            <SlideToConfirm label="Slide to stop everything" tone="deny" onConfirm={() => say("SlideToConfirm (deny): onConfirm()")} />
          </Piece>
          <Piece name="hold-slide" title="HoldSlide">
            <div className="grid grid-cols-2 gap-2 pt-28">
              <HoldSlide label="Always allow…" verb="allow" icon={<RepeatIcon />} onTap={() => say("HoldSlide: onTap()")} onConfirm={(s) => say(`HoldSlide: onConfirm(${s.label})`)} />
              <HoldSlide label="Block…" verb="block" tone="deny" icon={<BanIcon />} onTap={() => say("HoldSlide (block): onTap()")} onConfirm={(s) => say(`HoldSlide (block): onConfirm(${s.label})`)} />
            </div>
          </Piece>
        </div>
      </section>
    </main>
  );
}

function Control({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="font-medium text-sm">{label}</div>
      {children}
    </div>
  );
}

function Piece({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-3 rounded-2xl border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono font-semibold text-sm">{title}</span>
        <Button size="icon-xs" variant="ghost" aria-label={`Copy the command that installs ${title}`} onClick={() => copy(`npx shadcn add ${REGISTRY}/${name}.json`)}><CopyIcon /></Button>
      </div>
      {children}
    </div>
  );
}

function Log({ entries }: { entries: { n: number; text: string }[] }) {
  return (
    <div className="rounded-2xl border bg-card p-3">
      <div className="mb-1 font-medium text-muted-foreground text-xs uppercase tracking-wide">Calls</div>
      <ol className="space-y-0.5 font-mono text-xs" data-testid="calls">
        {entries.map((e) => (
          <li key={e.n}>{e.text}</li>
        ))}
      </ol>
    </div>
  );
}
