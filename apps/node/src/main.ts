#!/usr/bin/env node
// okayed on Node: node apps/node/src/main.ts (Node 22.18+ runs the TypeScript as is). docs/self-hosting.md has every
// setting; only OKAYED_SECRET is required.

import { fileURLToPath } from "node:url";
import { connectorsFromEnv } from "@okayed/connectors";
import { readOrgPolicy } from "@okayed/interop";
import { okayedServer } from "./server.ts";

const env = process.env;
const flag = (v: string | undefined) => v === "1" || v === "true";
const count = (name: string): number | undefined => {
  if (!env[name]) return undefined;
  const n = Number(env[name]);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number`);
  return n;
};

function start() {
  const policy = readOrgPolicy(env.ORG_POLICY);
  const subject = env.SCIM_SUBJECT === "userName" || env.SCIM_SUBJECT === "id" ? env.SCIM_SUBJECT : "externalId";
  return okayedServer({
    secret: env.OKAYED_SECRET ?? "",
    db: env.DATABASE_URL || env.OKAYED_DB || "okayed.sqlite",
    ...(env.PUBLIC_URL ? { publicUrl: env.PUBLIC_URL } : {}),
    site: env.SITE_DIR ?? fileURLToPath(new URL("../../web/dist", import.meta.url)),
    proxies: count("TRUST_PROXY") ?? 0,
    origins: (env.WEB_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    ...(env.OIDC_ISSUER && env.OIDC_AUDIENCE ? { oidc: { issuer: env.OIDC_ISSUER, audience: env.OIDC_AUDIENCE } } : {}),
    ...(env.DRAFT_BASE_URL && env.MODEL ? { model: { baseUrl: env.DRAFT_BASE_URL, model: env.MODEL, ...(env.DRAFT_API_KEY ? { apiKey: env.DRAFT_API_KEY } : {}) } } : {}),
    ...(policy || env.SCIM_TOKEN ? { org: { ...(policy ? { policy } : {}), ...(env.SCIM_TOKEN ? { scimToken: env.SCIM_TOKEN } : {}), subject } } : {}),
    limits: { signups: count("SIGNUP_LIMIT"), agent: count("AGENT_LIMIT"), chat: count("CHAT_LIMIT"), verify: count("VERIFY_LIMIT") },
    allowPrivate: flag(env.ALLOW_PRIVATE_URLS),
    demo: env.DEMO !== "0",
    openSignup: flag(env.OPEN_SIGNUP),
    env,
  });
}

let server: ReturnType<typeof start>;
try {
  server = start();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
if (!env.TOOL_ACCOUNTS && connectorsFromEnv(env).length) console.warn("No account may use this server's credentials yet: set TOOL_ACCOUNTS (docs/self-hosting.md).");
const port = count("PORT") ?? 8788;
server.listen(port, () => console.log(`okayed on Node: ${env.PUBLIC_URL ?? `http://localhost:${port}`}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    // Live streams never end by themselves.
    setTimeout(() => server.closeAllConnections(), 2000).unref();
  });
}
