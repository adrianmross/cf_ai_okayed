import { formatRes, parseRes, type Facts } from "@okayed/engine";
import type { Connector, CredentialSource, FactSource } from "@okayed/core";

/**
 * GitHub: merge a pull request under a grant, pinned to the commit the grant names. The credential is a stored
 * fine-grained token, or (better) a GitHub App installation token minted for this one repository and revoked after.
 */

type Fetch = typeof fetch;
const API = "https://api.github.com";

function headers(token: string): HeadersInit {
  return { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "okayed" };
}

/**
 * Whether the commit's checks passed, for the `checks.pass` condition. Unknown (undefined) on any error, and when GitHub
 * has more checks than it sent: one of the rest may have failed.
 */
export async function checksPass(f: Fetch, token: string, owner: string, repo: string, sha: string): Promise<boolean | undefined> {
  try {
    const r = await f(`${API}/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`, { headers: headers(token) });
    if (!r.ok) return undefined;
    const body = (await r.json()) as { total_count?: number; check_runs: { status: string; conclusion: string | null }[] };
    if (!body.check_runs.length) return undefined;
    if (!body.check_runs.every((c) => c.status === "completed" && ["success", "neutral", "skipped"].includes(c.conclusion ?? ""))) return false;
    return (body.total_count ?? body.check_runs.length) > body.check_runs.length ? undefined : true;
  } catch {
    return undefined;
  }
}

/** The PR's current head commit, from GitHub, so the binder never trusts an agent's word for it. */
export async function prHead(f: Fetch, token: string, owner: string, repo: string, number: number): Promise<string | undefined> {
  try {
    const r = await f(`${API}/repos/${owner}/${repo}/pulls/${number}`, { headers: headers(token) });
    if (!r.ok) return undefined;
    return ((await r.json()) as { head: { sha: string } }).head.sha;
  } catch {
    return undefined;
  }
}

/**
 * What rules' conditions ask about a pull request (`checks.pass`, `pr.author`, `pr.files`…), read from GitHub. Facts
 * about a pull request that has moved past the commit asked about are left out, since they'd describe other code.
 */
export function githubFacts(o: { credential: CredentialSource; fetch?: Fetch; now?: () => number }): FactSource {
  const f = o.fetch ?? fetch;
  return async ({ act, res, names }) => {
    const wanted = names.filter((n) => n === "checks.pass" || n.startsWith("pr."));
    const r = res.length === 1 ? parseRes(res[0]!) : null;
    if (!act.startsWith("github.") || !wanted.length || r?.kind !== "github.pr") return {};
    const cred = await o.credential({ until: Math.floor((o.now ?? (() => Date.now() / 1000))()) + 60, scope: { owner: r.owner, repo: r.repo } });
    try {
      const base = `${API}/repos/${r.owner}/${r.repo}/pulls/${r.number}`;
      const get = async <T>(url: string): Promise<T | undefined> => {
        try {
          const x = await f(url, { headers: headers(cred.token), signal: AbortSignal.timeout(5000) });
          return x.ok ? ((await x.json()) as T) : undefined;
        } catch {
          return undefined;
        }
      };
      const out: Facts = {};
      const [pass, pr, reviews] = await Promise.all([
        wanted.includes("checks.pass") && r.sha ? checksPass(f, cred.token, r.owner, r.repo, r.sha) : undefined,
        wanted.some((n) => n !== "checks.pass") ? get<PullRequest>(base) : undefined,
        wanted.includes("pr.approvals") ? get<Review[]>(`${base}/reviews?per_page=100`) : undefined,
      ]);
      if (pass !== undefined) out["checks.pass"] = pass;
      if (!pr || (r.sha && pr.head.sha.toLowerCase() !== r.sha)) return out;
      if (pr.user) out["pr.author"] = pr.user.login;
      Object.assign(out, { "pr.files": pr.changed_files, "pr.lines": pr.additions + pr.deletions, "pr.base": pr.base.ref, "pr.draft": pr.draft === true, "pr.labels": pr.labels.map((l) => l.name) });
      // A full page may not be all of them, and a later review can take back an approval.
      if (reviews && reviews.length < 100) out["pr.approvals"] = approvals(reviews, pr.head.sha);
      return out;
    } finally {
      await cred.release?.().catch(() => undefined);
    }
  };
}

interface PullRequest {
  user: { login: string } | null;
  head: { sha: string };
  base: { ref: string };
  draft?: boolean;
  changed_files: number;
  additions: number;
  deletions: number;
  labels: { name: string }[];
}

interface Review {
  user: { login: string } | null;
  state: string;
  commit_id: string | null;
  author_association?: string;
}

/** People with a say in the repository whose latest verdict approves this very commit. */
function approvals(reviews: Review[], sha: string): number {
  const latest = new Map<string, boolean>();
  for (const x of reviews) {
    if (!x.user || !["OWNER", "MEMBER", "COLLABORATOR"].includes(x.author_association ?? "")) continue;
    if (x.state === "APPROVED") latest.set(x.user.login, x.commit_id === sha);
    else if (x.state === "CHANGES_REQUESTED" || x.state === "DISMISSED") latest.set(x.user.login, false);
  }
  return [...latest.values()].filter(Boolean).length;
}

export interface MergeInput {
  owner: string;
  repo: string;
  number: number;
  sha: string;
  method: "merge" | "squash" | "rebase";
}

/** POST /tools/github/merge: `{ grant, owner, repo, number, sha, method? }`. */
export function githubMerge(o: { credential: CredentialSource; fetch?: Fetch }): Connector<MergeInput> {
  const f = o.fetch ?? fetch;
  return {
    id: "github/merge",
    act: "github.pr.merge",
    title: "Merge a pull request on GitHub",
    credential: o.credential,
    input(b) {
      const { owner, repo, number, sha, method } = b as Partial<Record<keyof MergeInput, unknown>>;
      if (typeof owner !== "string" || typeof repo !== "string" || typeof number !== "number" || typeof sha !== "string" || !/^[0-9a-f]{40}$/i.test(sha)) {
        throw new Error("send owner, repo, number and the 40-character head sha");
      }
      return { owner, repo, number, sha: sha.toLowerCase(), method: method === "merge" || method === "rebase" ? method : "squash" };
    },
    resource: (i) => formatRes({ kind: "github.pr", owner: i.owner, repo: i.repo, number: i.number, sha: i.sha }),
    scope: (i) => ({ repo: i.repo, owner: i.owner }),
    async facts(i, token): Promise<Facts> {
      const pass = token ? await checksPass(f, token, i.owner, i.repo, i.sha) : undefined;
      return pass === undefined ? {} : { "checks.pass": pass };
    },
    async perform(i, { token }) {
      // `sha` makes GitHub refuse if the head moved since the grant pinned it.
      const r = await f(`${API}/repos/${i.owner}/${i.repo}/pulls/${i.number}/merge`, {
        method: "PUT",
        headers: { ...headers(token ?? ""), "content-type": "application/json" },
        body: JSON.stringify({ sha: i.sha, merge_method: i.method }),
      });
      const body = (await r.json().catch(() => ({}))) as { sha?: string; message?: string };
      if (!r.ok) throw new Error(body.message ?? `GitHub said ${r.status}`);
      return { merged: true, sha: body.sha };
    },
  };
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const b64url = (b: Uint8Array | string) => btoa(typeof b === "string" ? b : String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * A GitHub App installation token, minted per call for just the repository the call touches and just the
 * permissions given, then revoked. The App's private key (PKCS#8 PEM) never leaves okayed.
 */
export function githubAppCredential(o: { appId: string; privateKey: string; installationId: string; permissions: Record<string, "read" | "write">; fetch?: Fetch; now?: () => number }): CredentialSource {
  const f = o.fetch ?? fetch;
  return async (need) => {
    const now = Math.floor((o.now ?? (() => Date.now() / 1000))());
    const key = await crypto.subtle.importKey("pkcs8", pemToDer(o.privateKey), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: o.appId }))}`;
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
    const r = await f(`${API}/app/installations/${o.installationId}/access_tokens`, {
      method: "POST",
      headers: { ...headers(`${unsigned}.${b64url(sig)}`), "content-type": "application/json" },
      body: JSON.stringify({ ...(need.scope?.repo ? { repositories: [need.scope.repo] } : {}), permissions: o.permissions }),
    });
    const body = (await r.json().catch(() => ({}))) as { token?: string; message?: string };
    if (!r.ok || !body.token) throw new Error(`GitHub App token: ${body.message ?? `HTTP ${r.status}`}`);
    const token = body.token;
    return { token, release: async () => void (await f(`${API}/installation/token`, { method: "DELETE", headers: headers(token) })) };
  };
}
