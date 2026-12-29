import { ApproverError, joinUrl, pairChallenge, readAddress, readPairingLink, type ApprovalCheck, type CheckedApproval, type Verdict } from "@okayed/approver";
import { canUsePasskey, createPasskey } from "@okayed/approver/passkey";
import type { ApprovalState } from "@okayed/design/okayed";
import { Button } from "@okayed/design/ui/button";
import { Input } from "@okayed/design/ui/input";
import { CopyIcon, Trash2Icon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Request, Unreadable } from "./request";
import { approverFor, loadPairings, nextKey, publicKey, replaceNextKey, savePairings, type Pairing } from "./store";

const POLL_MS = 3000;
const said = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const hostOf = (address: string) => new URL(address).host;

export function App() {
  const [pairings, setPairings] = useState(loadPairings);
  const change = (next: Pairing[]) => {
    savePairings(next);
    setPairings(next);
  };
  return (
    <main className="mx-auto w-full max-w-md space-y-8 px-4 py-10">
      <header>
        <h1 className="font-semibold text-3xl tracking-tight">Approver</h1>
        <p className="mt-1 text-muted-foreground">See what your agents ask for, and answer from here.</p>
      </header>
      {pairings.map((p) => <Inbox key={p.address} pairing={p} onRemove={() => change(pairings.filter((x) => x !== p))} />)}
      <Pair open={!pairings.length} onPair={(p) => change([...pairings.filter((x) => x.address !== p.address), p])} />
    </main>
  );
}

/** What one okayed is waiting on, and what was answered since this page opened. */
function Inbox({ pairing, onRemove }: { pairing: Pairing; onRemove: () => void }) {
  const [waiting, setWaiting] = useState<ApprovalCheck[] | null>(null);
  const [answered, setAnswered] = useState<{ request: CheckedApproval; state: ApprovalState }[]>([]);
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState("");
  // Answers given here, so a poll already on its way can't bring a card back.
  const done = useRef(new Set<string>());

  const load = useCallback(async () => {
    try {
      const all = await approverFor(pairing).inbox();
      setWaiting(all.filter((r) => !r.card || !done.current.has(r.card)));
      setProblem("");
    } catch (e) {
      setProblem(e instanceof ApproverError && e.status === 403 ? "This okayed no longer knows this app. Remove it here and pair again." : said(e));
    }
  }, [pairing]);

  useEffect(() => {
    void load();
    const again = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = setInterval(again, POLL_MS);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [load]);

  const answer = async (request: CheckedApproval, verdict: Verdict) => {
    setSending(request.card);
    try {
      await approverFor(pairing).answer(request, verdict);
      done.current.add(request.card);
      setWaiting((w) => w?.filter((r) => r.card !== request.card) ?? null);
      setAnswered((a) => [{ request, state: verdict === "allow" ? "approved" : "denied" }, ...a]);
    } catch (e) {
      toast.error(said(e));
      void load();
    } finally {
      setSending("");
    }
  };

  return (
    <section className="space-y-5" aria-label={hostOf(pairing.address)}>
      <div className="flex items-center justify-between">
        <h2 className="font-medium text-muted-foreground text-sm">{hostOf(pairing.address)}</h2>
        <Button size="icon-sm" variant="ghost" aria-label={`Remove ${hostOf(pairing.address)}`} onClick={onRemove}><Trash2Icon /></Button>
      </div>
      {problem && <p role="alert" className="text-deny text-sm">{problem}</p>}
      {waiting?.map((r, i) => (r.ok ? <Request key={r.card} request={r} state={sending === r.card ? "approving" : "pending"} onAnswer={(v) => void answer(r, v)} /> : <Unreadable key={r.card ?? i} request={r} />))}
      {waiting?.length === 0 && !problem && <p className="rounded-[26px] border border-dashed p-8 text-center text-muted-foreground">Nothing is waiting for you.</p>}
      {answered.map((a) => <Request key={a.request.card} request={a.request} state={a.state} onAnswer={() => undefined} />)}
    </section>
  );
}

/** Pairing, with the link behind the code okayed shows. By hand is for an okayed that can't show one. */
function Pair({ open, onPair }: { open: boolean; onPair: (p: Pairing) => void }) {
  const [key, setKey] = useState(nextKey);
  const paired = (p: Pairing) => {
    onPair(p);
    setKey(replaceNextKey());
  };
  return (
    <details open={open} className="rounded-[26px] border bg-card p-5">
      <summary className="cursor-pointer font-semibold">Pair with an okayed</summary>
      <PairByLink secret={key} onPair={paired} />
      <details className="mt-5 text-sm">
        <summary className="cursor-pointer text-muted-foreground">Pair by key instead</summary>
        <PairByKey secret={key} onPair={paired} />
      </details>
    </details>
  );
}

function PairByLink({ secret, onPair }: { secret: string; onPair: (p: Pairing) => void }) {
  const [link, setLink] = useState("");
  const [canAsk, setCanAsk] = useState(false);
  const [ask, setAsk] = useState(true);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => void canUsePasskey().then(setCanAsk), []);

  const pair = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const { address, code } = readPairingLink(link);
      const made = canAsk && ask ? await createPasskey(pairChallenge({ url: joinUrl(address), pubkey: publicKey(secret), code, alg: "webauthn-p256" }), `okayed at ${hostOf(address)}`) : undefined;
      const p: Pairing = { address, key: secret, ...(made ? { passkey: made.passkey } : {}) };
      await approverFor(p).join(code, { name: "Sample approver", ...(made ? { keys: [made.second] } : {}) });
      onPair(p);
      setLink("");
    } catch (err) {
      setProblem(said(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mt-4 space-y-3 text-sm" onSubmit={(e) => void pair(e)}>
      <label htmlFor="link" className="block">In okayed, open Settings, then Approver apps. Choose Pair a phone, then Copy, and paste the link here.</label>
      <Input id="link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…#pair=…" autoComplete="off" inputMode="url" />
      {canAsk && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 size-4 accent-current" checked={ask} onChange={(e) => setAsk(e.target.checked)} />
          <span>Ask for my face, fingerprint or passcode each time I allow something</span>
        </label>
      )}
      {problem && <p role="alert" className="text-deny">{problem}</p>}
      <Button type="submit" className="w-full" disabled={busy || !link.trim()}>{busy ? "Pairing…" : "Pair"}</Button>
    </form>
  );
}

/** By hand: okayed gets this app's public key, and the app gets okayed's address. There's no second key this way. */
function PairByKey({ secret, onPair }: { secret: string; onPair: (p: Pairing) => void }) {
  const [address, setAddress] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const pub = publicKey(secret);

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const p = { address: readAddress(address), key: secret };
      await approverFor(p).inbox();
      onPair(p);
      setAddress("");
    } catch (err) {
      setProblem(err instanceof ApproverError && err.status === 403 ? "That okayed doesn't know this key yet. Do step 1 first." : said(err));
    } finally {
      setBusy(false);
    }
  };

  return (
      <ol className="mt-4 space-y-5 text-sm">
        <li className="space-y-2">
          <p>1. In okayed, open Settings, then Approver apps. Paste this key and pair it.</p>
          <div className="flex items-center gap-2 rounded-xl bg-muted p-3">
            <code data-testid="public-key" className="min-w-0 flex-1 break-all font-mono text-xs">{pub}</code>
            <Button size="icon-sm" variant="ghost" aria-label="Copy the key" onClick={() => void navigator.clipboard.writeText(pub).then(() => toast.success("Key copied."), () => toast.error("Couldn't copy it."))}><CopyIcon /></Button>
          </div>
        </li>
        <li>
          <form className="space-y-2" onSubmit={(e) => void connect(e)}>
            <label htmlFor="address">2. Copy the address shown there, and paste it here.</label>
            <Input id="address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://…/api/u/…" autoComplete="off" inputMode="url" />
            {problem && <p role="alert" className="text-deny">{problem}</p>}
            <Button type="submit" className="w-full" disabled={busy || !address.trim()}>{busy ? "Connecting…" : "Connect"}</Button>
          </form>
        </li>
      </ol>
  );
}
