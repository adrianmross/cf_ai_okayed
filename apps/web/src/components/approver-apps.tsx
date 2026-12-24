import { ActionTile, KeyChip } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@okayed/design/ui/item";
import { CopyIcon, SmartphoneIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useOkayed } from "../lib/okayed";
import { Section } from "./page";

/** Pairs an app on another device that answers approvals with its own key (docs/rules.md, "Approvers"). */
export function ApproverApps() {
  const okayed = useOkayed();
  const [pubkey, setPubkey] = useState("");
  const [name, setName] = useState("");
  const key = pubkey.trim().toLowerCase();
  const address = `${okayed.session.api}/api/u/${okayed.session.userId}`;
  const pair = async () => {
    if (!(await okayed.run("POST", "/approvers", { pubkey: key, name: name.trim() || undefined }, "App paired."))) return;
    setPubkey("");
    setName("");
  };
  return (
    <Section title="Approver apps" description="An app on another device, such as your phone, that can allow or deny for you. It signs each answer with its own key, so pair only an app you control.">
      <div className="space-y-2">
        {okayed.snap?.approvers.map((a) => (
          <Item key={a.pubkey} variant="outline" className="bg-card">
            <ItemMedia><ActionTile tone="policy" icon={<SmartphoneIcon />} size="sm" /></ItemMedia>
            <ItemContent>
              <ItemTitle>{a.name}</ItemTitle>
              <ItemDescription className="flex flex-wrap items-center gap-x-2">Key <KeyChip value={a.pubkey} /> added {new Date(a.createdAt * 1000).toLocaleDateString()}</ItemDescription>
            </ItemContent>
            <ItemActions><Button size="icon-sm" variant="ghost" aria-label={`Unpair ${a.name}`} onClick={() => okayed.run("DELETE", `/approvers/${a.pubkey}`, undefined, "App unpaired.")}><Trash2Icon /></Button></ItemActions>
          </Item>
        ))}
        <form
          className="flex flex-col gap-2 md:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void pair();
          }}
        >
          <Input value={pubkey} onChange={(e) => setPubkey(e.target.value)} placeholder="The app's public key (64 hex characters)" aria-label="The app's public key" className="font-mono md:flex-1" />
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, such as My phone" aria-label="The app's name" className="md:w-56" />
          <Button type="submit" disabled={!/^[0-9a-f]{64}$/.test(key)}>Pair</Button>
        </form>
        <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-sm">
          The app asks for this address: <code className="break-all font-mono text-xs">{address}</code>
          <Button size="icon-sm" variant="ghost" aria-label="Copy the address" onClick={() => void navigator.clipboard.writeText(address).then(() => toast.success("Address copied."), () => toast.error("Couldn't copy it."))}><CopyIcon /></Button>
        </p>
      </div>
    </Section>
  );
}
