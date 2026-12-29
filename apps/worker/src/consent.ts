import { OAuthError, authorizationErrorRedirect, type TokenExchangeCallbackOptions } from "@cloudflare/workers-oauth-provider";
import { accessScopes, actionsFor, approvedAccess, requestedAccess } from "@okayed/interop";
import { CATALOG } from "@okayed/engine";
import { getAgentByName } from "agents";
import type { Env } from "./env.ts";

/**
 * OAuth consent for remote MCP clients. `/authorize` binds a consent to this browser (a cookie from the OAuth
 * library) and hands the person to the web app's Connect screen, which knows who they are. Approving there mints an
 * agent for the client and completes the authorization, so the client's token acts as that agent and nothing more.
 * The scopes the person allows, at most the ones the client asked for, become a limit on that agent.
 */
export async function consent(req: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const url = new URL(req.url);
  if (!oauth) return Response.json({ error: "OAuth isn't configured" }, { status: 501 });

  if (req.method === "GET" && url.pathname === "/authorize") {
    const authReq = await oauth.parseAuthRequest(req);
    const access = requestedAccess(authReq.scope);
    if (!access) return Response.redirect(authorizationErrorRedirect(authReq, "invalid_scope", `okayed offers: ${accessScopes().join(" ")}`), 302);
    const d = await oauth.describeConsent(authReq);
    const tx = await oauth.beginConsent(authReq);
    const to = new URL("/", url);
    const show = new URLSearchParams({ h: tx.handle, client: d.clientName, to: new URL(d.redirectUri).host, scope: access.join(" ") });
    // Each action with its name in words: the page may not know the deployment's own packs.
    for (const act of actionsFor(access)) show.append("act", `${act} ${CATALOG[act]!.noun}`);
    to.hash = `connect?${show}`;
    const headers = new Headers(tx.headers);
    headers.set("location", to.toString());
    return new Response(null, { status: 302, headers });
  }

  const body = (await req.json().catch(() => ({}))) as { h?: unknown; user?: unknown; scope?: unknown };
  const handle = typeof body.h === "string" ? body.h : "";

  if (req.method === "POST" && url.pathname === "/authorize/deny") {
    const denied = await oauth.denyConsent(req, handle);
    return Response.json({ redirectTo: denied.redirectTo }, { headers: denied.headers });
  }

  if (req.method === "POST" && url.pathname === "/authorize/approve") {
    const user = typeof body.user === "string" && /^[0-9a-f]{32}$/.test(body.user) ? body.user : null;
    const token = req.headers.get("authorization")?.replace(/^Bearer /, "") ?? null;
    if (!user) return Response.json({ error: "who is approving?" }, { status: 400 });
    // What the person left on; a page that doesn't send it allows what was asked for.
    const chosen = body.scope;
    if (chosen !== undefined && !(Array.isArray(chosen) && chosen.length && chosen.every((s) => typeof s === "string"))) {
      return Response.json({ error: "choose at least one thing it can ask for" }, { status: 400 });
    }
    const stub = await getAgentByName(env.OkayedAgent, user);
    if (!(await stub.isOwner(token))) return Response.json({ error: "unauthorized" }, { status: 401 });
    const approved = await oauth.approveConsent(req, handle);
    const requested = requestedAccess(approved.request.scope);
    const scope = requested && (chosen ? approvedAccess(requested, chosen as string[]) : requested);
    if (!scope) return Response.json({ error: "that isn't something it asked for" }, { status: 400, headers: approved.headers });
    const client = await oauth.lookupClient(approved.request.clientId);
    const agent = (await stub.mintAgent(client?.clientName ?? "mcp client", scope)) as { id: string; token: string };
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: user,
      metadata: { agent: agent.id, client: client?.clientName ?? null },
      scope,
      props: { userId: user, agentId: agent.id, agentToken: agent.token } satisfies McpProps,
    });
    return Response.json({ redirectTo, agent: agent.id }, { headers: approved.headers });
  }
  return Response.json({ error: "not found" }, { status: 404 });
}

/**
 * The limit is on the agent, so every token of a connection has the same reach. A client asking /token for fewer
 * scopes than the person allowed is refused, rather than handed a token that says less than it can do.
 */
export function keepScope({ scope, requestedScope }: Pick<TokenExchangeCallbackOptions, "scope" | "requestedScope">): void {
  if (actionsFor(requestedScope).length < actionsFor(scope).length) {
    throw new OAuthError("invalid_scope", { description: "Narrow the scope when connecting: a token always carries everything the person allowed" });
  }
}

/** What an MCP session acts as: one agent of one person. Encrypted at rest by the OAuth library. */
export interface McpProps extends Record<string, unknown> {
  userId: string;
  agentId: string;
  agentToken: string;
}
