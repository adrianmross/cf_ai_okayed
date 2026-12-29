import { ActionTile, AgentAvatar, Info, More, MoreList, PHRASE, factsToTry } from "@okayed/design/okayed";
import { Textarea } from "@okayed/design/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@okayed/design/ui/toggle-group";
import { DEFAULT_POSTURE, decideAll, personalLayer, type Layer } from "@okayed/engine";
import { GITHUB_SCOPES, SITE_SCOPES, SLACK_SCOPES, ceilingFor, checkOrgPolicy, detailsForGrant, fromOidcClaims, scopeCeiling, type OrgPolicy } from "@okayed/interop";
import { userForSubject } from "@okayed/core";
import { buildGrant, bytesToHex, deriveIssuerKey, grantEvent, publicKeyOf, sha256Hex, type NostrEvent } from "@okayed/grant";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { WORD, WORD_CLS } from "./ask";
import { NOW, SHA } from "./data";
import { IdentityCard, SignInScreen, type Provider } from "./identity";

/** The same policy as docs/interop.md: what Acme's groups may have their agents do. */
const ACME: OrgPolicy = {
  name: "Acme",
  default: "deny",
  grants: [
    { to: "*", effect: "allow", act: "github.read" },
    { to: "*", effect: "allow", act: "github.pr.comment", res: "github:acme/**" },
    { to: "release-managers", effect: "allow", act: "github.pr.merge", res: "github:acme/**" },
    { to: "role:deployer", effect: "allow", act: "site.deploy", res: "site:*/staging" },
    { to: "role:deployer", effect: "ask", act: "site.deploy", res: "site:*/production" },
  ],
};

/** Where each provider puts groups and roles in its ID token. okayed reads them all into one shape. */
const PROVIDERS: (Provider & { claims: (p: Person) => Record<string, unknown>; note: string })[] = [
  { id: "okta", name: "Okta", mark: "okta", iss: "https://acme.okta.com", claims: (p) => ({ email: p.email, name: p.name, groups: p.groups, roles: p.roles }), note: "Groups come in the token." },
  { id: "entra", name: "Microsoft", mark: "microsoft", iss: "https://login.microsoftonline.com/acme-tenant/v2.0", claims: (p) => ({ preferred_username: p.email, name: p.name, groups: p.groups, roles: p.roles }), note: "Groups and roles come in the token, or over SCIM." },
  { id: "google", name: "Google", mark: "google", iss: "https://accounts.google.com", claims: (p) => ({ email: p.email, name: p.name, hd: "acme.com" }), note: "Google's token has no groups, so they come over SCIM." },
  { id: "keycloak", name: "Keycloak", mark: "keycloak", iss: "https://sso.acme.com/realms/acme", claims: (p) => ({ email: p.email, name: p.name, groups: p.groups.map((g) => `/${g}`), realm_access: { roles: p.roles } }), note: "Roles are read from realm_access.roles." },
  { id: "auth0", name: "Auth0", mark: "auth0", iss: "https://acme.us.auth0.com/", claims: (p) => ({ email: p.email, name: p.name, "https://acme.com/groups": p.groups, "https://acme.com/roles": p.roles }), note: "Tell okayed where your claims are, or use SCIM." },
  { id: "access", name: "Cloudflare", mark: "cloudflare", iss: "https://acme.cloudflareaccess.com", claims: (p) => ({ email: p.email, name: p.name, groups: p.groups }), note: "Works with any sign-in behind Access, SAML included." },
];

interface Person {
  name: string;
  email: string;
  groups: string[];
  roles: string[];
  /** Turned off by SCIM: the directory removed or deactivated them. */
  active: boolean;
}

const PEOPLE: Person[] = [
  { name: "Dana Kim", email: "dana@acme.com", groups: ["engineering", "release-managers"], roles: [], active: true },
  { name: "Sam Ortiz", email: "sam@acme.com", groups: ["engineering"], roles: ["deployer"], active: true },
  { name: "Alex Chen", email: "alex@acme.com", groups: ["contractors"], roles: [], active: true },
  { name: "Jo Patel", email: "jo@acme.com", groups: ["engineering", "release-managers"], roles: ["deployer"], active: false },
];

const PR = `github:acme/web/pull/7@${SHA}`;
const QUESTIONS: { act: string; res: string; label: string }[] = [
  { act: "github.read", res: "github:acme/web", label: "Read acme/web" },
  { act: "github.pr.merge", res: PR, label: "Merge PR #7" },
  { act: "site.deploy", res: "site:acme.com/staging", label: "Deploy to staging" },
  { act: "site.deploy", res: "site:acme.com/production", label: "Deploy to production" },
  { act: "spend.money", res: "money:card-1/USD/20", label: "Spend $20" },
];

/** OAuth scopes an MCP client's token might carry, and what each covers in okayed's terms. */
const SCOPES = ["repo", "deploy:staging", "deploy:production", "chat:write"];
const SCOPE_DEFS = [...GITHUB_SCOPES, ...SITE_SCOPES, ...SLACK_SCOPES];
const AGENT = "agent:claude";

/** How a company's sign-in, directory and OAuth clients plug in: every answer from okayed's engine and interop code. */
export function OrgsView() {
  const [provider, setProvider] = useState(PROVIDERS[0]!.id);
  const [who, setWho] = useState(PEOPLE[0]!.email);
  const [policyText, setPolicyText] = useState(JSON.stringify(ACME, null, 2));
  const [scopes, setScopes] = useState<string[]>(["repo", "deploy:staging"]);

  const idp = PROVIDERS.find((p) => p.id === provider)!;
  const person = PEOPLE.find((p) => p.email === who)!;
  const claims = { iss: idp.iss, sub: `00u${person.email.split("@")[0]}`, aud: "okayed", ...idp.claims(person) };
  const principal = { ...fromOidcClaims(claims), active: person.active };

  let org: OrgPolicy | null = null;
  let problems: string[] = [];
  try {
    const x = JSON.parse(policyText) as unknown;
    problems = checkOrgPolicy(x);
    if (!problems.length) org = x as OrgPolicy;
  } catch {
    problems = ["isn't valid JSON"];
  }
  const ceiling: Layer | null = org ? ceilingFor(principal, org) : null;
  const tokenLayer = scopeCeiling(scopes, SCOPE_DEFS, { agent: AGENT, name: "the agent's OAuth token" });
  const mine = personalLayer(DEFAULT_POSTURE);

  // Real keys, made in this browser: the deployment's secret, and the keys each device and app would hold.
  const keys = useMemo(() => {
    const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
    return { secret: rand(32), approver: publicKeyOf(rand(32)), passkey: bytesToHex(rand(16)), client: bytesToHex(rand(8)), token: sha256Hex(bytesToHex(rand(24))) };
  }, []);
  const [userId, setUserId] = useState("");
  useEffect(() => void userForSubject(claims.iss, claims.sub).then(setUserId), [claims.iss, claims.sub]);
  const signed = useMemo(() => {
    if (!userId) return null;
    const sk = deriveIssuerKey(keys.secret, userId);
    const iss = publicKeyOf(sk);
    const draft = { aud: "agent:claude", act: "github.pr.merge", res: [PR], when: [{ c: "checks.pass" }], nbf: NOW, exp: NOW + 900, uses: 1, risk: "medium" as const, from: { utterance: "I approve merging #7", request: null } };
    const grant = buildGrant(draft, iss, { method: "webauthn", at: NOW, proof: { credential: keys.passkey } }, bytesToHex(crypto.getRandomValues(new Uint8Array(12))));
    return { iss, grant, event: grantEvent(grant, sk) as NostrEvent };
  }, [userId, keys]);

  const first = person.name.split(" ")[0]!;
  return (
    <main className="animate-view mx-auto max-w-6xl space-y-8 px-5 py-6 md:px-8 md:py-8">
      <div className="grid items-start gap-8 md:grid-cols-2">
        <Part title="Someone signs in" hint="People use the sign-in their company already has. Their groups set limits above their own rules.">
          <SignInScreen providers={PROVIDERS} provider={provider} onProvider={setProvider}>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Signing in as">
              {PEOPLE.map((p) => (
                <button key={p.email} type="button" aria-pressed={p.email === who} onClick={() => setWho(p.email)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full border bg-background py-1 pr-2.5 pl-1.5 text-sm aria-pressed:border-primary aria-pressed:bg-primary/8">
                  <AgentAvatar agent={p.name} className="size-5 text-[10px]" />{p.name.split(" ")[0]}{p.active ? "" : " (removed)"}
                </button>
              ))}
            </div>
          </SignInScreen>
        </Part>

        <Part title={`What ${first}'s agent may do`} hint="The strictest wins: the company, the agent's own token, then the person's rules. Open one to see what each says.">
          <MoreList>
            {QUESTIONS.map((q) => {
              const layers = [...(ceiling ? [ceiling] : []), tokenLayer, mine];
              // Nothing is looked up here, so whatever the rules ask about is taken to be fine.
              const facts = factsToTry(layers.flatMap((l) => l.rules.flatMap((r) => r.when ?? [])), {}).facts;
              const d = decideAll({ layers }, q.act, [q.res], NOW, { agent: AGENT, facts });
              const by = (l: Layer) => d.layers.find((x) => x.layer === l.name)?.verdict;
              return (
                <More key={q.label} title={<span className="flex items-center gap-2.5"><ActionTile act={q.act} size="sm" className="size-6 [&_svg]:size-3.5" />{q.label}</span>} now={<span className={`font-semibold ${WORD_CLS[d.verdict]}`}>{WORD[d.verdict]}</span>}>
                  <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
                    <dt className="text-muted-foreground">Acme</dt><dd><Verdict v={ceiling ? by(ceiling) : undefined} /></dd>
                    <dt className="text-muted-foreground">The agent's token</dt><dd><Verdict v={by(tokenLayer)} /></dd>
                    <dt className="text-muted-foreground">{first}'s rules</dt><dd><Verdict v={by(mine)} /></dd>
                  </dl>
                </More>
              );
            })}
          </MoreList>
        </Part>
      </div>

      <Part title="Behind it" hint="okayed's real code, running in your browser.">
        <MoreList>
          <More title="Acme's policy" now={ceiling ? `${ceiling.rules.length} for ${first}` : "has a mistake"}>
            {ceiling && (
              <ul className="space-y-1.5 text-sm">
                {ceiling.rules.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-x-2">
                    <ActionTile act={r.act} size="sm" className="size-6 [&_svg]:size-3.5" />
                    <span className={WORD_CLS[r.effect]}>{r.effect}</span> {PHRASE[r.act] ?? r.act}{r.res ? <span className="text-muted-foreground">{r.res}</span> : null}
                  </li>
                ))}
              </ul>
            )}
            <Textarea value={policyText} onChange={(e) => setPolicyText(e.target.value)} rows={12} className="font-mono text-xs" aria-label="Organization policy" />
            {problems.length > 0 && <p className="text-deny text-sm">The policy {problems.join("; ")}.</p>}
          </More>
          <More title="The agent's token" now={scopes.join(", ") || "no scopes"}>
            <ToggleGroup type="multiple" variant="outline" size="sm" value={scopes} onValueChange={setScopes} spacing={1} className="flex-wrap" aria-label="Scopes">
              {SCOPES.map((s) => <ToggleGroupItem key={s} value={s} className="font-mono text-xs">{s}</ToggleGroupItem>)}
            </ToggleGroup>
          </More>
          <More title={`${first}'s sign-in`} now={idp.name}>
            <p className="text-muted-foreground text-sm">{idp.note}</p>
            <pre className="max-h-64 overflow-auto rounded-xl bg-muted/60 p-3 font-mono text-xs">{JSON.stringify(claims, null, 2)}</pre>
          </More>
          <More title={`${first}'s keys`}>
            {signed && (
              <IdentityCard
                id={{
                  provider: idp,
                  name: person.name,
                  email: person.email,
                  principal: principal.id,
                  userId,
                  issuer: signed.iss,
                  passkey: keys.passkey,
                  approver: keys.approver,
                  agentToken: keys.token,
                  oauthClient: `mcp_${keys.client}`,
                  scopes,
                  workload: "repo:acme/web:ref:refs/heads/main",
                  groups: [...principal.groups, ...principal.roles.map((r) => `role:${r}`)],
                  limits: ceiling?.rules.length ?? 0,
                  active: person.active,
                  event: signed.event,
                }}
              />
            )}
          </More>
          <More title="A permission, for OAuth">
            <pre className="overflow-auto rounded-xl bg-muted/60 p-3 font-mono text-xs">{signed ? JSON.stringify(detailsForGrant(signed.grant, { location: "https://api.github.com" }), null, 2) : ""}</pre>
          </More>
        </MoreList>
      </Part>

      <a className="block text-center text-muted-foreground text-sm underline-offset-4 hover:underline" href="https://github.com/adrianmross/okayed/blob/main/docs/interop.md">Setup guide ↗</a>
    </main>
  );
}

function Part({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-3">
      <div className="flex items-center gap-1.5">
        <h2 className="font-semibold text-lg">{title}</h2>
        <Info>{hint}</Info>
      </div>
      {children}
    </section>
  );
}

function Verdict({ v }: { v: string | undefined }) {
  if (!v || v === "abstain") return <span className="text-muted-foreground">—</span>;
  return <span className={WORD_CLS[v as keyof typeof WORD_CLS]}>{v === "allow" ? "allows" : v === "ask" ? "asks" : "blocks"}</span>;
}
