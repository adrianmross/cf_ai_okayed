import { OkayedError, demoFacts, staticCredential, type Connector, type CredentialSource, type FactSource, type OkayedService } from "@okayed/core";
import { parseRes } from "@okayed/engine";
import { cloudflareDnsEdit, cloudflarePagesDeploy, cloudflareToken, zoneScope } from "./cloudflare.ts";
import { githubAppCredential, githubFacts, githubMerge, prHead } from "./github.ts";
import { slackPost } from "./slack.ts";

/** The settings connectors read, by the same names on every runtime. */
export interface ConnectorEnv {
  GITHUB_TOKEN?: string;
  GITHUB_APP_ID?: string;
  GITHUB_APP_KEY?: string;
  GITHUB_APP_INSTALLATION?: string;
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
  CF_PAGES_SITES?: string;
  CF_PAGES_WRITE_GROUP?: string;
  CF_DNS_ZONES?: string;
  SLACK_BOT_TOKEN?: string;
  SLACK_WORKSPACE?: string;
  /** Which accounts may act with this server's credentials: account ids, `signed-in`, or `everyone`. Nobody by default. */
  TOOL_ACCOUNTS?: string;
}

/**
 * Whether an account may act with the credentials above, which belong to whoever runs the server. `signed-in` covers
 * people the server's identity provider vouched for; an id covers that one account.
 */
export async function mayUseTools(env: ConnectorEnv, svc: Pick<OkayedService, "vouched">, userId: string): Promise<boolean> {
  const allowed = (env.TOOL_ACCOUNTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (allowed.includes("everyone") || allowed.includes(userId)) return true;
  return allowed.includes("signed-in") && (await svc.vouched());
}

function githubCredential(env: ConnectorEnv): CredentialSource | null {
  return env.GITHUB_APP_ID && env.GITHUB_APP_KEY && env.GITHUB_APP_INSTALLATION
    ? githubAppCredential({ appId: env.GITHUB_APP_ID, privateKey: env.GITHUB_APP_KEY, installationId: env.GITHUB_APP_INSTALLATION, permissions: { pull_requests: "write", contents: "write", checks: "read" } })
    : env.GITHUB_TOKEN
      ? staticCredential(env.GITHUB_TOKEN)
      : null;
}

/** What rules' conditions can know about the service: GitHub's word, except for the demo assistant's pretend actions. */
export function factsFromEnv(env: ConnectorEnv, isDemo: (agent: string) => Promise<boolean>, allowed: () => Promise<boolean>): FactSource {
  const credential = githubCredential(env);
  const github = credential ? githubFacts({ credential }) : null;
  return async (need) => ((await isDemo(need.aud)) ? demoFacts(need) : github && (await allowed()) ? github(need) : {});
}

/** The tools a deployment can act through, from its configuration. */
export function connectorsFromEnv(env: ConnectorEnv): Connector<any>[] {
  const out: Connector<any>[] = [];
  const github = githubCredential(env);
  if (github) out.push(githubMerge({ credential: github }));
  if (env.CF_ACCOUNT_ID && env.CF_API_TOKEN && env.CF_PAGES_SITES) {
    const credential = cloudflareToken({ accountId: env.CF_ACCOUNT_ID, token: env.CF_API_TOKEN, permissions: [env.CF_PAGES_WRITE_GROUP ?? "Pages Write"] });
    out.push(cloudflarePagesDeploy({ accountId: env.CF_ACCOUNT_ID, sites: JSON.parse(env.CF_PAGES_SITES), credential }));
  }
  if (env.CF_ACCOUNT_ID && env.CF_API_TOKEN && env.CF_DNS_ZONES) {
    const credential = cloudflareToken({ accountId: env.CF_ACCOUNT_ID, token: env.CF_API_TOKEN, permissions: ["DNS Write"], resources: zoneScope });
    out.push(cloudflareDnsEdit({ zones: JSON.parse(env.CF_DNS_ZONES), credential }));
  }
  if (env.SLACK_BOT_TOKEN && env.SLACK_WORKSPACE) out.push(slackPost({ workspace: env.SLACK_WORKSPACE, credential: staticCredential(env.SLACK_BOT_TOKEN) }));
  return out;
}

/** With a GitHub token, a merge request must name the PR's real head commit; the binder then learns it from GitHub. */
export async function checkHeads(svc: Pick<OkayedService, "notePr">, input: { act?: unknown; res?: unknown }, token?: string): Promise<void> {
  if (!token || input.act !== "github.pr.merge" || !Array.isArray(input.res)) return;
  for (const r of input.res) {
    const x = typeof r === "string" ? parseRes(r) : null;
    if (x?.kind !== "github.pr" || !x.sha) continue;
    const head = await prHead(fetch, token, x.owner, x.repo, x.number);
    if (!head) continue;
    if (head.toLowerCase() !== x.sha) throw new OkayedError(409, `PR #${x.number} is at ${head.slice(0, 7)}, not ${x.sha.slice(0, 7)}`);
    await svc.notePr(`${x.owner}/${x.repo}`, x.number, head);
  }
}
