import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".map": "application/json",
  ".wasm": "application/wasm",
};

/**
 * What the site's pages may load: their own files, this server and Turnstile, and no script written into the page. Keep it
 * the same as apps/web/public/_headers, which Cloudflare reads.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const HEADERS = { "content-security-policy": CSP, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY" };

/** The built site (`pnpm build:site`): the web app, the playground and the component registry. */
export function siteHandler(dir: string): (req: Request) => Promise<Response> {
  const root = resolve(dir);

  const find = async (path: string): Promise<string | null> => {
    const file = resolve(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return null;
    const s = await stat(file).catch(() => null);
    if (s?.isFile()) return file;
    return s?.isDirectory() ? find(join(path, "index.html")) : null;
  };

  return async (req) => {
    if (req.method !== "GET" && req.method !== "HEAD") return Response.json({ error: "not found" }, { status: 404 });
    const url = new URL(req.url);
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return Response.json({ error: "bad path" }, { status: 400 });
    }
    if (path.includes("\0")) return Response.json({ error: "bad path" }, { status: 400 });
    // Its scripts are relative, so the playground needs its slash.
    if (path === "/playground") return new Response(null, { status: 307, headers: { location: "/playground/" } });
    const found = await find(path);
    // A missing file is missing; any other path is the web app's.
    if (!found && extname(path)) return Response.json({ error: "not found" }, { status: 404 });
    const file = found ?? (await find("/index.html"));
    if (!file) return Response.json({ error: "the web app isn't built here (pnpm build:site)" }, { status: 404 });
    const headers: Record<string, string> = { ...HEADERS, "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": /[\\/]assets[\\/]/.test(file) ? "public, max-age=31536000, immutable" : "no-cache" };
    // The registry's items name each other by URL; the build leaves a placeholder for the origin.
    if (path.startsWith("/r/") && file.endsWith(".json")) return new Response((await readFile(file, "utf8")).replaceAll("__OKAYED_ORIGIN__", url.origin), { headers });
    return new Response(new Uint8Array(await readFile(file)), { headers });
  };
}
