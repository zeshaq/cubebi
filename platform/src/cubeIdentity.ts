// The identity the platform hands Cube (plan 1.4 package 1, task 1.4.1; ADR 0028). Two parts, one module, so that a
// later package can point the claim rules at other claim names in one place:
//
// - The claim rules, applied where the ID token's raw claims are read (src/oidc.ts, at sign-in and at every session
//   check), so the session row stores their result. They fail closed (rule 2 of plan 1.4): groups is a sorted list of
//   strings, each without a leading "/", duplicates dropped; a groups claim that is missing, not a list, or holds any
//   entry that is not a non-empty string gives an empty list (never "the entries that remain"), and the caller writes
//   one warning with the subject only (src/oidc.ts: a malformed claim at every read, a missing one at sign-in only,
//   since Keycloak leaves the claim out for a person in no group). country is kept only when the claim is one
//   non-empty string.
// - The token for Cube: a new one for every forwarded request, HS256 with CUBEJS_API_SECRET (as Cube verifies it), valid
//   for five minutes, carrying only sub, cubeCloud.groups, cubeCloud.userAttributes (the attributes a policy reads:
//   country, when the session has one), cubebi.role (the role the gate decided for the request; under a view-as context,
//   the admin's own role, while the gate decides with the context's, plan 1.4 package 8, ADR 0036; which Cube's
//   contextToApiScopes maps to API scopes and nothing else reads: plan 1.4 package 7, D-1.4-k, ADR 0034), iat and exp.
//   Never a name, an e-mail address or the ID token (rule 3). Under a view-as context the groups and the country are the
//   context's (src/viewAs.ts, identityFor), the subject the session's own.
//
// Since plan 1.4 package 4 (task 1.4.8, ADR 0035) the names of the groups and country claims in the ID token are
// settings (src/config.ts, ClaimNames): src/oidc.ts passes them where the raw claims are read. The session row keeps its
// fixed keys groups and country, and is read by them (the default names below), with no second mapping.
import jwt from 'jsonwebtoken';
import type { Role } from './roles.js';

/**
 * The key under which the session row stores the groups, and the default ID-token claim that carries them (Keycloak's
 * group mapper of bi-platform, full path off; CUBEBI_OIDC_GROUPS_CLAIM changes the claim, never the row's key).
 */
export const GROUPS_CLAIM = 'groups';
/**
 * The key under which the session row stores the country, and the default ID-token claim (the user attribute country of
 * realm cubebi; CUBEBI_OIDC_COUNTRY_CLAIM changes the claim, or with - says the provider carries none).
 */
export const COUNTRY_CLAIM = 'country';

/** Where cubeIdentity finds the groups and the country: a claim name each, or null for a country nobody has. */
export interface IdentityKeys {
  groups: string;
  country: string | null;
}

/** The session row's own keys (and the default claim names). */
export const ROW_KEYS: Readonly<IdentityKeys> = { groups: GROUPS_CLAIM, country: COUNTRY_CLAIM };
/** How long a token signed for Cube is valid, in seconds. A new one is signed for every request; none is kept. */
export const CUBE_TOKEN_LIFETIME_SECONDS = 300;

/** What the session stores for Cube, after the claim rules. */
export interface CubeIdentity {
  groups: string[];
  country: string | null;
}

/** Why a groups claim gave an empty list: absent, or present but not a list of non-empty strings. */
export type GroupsProblem = 'missing' | 'malformed';

/** The groups of a raw claim, by the rules above, and the problem that emptied the list (null when there was none). */
export function groupsFromClaim(value: unknown): { groups: string[]; problem: GroupsProblem | null } {
  if (value === undefined) return { groups: [], problem: 'missing' };
  if (!Array.isArray(value)) return { groups: [], problem: 'malformed' };
  const names: string[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'string') return { groups: [], problem: 'malformed' };
    const name = entry.startsWith('/') ? entry.slice(1) : entry;
    if (name === '') return { groups: [], problem: 'malformed' };
    names.push(name);
  }
  return { groups: [...new Set(names)].sort(), problem: null };
}

/** The country of a raw claim: one non-empty string, else none. */
export function countryFromClaim(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** A claim read as an own property of the object, never through its prototype or as a path. */
function own(c: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(c, key) ? c[key] : undefined;
}

/**
 * The claim rules over an ID token's raw claims (or a session row's stored claims; anything that is not an object holds
 * no claim). onGroupsProblem is called once when the groups claim gave an empty list because it was missing or
 * malformed. keys names the claims (the provider's, for a raw ID token; the row's own by default); a null country key
 * means nobody has a country (CUBEBI_OIDC_COUNTRY_CLAIM=-), so every policy that needs one gives no rows (rule 2). The
 * exception is an admin's view-as context: its country is the one the admin chose (src/viewAs.ts, ADR 0036), whatever the
 * provider carries, so a null country key does not give no rows there.
 */
export function cubeIdentity(
  claims: unknown,
  onGroupsProblem?: (problem: GroupsProblem) => void,
  keys: Readonly<IdentityKeys> = ROW_KEYS,
): CubeIdentity {
  const c: Readonly<Record<string, unknown>> =
    typeof claims === 'object' && claims !== null && !Array.isArray(claims) ? (claims as Record<string, unknown>) : {};
  const { groups, problem } = groupsFromClaim(own(c, keys.groups));
  if (problem && onGroupsProblem) onGroupsProblem(problem);
  return { groups, country: keys.country === null ? null : countryFromClaim(own(c, keys.country)) };
}

/** A subject fit for the log: word characters and dashes, at most 64 (Keycloak's are UUIDs); anything else is not shown. */
export const LOGGABLE_SUBJECT = /^[A-Za-z0-9_-]{1,64}$/;

/** The warning line for a groups claim that gave an empty list, with the subject only (src/authLog.ts allows it). */
export function groupsWarningLine(sub: unknown, problem: GroupsProblem): string {
  const who = typeof sub === 'string' && LOGGABLE_SUBJECT.test(sub) ? `subject ${sub}` : 'subject not shown';
  return `cube identity: groups claim ${problem}, no groups (${who})`;
}

/**
 * The payload of a token for Cube: exactly sub, cubeCloud.groups, cubeCloud.userAttributes, cubebi.role, iat and exp.
 * cubebi.role is the role the gate decided for the request (src/cubeProxy.ts passes the session's real role, which without
 * a view-as context is the value it compared; under a view-as context, the admin's own role, while the gate decides with
 * the context's, ADR 0036), for Cube's API scopes only (cube/cube.js, contextToApiScopes): it sits outside cubeCloud, so nothing Cube reads by itself (groups,
 * user attributes, access policies) changes meaning, and it never decides rows or masks.
 */
export interface CubeTokenPayload {
  sub: string;
  cubeCloud: { groups: string[]; userAttributes: { country?: string } };
  cubebi: { role: Role };
  iat: number;
  exp: number;
}

export function cubeTokenPayload(
  sub: string,
  identity: CubeIdentity,
  role: Role,
  nowSeconds: number,
): CubeTokenPayload {
  return {
    sub,
    cubeCloud: {
      groups: [...identity.groups],
      userAttributes: identity.country === null ? {} : { country: identity.country },
    },
    cubebi: { role },
    iat: nowSeconds,
    exp: nowSeconds + CUBE_TOKEN_LIFETIME_SECONDS,
  };
}

/** Signs a payload for Cube: HS256 with CUBEJS_API_SECRET, iat and exp as the payload gives them. */
export function signCubeToken(secret: string, payload: CubeTokenPayload): string {
  return jwt.sign(payload, secret, { algorithm: 'HS256' });
}
