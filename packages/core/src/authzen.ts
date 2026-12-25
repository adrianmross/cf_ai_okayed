import { CATALOG, canonRes, fitsAction, kindOf, parseRes } from "@okayed/engine";
import type { ApiHooks } from "./http.ts";
import { bearerOf } from "./identity.ts";
import { OkayedError, type RequestRecord } from "./records.ts";
import type { Asker, OkayedService } from "./service.ts";

/**
 * okayed as an AuthZEN policy decision point (OpenID Authorization API 1.0): a gateway or an app asks "may this agent
 * do this to that?" and gets yes or no. The questions are the ones okayed sends to people's own checks.
 *
 * A yes means go ahead now, so each yes is one use of a permission: it's recorded, and it counts toward limits.
 *
 * "Ask me" is a no that says it can be asked for, from AuthZEN's draft Access Request and Approval Profile. okayed has
 * already asked the person by then. The caller may follow the request, or just ask the same question again later.
 */

const EVALUATION = "/access/v1/evaluation";
const REQUESTS = "/access/v1/requests";
/** Seconds between looks at a request that's waiting for the person. */
const RETRY = 5;

export const isAuthzen = (path: string): boolean => path.startsWith("/access/v1/");

/** The person whose metadata `/.well-known/authzen-configuration/api/u/<user>` asks for, or null for any other path. */
export const authzenUser = (pathname: string): string | null => /^\/\.well-known\/authzen-configuration\/api\/u\/([0-9a-f]{32})$/.exec(pathname)?.[1] ?? null;

/** What that document says about the okayed at `base`, e.g. `https://host/api/u/<user>`. */
export function authzenMetadata(base: string): Record<string, unknown> {
  return {
    policy_decision_point: base,
    access_evaluation_endpoint: base + EVALUATION,
    access_request_endpoint: base + REQUESTS,
    capabilities: ["urn:openid:authzen:capability:access-request"],
  };
}

/** A refusal of the call itself, as opposed to a "no" about what the agent wants to do. */
class Refused extends Error {
  readonly status: number;
  /** The profile's name for the problem, on the request endpoint. */
  readonly type: string | undefined;
  constructor(status: number, message: string, type?: string) {
    super(message);
    this.status = status;
    this.type = type;
  }
}

interface Question {
  agent: string;
  act: string;
  resource: { type: string; id: string };
  context: Record<string, unknown>;
}

const iso = (unix: number) => new Date(unix * 1000).toISOString();
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

async function readObject(req: Request): Promise<Record<string, unknown>> {
  const body: unknown = await req.json().catch(() => undefined);
  if (!isObject(body)) throw new Refused(400, "the body must be a JSON object");
  return body;
}

function readQuestion(b: Record<string, unknown>): Question & { subjectType: string } {
  const field = (of: string, name: string): string => {
    const o = b[of];
    const v = isObject(o) ? o[name] : undefined;
    if (typeof v !== "string" || !v) throw new Refused(400, `${of}.${name} is required`);
    return v;
  };
  if (b.context !== undefined && !isObject(b.context)) throw new Refused(400, "context must be an object");
  return {
    subjectType: field("subject", "type"),
    agent: field("subject", "id"),
    act: field("action", "name"),
    resource: { type: field("resource", "type"), id: field("resource", "id") },
    context: b.context ?? {},
  };
}

/** Why okayed can't decide about this, or null. Whatever it doesn't know is a no. */
function unknown(q: Question): string | null {
  if (!Object.hasOwn(CATALOG, q.act)) return `okayed has no action called "${q.act}"`;
  const res = canonRes(q.resource.id);
  if (!res || !fitsAction(q.act, res)) return `"${q.resource.id}" is not an exact resource for ${q.act}`;
  const kind = kindOf(parseRes(res)!);
  return kind === q.resource.type ? null : `"${q.resource.id}" is a ${kind}, not a ${q.resource.type}`;
}

/** Answers `/access/v1/…` for one person. `base` is this okayed's public address. */
export async function handleAuthzen(svc: OkayedService, req: Request, path: string, base: string, h: ApiHooks): Promise<Response> {
  const headers: Record<string, string> = { "cache-control": "no-store" };
  const requestId = req.headers.get("x-request-id");
  if (requestId) headers["x-request-id"] = requestId;
  const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { ...headers, "content-type": "application/json", ...extra } });
  try {
    const asker = await svc.askerFor(bearerOf(req));
    if (!asker) throw new Refused(401, "a gateway's or an agent's token is required");
    const mayAskFor = async (agent: string) => {
      // The same words whether the agent doesn't exist or isn't this caller's, so a caller can't find out which.
      if (!asker.agents.includes(agent)) throw new Refused(403, `this token can't ask for ${agent}`);
      if (h.allowAgent && !(await h.allowAgent(agent))) throw new Refused(429, "too many requests; slow down");
    };
    const r = `${req.method} ${path}`;
    if (r === `POST ${EVALUATION}`) return reply(await evaluation(svc, await readObject(req), asker, mayAskFor, base, h));
    if (r === `POST ${REQUESTS}`) return await submission(svc, await readObject(req), mayAskFor, base, reply);
    const one = req.method === "GET" && path.startsWith(`${REQUESTS}/`) ? path.slice(REQUESTS.length + 1) : null;
    if (one !== null) {
      const rec = await svc.request(one);
      if (!rec?.cardId || !asker.agents.includes(rec.request.aud)) throw new Refused(404, "no such request", "unknown_task");
      await mayAskFor(rec.request.aud);
      return await task(svc, rec, base, reply);
    }
    throw new Refused(404, "not found");
  } catch (e) {
    const known = e instanceof Refused || e instanceof OkayedError;
    if (!known) console.error(e);
    const status = known ? e.status : 500;
    const message = known ? e.message : "internal error";
    const extra: Record<string, string> = status === 401 ? { "www-authenticate": 'Bearer realm="okayed"' } : {};
    if (path.startsWith(REQUESTS)) {
      const type = e instanceof Refused && e.type ? `urn:okayed:${e.type}` : "about:blank";
      const code = e instanceof Refused && e.type ? { code: e.type } : {};
      return reply({ type, title: message, status, ...code }, status, { ...extra, "content-type": "application/problem+json" });
    }
    return new Response(message, { status, headers: { ...headers, ...extra, "content-type": "text/plain; charset=utf-8" } });
  }
}

async function evaluation(svc: OkayedService, b: Record<string, unknown>, asker: Asker, mayAskFor: (agent: string) => Promise<void>, base: string, h: ApiHooks): Promise<unknown> {
  const q = readQuestion(b);
  const no = (reason: string, more: Record<string, unknown> = {}) => ({ decision: false, context: { reason, ...more } });
  if (q.subjectType !== "agent") return no(`okayed decides for agents, not for a ${q.subjectType}`);
  await mayAskFor(q.agent);
  const problem = unknown(q);
  if (problem) return no(problem);

  const approval = isObject(q.context.approval) && typeof q.context.approval.id === "string" ? q.context.approval.id : undefined;
  // Asking again with an approval, the profile wants to know what to do next about a no.
  const next = (n: "request" | "none") => (approval ? { next_action: n } : {});
  const why = typeof q.context.why === "string" ? q.context.why : "";
  const ask = { act: q.act, res: q.resource.id, why: asker.gateway ? [why, `Asked through ${asker.gateway}.`].filter(Boolean).join(" ") : why };
  try {
    await h.beforeRequest?.({ act: ask.act, res: [ask.res], why: ask.why });
    const out = await svc.evaluate(q.agent, { ...ask, ...(approval ? { approval } : {}) });
    h.observe?.("evaluation", out.decision, ask.act);
    await h.changed?.();
    if (out.decision === "yes") return { decision: true };
    if (out.decision === "no") return no(out.reason, next("none"));
    return no("Waiting for the person's okay. Ask again once they've answered.", {
      ...next("request"),
      evaluation_id: out.request.id,
      evaluated_at: iso(await svc.now()),
      access_request: { endpoint: base + REQUESTS, expires_at: iso(out.request.exp) },
    });
  } catch (e) {
    if (e instanceof OkayedError && e.status < 500) return no(e.message, next("none"));
    throw e;
  }
}

type Reply = (body: unknown, status?: number, extra?: Record<string, string>) => Response;

/** A caller following up on a no that can be asked for. okayed has asked already, so this finds that request. */
async function submission(svc: OkayedService, b: Record<string, unknown>, mayAskFor: (agent: string) => Promise<void>, base: string, reply: Reply): Promise<Response> {
  const q = readQuestion(b);
  await mayAskFor(q.agent);
  const id = isObject(b.denial) ? b.denial.evaluation_id : undefined;
  const rec = typeof id === "string" ? await svc.request(id) : null;
  const same = rec?.cardId && q.subjectType === "agent" && rec.request.aud === q.agent && rec.request.act === q.act && rec.request.res.length === 1 && rec.request.res[0] === canonRes(q.resource.id);
  if (!rec || !same) throw new Refused(400, "denial.evaluation_id isn't from a refusal of this same request", "invalid_denial_binding");
  if (rec.request.exp <= (await svc.now())) throw new Refused(410, "that refusal is too old; ask for a decision again", "expired_denial");
  return task(svc, rec, base, reply, 202);
}

const STATES = { pending: "pending", granted: "approved", denied: "denied", expired: "expired" } as const;

async function task(svc: OkayedService, rec: RequestRecord, base: string, reply: Reply, status = 200): Promise<Response> {
  const { request } = rec;
  const st = (await svc.requestStatus(request.aud, request.id))!;
  const state = STATES[st.status];
  const until = rec.grantId ? await svc.grantExpiry(rec.grantId) : null;
  return reply(
    {
      task: { id: request.id, status: state, status_endpoint: `${base}${REQUESTS}/${request.id}`, expires_at: iso(request.exp) },
      ...(state === "approved" && until ? { result: { mode: "reevaluate", approval: { id: rec.grantId, approved_until: iso(until) } } } : {}),
    },
    status,
    state === "pending" ? { "retry-after": String(RETRY) } : {},
  );
}
