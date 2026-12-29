import { ActionTile, KeyChip } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@okayed/design/ui/item";
import { CopyIcon, SmartphoneIcon, Trash2Icon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { encode } from "uqr";
import type { Snapshot } from "@okayed/core";
import { useOkayed } from "../lib/okayed";
import { Section } from "./page";

/** A QR code, dark on light in either theme so every camera reads it. */
function Qr({ text, label }: { text: string; label: string }) {
  const { size, path } = useMemo(() => {
    const { size, data } = encode(text, { border: 2 });
    return { size, path: data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join("") };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" className="size-52 rounded-xl bg-white">
      <path d={path} fill="#000" />
    </svg>
  );
}

/** A one-time code the phone scans. It goes once an app has used it, or when it runs out. */
function PairPhone({ address }: { address: string }) {
  const okayed = useOkayed();
  const [invite, setInvite] = useState<{ code: string; exp: number; had: string[] }>();
  const added = invite && okayed.snap?.approvers.find((a) => !invite.had.includes(a.pubkey));
  useEffect(() => {
    if (!invite) return;
    if (added) {
      toast.success(`${added.name} paired.`);
      setInvite(undefined);
      return;
    }
    const timer = setTimeout(() => setInvite(undefined), Math.max(0, invite.exp * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [invite, added]);
  const start = async () => {
    const got = await okayed.run<{ code: string; exp: number }>("POST", "/approvers/invite");
    if (got) setInvite({ ...got, had: okayed.snap?.approvers.map((a) => a.pubkey) ?? [] });
  };
  if (!invite) return <Button onClick={() => void start()}><SmartphoneIcon /> Pair a phone</Button>;
  const link = `${address}#pair=${invite.code}`;
  return (
    <div className="flex flex-col items-start gap-3">
      <Qr text={link} label="Pairing code" />
      <p className="text-muted-foreground text-sm">Scan this in your approver app. It works once, for ten minutes.</p>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success("Code copied."), () => toast.error("Couldn't copy it."))}><CopyIcon /> Copy</Button>
        <Button size="sm" variant="ghost" onClick={() => setInvite(undefined)}>Hide</Button>
      </div>
    </div>
  );
}

/** What's known about an app's second key. Hardware is said only when the phone's maker vouched for it. */
function secondKeyText(keys: NonNullable<Snapshot["approvers"][number]["keys"]>): string {
  const [k] = keys;
  if (!k) return "";
  const where = k.hardware ? "Its key is locked in the phone's secure hardware." : k.synced ? "Its passkey may sync to your other devices." : "Nothing shows where its second key is kept.";
  return k.asks ? `Checks your face, fingerprint or passcode before each allow. ${where}` : where;
}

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
              {!!a.keys?.length && <ItemDescription>{secondKeyText(a.keys)}</ItemDescription>}
            </ItemContent>
            <ItemActions><Button size="icon-sm" variant="ghost" aria-label={`Unpair ${a.name}`} onClick={() => okayed.run("DELETE", `/approvers/${a.pubkey}`, undefined, "App unpaired.")}><Trash2Icon /></Button></ItemActions>
          </Item>
        ))}
        <PairPhone address={address} />
        <details className="space-y-2">
          <summary className="cursor-pointer py-1 text-muted-foreground text-sm">Pair by key instead</summary>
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
        </details>
      </div>
    </Section>
  );
}
