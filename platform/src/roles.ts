// The role claim rules (plan 1.5 package 1, task 1.5.1; ADR 0031), beside the groups and country rules of
// src/cubeIdentity.ts. Since plan 1.4 package 4 (task 1.4.8, D-1.4-p, ADR 0035) the claim that carries role names and the
// provider's name for each role are settings (src/config.ts): where the raw ID token is read, an entry is a role when it
// equals the provider's name for that role exactly; ADR 0031's rules below then apply unchanged. The session row stores
// the roles' own names, under its fixed key roles, and is read by them with no second mapping.
//
// - The rules are applied where the ID token's raw claims are read (src/oidc.ts, idClaims, at sign-in and at every
//   session check), so the session row stores their result in claims.roles. They fail closed: a roles claim that is
//   missing, not a list, holds any entry that is not a string, or holds no known role gives an empty list. Unknown
//   string entries are ignored. Matching is exact and case-sensitive ("Admin" and "/admin" are not roles).
// - The role of a request is derived on every request from the session row by the same rules
//   (effectiveRole(rolesFromClaim(row.claims.roles))), so a row written before them is read by them too. Nothing caches a
//   role beyond the row; a change in Keycloak takes effect at the session's next check (at most about 70 seconds).
// - An empty list is a Viewer (owner decision D-1.5-a). Roles stack: the highest role a person holds counts (D-1.5-b).
// A role decides which features of CubeBI a person may use; the admin role holds one feature, "view as", that reads
// CubeBI's own data as any context, audited (plan 1.4 package 8, task 1.4.6, ADR 0036, src/viewAs.ts). It reaches Cube only
// as the claim cubebi.role of the token the proxy signs (src/cubeIdentity.ts; plan 1.4 package 7, D-1.4-k, ADR 0034): the
// role the gate decided for the request; under a view-as context, the admin's own role, while the gate decides with the
// context's. cube/cube.js's contextToApiScopes alone reads it and maps it to API scopes: no access policy, model file,
// contextToGroups or queryRewrite reads it, so the role in the token never adds rows or unmasks a member.

import type { RoleNames } from './config.js';

/**
 * The key under which the session row stores the roles, and the default ID-token claim that carries role names
 * (Keycloak's realm-role mapper of bi-platform; CUBEBI_OIDC_ROLES_CLAIM changes the claim, never the row's key).
 */
export const ROLES_CLAIM = 'roles';

/** The four built-in roles, lowest first. */
export const ROLE_ORDER = ['viewer', 'explorer', 'developer', 'admin'] as const;

export type Role = (typeof ROLE_ORDER)[number];

const KNOWN: ReadonlySet<string> = new Set<string>(ROLE_ORDER);

/** Whether a value is one of the four roles, exactly. */
export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && KNOWN.has(value);
}

/** Each role's own name: how the session row stores roles, and the provider's names when none are configured. */
const OWN_NAMES: RoleNames = { viewer: 'viewer', explorer: 'explorer', developer: 'developer', admin: 'admin' };

/**
 * The known roles of a raw claim, sorted and without duplicates. An empty list for a missing claim, a value that is not a
 * list, a list with any entry that is not a string, or a list with no known role. names maps each role to the name that
 * stands for it in the claim (the provider's, D-1.4-p; each role's own by default): an entry is that role when it equals
 * the name exactly (case-sensitive); any other string entry is ignored (a groups claim holds other groups too).
 */
export function rolesFromClaim(value: unknown, names: RoleNames = OWN_NAMES): Role[] {
  if (!Array.isArray(value)) return [];
  const found = new Set<Role>();
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'string') return [];
    for (const role of ROLE_ORDER) if (names[role] === entry) found.add(role);
  }
  return [...found].sort();
}

/** The highest of the roles, or viewer when there is none (D-1.5-a). */
export function effectiveRole(roles: readonly Role[]): Role {
  let best = 0;
  for (const role of roles) best = Math.max(best, ROLE_ORDER.indexOf(role));
  return ROLE_ORDER[best] ?? 'viewer';
}

/**
 * The effective role of stored claims (a session row's claims, or anything else: what is not an object holds no claim).
 */
export function roleOfClaims(claims: unknown): Role {
  const c: Readonly<Record<string, unknown>> =
    typeof claims === 'object' && claims !== null && !Array.isArray(claims) ? (claims as Record<string, unknown>) : {};
  return effectiveRole(rolesFromClaim(c[ROLES_CLAIM]));
}
