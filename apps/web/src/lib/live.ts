import type { Snapshot } from "@okayed/core";
import { useAgent } from "agents/react";
import { useEffect } from "react";
import type { Session } from "./session";

type OnSnapshot = (s: Snapshot) => void;

/** Live state from the person's Durable Object, over the Agents SDK's socket. */
export function AgentLive({ session, onSnapshot }: { session: Session; onSnapshot: OnSnapshot }) {
  const url = new URL(session.api);
  useAgent<Snapshot | null>({
    agent: "okayed-agent",
    name: session.userId,
    host: url.host,
    protocol: url.protocol === "https:" ? "wss" : "ws",
    query: { token: session.ownerToken },
    onStateUpdate: (state: Snapshot | null) => state && onSnapshot(state),
  } as never);
  return null;
}

/** Live state as server-sent events. Read with fetch, so the owner token stays in a header and out of the URL. */
export function HttpLive({ session, onSnapshot }: { session: Session; onSnapshot: OnSnapshot }) {
  useEffect(() => {
    const stop = new AbortController();
    void follow(session, onSnapshot, stop.signal);
    return () => stop.abort();
  }, [session, onSnapshot]);
  return null;
}

/** The server pings every 25 seconds; much longer than that with nothing means the connection is dead. */
const SILENCE = 60_000;

async function follow(s: Session, onSnapshot: OnSnapshot, stopped: AbortSignal): Promise<void> {
  for (let wait = 500; !stopped.aborted; wait = Math.min(wait * 2, 15_000)) {
    const quiet = new AbortController();
    let timer = setTimeout(() => quiet.abort(), SILENCE);
    try {
      const r = await fetch(`${s.api}/api/u/${s.userId}/live`, {
        headers: s.ownerToken ? { authorization: `Bearer ${s.ownerToken}` } : {},
        signal: AbortSignal.any([stopped, quiet.signal]),
      });
      // Signed out or gone: asking again won't help.
      if (r.status === 401 || r.status === 404) return;
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        clearTimeout(timer);
        timer = setTimeout(() => quiet.abort(), SILENCE);
        buffer += value;
        const events = buffer.split("\n\n");
        buffer = events.pop()!;
        for (const e of events) if (e.startsWith("data: ")) onSnapshot(JSON.parse(e.slice(6)) as Snapshot);
        wait = 500;
      }
    } catch {
      // Dropped: try again below.
    } finally {
      clearTimeout(timer);
    }
    if (!stopped.aborted) await new Promise((r) => setTimeout(r, wait));
  }
}
