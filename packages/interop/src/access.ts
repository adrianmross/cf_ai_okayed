import { CATALOG, matchAct, type Layer } from "@okayed/engine";
import { actionScopes, scopeCeiling } from "./scopes.ts";

/**
 * What an OAuth client of okayed itself may ask the person for, as scopes. `okayed` is everything, bounded only by
 * the person's rules; an action (`github.read`) or a pack (`github.*`) is only that. A scope never grants anything:
 * it limits what the client's agent may ask for.
 */
export const FULL_SCOPE = "okayed";

/** Scopes clients send out of habit. They ask okayed for nothing, so they don't count as a request for less. */
const HABIT = new Set(["openid", "profile", "email", "offline_access"]);

/** Every scope okayed's own authorization server offers: `okayed`, then its actions and packs. */
export function accessScopes(): string[] {
  return [FULL_SCOPE, ...actionScopes().map((d) => d.scope)];
}

/**
 * The access a client's requested scopes ask for. No scope asks for everything, as clients that don't know okayed's
 * scopes send none. Null when it named scopes and okayed knows none of them: a typo must not become full access.
 */
export function requestedAccess(asked: string[]): string[] | null {
  const real = asked.filter((s) => !HABIT.has(s));
  if (!real.length || real.includes(FULL_SCOPE)) return [FULL_SCOPE];
  const offered = new Set(accessScopes());
  const known = [...new Set(real)].filter((s) => offered.has(s));
  return known.length ? known : null;
}

const covers = (scope: string, wanted: string) => scope === FULL_SCOPE || (wanted !== FULL_SCOPE && matchAct(scope, wanted));

/** The actions some scopes cover, in catalog order: what a consent screen lists. */
export function actionsFor(scopes: string[]): string[] {
  return Object.keys(CATALOG).filter((act) => scopes.some((s) => covers(s, act)));
}

/** What the person allowed, never more than was asked for. Null when that leaves nothing. */
export function approvedAccess(requested: string[], chosen: string[]): string[] | null {
  const offered = new Set(accessScopes());
  const kept = [...new Set(chosen)].filter((c) => offered.has(c) && requested.some((r) => covers(r, c)));
  if (!kept.length) return null;
  return kept.includes(FULL_SCOPE) ? [FULL_SCOPE] : kept;
}

/** The limit those scopes put on one agent (`setCeiling`), or null for full access, which adds none. */
export function accessLimit(scopes: string[], agent: string, name: string): Layer | null {
  return scopes.includes(FULL_SCOPE) ? null : scopeCeiling(scopes, actionScopes(), { agent, name });
}
