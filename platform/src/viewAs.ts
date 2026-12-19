// "View as" (plan 1.4 package 8, task 1.4.6; ADR 0036): an admin asks CubeBI to answer the requests of one of their
// sessions as a chosen security context would be answered: a role (one of the four), up to 20 group names and at most
// one country (D-1.4-x: a context, never a person). This module holds the context's form, its validation, and the one
// function that says what a request is decided with (identityFor). The routes that start and stop a context are in
// src/routes/viewAs.ts; the column is public.sessions.view_as (migration 0006_view_as.sql).
//
// - The form (step 2): exactly the keys role, groups and country. role is one of the four; groups a list of 0 to 20
//   names, no duplicate, stored sorted; country one name or null (the key is always there). A name is 1 to 64
//   characters: ASCII letters and digits, and inside the name also space, ".", "_", ":" and "-". A name that holds what
//   scripts/verify.sh's scan of the sessions table takes for a token ("eyJ", then two parts ended by dots, of letters,
//   digits, "_" and "-") is refused too (pass 12, S3), so a stored context can never make that check fail. The form
//   keeps out markup, control characters and anything long; it does not keep out words (D-1.4-z, ADR 0036).
// - The stored value is read through the same validator at every request: one that fails it (a later change of the
//   form, a row changed by hand) is decided as the lowest identity, Viewer with no group and no country (rule 2 of the
//   plan, fail closed).
// - identityFor(session): without a context, or for a session whose real role is not admin at this request, the
//   session's own role, groups and country; with a context and the real role admin, the context's. The role the gate
//   compares is the returned role; the token for Cube carries the returned groups and country, the session's own
//   subject, and the real role (D-1.4-y: under a context, the admin's own role, while the gate decides with the
//   context's; an exception to one sentence of ADR 0034, recorded there as "Later (ADR 0036)").
import { cubeIdentity } from './cubeIdentity.js';
import { isRole, roleOfClaims, type Role } from './roles.js';
import type { SessionRow } from './sessionStore.js';

/** A context as stored and as GET /api/me shows it. */
export interface ViewAsContext {
  role: Role;
  groups: string[];
  country: string | null;
}

/** At most this many group names in a context. */
export const VIEW_AS_MAX_GROUPS = 20;
/** A name of a context: 1 to 64 characters, letters and digits at both ends, space . _ : - inside. */
export const VIEW_AS_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9 ._:-]{0,62}[A-Za-z0-9])?$/;
/** What scripts/verify.sh's scan of the sessions table takes for a token (the same pattern, unanchored). */
export const TOKEN_SHAPED = /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\./;

/** The context a stored value that fails the validator is decided as: Viewer, no group, no country (rule 2). */
export const FAIL_CLOSED_CONTEXT: Readonly<ViewAsContext> = Object.freeze({
  role: 'viewer',
  groups: Object.freeze([]) as unknown as string[],
  country: null,
});

/** Whether a value is a name of the form above (and not token-shaped). */
export function isViewAsName(value: unknown): value is string {
  return typeof value === 'string' && VIEW_AS_NAME.test(value) && !TOKEN_SHAPED.test(value);
}

const KEYS = ['country', 'groups', 'role'];

/**
 * A context of exactly the form above, or null for anything else: not a plain object, a missing or unknown key, a wrong
 * type, an unknown role, more than 20 groups, a duplicate group, or a name outside the form. The groups come back
 * sorted; the input is never changed.
 */
export function parseViewAs(value: unknown): ViewAsContext | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const keys = Object.keys(value).sort();
  if (keys.length !== KEYS.length || keys.some((k, i) => k !== KEYS[i])) return null;
  const v = value as Record<string, unknown>;
  if (!isRole(v.role)) return null;
  if (!Array.isArray(v.groups) || v.groups.length > VIEW_AS_MAX_GROUPS) return null;
  const groups: string[] = [];
  for (const g of v.groups as unknown[]) {
    if (!isViewAsName(g)) return null;
    groups.push(g);
  }
  if (new Set(groups).size !== groups.length) return null;
  if (v.country !== null && !isViewAsName(v.country)) return null;
  return { role: v.role, groups: groups.sort(), country: v.country };
}

/** What a request is decided with (identityFor). */
export interface RequestIdentity {
  /** The role the gate compares: the context's, when one is applied; else the session's own. */
  role: Role;
  /** The session's own role (the start and stop routes are decided with it; the token for Cube carries it). */
  realRole: Role;
  /** The groups and the country of the token for Cube: the context's, when one is applied; else the session's own. */
  groups: string[];
  country: string | null;
  /** The context applied to this request (the fail-closed one for a stored value that fails the validator), or null. */
  viewAs: ViewAsContext | null;
}

/**
 * What a request of this session is decided with. A context applies only when the session holds one and its real role
 * is admin at this request; a stored value that fails the validator is applied as FAIL_CLOSED_CONTEXT.
 */
export function identityFor(session: Pick<SessionRow, 'claims' | 'viewAs'>): RequestIdentity {
  const realRole = roleOfClaims(session.claims);
  const stored = session.viewAs;
  if (stored === null || stored === undefined || realRole !== 'admin') {
    const own = cubeIdentity(session.claims);
    return { role: realRole, realRole, groups: own.groups, country: own.country, viewAs: null };
  }
  const parsed = parseViewAs(stored);
  const context: ViewAsContext = parsed ?? { ...FAIL_CLOSED_CONTEXT, groups: [] };
  return {
    role: context.role,
    realRole,
    groups: [...context.groups],
    country: context.country,
    viewAs: { role: context.role, groups: [...context.groups], country: context.country },
  };
}
