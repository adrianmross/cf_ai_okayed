import type { Asked, CheckView } from "@okayed/core";
import { ActionTile, KeyChip } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@okayed/design/ui/dialog";
import { Input } from "@okayed/design/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@okayed/design/ui/item";
import { Spinner } from "@okayed/design/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { CopyIcon, PlugZapIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useOkayed } from "../lib/okayed";
import { Section } from "./page";

const DOCS = "https://github.com/adrianmross/okayed/blob/main/docs/own-checks.md";
const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success("Copied."), () => toast.error("Couldn't copy; select the text instead."));

/** Checks the person runs themselves, for rules to ask: "only if On call says yes". */
export function OwnChecks() {
  const okayed = useOkayed();
  const { checks, now } = okayed.snap!;
  return (
    <Section
      title="Your checks"
      description="A yes or no from something you run, for your rules to use: “only if On call says yes”. If it can't be reached, a rule that allows asks you instead."
      action={<AddCheck />}
    >
      {checks.length === 0 ? (
        <div className="rounded-2xl border border-dashed p-5 text-center text-muted-foreground text-sm">No checks of your own yet.</div>
      ) : (
        <div className="space-y-2">
          {checks.map((c) => <CheckRow key={c.id} check={c} now={now} />)}
        </div>
      )}
    </Section>
  );
}

function CheckRow({ check: c, now }: { check: CheckView; now: number }) {
  const okayed = useOkayed();
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null);
  const test = async () => {
    setAsking(true);
    setAsked((await okayed.run<Asked>("POST", `/checks/${c.id}/test`)) ?? null);
    setAsking(false);
  };
  const last = c.answer && now < c.answer.exp ? `says ${c.answer.decision ? "yes" : "no"} until ${new Date(c.answer.exp * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : "no answer that still holds";
  return (
    <Item variant="outline" className="bg-card">
      <ItemMedia><ActionTile tone="green" icon={<PlugZapIcon />} size="sm" /></ItemMedia>
      <ItemContent>
        <ItemTitle>{c.name}</ItemTitle>
        <ItemDescription className="break-words">
          {c.mode === "ask" ? `okayed asks ${new URL(c.url!).hostname}` : `Sends its own answers · ${last}`}
          {asked && ("decision" in asked ? <span className="block text-foreground">It says {asked.decision ? "yes" : "no"}.</span> : <span className="block text-deny">No answer: {asked.problem}.</span>)}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        {c.mode === "ask" && <Button size="sm" variant="ghost" onClick={test} disabled={asking}>{asking && <Spinner />}Test</Button>}
        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${c.name}`} onClick={() => okayed.run("DELETE", `/checks/${c.id}`, undefined, "Check removed.")}><Trash2Icon /></Button>
      </ItemActions>
    </Item>
  );
}

function AddCheck() {
  const okayed = useOkayed();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"ask" | "push">("ask");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<(CheckView & { secret: string }) | null>(null);
  const close = (o: boolean) => {
    setOpen(o);
    if (!o) (setMade(null), setName(""), setUrl(""), setMode("ask"));
  };
  const add = async () => {
    setBusy(true);
    setMade((await okayed.run<CheckView & { secret: string }>("POST", "/checks", { name, mode, ...(mode === "ask" ? { url } : {}) })) ?? null);
    setBusy(false);
  };
  const events = made && `${okayed.session.api}/api/u/${okayed.session.userId}/checks/${made.id}/events`;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><PlusIcon />Add a check</Button></DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{made ? `${made.name} is ready` : "Add a check"}</DialogTitle>
          <DialogDescription>
            {made ? "Copy its secret now. It's shown only this once, and it's how the two of you know each other." : "Something you run that answers yes or no: a script, a service, an on-call schedule."}
          </DialogDescription>
        </DialogHeader>
        {!made ? (
          <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), void add())}>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name, e.g. On call" aria-label="Check name" />
            <ToggleGroup type="single" variant="outline" size="sm" value={mode} onValueChange={(v) => v && setMode(v as "ask" | "push")}>
              <ToggleGroupItem value="ask">okayed asks it</ToggleGroupItem>
              <ToggleGroupItem value="push">It tells okayed</ToggleGroupItem>
            </ToggleGroup>
            {mode === "ask" ? (
              <>
                <Input value={url} onChange={(e) => setUrl(e.target.value)} type="url" placeholder="https://checks.example.com/on-call" aria-label="Address" className="font-mono text-xs" />
                <p className="text-muted-foreground text-xs">okayed posts who's asking and for what, as an AuthZEN question, and expects {'{"decision": true}'} within 3 seconds. The address has to be public and start with https.</p>
              </>
            ) : (
              <p className="text-muted-foreground text-xs">For something okayed can't reach, such as a script on your computer. It posts its answer whenever that changes, and the answer holds for as long as it says.</p>
            )}
            <Button type="submit" disabled={busy || !name.trim() || (mode === "ask" && !/^https:\/\/\S+/.test(url))}>{busy && <Spinner />}Add check</Button>
          </form>
        ) : (
          <div className="space-y-3 text-sm">
            <Field label="Secret" value={made.secret} />
            {events && made.mode === "push" && <Field label="Where it posts" value={events} />}
            <p className="text-muted-foreground">
              {made.mode === "ask" ? "okayed signs each question with it" : "Sign each answer with it"}, as Standard Webhooks describes. <a href={DOCS} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">See examples</a>.
            </p>
            <p className="text-muted-foreground">In a formula it's called <KeyChip value={`check.${made.id}`} head={40} />.</p>
            <Button onClick={() => close(false)}>Done</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <div className="font-medium">{label}</div>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" aria-label={label} />
        <Button variant="secondary" size="sm" onClick={() => copy(value)}><CopyIcon />Copy</Button>
      </div>
    </div>
  );
}
