import type { OkayedService } from "@okayed/core";
import type { Database } from "./database.ts";

const PING = 25_000;
/** Streams end now and then, so the browser comes back and proves who it is again. */
const MAX_AGE = 60 * 60_000;

/** A person's snapshot as server-sent events: now, and again after every change, whichever process made it. */
export function liveSnapshots(db: Database, svc: OkayedService, signal: AbortSignal): Response {
  const text = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      let open = true;
      let sending = false;
      let stale = false;
      let soon: ReturnType<typeof setTimeout> | undefined;
      const send = async () => {
        soon = undefined;
        if (sending) return void (stale = true);
        sending = true;
        try {
          do {
            stale = false;
            const snap = await svc.snapshot();
            if (open) c.enqueue(text.encode(`data: ${JSON.stringify(snap)}\n\n`));
          } while (stale && open);
        } catch (e) {
          console.error("live:", (e as Error).message);
          stop();
        } finally {
          sending = false;
        }
      };
      // One action is several writes; they go out as one snapshot.
      const unwatch = db.watch(svc.userId, () => (soon ??= setTimeout(send, 30)));
      const ping = setInterval(() => c.enqueue(text.encode(": ping\n\n")), PING);
      const end = setTimeout(() => stop(), MAX_AGE);
      stop = () => {
        if (!open) return;
        open = false;
        unwatch();
        clearInterval(ping);
        clearTimeout(end);
        clearTimeout(soon);
        try {
          c.close();
        } catch {
          // The browser already hung up.
        }
      };
      signal.addEventListener("abort", () => stop());
      if (signal.aborted) return stop();
      void send();
    },
    cancel: () => stop(),
  });
  // x-accel-buffering: nginx would otherwise hold events back.
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
