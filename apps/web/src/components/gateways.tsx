import type { GatewayView } from "@okayed/core";
import { ActionTile, AgentAvatar, agentName } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@okayed/design/ui/dialog";
import { Input } from "@okayed/design/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@okayed/design/ui/item";
import { Spinner } from "@okayed/design/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { PlusIcon, RouterIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { useOkayed } from "../lib/okayed";
import { Field } from "./own-checks";
import { Section } from "./page";

const DOCS = "https://github.com/adrianmross/okayed/blob/main/docs/gateways.md";

/** Gateways and apps that ask okayed, over AuthZEN, what an agent may do. */
export function Gateways() {
  const okayed = useOkayed();
  const { gateways, agents } = okayed.snap!;
  return (
    <Section
      title="Gateways"
      description="Something your agents go through that asks okayed before letting them act. Your rules answer, and you're asked when they say so."
      action={agents.length > 0 && <AddGateway />}
    >
      {gateways.length === 0 ? (
        <div className="rounded-2xl border border-dashed p-5 text-center text-muted-foreground text-sm">{agents.length ? "No gateways yet." : "Connect an agent first, then add a gateway that asks for it."}</div>
      ) : (
        <div className="space-y-2">
          {gateways.map((g) => (
            <Item key={g.id} variant="outline" className="bg-card">
              <ItemMedia><ActionTile tone="policy" icon={<RouterIcon />} size="sm" /></ItemMedia>
              <ItemContent>
                <ItemTitle>{g.name}</ItemTitle>
                <ItemDescription className="break-words">{g.agents.length ? `Asks for ${g.agents.map(agentName).join(", ")}` : "Its agents were removed, so it can't ask for anyone"}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button size="icon-sm" variant="ghost" aria-label={`Remove ${g.name}`} onClick={() => okayed.run("DELETE", `/gateways/${g.id}`, undefined, "Gateway removed.")}><Trash2Icon /></Button>
              </ItemActions>
            </Item>
          ))}
        </div>
      )}
    </Section>
  );
}

function AddGateway() {
  const okayed = useOkayed();
  const { agents } = okayed.snap!;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<(GatewayView & { token: string }) | null>(null);
  const toggle = (o: boolean) => {
    setOpen(o);
    setMade(null);
    setName("");
    setChosen(o && agents.length === 1 ? [agents[0]!.id] : []);
  };
  const add = async () => {
    setBusy(true);
    setMade((await okayed.run<GatewayView & { token: string }>("POST", "/gateways", { name, agents: chosen })) ?? null);
    setBusy(false);
  };
  return (
    <Dialog open={open} onOpenChange={toggle}>
      <DialogTrigger asChild><Button variant="outline" size="sm"><PlusIcon />Add a gateway</Button></DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{made ? `${made.name} is ready` : "Add a gateway"}</DialogTitle>
          <DialogDescription>{made ? "Copy its token now. It's shown only this once." : "It gets a token that can ask what these agents may do, and nothing else."}</DialogDescription>
        </DialogHeader>
        {!made ? (
          <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), void add())}>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name, e.g. API gateway" aria-label="Gateway name" />
            <div className="space-y-1.5">
              <div className="font-medium text-sm">Which agents go through it?</div>
              <ToggleGroup type="multiple" variant="outline" size="sm" spacing={2} className="flex-wrap" value={chosen} onValueChange={setChosen}>
                {agents.map((a) => <ToggleGroupItem key={a.id} value={a.id}><AgentAvatar agent={a.id} className="size-5 text-[10px]" />{agentName(a.id)}</ToggleGroupItem>)}
              </ToggleGroup>
            </div>
            <Button type="submit" disabled={busy || !name.trim() || !chosen.length}>{busy && <Spinner />}Add gateway</Button>
          </form>
        ) : (
          <div className="space-y-3 text-sm">
            <Field label="Token" value={made.token} />
            <Field label="Address" value={`${okayed.session.api || location.origin}/api/u/${okayed.session.userId}`} />
            <p className="text-muted-foreground">Give both to anything that speaks AuthZEN. <a href={DOCS} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">See how it asks</a>.</p>
            <Button onClick={() => toggle(false)}>Done</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
