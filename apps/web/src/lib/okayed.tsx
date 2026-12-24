import type { Card, GrantRecord, RequestRecord, Snapshot } from "@okayed/core";
import { registerPack, registeredPacks } from "@okayed/engine";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AgentLive, HttpLive } from "./live";
import { PasskeyNoResponse, approveWithPasskey, passkeysSupported } from "./passkey";
import { call, serverInfo, type ServerInfo, type Session } from "./session";

interface Okayed {
  session: Session;
  /** What the server offers; null until it has said. */
  server: ServerInfo | null;
  snap: Snapshot | null;
  /** Calls the API; shows `ok` on success or the error; the snapshot arrives by itself. */
  run: <T = unknown>(method: string, path: string, body?: unknown, ok?: string) => Promise<T | undefined>;
  call: <T = unknown>(method: string, path: string, body?: unknown) => Promise<T>;
  /** Approves a card: with a passkey where the browser has one, otherwise a plain okay. */
  approve: (cardId: string, plain?: boolean) => Promise<boolean>;
  deny: (cardId: string) => Promise<boolean>;
  requestByRef: (ref: string) => RequestRecord | undefined;
  card: (id?: string) => Card | undefined;
  grant: (id?: string) => (GrantRecord & { sentence: string }) | undefined;
  signOut: () => void;
  /** Starts the demo over on a fresh account. */
  reset: () => Promise<void>;
}

const Ctx = createContext<Okayed | null>(null);

/** The capability packs the server approves, registered here too, so their actions and resources read the same. */
function adopt(s: Snapshot): Snapshot {
  const have = new Set(registeredPacks().map((p) => p.id));
  for (const p of s.packs ?? []) if (!have.has(p.id)) (registerPack(p), have.add(p.id));
  return s;
}

export function useOkayed(): Okayed {
  const v = useContext(Ctx);
  if (!v) throw new Error("useOkayed outside OkayedProvider");
  return v;
}

/** Keeps the person's snapshot live and offers the actions every view uses. */
export function OkayedProvider({ session, onSignOut, onReset, children }: { session: Session; onSignOut: () => void; onReset: () => Promise<void>; children: ReactNode }) {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [server, setServer] = useState<ServerInfo | null>(null);
  const onSnapshot = useCallback((s: Snapshot) => setSnap(adopt(s)), []);

  useEffect(() => {
    let on = true;
    const ask = (wait: number) => {
      serverInfo(session.api).then(
        (i) => on && setServer(i),
        () => on && setTimeout(() => on && ask(Math.min(wait * 2, 15_000)), wait),
      );
    };
    ask(500);
    return () => void (on = false);
  }, [session.api]);

  useEffect(() => {
    call<Snapshot>(session, "GET", "/state").then((s) => setSnap(adopt(s)), (e: Error) => toast.error(e.message));
  }, [session]);

  const callApi = useCallback(<T,>(method: string, path: string, body?: unknown) => call<T>(session, method, path, body), [session]);
  const run = useCallback(
    async <T,>(method: string, path: string, body?: unknown, ok?: string) => {
      try {
        const out = await call<T>(session, method, path, body);
        if (ok) toast.success(ok);
        return out;
      } catch (e) {
        toast.error((e as Error).message);
        return undefined;
      }
    },
    [session],
  );

  const value = useMemo<Okayed>(
    () => ({
      session,
      server,
      snap,
      run,
      call: callApi,
      approve: async (cardId, plain) => {
        try {
          if (!plain && passkeysSupported()) await approveWithPasskey(session, cardId);
          else await call(session, "POST", `/cards/${cardId}/confirm`, {});
          return true;
        } catch (e) {
          const msg = (e as Error).message;
          toast.error(e instanceof PasskeyNoResponse || !/NotAllowed|cancel|timed out/i.test(msg) ? msg : "Face ID was cancelled.");
          return false;
        }
      },
      deny: async (cardId) => (await run(`POST`, `/cards/${cardId}/deny`)) !== undefined,
      requestByRef: (ref) => snap?.requests.find((r) => r.ref === ref),
      card: (id) => (id ? snap?.cards.find((c) => c.id === id) : undefined),
      grant: (id) => (id ? snap?.grants.find((g) => g.grant.id === id) : undefined),
      signOut: onSignOut,
      reset: onReset,
    }),
    [session, server, snap, run, callApi, onSignOut, onReset],
  );
  const Live = server?.http ? HttpLive : AgentLive;
  return (
    <Ctx.Provider value={value}>
      {server && <Live session={session} onSnapshot={onSnapshot} />}
      {children}
    </Ctx.Provider>
  );
}
