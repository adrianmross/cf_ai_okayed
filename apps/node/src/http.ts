import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, mcp-protocol-version, mcp-session-id, last-event-id",
  "access-control-expose-headers": "www-authenticate, mcp-session-id",
};

const MAX_BODY = 10 * 1024 * 1024;

export function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return Response.json(body, { status, headers });
}

/** Answers a Node request with a Fetch API handler. `origin` is where the person's browser reaches this server. */
export async function serve(req: IncomingMessage, res: ServerResponse, origin: string, handle: (r: Request) => Promise<Response>): Promise<void> {
  // When the caller hangs up, whatever was being streamed to them stops.
  const gone = new AbortController();
  res.on("close", () => gone.abort());
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) return void res.writeHead(413, { ...CORS, "content-type": "application/json", connection: "close" }).end('{"error":"too large"}');
      chunks.push(c as Buffer);
    }
    const body = size && req.method !== "GET" && req.method !== "HEAD" ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    // Joined, not resolved: a path like //elsewhere must not change the origin.
    const url = `${origin}${req.url?.startsWith("/") ? req.url : "/"}`;
    const out = await handle(new Request(url, { method: req.method ?? "GET", headers, signal: gone.signal, ...(body ? { body } : {}) }));
    res.statusCode = out.status;
    for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
    out.headers.forEach((v, k) => k !== "set-cookie" && res.setHeader(k, v));
    const cookies = out.headers.getSetCookie();
    if (cookies.length) res.setHeader("set-cookie", cookies);
    if (!out.body || req.method === "HEAD") return void res.end();
    res.flushHeaders();
    await pipeline(Readable.fromWeb(out.body as never), res);
  } catch (e) {
    if (gone.signal.aborted) return;
    console.error(e);
    if (res.headersSent) return void res.destroy();
    res.writeHead(500, { "content-type": "application/json", ...CORS }).end('{"error":"internal error"}');
  }
}

/** So many calls per key a minute, counted in this process. */
export class RateLimit {
  private readonly max: number;
  private window = 0;
  private counts = new Map<string, number>();
  constructor(max: number) {
    this.max = max;
  }
  allow(key: string): boolean {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== this.window) {
      this.window = now;
      this.counts = new Map();
    }
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    return n <= this.max;
  }
}
