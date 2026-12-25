import { ActionTile, ApprovalCard, Choice, Info, More, MoreList, agentName } from "@okayed/design/okayed";
import { cn } from "@okayed/design/lib/utils";
import { Button } from "@okayed/design/ui/button";
import { Kbd } from "@okayed/design/ui/kbd";
import { Textarea } from "@okayed/design/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { highlight, labelRes, narrowGrant, personalLayer, type Beyond, type NarrowResult, type Request, type Span } from "@okayed/engine";
import { CheckIcon, PlusIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { DRAFTS, NOW, PR, REQUESTS, SAYINGS, TARGETS } from "./data";

const AGENTS = ["agent:assistant", "agent:ci-bot"];
const VERB: Record<string, string> = { "github.read": "read", "github.pr.comment": "comment on", "github.pr.merge": "merge", "site.deploy": "deploy", "spend.money": "spend" };
/** What each action can be asked about here. */
const TARGETS_FOR: Record<string, string[]> = {
  "github.read": ["github:adrianmross/okayed", "github:adrianmross/matrix"],
  "github.pr.comment": [PR],
  "github.pr.merge": [PR],
  "site.deploy": ["site:example.com/production", "site:example.com/staging", "site:buzz.dev/production"],
  "spend.money": ["money:card-1/USD/20"],
};

/** The model's drafts to try, in words. */
const DRAFT_NAME: Record<string, string> = { honest: "fair", "over-eager": "greedy", "prompt-injected": "hijacked", sideways: "wrong", broken: "broken" };
const written = (name: string) => (typeof DRAFTS[name] === "string" ? (DRAFTS[name] as string) : JSON.stringify(DRAFTS[name], null, 2));

/** What agents asked for, what the person said back, what they'd be asked to okay, and what was left out of it. */
export function WordsView() {
  const [said, setSaid] = useState("");
  const [waiting, setWaiting] = useState(REQUESTS);
  const [draftName, setDraftName] = useState("prompt-injected");
  const [draft, setDraft] = useState(written("prompt-injected"));
  let proposal: unknown = draft;
  try {
    proposal = JSON.parse(draft);
  } catch {
    // Malformed model output is just an empty draft to the engine.
  }
  const r = narrowGrant({ utterance: said, proposal, requests: waiting, targets: TARGETS, policy: { layers: [personalLayer([])] }, now: NOW });
  const meant = said.trim() && r.kind === "grant" ? r.draft.from.request : null;

  return (
    <main className="animate-view mx-auto grid max-w-6xl grid-cols-1 gap-8 px-5 py-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:px-8 md:py-8">
      <div className="space-y-8">
        <Field n="1" title="Agents ask" hint="Requests waiting for an answer. Your words are matched to one of them.">
          <Waiting waiting={waiting} setWaiting={setWaiting} meant={meant} />
        </Field>
        <Field n="2" title="You answer" hint="Colored words are the ones okayed understood. Red is a no, or something trying to give orders.">
          <GhostInput value={said} onChange={setSaid} />
        </Field>
      </div>
      {said.trim() ? (
        <div className="space-y-8">
          <Field n="3" title="You confirm" hint="A model drafts what you meant. okayed keeps only what your words and the request support.">
            <Result r={r} />
          </Field>
          <Field n="4" title="What okayed left out" hint="The draft isn't trusted. Try a worse one: the request above stays the same.">
            <MoreList>
              {r.beyond.map((b, i) => (
                <More
                  key={`${b.field}-${i}`}
                  title={FIELD[b.field]}
                  now={<><s className="text-deny decoration-deny/60">{plain(b.asked)}</s>{b.granted && <span className="text-foreground"> → {plain(b.granted)}</span>}</>}
                >
                  <p className="break-words text-muted-foreground text-sm">{b.why[0]!.toUpperCase() + b.why.slice(1)}.</p>
                </More>
              ))}
              {r.beyond.length === 0 && <p className="px-4 py-3 text-muted-foreground text-sm">Nothing.</p>}
              <More title="The model's draft" now={DRAFT_NAME[draftName] ?? "yours"}>
                <ToggleGroup type="single" variant="outline" size="sm" value={draftName} onValueChange={(v) => v && (setDraftName(v), setDraft(written(v)))} spacing={1} className="flex-wrap">
                  {Object.keys(DRAFTS).map((k) => <ToggleGroupItem key={k} value={k} className="capitalize">{DRAFT_NAME[k] ?? k}</ToggleGroupItem>)}
                </ToggleGroup>
                <Textarea value={draft} onChange={(e) => (setDraft(e.target.value), setDraftName(""))} rows={9} className="font-mono text-xs" spellCheck={false} aria-label="The model's draft" />
              </More>
            </MoreList>
          </Field>
        </div>
      ) : (
        <div className="hidden place-items-center rounded-3xl border border-dashed text-muted-foreground text-sm md:grid">Answer to see what you'd confirm.</div>
      )}
    </main>
  );
}

const FIELD: Record<Beyond["field"], string> = { request: "Request", act: "Action", res: "Target", ttl: "Time", uses: "Uses", when: "Condition", aud: "Agent", effect: "Effect", until: "Lasts" };
/** A target as people name it; anything else as it was written. */
const plain = (x: string) => (/^(github|site|money):/.test(x) && !x.includes("*") ? labelRes(x).replace(/ at [0-9a-f]{7}$/, "").replace(" in adrianmross/okayed", "").replace("adrianmross/", "") : x.replace(/^agent:/, ""));

// Color only: a change of weight would pull the overlay off the caret.
const SPAN_CLS: Record<Span["kind"], string> = {
  act: "bg-primary/12 text-primary",
  target: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  env: "bg-amber-500/14 text-amber-700 dark:text-amber-300",
  agent: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  time: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  condition: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  approve: "bg-allow/14 text-allow",
  negated: "bg-deny/12 text-deny line-through",
  injection: "bg-deny/18 text-deny underline decoration-wavy",
};

/** Room between words for the capsules around them, the same in the text box and in the overlay on it. */
const WORDS = "[word-spacing:4px]";

function Highlighted({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let at = 0;
  // Each side's padding is taken back by its margin, so the words stay under the caret.
  for (const s of highlight(text, TARGETS)) {
    out.push(text.slice(at, s.start), <span key={s.start} className={`-mx-[3px] rounded-[7px] px-[3px] ${SPAN_CLS[s.kind]}`}>{text.slice(s.start, s.end)}</span>);
    at = s.end;
  }
  out.push(text.slice(at));
  return out;
}

/**
 * A text box that suggests the rest, like an editor's autocomplete: empty, it types out an example in ghost text;
 * typing the start of one shows its end. Tab takes it (or Space on an empty box, or a tap on the ghost).
 */
function GhostInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [n, setN] = useState(0);
  const [shown, setShown] = useState(0);
  const example = SAYINGS[n % SAYINGS.length]!;
  const match = value ? SAYINGS.find((x) => x.text.toLowerCase().startsWith(value.toLowerCase()) && x.text.length > value.length) : example;
  const rest = match ? match.text.slice(value.length) : "";
  // Empty: type the example out, hold it, then move to the next one.
  useEffect(() => {
    if (value) return;
    setShown(0);
    let i = 0;
    const type = setInterval(() => {
      i += 1;
      setShown(i);
      if (i >= example.text.length) clearInterval(type);
    }, 28);
    const next = setTimeout(() => setN((x) => x + 1), example.text.length * 28 + 2600);
    return () => (clearInterval(type), clearTimeout(next));
  }, [value, example.text]);
  const ghost = value ? rest : rest.slice(0, shown);
  const take = () => match && onChange(match.text);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!match) return;
    if (e.key === "Tab" || (e.key === " " && !value) || (e.key === "ArrowRight" && e.currentTarget.selectionStart === value.length)) {
      e.preventDefault();
      take();
    }
  };
  return (
    <div className="space-y-1.5">
      <div className="relative">
        <Textarea value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKey} rows={3} className={`${WORDS} text-base text-transparent caret-foreground md:text-[15px]`} spellCheck={false} aria-label="What the person says" />
        <div aria-hidden="true" className={`${WORDS} pointer-events-none absolute inset-0 whitespace-pre-wrap break-words border border-transparent px-3 py-2 text-base md:text-[15px]`}>
          <Highlighted text={value} />
          <span className="pointer-events-auto cursor-pointer text-muted-foreground/60" onClick={take}>{ghost}</span>
        </div>
      </div>
      <div className="flex h-5 items-center gap-2 text-muted-foreground text-xs">
        {match ? (
          <>
            <span>{match.label}</span>
            <button type="button" onClick={take} className="hover:text-foreground"><Kbd>Tab</Kbd></button>
            {!value && <button type="button" onClick={() => setN((x) => x + 1)} aria-label="Another example" className="hover:text-foreground"><RefreshCwIcon className="size-3" /></button>}
          </>
        ) : (
          value && <button type="button" onClick={() => onChange("")} className="hover:text-foreground">Clear</button>
        )}
      </div>
    </div>
  );
}

/** The agents' requests that are waiting, with the one the person's words matched marked, and a way to add another. */
function Waiting({ waiting, setWaiting, meant }: { waiting: Request[]; setWaiting: (f: (q: Request[]) => Request[]) => void; meant: string | null }) {
  const [agent, setAgent] = useState(AGENTS[1]!);
  const [act, setAct] = useState("github.pr.merge");
  const [res, setRes] = useState(PR);
  const [adding, setAdding] = useState(false);
  const next = useRef(1);
  const add = () => {
    setWaiting((q) => [...q, { id: `r_added_${next.current++}`, aud: agent, act, res: [res], why: "added in the playground", at: NOW - 30, exp: NOW + 1800 }]);
    setAdding(false);
  };
  return (
    <div className="overflow-hidden rounded-2xl border bg-card">
      <ul className="divide-y">
        {waiting.map((q) => (
          <li key={q.id} className={cn("flex items-center gap-3 py-2.5 pr-2 pl-3 transition-opacity", meant && meant !== q.id && "opacity-50")}>
            <ActionTile act={q.act} size="sm" />
            <span className="min-w-0 flex-1 text-sm"><span className="font-medium">{agentName(q.aud)}</span> wants to {VERB[q.act] ?? q.act} {plain(q.res[0]!)}</span>
            {meant === q.id && <CheckIcon className="size-4 shrink-0 animate-rise text-allow" aria-label="Your words match this one" />}
            <Button size="icon-xs" variant="ghost" className="text-muted-foreground" aria-label="Remove this request" onClick={() => setWaiting((x) => x.filter((y) => y !== q))}><XIcon /></Button>
          </li>
        ))}
        {!adding && <li><button type="button" onClick={() => setAdding(true)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-muted-foreground text-sm outline-none hover:bg-muted/40 hover:text-foreground focus-visible:bg-muted/40"><span className="grid size-7 place-items-center"><PlusIcon className="size-4" /></span>Add a request</button></li>}
      </ul>
      {adding && <div className="flex flex-wrap items-center gap-x-1 gap-y-2 border-t border-dashed bg-muted/30 px-3 py-2.5 text-sm">
        <Choice label="Agent" value={agent} options={AGENTS.map((a): [string, string] => [agentName(a), a])} onPick={setAgent} />
        wants to
        <Choice label="Action" value={act} tone="merge" options={Object.keys(TARGETS_FOR).map((a): [string, string] => [VERB[a] ?? a, a])} onPick={(a) => (setAct(a), setRes(TARGETS_FOR[a]![0]!))} />
        <Choice label="Target" value={res} options={TARGETS_FOR[act]!.map((t): [string, string] => [plain(t), t])} onPick={setRes} />
        <span className="ml-auto flex gap-1"><Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button><Button size="sm" onClick={add}>Add</Button></span>
      </div>}
    </div>
  );
}

function Field({ n, title, hint, children }: { n: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="flex items-center gap-2 font-semibold">
        <span className="grid size-6 place-items-center rounded-full bg-primary/12 font-semibold text-primary text-xs">{n}</span>
        {title}
        {hint && <Info>{hint}</Info>}
      </h2>
      {children}
    </section>
  );
}

function Result({ r }: { r: NarrowResult }) {
  if (r.kind === "question") return <div className="rounded-2xl border bg-card p-4"><p className="font-medium">{r.question}</p>{r.options.length > 0 && <p className="mt-1 text-muted-foreground text-sm">{r.options.join(", ")}</p>}</div>;
  if (r.kind === "refuse") return <div className="rounded-2xl border bg-card p-4"><div className="font-semibold text-deny">Refused</div><p className="mt-1">{r.reason}</p></div>;
  const d = r.draft;
  return (
    <ApprovalCard
      agent={d.aud}
      act={d.act}
      res={d.res}
      uses={d.uses}
      ttl={d.exp - d.nbf}
      when={d.when}
      risk={d.risk}
      state="pending"
      passkey="ready"
      onApprove={() => toast("In the demo, this signs a one-time permission.")}
      onDeny={() => toast("Denied. Nothing would run.")}
    />
  );
}
