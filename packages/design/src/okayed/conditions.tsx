import { conditionHolds, describeExpr, factSpec, hoursExpr, hoursOf, type Condition, type Expr, type Facts, type FactSpec, type Op } from "@okayed/engine";
import { CheckIcon, ListChecksIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { Choice } from "./choice";
import { conditionsProblem, daysExpr, daysOf, factChoices, firstRow, keptText, readConditions, rowFact, rowHolds, writeConditions, writeText } from "./condition-model";
import { ActionTile, Step, Token } from "./primitives";

/** One of the person's own checks, by the name they gave it. */
export interface CheckOption {
  id: string;
  name: string;
}

export interface ConditionsProps {
  act: string;
  when: Condition[] | undefined;
  onChange: (when: Condition[]) => void;
  /** Whether what follows depends on them ("only if") or they switch the rule on ("when"). */
  checks?: CheckOption[];
  /** Where checks are added, for people who have none yet. */
  checksHref?: string;
  /** Example facts to mark each row with: a tick, a cross, or a question mark. */
  facts: Facts;
  now: number;
}

const DAY_LABELS: [string, string][] = [["mon", "M"], ["tue", "T"], ["wed", "W"], ["thu", "T"], ["fri", "F"], ["sat", "S"], ["sun", "S"]];
const DAY_WORDS: Record<string, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };
const hourLabel = (h: number) => (h % 24 === 0 ? "midnight" : h === 12 ? "noon" : `${h % 12} ${h < 12 ? "am" : "pm"}`);
const HOURS = Array.from({ length: 24 }, (_, h): [string, number] => [hourLabel(h), h]);
const NUMBER_OPS: [string, Op][] = [["at most", "<="], ["under", "<"], ["at least", ">="], ["over", ">"], ["exactly", "=="], ["not", "!="]];
/** A yes-or-no fact as a row says it: "checks [pass]", "it [isn't a draft]". */
const YES_NO: Record<string, [string, string, string]> = { "checks.pass": ["checks", "pass", "don't pass"], "pr.draft": ["it", "is a draft", "isn't a draft"] };

/** The browser's time zone, which is what someone means by "9 am". */
export const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

/**
 * "Only if": a list of conditions, each a sentence of tokens to tap, or the same thing as a formula. Every row shows
 * whether the example under "Try it" meets it.
 */
export function Conditions({ act, when, onChange, checks = [], checksHref, facts, now }: ConditionsProps) {
  const list = readConditions(when);
  const [asFormula, setAsFormula] = useState(!!list.problem);
  // With one row there's nothing to join, so "any" is remembered here until there are two.
  const [join, setJoin] = useState(list.join);
  const tz = list.tz ?? localZone();
  const joined = list.rows.length > 1 ? list.join : join;
  const set = (rows: Expr[], how = joined) => onChange(writeConditions({ join: how, rows, kept: list.kept }, tz));
  const put = (i: number, e: Expr) => set(list.rows.map((x, j) => (j === i ? e : x)));
  const empty = !list.rows.length && !list.kept.length;
  const formula = asFormula || !!list.problem;
  const problem = formula ? conditionsProblem(when) : null;

  return (
    <Step icon={<ActionTile tone="any" icon={<ListChecksIcon />} size="sm" />}>
      <div className="flex items-start justify-between gap-2">
        <span>
          {empty && !formula ? (
            <span className="text-muted-foreground">any time, with no conditions</span>
          ) : formula || list.rows.length < 2 ? (
            "only if"
          ) : (
            <>
              only if <Choice label="How conditions combine" value={joined} options={[["all", "all"], ["any", "any"]]} onPick={(j: "all" | "any") => (setJoin(j), set(list.rows, j))} /> of these are true
            </>
          )}
        </span>
      </div>

      {formula ? (
        <FormulaBox text={list.text} problem={problem} act={act} checks={checks} onChange={(t) => onChange(writeText(t, list.kept, tz))} />
      ) : (
        <div className="divide-y">
          {list.rows.map((e, i) => (
            <Row key={i} holds={rowHolds(e, facts, now, tz)} onRemove={() => set(list.rows.filter((_, j) => j !== i))}>
              <RowWords e={e} act={act} checks={checks} onChange={(x) => put(i, x)} />
            </Row>
          ))}
        </div>
      )}
      {list.kept.map((c, i) => (
        <Row key={`kept-${i}`} holds={conditionHolds(c, facts, now)} onRemove={() => onChange((when ?? []).filter((x) => x !== c))}>
          <span>{keptText(c)}</span>
        </Row>
      ))}

      <div className={cn("flex flex-wrap items-center justify-between gap-x-4 text-sm", !empty && "mt-1 border-t pt-1")}>
        {formula ? <span /> : (
          <FactPicker act={act} checks={checks} checksHref={checksHref} onPick={(name) => set([...list.rows, firstRow(name)])}>
            <button type="button" className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
              <PlusIcon className="size-4" />Add condition
            </button>
          </FactPicker>
        )}
        <button
          type="button"
          disabled={!!list.problem}
          onClick={() => setAsFormula(!formula)}
          className="rounded-md px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          {formula ? "Edit as a list" : "Edit as a formula"}
        </button>
      </div>
      {list.tz && <p className="text-muted-foreground text-xs leading-5">Days and hours are in {list.tz.replace(/_/g, " ")} time.</p>}
    </Step>
  );
}

function Row({ holds, onRemove, children }: { holds: boolean | undefined; onRemove: () => void; children: ReactNode }) {
  return (
    <div className="flex items-start gap-1.5 py-1.5">
      <div className="min-w-0 flex-1">{children}</div>
      <span className="grid size-8 shrink-0 place-items-center" role="img" aria-label={holds === undefined ? "Can't tell, in the example" : holds ? "True, in the example" : "Not true, in the example"}>
        {holds === undefined ? <span className="font-semibold text-muted-foreground">?</span> : holds ? <CheckIcon className="size-4 text-allow" strokeWidth={2.6} /> : <XIcon className="size-4 text-deny" strokeWidth={2.6} />}
      </span>
      <button type="button" aria-label="Remove condition" onClick={onRemove} className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:text-deny focus-visible:ring-2 focus-visible:ring-ring">
        <Trash2Icon className="size-4" />
      </button>
    </div>
  );
}

const checkName = (name: string, checks: CheckOption[]) => checks.find((c) => `check.${c.id}` === name)?.name ?? name.slice(6).replace(/_/g, " ");

function RowWords({ e, act, checks, onChange }: { e: Expr; act: string; checks: CheckOption[]; onChange: (e: Expr) => void }) {
  const f = rowFact(e);
  if (!f) return <span>{describeExpr(e)}</span>;
  const fact = (label: string) => (
    <FactPicker act={act} checks={checks} onPick={(name) => name !== f.name && onChange(firstRow(name))}>
      <Token interactive aria-label="What to check">{label}</Token>
    </FactPicker>
  );
  const span = hoursOf(e);
  if (span) {
    return (
      <>
        {fact("time")} is <Choice label="From" value={span.from} options={HOURS} onPick={(h: number) => h !== span.to % 24 && onChange(hoursExpr(h, span.to))} /> to{" "}
        <Choice label="To" value={span.to % 24} options={HOURS} onPick={(h: number) => h !== span.from && onChange(hoursExpr(span.from, h === 0 && span.from > 0 ? 24 : h))} />
      </>
    );
  }
  const days = daysOf(e);
  if (days) return <>{fact("day")} is <DaysToken days={days} onPick={(d) => onChange(daysExpr(d))} /></>;
  if (f.type === "yes/no") {
    const is = "is" in e;
    const [subject, yes, no] = f.source === "check" ? [checkName(f.name, checks), "says yes", "says no"] : (YES_NO[f.name] ?? [f.label, "yes", "no"]);
    return <>{fact(subject)} <Choice label="Answer" value={is} options={[[yes, true], [no, false]]} onPick={(v: boolean) => onChange(v ? { is: f.name } : { not: { is: f.name } })} /></>;
  }
  if (f.type === "list") {
    const has = ("not" in e ? e.not : e) as { has: string; value: string };
    const put = (value: string, yes: boolean) => onChange(yes ? { has: f.name, value } : { not: { has: f.name, value } });
    return (
      <>
        {fact(f.label)} <Choice label="Comparison" value={!("not" in e)} options={[["include", true], ["don't include", false]]} onPick={(v: boolean) => put(has.value, v)} />{" "}
        <TextToken label="Label" value={has.value} placeholder="a label" onChange={(v) => put(v, !("not" in e))} />
      </>
    );
  }
  if (f.type === "number") {
    const n = e as { fact: string; op: Op; value: number };
    return (
      <>
        {fact(f.label)} is <Choice label="Comparison" value={n.op} options={NUMBER_OPS} onPick={(op: Op) => onChange({ ...n, op })} />{" "}
        <NumberToken label={f.label} value={n.value} money={f.unit === "money"} onChange={(value) => onChange({ ...n, value })} />
      </>
    );
  }
  // Text: "is", "isn't", or "is one of" with commas between.
  const values = ("oneOf" in e ? e.oneOf : [(e as { value: string }).value]).map(String);
  const how = "oneOf" in e ? "in" : (e as { op: Op }).op;
  const make = (h: string, vs: string[]): Expr => (h === "in" ? { fact: f.name, oneOf: vs.length ? vs : [""] } : { fact: f.name, op: h as Op, value: vs[0] ?? "" });
  return (
    <>
      {fact(f.label)} <Choice label="Comparison" value={how} options={[["is", "=="], ["isn't", "!="], ["is one of", "in"]]} onPick={(h: string) => onChange(make(h, values))} />{" "}
      {f.options && how !== "in" ? (
        <Choice label={f.label} value={values[0]} options={f.options.map((o): [string, string] => [o, o])} onPick={(v?: string) => onChange(make(how, [v ?? ""]))} />
      ) : (
        <TextToken key={how} label={f.label} value={values.join(", ")} placeholder={how === "in" ? "one, another" : "a name"} onChange={(v) => onChange(make(how, how === "in" ? v.split(",").map((x) => x.trim()).filter(Boolean) : [v.trim()]))} />
      )}
    </>
  );
}

const INPUT = "mx-0.5 inline-block min-w-[2ch] max-w-full rounded-md bg-muted px-1.5 py-0.5 align-baseline font-semibold leading-snug outline-none placeholder:font-normal placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring max-sm:text-base";

/** What's being typed stays as typed until the field is left, so "2." and "one, " aren't tidied away mid-word. */
function useTyped(value: string): [string, (t: string) => void, () => void] {
  const [typed, setTyped] = useState<string | null>(null);
  return [typed ?? value, setTyped, () => setTyped(null)];
}

export function NumberToken({ label, value, money, onChange }: { label: string; value: number; money?: boolean; onChange: (n: number) => void }) {
  const [text, type, done] = useTyped(String(value));
  return (
    <span className={cn(INPUT, "inline-flex whitespace-nowrap focus-within:ring-2 focus-within:ring-ring")}>
      {money && <span>$</span>}
      <input
        aria-label={label}
        inputMode="decimal"
        value={text}
        size={Math.max(1, text.length)}
        className="field-sizing-content min-w-[1ch] bg-transparent tabular outline-none"
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d.]/g, "").slice(0, 9);
          type(t);
          if (/^\d+(\.\d+)?$/.test(t)) onChange(Number(t));
        }}
        onFocus={(e) => e.target.select()}
        onBlur={done}
      />
    </span>
  );
}

export function TextToken({ label, value, placeholder, onChange }: { label: string; value: string; placeholder: string; onChange: (v: string) => void }) {
  const [text, type, done] = useTyped(value);
  return (
    <input
      aria-label={label}
      value={text}
      placeholder={placeholder}
      size={Math.max(8, text.length)}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      className={cn(INPUT, "field-sizing-content")}
      onChange={(e) => {
        const t = e.target.value.replace(/["\\\n]/g, "").slice(0, 100);
        type(t);
        onChange(t);
      }}
      onBlur={done}
    />
  );
}

function DaysToken({ days, onPick }: { days: string[]; onPick: (days: string[]) => void }) {
  const key = days.join();
  const text = key === "mon,tue,wed,thu,fri" ? "a weekday" : key === "sat,sun" ? "a weekend" : days.length === 7 ? "any day" : days.map((d) => (days.length > 2 ? DAY_WORDS[d]!.slice(0, 3) : DAY_WORDS[d]!)).join(days.length === 2 ? " or " : ", ");
  return (
    <Popover>
      <PopoverTrigger asChild><Token interactive aria-label="Days">{text}</Token></PopoverTrigger>
      <PopoverContent className="w-auto p-3" align="start">
        <div className="flex gap-1">
          {DAY_LABELS.map(([d, l]) => {
            const on = days.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={DAY_WORDS[d]}
                onClick={() => (!on || days.length > 1) && onPick(on ? days.filter((x) => x !== d) : [...days, d])}
                className={cn("size-9 rounded-full font-semibold text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring", on ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
              >
                {l}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const GROUPS: [string, FactSpec["source"][]][] = [["This request", ["request", "service"]], ["Before now", ["records"]], ["Time", ["time"]]];
const FACT_WORDS: Record<string, string> = { hour: "time of day", "checks.pass": "its checks pass", "pr.draft": "it's a draft" };

/** Everything a condition can ask about, and the person's own checks. */
function FactPicker({ act, checks, checksHref, onPick, children }: { act: string; checks: CheckOption[]; checksHref?: string; onPick: (name: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const facts = factChoices(act);
  const item = (name: string, label: string) => (
    <button key={name} type="button" onClick={() => (onPick(name), setOpen(false))} className="block w-full rounded-lg px-2.5 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent">
      {label}
    </button>
  );
  const title = (t: string) => <div className="px-2.5 pt-2 pb-0.5 font-medium text-muted-foreground text-xs">{t}</div>;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="max-h-(--radix-popover-content-available-height) w-64 overflow-y-auto p-1.5">
        {GROUPS.map(([t, sources]) => {
          const mine = facts.filter((f) => sources.includes(f.source));
          return mine.length > 0 && <div key={t}>{title(t)}{mine.map((f) => item(f.name, FACT_WORDS[f.name] ?? f.label))}</div>;
        })}
        {(checks.length > 0 || checksHref) && (
          <div>
            {title("Your checks")}
            {checks.map((c) => item(`check.${c.id}`, c.name))}
            {checksHref && <a href={checksHref} target="_blank" rel="noreferrer" className="block rounded-lg px-2.5 py-1.5 text-primary text-sm hover:bg-accent">Add a check of your own…</a>}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** The formula itself, with what's wrong with it as it's typed and the names it can use. */
function FormulaBox({ text, problem, act, checks, onChange }: { text: string; problem: string | null; act: string; checks: CheckOption[]; onChange: (t: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<number | null>(null);
  useEffect(() => {
    if (caret.current === null) return;
    box.current?.focus();
    box.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [text]);
  const insert = (name: string) => {
    const at = box.current?.selectionStart ?? text.length;
    const to = box.current?.selectionEnd ?? at;
    const pad = at > 0 && !/[\s(!]$/.test(text.slice(0, at)) ? " " : "";
    caret.current = at + pad.length + name.length;
    onChange(text.slice(0, at) + pad + name + text.slice(to));
  };
  const names = [...factChoices(act).map((f) => f.name), "weekday", ...checks.map((c) => `check.${c.id}`)];
  return (
    <div className="space-y-2 py-1 leading-normal">
      <textarea
        ref={box}
        aria-label="Formula"
        aria-invalid={!!problem}
        value={text}
        rows={3}
        maxLength={600}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        placeholder="weekday && hour >= 9 && hour < 17"
        onChange={(e) => onChange(e.target.value)}
        className="field-sizing-content block min-h-20 w-full rounded-xl border bg-background px-3 py-2 font-mono text-[13px] leading-6 [font-variant-ligatures:none] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-deny/60 max-sm:text-base"
      />
      <p className={cn("min-h-5 text-sm leading-5", problem ? "text-deny" : "text-muted-foreground")} aria-live="polite">
        {problem ? `${problem[0]!.toUpperCase()}${problem.slice(1)}.` : text.trim() ? "Reads fine." : "With no formula, the rule has no conditions."}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {names.map((n) => (
          <button key={n} type="button" title={factSpec(n)?.label} onClick={() => insert(n)} className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">{n}</button>
        ))}
      </div>
      <p className="text-muted-foreground text-xs leading-5 [font-variant-ligatures:none]">Join with <code>&amp;&amp;</code>, <code>||</code>, <code>!</code> and brackets. Compare with <code>&lt;= &lt; &gt;= &gt; == !=</code>, or <code>in ["a", "b"]</code>.</p>
    </div>
  );
}
