import { CATALOG, decideAll, describeRule, kindOf, parseRes, ruleParts, YOU, type Effect, type Facts, type FactValue, type Policy, type Rule, type SharedBudget, type Usage } from "@okayed/engine";
import { ChevronRightIcon, GaugeIcon, MapPinIcon, SparklesIcon, SplitIcon, Trash2Icon, UserIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "../ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../ui/collapsible";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "../ui/sheet";
import { Spinner } from "../ui/spinner";
import { ACTIONS, actionMeta } from "./actions";
import { Choice } from "./choice";
import { conditionsProblem, factsToTry, keepFor, readConditions, writeConditions, type TryFact } from "./condition-model";
import { Conditions, NumberToken, TextToken, localZone, type CheckOption } from "./conditions";
import { LookPicker } from "./look-picker";
import { lookOf } from "./looks";
import { ActionTile, AgentAvatar, Step, StepJoin, Token, VerdictPill, agentName } from "./primitives";


export interface EditorWorld {
  agents: string[];
  repos: string[];
  sites: { host: string; envs: string[] }[];
  budgets: SharedBudget[];
  usage: Usage;
  now: number;
  /** Known targets of registered packs (a Slack channel, an email address), by the names people use. */
  named?: { res: string; names: string[] }[];
  /** The person's own checks, for conditions. */
  checks?: CheckOption[];
  /** Where they add one. */
  checksHref?: string;
}

export interface RuleEditorProps {
  rule: Rule;
  isNew: boolean;
  /** All the person's rules; the editor returns the whole list with this one added, changed or removed. */
  rules: Rule[];
  world: EditorWorld;
  /** Resolve true to close the sheet. */
  onSave: (rules: Rule[], what: "added" | "saved" | "deleted") => Promise<boolean>;
  onClose: () => void;
  /** Shown above the steps for a new rule, e.g. a "say it in words" box. */
  describe?: ReactNode;
  /** The sheet's title and save button, when they should say more than "New rule" and "Add rule". */
  title?: string;
  saveLabel?: string;
}

export function blankRule(): Rule {
  return { id: `r-${Math.random().toString(36).slice(2, 9)}`, effect: "allow", act: "github.pr.merge", when: [{ c: "checks.pass" }] };
}

export const TILE_TITLE: Record<string, string> = {
  "github.read": "Read repos",
  "github.pr.comment": "Comment on PRs",
  "github.pr.merge": "Merge PRs",
  "site.deploy": "Deploy sites",
  "spend.money": "Spend money",
};

/** What an action reads as after "asks to": "merge pull requests". */
export const PHRASE: Record<string, string> = {
  "github.read": "read repos",
  "github.pr.comment": "comment on PRs",
  "github.pr.merge": "merge pull requests",
  "site.deploy": "deploy sites",
  "spend.money": "spend money",
  "*": "do anything",
};

/** A tile's name: the one the person gave it, or the action, narrowed by where when the rule says ("Merge in okayed", "Deploy to staging"). */
export function tileTitle(r: Rule): { title: string; usedWhere: boolean } {
  if (r.look?.name) return { title: r.look.name, usedWhere: false };
  const repo = /^github:[^/]+\/([^/*]+)\/\*\*$/.exec(r.res ?? "")?.[1];
  const env = /^site:[^/]+\/([^*/]+)$/.exec(r.res ?? "")?.[1];
  if (repo && r.act === "github.pr.merge") return { title: `Merge in ${repo}`, usedWhere: true };
  if (repo && r.act === "github.read") return { title: `Read ${repo}`, usedWhere: true };
  if (repo && r.act === "github.pr.comment") return { title: `Comment in ${repo}`, usedWhere: true };
  if (env && r.act === "site.deploy") return { title: `Deploy to ${env}`, usedWhere: true };
  return { title: TILE_TITLE[r.act] ?? actionMeta(r.act).title, usedWhere: false };
}

/** The two lines on a rule's tile: its name, and what it covers. A name of the person's own leaves the action to the second line. */
export function tileText(r: Rule, now: number, usage?: Usage): { title: string; subtitle: string; spent: boolean } {
  const p = ruleParts(r, now, usage);
  const t = tileTitle(r);
  const what = r.look?.name && (TILE_TITLE[r.act] ?? actionMeta(r.act).title);
  const sub = [what, !t.usedWhere && p.where, r.agent && `for ${agentName(r.agent)}`, p.only && `if ${p.only}`, p.budget, p.horizon].filter(Boolean).join(" · ");
  return {
    title: t.title,
    subtitle: sub || (r.effect === "allow" ? "anywhere, any time" : r.effect === "ask" ? "always asks" : "always blocked"),
    spent: !!r.budget && /^0 of/.test(p.budget ?? ""),
  };
}

const COUNTS: [string, number | undefined][] = [["No limit", undefined], ["Once", 1], ["5 times", 5], ["10 times", 10], ["30 times", 30], ["100 times", 100]];
const HORIZONS: [string, number | undefined][] = [["No end", undefined], ["For 1 day", 86400], ["For 1 week", 7 * 86400], ["For 2 weeks", 14 * 86400], ["For 30 days", 30 * 86400]];

const LATER: [string, number][] = [["right now", 0], ["in 3 hours", 3 * 3600], ["in 6 hours", 6 * 3600], ["in 12 hours", 12 * 3600], ["tomorrow", 86400], ["in 2 days", 2 * 86400], ["in 3 days", 3 * 86400]];

const StepIcon = ({ children, tone = "any" }: { children: ReactNode; tone?: "any" | "policy" }) => <ActionTile tone={tone} icon={children} size="sm" />;

/**
 * The rule editor, after a Siri Shortcuts automation: a stack of steps that read as one sentence, each value a token
 * you tap to change. Underneath, the plain-words rule and a live "try it" from the same engine okayed runs. Pure
 * props in, rules out, so the web app saves to the server and the playground keeps them in the browser.
 */
export function RuleEditor({ rule, isNew, rules, world, onSave, onClose, describe, title, saveLabel }: RuleEditorProps) {
  const [r, setR] = useState<Rule>(rule);
  const [saving, setSaving] = useState(false);
  // "Try it": facts and a time the person can change, to see what the rule would say.
  const [given, setGiven] = useState<Record<string, FactValue | null>>({});
  const [later, setLater] = useState(0);
  const set = (patch: Partial<Rule>) => setR((x) => clean({ ...x, ...patch }));
  const kind = r.act.startsWith("github") ? "github" : r.act === "site.deploy" ? "site" : r.act === "spend.money" ? "money" : CATALOG[r.act] ? "named" : "any";
  // For a registered pack's action: the known targets of the kinds it acts on.
  const named = kind === "named" ? (world.named ?? []).filter((n) => { const x = parseRes(n.res); return !!x && CATALOG[r.act]!.res.includes(kindOf(x)); }) : [];
  const { agents, now } = world;

  const save = async (next: Rule[]) => {
    setSaving(true);
    const ok = await onSave(next, isNew ? "added" : next.some((x) => x.id === rule.id) ? "saved" : "deleted");
    setSaving(false);
    if (ok) onClose();
  };

  const asker = r.agent ?? agents[0] ?? "agent:demo";
  const problem = conditionsProblem(r.when);
  // Between two rules this alike, asking wins, so an "Allow, only if" next to "always asks" would never allow anything.
  const inTheWay = alwaysAsks(r, rules);
  const [replace, setReplace] = useState(false);
  const others = useMemo(() => (replace && inTheWay ? rules.filter((x) => x.id !== inTheWay.id) : rules), [rules, replace, inTheWay]);
  const tries = useMemo(() => factsToTry(r.when, given), [r.when, given]);
  // Every rule's conditions matter to the answer, so what the others ask about is assumed to be fine unless it's shown.
  const trial = useMemo(() => {
    const facts = { ...factsToTry(others.filter((x) => x.id !== r.id).flatMap((x) => x.when ?? []), {}).facts, ...Object.fromEntries(tries.list.map((x) => [x.spec.name, x.value])) } as Facts;
    return tryIt(r, others, world.budgets, now + later, world.repos[0] ?? "adrianmross/okayed", world.usage, asker, facts);
  }, [r, others, world, now, later, asker, tries]);
  const setEffect = (effect: Effect) =>
    // "Only if checks pass" is a new rule's starting point for allowing; on a block it would mean the reverse.
    set({ effect, ...(isNew && effect !== "allow" && r.when?.length === 1 && r.when[0]!.c === "checks.pass" ? { when: undefined } : {}) });
  const own = tileText(r, now);
  const { icon: LookIcon, tone: lookTone } = lookOf(r.act, r.look);

  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader className="border-b">
          <SheetTitle className="flex items-center gap-2"><ActionTile tone={r.effect === "deny" ? "any" : lookTone} icon={<LookIcon strokeWidth={2.2} />} size="sm" />{title ?? (isNew ? "New rule" : tileTitle(rule).title)}</SheetTitle>
          <SheetDescription>Tap any colored word to change it.</SheetDescription>
        </SheetHeader>

        <div className="okayed-stagger space-y-0 bg-muted/40 p-4">
          {isNew && describe}
          <Step icon={<StepIcon><UserIcon /></StepIcon>}>
            When{" "}
            <Choice
              label="Agent"
              value={r.agent}
              options={[["any agent", undefined, <UserIcon key="i" className="size-4" />], ...agents.map((a): [string, string | undefined, ReactNode] => [agentName(a), a, <AgentAvatar key={a} agent={a} className="size-5 text-[10px]" />])]}
              onPick={(agent) => set({ agent })}
            />{" "}
            asks to
          </Step>
          <StepJoin />
          <Step icon={<ActionTile act={r.act === "*" ? undefined : r.act} size="sm" />}>
            <ActionPicker value={r.act} onPick={(act) => set({ act, res: undefined, when: keepFor(r.when, act) })} />
          </Step>
          {kind === "named" && named.length > 0 && (
            <>
              <StepJoin />
              <Step icon={<StepIcon><MapPinIcon /></StepIcon>}>
                on{" "}
                <Choice label="Target" value={r.res} options={[["anything", undefined], ...named.map((n): [string, string] => [n.names[1] ?? n.names[0]!, n.res])]} onPick={(res) => set({ res })} />
              </Step>
            </>
          )}
          {kind !== "any" && kind !== "money" && kind !== "named" && (
            <>
              <StepJoin />
              <Step icon={<StepIcon><MapPinIcon /></StepIcon>}>
                {kind === "github" ? (
                  <>
                    in{" "}
                    <Choice
                      label="Repository"
                      value={r.res}
                      options={[["any repository", undefined], ...world.repos.map((x): [string, string] => [x, `github:${x}/**`])]}
                      onPick={(res) => set({ res })}
                      tone="plain"
                    />
                  </>
                ) : (
                  <SitePicker value={r.res} sites={world.sites} onPick={(res) => set({ res })} />
                )}
              </Step>
            </>
          )}
          <StepJoin />
          <Step icon={<StepIcon tone="policy"><SparklesIcon /></StepIcon>}>
            <span className="mr-1">then</span>
            <EffectPicker value={r.effect} onPick={setEffect} />
          </Step>
          <StepJoin />
          <Conditions act={r.act} when={r.when} onChange={(when) => set({ when })} checks={world.checks} checksHref={world.checksHref} facts={tries.facts} now={now + later} />
          {r.effect === "allow" && (
            <>
              {!!r.when?.length && (
                <>
                  <StepJoin />
                  <Step icon={<StepIcon><SplitIcon /></StepIcon>}>
                    otherwise{" "}
                    <Choice label="Otherwise" tone={r.otherwise === "deny" ? "deny" : "ask"} value={r.otherwise} options={[["ask me", undefined], ["block it", "deny" as const]]} onPick={(otherwise) => set({ otherwise })} />
                  </Step>
                </>
              )}
              <StepJoin />
              <Step icon={<StepIcon><GaugeIcon /></StepIcon>}>
                <Choice label="How many times" value={r.budget?.uses} options={COUNTS} onPick={(uses) => set({ budget: uses ? { ...r.budget, uses } : r.budget?.risk ? { risk: r.budget.risk } : undefined })} />{" "}
                <span className="text-muted-foreground">·</span>{" "}
                <Choice
                  label="How long"
                  value={r.until === undefined ? undefined : HORIZONS.find(([, s]) => s && Math.abs(now + s - r.until!) < 120)?.[1] ?? r.until - now}
                  options={r.until !== undefined && !HORIZONS.some(([, s]) => s && Math.abs(now + s - r.until!) < 120) ? [[`For ${Math.round((r.until - now) / 86400)} days`, r.until - now], ...HORIZONS] : HORIZONS}
                  onPick={(s) => set({ until: s === undefined ? undefined : now + s })}
                />
              </Step>
            </>
          )}
        </div>

        <div className="space-y-3 p-4">
          <div className="rounded-xl border p-3">
            <div className="mb-1 font-medium text-muted-foreground text-xs uppercase tracking-wide">In plain words</div>
            <p>{problem ? `Something's missing in “only if”: ${problem}.` : `${describeRule(r, now)}.`}</p>
          </div>
          {inTheWay && !problem && (
            <div className="rounded-xl bg-ask/12 p-3 text-sm">
              {replace ? `This replaces your rule “${tileTitle(inTheWay).title}”.` : `Your rule “${tileTitle(inTheWay).title}” asks you every time, so this one wouldn't allow anything.`}{" "}
              <button type="button" onClick={() => setReplace(!replace)} className="font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">{replace ? "Keep both" : "Replace it"}</button>
            </div>
          )}
          {trial && !problem && (
            <div className="rounded-xl border p-3">
              <div className="mb-1 font-medium text-muted-foreground text-xs uppercase tracking-wide">Try it</div>
              <div className="leading-8">
                If {agentName(asker)} asked to {trial.ask}{" "}
                <Choice label="When" value={later} options={LATER} onPick={setLater} />
                {tries.list.length > 0 && (
                  <>
                    , with{" "}
                    {tries.list.map((x, i) => (
                      <span key={x.spec.name}>
                        {i > 0 && ", "}
                        <TryValue fact={x} checks={world.checks ?? []} onChange={(v) => setGiven({ ...given, [x.spec.name]: v })} />
                      </span>
                    ))}
                  </>
                )}
                : <VerdictPill verdict={trial.verdict} />
              </div>
              {trial.reason && <p className="mt-1 text-muted-foreground text-sm">{trial.reason}</p>}
            </div>
          )}
          <Collapsible className="group rounded-xl border">
            <CollapsibleTrigger className="flex w-full items-center gap-2.5 rounded-xl p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ActionTile tone={r.effect === "deny" ? "any" : lookTone} icon={<LookIcon strokeWidth={2.2} />} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-sm">Name, color and icon</span>
                <span className="block truncate text-muted-foreground text-xs">{r.look ? own.title : "Looks like its action. Tap to make it yours."}</span>
              </span>
              <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
            </CollapsibleTrigger>
            <CollapsibleContent className="px-3 pt-1 pb-3">
              <LookPicker act={r.act} effect={r.effect} look={r.look} title={own.title} subtitle={own.subtitle} onChange={(look) => set({ look })} />
            </CollapsibleContent>
          </Collapsible>
        </div>

        <SheetFooter className="flex-row justify-between border-t">
          {!isNew ? (
            <Button variant="ghost" className="text-deny" disabled={saving} onClick={() => save(rules.filter((x) => x.id !== rule.id))}><Trash2Icon />Delete</Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button disabled={saving || !!problem} title={problem ?? undefined} onClick={() => save(isNew ? [...others, tidy(r)] : others.map((x) => (x.id === rule.id ? tidy(r) : x)))}>{saving && <Spinner />}{saveLabel ?? (isNew ? "Add rule" : "Save")}</Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** Drops empty optional fields so the stored rule stays tidy. */
function clean(r: Rule): Rule {
  const out = { ...r };
  if (out.effect !== "allow" || !out.when?.length) delete out.otherwise;
  for (const k of ["agent", "res", "until", "budget", "when", "note", "otherwise", "look"] as const) {
    const v = out[k];
    if (v === undefined || (Array.isArray(v) && !v.length) || (typeof v === "object" && v && !Array.isArray(v) && !Object.keys(v).length)) delete out[k];
  }
  delete out.note;
  return out;
}

/** A rule that asks about exactly what this one would allow, every time. Without it, whatever this rule doesn't allow still asks. */
export function alwaysAsks(r: Rule, rules: Rule[]): Rule | undefined {
  if (r.effect !== "allow") return undefined;
  return rules.find((x) => x.id !== r.id && x.effect === "ask" && !x.when?.length && x.until === undefined && x.from === undefined && x.act === r.act && (x.res ?? "**") === (r.res ?? "**") && (x.agent ?? "*") === (r.agent ?? "*"));
}

/** The rule as it's saved: a formula that's only "checks pass" in its short form, and a name without spaces around it. */
function tidy(r: Rule): Rule {
  const list = readConditions(r.when);
  const look = r.look?.name ? { ...r.look, name: r.look.name.trim() } : r.look;
  return clean({ ...r, look, when: r.when && !list.problem ? writeConditions(list, list.tz ?? localZone()) : r.when });
}

/** One example fact under "Try it", to change or to take away. */
function TryValue({ fact: { spec, value }, checks, onChange }: { fact: TryFact; checks: CheckOption[]; onChange: (v: FactValue | null) => void }) {
  const name = spec.source === "check" ? (checks.find((c) => `check.${c.id}` === spec.name)?.name ?? spec.label) : spec.name === "checks.pass" ? "checks" : spec.label.replace(", with this", "");
  const label = `Example: ${name}`;
  if (spec.type === "yes/no") {
    const [yes, no] = spec.name === "checks.pass" ? ["passing", "failing"] : spec.source === "check" ? ["saying yes", "saying no"] : ["true", "not true"];
    return <>{name} <Choice label={label} value={value ?? null} options={[[yes!, true], [no!, false], ["unknown", null]]} onPick={onChange} /></>;
  }
  if (typeof value === "number") return <>{name} <NumberToken label={label} value={value} money={spec.unit === "money"} onChange={onChange} /></>;
  const text = Array.isArray(value) ? value.join(", ") : String(value ?? "");
  if (spec.options) return <>{name} <Choice label={label} value={text} options={spec.options.map((o): [string, string] => [o, o])} onPick={onChange} /></>;
  return <>{name} <TextToken label={label} value={text} placeholder="none" onChange={(t) => onChange(spec.type === "list" ? t.split(",").map((x) => x.trim()).filter(Boolean) : t.trim())} /></>;
}

function ActionPicker({ value, onPick }: { value: string; onPick: (act: string) => void }) {
  const [open, setOpen] = useState(false);
  const meta = actionMeta(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Token tone={meta.tone} interactive aria-label="Action">{PHRASE[value] ?? meta.noun}</Token>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-3" align="start">
        <div className="mb-2 font-medium text-muted-foreground text-xs uppercase tracking-wide">Actions</div>
        <div className="grid grid-cols-3 gap-2">
          {[...Object.values(ACTIONS), ...Object.keys(CATALOG).filter((a) => !ACTIONS[a]).map((a) => actionMeta(a)), { act: "*", title: "Anything", tone: "any" as const }].map((a) => (
            <button
              key={a.act}
              type="button"
              onClick={() => (onPick(a.act), setOpen(false))}
              className="flex flex-col items-center gap-1.5 rounded-xl p-2 text-center text-xs hover:bg-accent data-[on=true]:bg-accent"
              data-on={a.act === value}
            >
              <ActionTile act={a.act === "*" ? undefined : a.act} size="md" />
              {a.title}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SitePicker({ value, sites, onPick }: { value?: string; sites: { host: string; envs: string[] }[]; onPick: (res?: string) => void }) {
  const m = /^site:([^/]+)\/(.+)$/.exec(value ?? "");
  const host = m?.[1] && m[1] !== "*" ? m[1] : undefined;
  const env = m?.[2] && m[2] !== "*" ? m[2] : undefined;
  const make = (h?: string, e?: string) => (h || e ? `site:${h ?? "*"}/${e ?? "*"}` : undefined);
  const envs = [...new Set(sites.flatMap((s) => s.envs))];
  return (
    <>
      to{" "}
      <Choice label="Site" value={host} options={[["any site", undefined], ...sites.map((s): [string, string] => [s.host, s.host])]} onPick={(h) => onPick(make(h, env))} />{" "}
      in{" "}
      <Choice label="Environment" value={env} tone={env === "production" ? "ask" : "plain"} options={[["any environment", undefined], ...envs.map((e): [string, string] => [e, e])]} onPick={(e) => onPick(make(host, e))} />
    </>
  );
}

function EffectPicker({ value, onPick }: { value: Effect; onPick: (e: Effect) => void }) {
  const opts: [Effect, string, string][] = [
    ["allow", "Allow", "bg-allow text-white"],
    ["ask", "Ask me", "bg-ask text-black/80"],
    ["deny", "Block", "bg-deny text-white"],
  ];
  return (
    <span className="inline-flex gap-1 rounded-xl bg-muted p-1 align-middle">
      {opts.map(([e, label, on]) => (
        <button key={e} type="button" aria-pressed={value === e} onClick={() => onPick(e)} className={`rounded-lg px-3 py-1 font-semibold text-sm leading-6 transition ${value === e ? on : "text-muted-foreground hover:text-foreground"}`}>
          {label}
        </button>
      ))}
    </span>
  );
}

/** The editor's live answer: the same engine, with this rule in place of the one being edited. */
export function tryIt(r: Rule, rules: Rule[], budgets: SharedBudget[], now: number, repo: string, usage: Usage, agent = r.agent ?? "agent:demo", facts: Facts = {}) {
  const amount = typeof facts.amount === "number" ? facts.amount : 20;
  const act = r.act === "*" || r.act.endsWith("*") ? "github.pr.merge" : r.act;
  const site = /^site:([^*/]+)\/([^*]+)$/.exec(r.res ?? "");
  const repoFromRule = /^github:([^/]+\/[^/*]+)\/\*\*$/.exec(r.res ?? "")?.[1] ?? repo;
  const sample: Record<string, [string, string]> = {
    "github.read": [`github:${repoFromRule}`, `read ${repoFromRule}`],
    "github.pr.comment": [`github:${repoFromRule}/pull/1`, `comment on PR #1 in ${repoFromRule}`],
    "github.pr.merge": [`github:${repoFromRule}/pull/1@${"a".repeat(40)}`, `merge PR #1 in ${repoFromRule}`],
    "site.deploy": [`site:${site?.[1] ?? "example.com"}/${site?.[2] ?? (typeof facts.env === "string" ? facts.env : "staging")}`, `deploy ${site?.[1] ?? "example.com"} to ${site?.[2] ?? (typeof facts.env === "string" ? facts.env : "staging")}`],
    "spend.money": [`money:card-1/USD/${amount}`, facts.amount === undefined ? `spend $${amount}` : "spend money"],
  };
  const s = sample[act];
  if (!s) return null;
  const others = rules.filter((x) => x.id !== r.id);
  const policy: Policy = { layers: [{ name: YOU, default: "ask", rules: [...others, r] }], ...(budgets.length ? { budgets } : {}) };
  const d = decideAll(policy, act, [s[0]], now, { agent, usage, facts });
  return { verdict: d.verdict, reason: d.reason, ask: s[1] };
}

