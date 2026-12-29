import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

// Keeps what's behind an online seal for ten minutes, in this process's memory, standing in for the okayed that would
// (docs/handoff.md). The page that shows the seal puts it here locked, so there's nothing for this to read.

const LIFE = 600_000;
const MOST = 200_000;
const HELD = 200;

function keep() {
  const held = new Map<string, { body: string; until: number }>();
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const address = /^\/handoff\/([0-9a-f]{32})$/.exec(req.url ?? "")?.[1];
    if (!address) return next();
    const answer = (code: number, body = "{}") => res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }).end(body);
    for (const [k, v] of held) if (v.until < Date.now()) held.delete(k);
    if (req.method === "GET") return held.has(address) ? answer(200, held.get(address)!.body) : answer(404);
    if (req.method !== "PUT") return answer(405);
    let body = "";
    for await (const some of req) if ((body += some).length > MOST) return answer(413);
    if (!held.has(address) && held.size >= HELD) held.delete(held.keys().next().value!);
    held.set(address, { body, until: Date.now() + LIFE });
    answer(200);
  };
}

export const keeper = (): Plugin => ({
  name: "okayed-keeper",
  configureServer: (server) => void server.middlewares.use(keep()),
  configurePreviewServer: (server) => void server.middlewares.use(keep()),
});
