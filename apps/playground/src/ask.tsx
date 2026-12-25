import { ActionTile, Choice, Info, NewRuleTile, PostureSlider, RuleEditor, RuleTile, agentName, blankRule, tileTitle } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@okayed/design/ui/dropdown-menu";
import { CATALOG, DEFAULT_POSTURE, decideAll, fitsAction, labelRes, personalLayer, ruleParts, type Policy, type Rule, type SharedBudget, type Usage } from "@okayed/engine";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { NOW, QUESTION_TARGETS, TARGETS } from "./data";

export const WORD = { allow: "Yes", ask: "Asks you", deny: "No" } as const;
export const WORD_CLS = { allow: "text-allow", ask: "text-[color-mix(in_oklch,var(--ask)_75%,var(--foreground))]", deny: "text-deny" } as const;
const AGENTS = ["agent:assistant", "agent:ci-bot"];
const WHEN: [string, number][] = [["now", 0], ["in an hour", 3600], ["tomorrow", 86400], ["in two weeks", 14 * 86400]];

const BUDGETS: [string, SharedBudget][] = [
  ["Merges: 3 a day", { id: "merges", scope: { act: "github.pr.merge" }, uses: 3, until: NOW + 86400, note: "merges today" }],
  ["Everything: 40 points", { id: "all", risk: 40, note: "everything" }],
];

/** Short names: this page has one owner, so saying it each time is noise. */
const short = (res: string) => labelRes(res).replace(/ in adrianmross\/okayed/, "").replace(/ at [0-9a-f]{7}$/, "").replace("adrianmross/", "");
const targetsFor = (act: string) => QUESTION_TARGETS.filter((r) => fitsAction(act, r));
const ACTIONS = Object.keys(CATALOG).filter((a) => targetsFor(a).length > 0);

/** Ask your rules a question, change them like a Shortcut, and watch the answer move. Nothing leaves the page. */
export function AskView() {
  const [rules, setRules] = useState<Rule[]>(DEFAULT_POSTURE);
  const [budgets, setBudgets] = useState<SharedBudget[]>([]);
  const [usage, setUsage] = useState<Usage>({});
  const [q, setQ] = useState({ agent: "agent:assistant", act: "github.pr.merge", res: QUESTION_TARGETS[2]!, later: 0 });
  const [editing, setEditing] = useState<{ rule: Rule; isNew: boolean } | null>(null);
  const policy: Policy = { layers: [personalLayer(rules)], ...(budgets.length ? { budgets } : {}) };
  const now = NOW + q.later;
  const d = decideAll(policy, q.act, [q.res], now, { agent: q.agent, usage });
  const decidedBy = d.layers.find((l) => l.rule)?.rule;
  const only = decidedBy && ruleParts(decidedBy, now, usage).only;
  const why = d.decidedBy?.startsWith("budget:") ? "A limit is used up." : decidedBy ? `${tileTitle(decidedBy).title}${only ? `, if ${only}` : ""}` : "No rule covers this.";

  const useOnce = () =>
    setUsage((u) => {
      const next = { ...u };
      for (const c of d.charges) next[c.key] = { uses: (next[c.key]?.uses ?? 0) + 1, risk: (next[c.key]?.risk ?? 0) + c.cost };
      return next;
    });

  return (
    <main className="animate-view mx-auto max-w-6xl space-y-8 px-5 py-6 md:px-8 md:py-8">
      <section className="rounded-3xl border bg-card p-5 shadow-sheet md:p-8">
        <p className="text-[21px] leading-[2] md:text-[26px]">
          Can{" "}
          <Choice label="Agent" value={q.agent} options={AGENTS.map((a): [string, string] => [agentName(a), a])} onPick={(agent) => setQ({ ...q, agent })} />{" "}
          <Choice label="Action" value={q.act} tone="merge" options={ACTIONS.map((a): [string, string] => [CATALOG[a]!.verb, a])} onPick={(act) => setQ({ ...q, act, res: fitsAction(act, q.res) ? q.res : targetsFor(act)[0]! })} />{" "}
          <Choice label="Target" value={q.res} options={targetsFor(q.act).map((r): [string, string] => [short(r), r])} onPick={(res) => setQ({ ...q, res })} />{" "}
          <Choice label="When" value={q.later} options={WHEN} onPick={(later) => setQ({ ...q, later })} />?
        </p>
        <div className="mt-4 flex items-end justify-between gap-4">
          <div className="min-w-0 flex-1" aria-live="polite">
            <div className={`font-semibold text-4xl transition-colors duration-300 ${WORD_CLS[d.verdict]}`}>{WORD[d.verdict]}</div>
            <p className="mt-1 truncate text-muted-foreground">{why}</p>
          </div>
          {/* Only something counted has a use to spend. */}
          {d.verdict === "allow" && (budgets.length > 0 || decidedBy?.budget) && <Button variant="secondary" onClick={useOnce}>Use it once</Button>}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-lg">Rules</h2>
        <PostureSlider rules={rules} onMove={(next) => (setRules(next), setUsage({}))} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {rules.map((r) => {
            const p = ruleParts(r, now, usage);
            const t = tileTitle(r);
            return (
              <RuleTile
                key={r.id}
                className="motion-safe:animate-rise"
                act={r.act}
                effect={r.effect}
                spent={!!r.budget && /^0 of/.test(p.budget ?? "")}
                title={t.title}
                subtitle={[!t.usedWhere && r.res && p.where, r.agent && `for ${agentName(r.agent)}`, p.only && `if ${p.only}`, p.budget, r.until && p.horizon].filter(Boolean).join(" · ")}
                onClick={() => setEditing({ rule: r, isNew: false })}
              />
            );
          })}
          <NewRuleTile className="transition-all" onClick={() => setEditing({ rule: blankRule(), isNew: true })} />
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="font-semibold text-lg">Limits</h2>
          <Info>A cap across all your rules. When it runs out, okayed asks you.</Info>
          {budgets.length < BUDGETS.length && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm" variant="outline" className="ml-auto"><PlusIcon />Add</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {BUDGETS.filter(([, b]) => !budgets.some((x) => x.id === b.id)).map(([label, b]) => (
                  <DropdownMenuItem key={label} onSelect={() => setBudgets([...budgets, b])}>{label}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {budgets.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {budgets.map((b) => (
              <span key={b.id} className="inline-flex items-center gap-2 rounded-full border bg-card py-1 pr-1 pl-2 text-sm">
                <ActionTile act={b.scope?.act} size="sm" className="size-5 [&_svg]:size-3" />
                {b.uses !== undefined ? `${Math.max(0, b.uses - (usage[`budget:${b.id}`]?.uses ?? 0))} of ${b.uses} left` : `${Math.max(0, (b.risk ?? 0) - (usage[`budget:${b.id}`]?.risk ?? 0))} of ${b.risk} points left`}
                <Button size="icon-xs" variant="ghost" aria-label={`Remove the limit on ${b.note}`} onClick={() => setBudgets(budgets.filter((x) => x !== b))}><XIcon /></Button>
              </span>
            ))}
            {Object.keys(usage).length > 0 && <Button size="sm" variant="ghost" onClick={() => setUsage({})}>Reset</Button>}
          </div>
        )}
      </section>

      {editing && (
        <RuleEditor
          key={editing.rule.id}
          rule={editing.rule}
          isNew={editing.isNew}
          rules={rules}
          world={{ agents: AGENTS, repos: TARGETS.repos, sites: TARGETS.sites.map((s) => ({ ...s, envs: [...new Set([...s.envs, "staging", "preview"])] })), budgets, usage, now }}
          onSave={async (next) => (setRules(next), true)}
          onClose={() => setEditing(null)}
        />
      )}
    </main>
  );
}
