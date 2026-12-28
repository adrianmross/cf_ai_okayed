import type { Card } from "@okayed/core";
import { ActionTile, BetaBadge, Loading, NewRuleTile, PostureSlider, RuleEditor, RuleTile, VerdictPill, agentName, blankRule, tileText } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@okayed/design/ui/dropdown-menu";
import { Input } from "@okayed/design/ui/input";
import { Spinner } from "@okayed/design/ui/spinner";
import { CATALOG, YOU, agentLimitName, describeBudget, type Rule, type SharedBudget } from "@okayed/engine";
import { BuildingIcon, CalendarClockIcon, PlugIcon, PlusIcon, RotateCcwIcon, UserRoundKeyIcon, Trash2Icon, WandSparklesIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useEditorWorld, useRules } from "../components/always-allow";
import { Page, Section } from "../components/page";
import { useOkayed } from "../lib/okayed";

export function RulesView() {
  const { snap, run } = useOkayed();
  const world = useEditorWorld();
  const rules = useRules();
  const [editing, setEditing] = useState<{ rule: Rule; isNew: boolean } | null>(null);
  if (!snap || !world) return <Page title="Rules"><Loading /></Page>;
  const now = snap.now;
  /** Moves to a preset, with a way back: the rules as they were. */
  const move = async (next: Rule[], name: string) => {
    if ((await run("PUT", "/policy", { rules: next })) === undefined) return;
    toast.success(name, { action: { label: "Undo", onClick: () => void run("PUT", "/policy", { rules }) } });
  };

  return (
    <Page
      title="Rules"
      description="What your agents may do without asking you. When no rule matches, okayed asks."
    >
      <div className="space-y-10">
        <OrganizationLimits />
        <section className="space-y-4">
          <PostureSlider rules={rules} onMove={move} />
          <div className="okayed-stagger grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {rules.map((r) => {
              const t = tileText(r, now, snap.usage);
              return <RuleTile key={r.id} act={r.act} effect={r.effect} look={r.look} spent={t.spent} title={t.title} subtitle={t.subtitle} onClick={() => setEditing({ rule: r, isNew: false })} />;
            })}
            <NewRuleTile onClick={() => setEditing({ rule: blankRule(), isNew: true })} />
          </div>
        </section>
        <LimitsSection budgets={snap.policy.budgets} />
      </div>
      {editing && (
        <RuleEditor
          key={editing.rule.id}
          rule={editing.rule}
          isNew={editing.isNew}
          rules={rules}
          world={world}
          onSave={async (next, what) => (await run("PUT", "/policy", { rules: next }, `Rule ${what}.`)) !== undefined}
          onClose={() => setEditing(null)}
          describe={<DescribeIt onApplied={() => setEditing(null)} />}
        />
      )}
    </Page>
  );
}

/** "Or say it": the sentence goes through the same drafting and narrowing as the chat. */
function DescribeIt({ onApplied }: { onApplied: () => void }) {
  const okayed = useOkayed();
  const [text, setText] = useState("");
  const [card, setCard] = useState<Card | null>(null);
  const [busy, setBusy] = useState(false);
  const draft = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setCard((await okayed.run<Card>("POST", "/chat", { text })) ?? null);
    setBusy(false);
  };
  return (
    <div className="mb-4 space-y-2 rounded-2xl border bg-card p-3">
      <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), draft())}>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="Or say it: “always allow merges in okayed for 2 weeks”" aria-label="Describe a rule" />
        <Button type="submit" variant="secondary" disabled={busy || !text.trim()} aria-label="Draft it">{busy ? <Spinner /> : <WandSparklesIcon />}</Button>
      </form>
      {card && card.kind === "policy" && card.status === "open" && (
        <div className="space-y-2">
          {(card.ruleTexts ?? []).map((t) => <p key={t} className="text-sm">• {t}</p>)}
          {card.beyond.length > 0 && <p className="text-muted-foreground text-xs">Left out {card.beyond.length} thing{card.beyond.length > 1 ? "s" : ""} the draft asked for.</p>}
          <Button size="sm" onClick={async () => (await okayed.approve(card.id)) && onApplied()}><UserRoundKeyIcon />Add rule</Button>
        </div>
      )}
      {card && card.kind !== "policy" && <p className="text-muted-foreground text-sm">{card.sentence}</p>}
    </div>
  );
}

const LIMIT_PRESETS = (now: number): [string, SharedBudget][] => [
  ["Everything: 100 points this week", { id: `week-${now.toString(36)}`, risk: 100, until: now + 7 * 86400, note: "everything, this week" }],
  ["Merges: 10 a day", { id: `merges-${now.toString(36)}`, scope: { act: "github.pr.merge" }, uses: 10, until: now + 86400, note: "merges today" }],
  ["The assistant: 50 points this week", { id: `assistant-${now.toString(36)}`, scope: { agent: "agent:assistant" }, risk: 50, counts: "all", until: now + 7 * 86400, note: "the assistant this week" }],
];

/** Limits are shared budgets: a cap across every rule they cover. Points weigh each action by its risk. */
/** What an organization's rule means for you: its "allow" leaves it to your rules, it doesn't allow it by itself. */
const ORG_SAYS = { allow: "Up to you", ask: "Always asks you", deny: "Blocked" } as const;

/** "Allow merging pull requests in acme" → "Merging pull requests in acme": the pill says what it means for you. */
const orgText = (text: string) => text.replace(/^(Allow|Ask before|Block) /, "").replace(/^./, (c) => c.toUpperCase());

function AgentAccess({ agent, acts }: { agent: string; acts: string[] }) {
  return (
    <Section title={`What ${agentName(agent)} can ask for`} description="You chose this when you connected it. To change it, disconnect it in Settings and connect it again.">
      <div className="divide-y rounded-2xl border bg-card">
        {acts.map((act) => (
          <div key={act} className="flex items-center gap-3 p-3 text-sm">
            <PlugIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">{(CATALOG[act]?.noun ?? act).replace(/^./, (c) => c.toUpperCase())}</span>
            <VerdictPill verdict="allow">{ORG_SAYS.allow}</VerdictPill>
          </div>
        ))}
        <div className="p-3 text-muted-foreground text-sm">Anything else is refused.</div>
      </div>
    </Section>
  );
}

/**
 * Limits from outside you: your organization's, set from its directory or your sign-in. They sit above your rules,
 * so they can only narrow them, and only the organization changes them.
 */
function OrganizationLimits() {
  const { snap } = useOkayed();
  const layers = snap!.policy.layers.filter((l) => l.name !== YOU);
  return layers.map((l) => {
    // What one connected client may ask for, chosen on its Connect screen, rather than an organization's limits.
    const agent = snap!.agents.find((a) => agentLimitName(a.id) === l.name);
    if (agent) return <AgentAccess key={l.name} agent={agent.id} acts={l.rules.filter((r) => r.effect === "allow").map((r) => r.act)} />;
    const rules = snap!.policy.described.find((d) => d.layer === l.name)?.rules ?? [];
    const rest = l.default === "deny" ? "Anything not listed is blocked." : l.default === "abstain" ? "Everything else is up to your rules." : `Anything else: ${l.default}.`;
    return (
      <Section key={l.name} title={`Set by ${l.name}`} description={`Only ${l.name} can change these. They come before your rules. ${rest}`}>
        <div className="divide-y rounded-2xl border bg-card">
          {rules.length === 0 && <div className="p-4 text-muted-foreground text-sm">Nothing is allowed for you here.</div>}
          {rules.map((r) => (
            <div key={r.id} className="flex items-center gap-3 p-3 text-sm">
              <BuildingIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">{orgText(r.text)}</span>
              <VerdictPill verdict={r.effect as "allow" | "ask" | "deny"}>{ORG_SAYS[r.effect as "allow" | "ask" | "deny"]}</VerdictPill>
            </div>
          ))}
        </div>
      </Section>
    );
  });
}

function LimitsSection({ budgets }: { budgets: SharedBudget[] }) {
  const okayed = useOkayed();
  const snap = okayed.snap!;
  const save = (next: SharedBudget[], ok: string) => okayed.run("PUT", "/budgets", { budgets: next }, ok);
  return (
    <Section
      title="Limits"
      badge={<BetaBadge />}
      description="A cap across all your rules. When it runs out, okayed asks you. Points weigh risk: a read is 1, a comment 3, a merge 8, a purchase 20."
      action={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm"><PlusIcon />Add</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {LIMIT_PRESETS(snap.now).map(([label, b]) => (
              <DropdownMenuItem key={label} onSelect={() => save([...budgets, b], "Limit added.")}>{label}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {budgets.length > 0 && (
        <div className="divide-y rounded-2xl border bg-card">
          {budgets.map((b, i) => {
            const d = describeBudget(b, snap.now, snap.usage);
            const spent = snap.usage[`budget:${b.id}`];
            return (
              <div key={b.id} className="flex items-center gap-3 p-3">
                <ActionTile act={b.scope?.act} icon={b.scope?.act ? undefined : <CalendarClockIcon />} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{d.scope[0]!.toUpperCase() + d.scope.slice(1)}</div>
                  <div className="text-muted-foreground text-sm">{[d.left, d.horizon, d.counts].filter(Boolean).join(" · ")}</div>
                </div>
                {spent && (spent.uses > 0 || spent.risk > 0) && (
                  <Button size="sm" variant="ghost" onClick={() => okayed.run("POST", `/rules/${encodeURIComponent(`budget:${b.id}`)}/topup`, undefined, "Limit reset.")}><RotateCcwIcon />Reset</Button>
                )}
                <Button size="icon-sm" variant="ghost" aria-label="Remove limit" onClick={() => save(budgets.filter((_, j) => j !== i), "Limit removed.")}><Trash2Icon /></Button>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}
