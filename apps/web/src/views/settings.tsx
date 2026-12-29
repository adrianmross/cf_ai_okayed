import { ActionTile, Loading, AgentAvatar, ApprovalCard, KeyChip, More, MoreList, agentName, type ApprovalFlow, type ApprovalLayout } from "@okayed/design/okayed";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { Button } from "@okayed/design/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@okayed/design/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@okayed/design/ui/dropdown-menu";
import { Input } from "@okayed/design/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@okayed/design/ui/item";
import { Spinner } from "@okayed/design/ui/spinner";
import { ChevronRightIcon, CopyIcon, PlugIcon, PlusIcon, UserRoundKeyIcon, ShieldCheckIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ApproverApps } from "../components/approver-apps";
import { Gateways } from "../components/gateways";
import { OwnChecks } from "../components/own-checks";
import { Page, Section } from "../components/page";
import { useOkayed } from "../lib/okayed";
import { useApprovalStyle } from "../lib/style";
import { passkeysSupported, setUpPasskey } from "../lib/passkey";

export function SettingsView() {
  const okayed = useOkayed();
  const snap = okayed.snap;
  const [busy, setBusy] = useState(false);
  if (!snap) return <Page title="Settings"><Loading /></Page>;
  const setUp = async () => {
    setBusy(true);
    try {
      await setUpPasskey(okayed.session);
      toast.success("Your passkey is ready.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page title="Settings">
      <div className="space-y-10">
        <Section title="Passkey" description="It signs each thing you allow, and only that. On this device that may be Face ID, Touch ID or a security key.">
          <div className="space-y-2">
            {snap.passkeys.map((p) => (
              <Item key={p.id} variant="outline" className="bg-card">
                <ItemMedia><ActionTile tone="policy" icon={<UserRoundKeyIcon />} size="sm" /></ItemMedia>
                <ItemContent>
                  <ItemTitle>{p.name}</ItemTitle>
                  <ItemDescription>Added {new Date(p.createdAt * 1000).toLocaleDateString()}</ItemDescription>
                </ItemContent>
                <ItemActions><Button size="icon-sm" variant="ghost" aria-label="Remove passkey" onClick={() => okayed.run("DELETE", `/passkeys/${p.id}`, undefined, "Passkey removed.")}><Trash2Icon /></Button></ItemActions>
              </Item>
            ))}
            {passkeysSupported() ? (
              <Button variant={snap.passkeys.length ? "outline" : "default"} onClick={setUp} disabled={busy}>{busy ? <Spinner /> : <UserRoundKeyIcon />}{snap.passkeys.length ? "Add another" : "Set up a passkey"}</Button>
            ) : (
              <p className="text-muted-foreground text-sm">This browser has no passkeys, so a tap allows.</p>
            )}
          </div>
        </Section>

        <ApproverApps />

        <ApprovalButtons />

        <OwnChecks />

        <Gateways />

        <Section title="Agents" description="Who can ask you for permission. Connect your own over MCP." action={<AddAgent />}>
          <div className="space-y-2">
            {[...new Set(["agent:assistant", ...snap.targets.agents, ...snap.agents.map((a) => a.id)])].map((id) => (
              <Item key={id} variant="outline" className="bg-card">
                <ItemMedia><AgentAvatar agent={id} /></ItemMedia>
                <ItemContent>
                  <ItemTitle>{agentName(id)}</ItemTitle>
                  <ItemDescription>{(() => {
                    const a = snap.agents.find((x) => x.id === id);
                    if (!a) return "In Chat";
                    const how = a.workload ? a.workload.subject : "With a token";
                    return a.groups?.length ? `${how} · in ${a.groups.join(", ")}` : how;
                  })()}</ItemDescription>
                </ItemContent>
                {snap.agents.some((a) => a.id === id) && (
                  <ItemActions><Button size="sm" variant="ghost" onClick={() => okayed.run("DELETE", `/agents/${encodeURIComponent(id)}`, undefined, "Agent disconnected.")}>Disconnect</Button></ItemActions>
                )}
              </Item>
            ))}
          </div>
        </Section>

        <Section title="Account">
          <MoreList>
            {!okayed.session.access && (
              <More title="Use this account elsewhere">
                <p className="text-muted-foreground text-sm">Choose “Use an existing account” on the home page of another browser, and enter these. Anyone with the token can use your account, so keep it like a password.</p>
                <AccountKeys />
              </More>
            )}
            {!okayed.session.access && <ResetDemo />}
            <More title="Advanced">
              <dl className="grid gap-x-6 gap-y-2 text-sm md:grid-cols-[max-content_1fr]">
                <dt className="text-muted-foreground">Account</dt>
                <dd><KeyChip value={snap.userId} /></dd>
                <dt className="text-muted-foreground">Signing key</dt>
                <dd><KeyChip value={snap.issuer} /></dd>
                <dt className="text-muted-foreground">Server</dt>
                <dd className="break-all font-mono text-xs">{okayed.session.api}</dd>
                <dt className="text-muted-foreground">Reads your words with</dt>
                <dd>{snap.drafter}</dd>
              </dl>
              <a href="/playground/#orgs" className="inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline">Company sign-in<ChevronRightIcon className="size-4" /></a>
            </More>
            <SignOut />
          </MoreList>
        </Section>
      </div>
    </Page>
  );
}

/** What it takes to get back into this account. */
function AccountKeys() {
  const { session } = useOkayed();
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied.`), () => toast.error("Couldn't copy here."));
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" onClick={() => copy(session.userId, "Account id")}><CopyIcon />Copy account id</Button>
      <Button size="sm" variant="outline" onClick={() => copy(session.ownerToken, "Account token")}><CopyIcon />Copy account token</Button>
    </div>
  );
}

/** Signing out forgets the token, and nothing else can bring it back, so say so first. */
function SignOut() {
  const okayed = useOkayed();
  const row = "flex min-h-12 w-full items-center px-4 text-left font-medium text-sm outline-none hover:bg-muted/40 focus-visible:bg-muted/40";
  if (okayed.session.access) return <button type="button" onClick={okayed.signOut} className={row}>Sign out</button>;
  return (
    <Dialog>
      <DialogTrigger className={row}>Sign out</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Sign out of this browser?</DialogTitle>
          <DialogDescription>You'll need your account id and token to come back. okayed can't recover them, so save both first.</DialogDescription>
        </DialogHeader>
        <AccountKeys />
        <Button variant="destructive" onClick={okayed.signOut}>Sign out</Button>
      </DialogContent>
    </Dialog>
  );
}

/** Everything back to the start: a fresh demo account, after taking back what the old one's agents hold. */
function ResetDemo() {
  const okayed = useOkayed();
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    setBusy(true);
    try {
      await okayed.reset();
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog>
      <DialogTrigger className="flex min-h-12 w-full items-center px-4 text-left font-medium text-sm outline-none hover:bg-muted/40 focus-visible:bg-muted/40">Reset demo</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reset the demo?</DialogTitle>
          <DialogDescription>Your chat, rules, permissions, history and passkeys are cleared.</DialogDescription>
        </DialogHeader>
        <Button variant="destructive" onClick={reset} disabled={busy}>{busy && <Spinner />}Reset everything</Button>
      </DialogContent>
    </Dialog>
  );
}

/** How approval cards decide, on this device: the layout of the buttons, and tap, swipe or hold-and-slide. */
function ApprovalButtons() {
  const [style, setStyle] = useApprovalStyle();
  const [log, setLog] = useState("");
  const [trying, setTrying] = useState(false);
  const days = (t?: number | null) => (t === undefined ? "opens the editor" : t === null ? "with no end" : t >= 86400 ? `for ${t / 86400} day${t === 86400 ? "" : "s"}` : `for ${t / 3600} hour${t === 3600 ? "" : "s"}`);
  return (
    <Section
      title="Approvals"
      description="Swipe right to allow. Hold Always or Deny to choose how long."
    >
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" variant="outline" value={style.flow === "swipe" ? "swipe" : "tap"} onValueChange={(v) => v && setStyle({ ...style, flow: v as ApprovalFlow })} aria-label="To decide">
          <ToggleGroupItem value="swipe">Swipe</ToggleGroupItem>
          <ToggleGroupItem value="tap">Buttons</ToggleGroupItem>
        </ToggleGroup>
        {style.flow !== "swipe" && (
          <ToggleGroup type="single" variant="outline" value={style.layout} onValueChange={(v) => v && setStyle({ ...style, layout: v as ApprovalLayout })} aria-label="Buttons">
            <ToggleGroupItem value="stack">Stacked</ToggleGroupItem>
            <ToggleGroupItem value="row">In a row</ToggleGroupItem>
          </ToggleGroup>
        )}
        <Button variant="ghost" aria-expanded={trying} onClick={() => setTrying(!trying)}>{trying ? "Done" : "Try it"}</Button>
      </div>
      {trying && (
        <div className="max-w-md space-y-3 pt-1">
          <ApprovalCard
            agent="agent:assistant"
            act="site.deploy"
            res={["site:example.com/production"]}
            uses={1}
            ttl={1800}
            when={[]}
            risk="high"
            why="I want to ship the latest build to production."
            state="pending"
            aura
            className="max-sm:mt-20"
            passkey="ready"
            layout={style.layout}
            flow={style.flow}
            onApprove={() => setLog("Allowed once.")}
            onDeny={() => setLog("Denied.")}
            onAlwaysAllow={(t) => setLog(`Always allow: ${days(t)}.`)}
            onBlock={(t) => setLog(`Block: ${days(t)}.`)}
          />
          <p className="min-h-5 text-center text-muted-foreground text-sm" aria-live="polite">{log}</p>
        </div>
      )}
    </Section>
  );
}

/** Two ways in for an agent, behind one button. */
function AddAgent() {
  const [adding, setAdding] = useState<"agent" | "workflow" | null>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button variant="outline" size="sm"><PlusIcon />Add</Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setAdding("agent")}><PlugIcon />Connect an agent</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setAdding("workflow")}><ShieldCheckIcon />Trust a workflow</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConnectAgent open={adding === "agent"} setOpen={(o) => setAdding(o ? "agent" : null)} />
      <TrustWorkload open={adding === "workflow"} setOpen={(o) => setAdding(o ? "workflow" : null)} />
    </>
  );
}

const GITHUB_ACTIONS = "https://token.actions.githubusercontent.com";

/**
 * Trust a CI workflow (or any workload) to act as an agent by the identity token its platform gives it: nothing to
 * store in CI, and the token lives minutes.
 */
function TrustWorkload({ open, setOpen }: { open: boolean; setOpen: (o: boolean) => void }) {
  const okayed = useOkayed();
  const [issuer, setIssuer] = useState(GITHUB_ACTIONS);
  const [subject, setSubject] = useState("");
  const [name, setName] = useState("");
  const audience = okayed.session.api;
  const save = async () => {
    if ((await okayed.run("POST", "/trusts", { issuer, subject, audience, name: name || undefined }, "Trusted. It can ask for permission now.")) !== undefined) setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Trust a workflow</DialogTitle>
          <DialogDescription>It signs in with its own short-lived token, so there's no secret to store.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), void save())}>
          <ToggleGroup type="single" variant="outline" size="sm" value={issuer === GITHUB_ACTIONS ? "gha" : "other"} onValueChange={(v) => v && setIssuer(v === "gha" ? GITHUB_ACTIONS : "https://")}>
            <ToggleGroupItem value="gha">GitHub Actions</ToggleGroupItem>
            <ToggleGroupItem value="other">Another OIDC issuer</ToggleGroupItem>
          </ToggleGroup>
          {issuer !== GITHUB_ACTIONS && <Input value={issuer} onChange={(e) => setIssuer(e.target.value)} placeholder="https://issuer.example" aria-label="Issuer" />}
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder={issuer === GITHUB_ACTIONS ? "repo:owner/name:ref:refs/heads/main" : "the token's subject (* for any run of characters)"} aria-label="Subject" className="font-mono text-xs" />
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Agent name, e.g. release workflow" aria-label="Agent name" />
          <p className="text-muted-foreground text-xs">
            In the workflow, ask for an ID token with the audience <span className="font-mono">{audience}</span> and send it as the bearer token.
            {issuer === GITHUB_ACTIONS && " It needs permissions: id-token: write."}
          </p>
          <Button type="submit" disabled={!subject.trim() || !/^https:\/\/\S+/.test(issuer)}>Trust it</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConnectAgent({ open, setOpen }: { open: boolean; setOpen: (o: boolean) => void }) {
  const okayed = useOkayed();
  const [name, setName] = useState("");
  const [minted, setMinted] = useState<{ id: string; token: string } | null>(null);
  const config = minted
    ? JSON.stringify({ mcpServers: { okayed: { command: "node", args: ["okayed/apps/mcp/src/main.ts"], env: { OKAYED_API: okayed.session.api, OKAYED_USER: okayed.session.userId, OKAYED_TOKEN: minted.token } } } }, null, 2)
    : "";
  const remote = `${okayed.session.api}/mcp`;
  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), !o && (setMinted(null), setName("")))}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect an agent</DialogTitle>
          <DialogDescription>Add this URL to Claude, Cursor or any MCP client.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 rounded-xl border p-3">
          <div className="flex gap-2">
            <Input readOnly value={remote} className="font-mono text-xs" aria-label="MCP server URL" />
            <Button variant="secondary" size="sm" onClick={() => navigator.clipboard.writeText(remote).then(() => toast.success("Copied."), () => toast.error("Couldn't copy; select the text instead."))}><CopyIcon />Copy</Button>
          </div>
        </div>
        <p className="font-medium text-sm">Or a local one, with a token</p>
        {!minted ? (
          <form className="flex gap-2" onSubmit={async (e) => (e.preventDefault(), setMinted((await okayed.run<{ id: string; token: string }>("POST", "/agents", { name })) ?? null))}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Agent name, e.g. ci-bot" aria-label="Agent name" />
            <Button type="submit" disabled={!name.trim()}>Connect</Button>
          </form>
        ) : (
          <div className="space-y-2">
            <p className="text-sm">Add this to your agent's MCP settings:</p>
            <pre className="max-h-64 overflow-auto rounded-xl bg-muted/60 p-3 font-mono text-xs">{config}</pre>
            <Button variant="secondary" size="sm" onClick={() => navigator.clipboard.writeText(config).then(() => toast.success("Copied."), () => toast.error("Couldn't copy; select the text instead."))}><CopyIcon />Copy</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
