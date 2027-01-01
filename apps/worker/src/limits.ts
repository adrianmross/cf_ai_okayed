import { accessToken, type JwtClaims } from "@okayed/core";
import type { Layer } from "@okayed/engine";
import { accessIdentity, ceilingFor, fromAccessIdentity, fromOidcClaims, readOrgPolicy, unknownGroups, type OrgPolicy } from "@okayed/interop";
import type { Env } from "./env.ts";

/** The organization's policy (ORG_POLICY), or, with none, one that only stops people the directory removes. */
export function orgPolicy(env: Env): OrgPolicy {
  return readOrgPolicy(env.ORG_POLICY) ?? { name: "your organization", default: "abstain", grants: [] };
}

/**
 * An organization's limits for someone who just signed in, from the groups their identity provider sent: in an OIDC
 * token's claims, or, behind Cloudflare Access, in its identity. `unlessSet` ones only fill a gap:
 *
 * - With a directory, it sets everyone's limits. Whoever isn't in it has no groups, and gets what the policy says about
 *   everyone.
 * - When Access can't say which groups someone is in, the limits they already have stay. Without any, they can't have
 *   anything new allowed until it can.
 */
export async function limitsFor(req: Request, env: Env, me: { claims: JwtClaims }): Promise<{ layer: Layer; unlessSet: boolean } | null> {
  if (!env.ORG_POLICY) return null;
  const org = orgPolicy(env);
  if (env.SCIM_TOKEN) return { layer: ceilingFor({ groups: [], roles: [], active: true }, org), unlessSet: true };
  if (!env.ACCESS_TEAM || me.claims.iss !== `https://${env.ACCESS_TEAM}.cloudflareaccess.com`) return { layer: ceilingFor(fromOidcClaims(me.claims), org), unlessSet: false };
  const token = accessToken(req);
  const identity = token ? await accessIdentity(env.ACCESS_TEAM, token).catch(() => null) : null;
  return identity ? { layer: ceilingFor(fromAccessIdentity(identity, env.ACCESS_TEAM), org), unlessSet: false } : { layer: unknownGroups(org), unlessSet: true };
}
