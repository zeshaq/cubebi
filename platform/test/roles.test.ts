// The role claim rules (src/roles.ts; plan 1.5 package 1, step 1): hostile claims, the effective role (D-1.5-a: none is a
// Viewer; D-1.5-b: the highest counts), and one path from raw ID-token claims through idClaims (src/oidc.ts) and the
// stored row to the effective role.
import type * as client from 'openid-client';
import { describe, expect, it } from 'vitest';
import { idClaims, Oidc, pkceChallenge } from '../src/oidc.js';
import {
  effectiveRole,
  isRole,
  roleOfClaims,
  ROLE_ORDER,
  rolesFromClaim,
  ROLES_CLAIM,
  type Role,
} from '../src/roles.js';
import { randomValue } from '../src/signinCookies.js';
import { ADDRESSES, ALICE, CLIENT_SECRET, ENDPOINTS, FakeKeycloak, nowSeconds } from './helpers/keycloak.js';

describe('the roles claim (fail closed)', () => {
  it('the claim name and the order of the four roles', () => {
    expect(ROLES_CLAIM).toBe('roles');
    expect(ROLE_ORDER).toEqual(['viewer', 'explorer', 'developer', 'admin']);
  });

  it.each<[string, unknown, Role[]]>([
    ['one role', ['viewer'], ['viewer']],
    ['two roles, sorted', ['viewer', 'admin'], ['admin', 'viewer']],
    ['all four, sorted', ['viewer', 'explorer', 'developer', 'admin'], ['admin', 'developer', 'explorer', 'viewer']],
    ['duplicates dropped', ['explorer', 'explorer'], ['explorer']],
    ['unknown string entries ignored', ['offline_access', 'explorer', 'uma_authorization'], ['explorer']],
    ['only unknown strings', ['offline_access', 'default-roles-cubebi'], []],
    ['an empty list', [], []],
    ['missing', undefined, []],
    ['null', null, []],
    ['a string, not a list', 'admin', []],
    ['a number', 7, []],
    ['true', true, []],
    ['an object', { admin: true }, []],
    ['an object with a length', { length: 1, 0: 'admin' }, []],
    ['["admin", 7]: empty, not the strings that remain', ['admin', 7], []],
    ['a null entry', ['admin', null], []],
    ['an object entry', ['admin', { name: 'admin' }], []],
    ['a nested list', ['viewer', ['admin']], []],
    ['a nested list alone', [['admin']], []],
    ['"/admin" is not admin', ['/admin'], []],
    ['"Admin" is not admin (case-sensitive)', ['Admin'], []],
    ['"ADMIN" and " admin" and "admin " are not admin', ['ADMIN', ' admin', 'admin '], []],
    ['a role name with a realm prefix is not the role', ['realm:admin', 'cubebi.admin'], []],
  ])('%s', (_label, claim, roles) => {
    expect(rolesFromClaim(claim)).toEqual(roles);
  });

  it('a list of 10,000 entries: the known roles among them, quickly; one number among them empties it', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => (i === 9_999 ? 'developer' : `made-up-role-${i}`));
    const t0 = Date.now();
    expect(rolesFromClaim(many)).toEqual(['developer']);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(rolesFromClaim([...many, 7])).toEqual([]);
    expect(rolesFromClaim(Array.from({ length: 10_000 }, () => 'admin'))).toEqual(['admin']);
  });

  it('isRole is exact', () => {
    for (const r of ROLE_ORDER) expect(isRole(r)).toBe(true);
    for (const r of ['Admin', '/admin', '', 'admins', 7, null, undefined, ['admin']]) expect(isRole(r)).toBe(false);
  });
});

describe('the effective role', () => {
  it.each<[Role[], Role]>([
    [[], 'viewer'],
    [['viewer'], 'viewer'],
    [['explorer'], 'explorer'],
    [['developer'], 'developer'],
    [['admin'], 'admin'],
    [['viewer', 'explorer'], 'explorer'],
    [['admin', 'viewer'], 'admin'],
    [['explorer', 'developer'], 'developer'],
    [['admin', 'developer', 'explorer', 'viewer'], 'admin'],
  ])('%j gives %s', (roles, role) => {
    expect(effectiveRole(roles)).toBe(role);
  });

  it.each<[string, unknown, Role]>([
    ['stored roles', { roles: ['developer'] }, 'developer'],
    ['stored roles with an unknown entry', { roles: ['developer', 'made-up'] }, 'developer'],
    [
      'a row written before the rules from ["admin", 7]: strings() kept ["admin"], read by the rules',
      { roles: ['admin'] },
      'admin',
    ],
    ['stored roles that are not a list', { roles: 'admin' }, 'viewer'],
    ['stored roles with a number', { roles: ['admin', 7] }, 'viewer'],
    ['no roles key', { groups: ['finance'] }, 'viewer'],
    ['claims null', null, 'viewer'],
    ['claims a list', [['admin']], 'viewer'],
    ['claims a string', 'admin', 'viewer'],
  ])('roleOfClaims: %s', (_label, claims, role) => {
    expect(roleOfClaims(claims)).toBe(role);
  });
});

/** The claims a session row stores, as the callback and the session check write them (JSON in Postgres). */
const stored = (c: { groups: string[]; roles: string[]; country: string | null }): Record<string, unknown> =>
  JSON.parse(JSON.stringify({ groups: c.groups, roles: c.roles, country: c.country })) as Record<string, unknown>;

describe('from raw ID-token claims through idClaims and the stored row to the effective role', () => {
  const raw = (roles: unknown): client.IDToken => {
    const claims: Record<string, unknown> = {
      iss: ENDPOINTS.issuer,
      aud: 'bi-platform',
      sub: 'made-up-sub',
      iat: nowSeconds(),
      exp: nowSeconds() + 300,
    };
    if (roles !== undefined) claims.roles = roles;
    return claims as client.IDToken;
  };

  it.each<[string, unknown, Role[], Role]>([
    ['["developer"]', ['developer'], ['developer'], 'developer'],
    ['["viewer", "admin"]', ['viewer', 'admin'], ['admin', 'viewer'], 'admin'],
    ['["admin", 7]: stored as [], a Viewer', ['admin', 7], [], 'viewer'],
    ['["/admin"]: stored as [], a Viewer', ['/admin'], [], 'viewer'],
    ['"admin" (not a list): stored as [], a Viewer', 'admin', [], 'viewer'],
    ['missing: stored as [], a Viewer', undefined, [], 'viewer'],
    ['["made-up", "explorer"]: the unknown entry ignored', ['made-up', 'explorer'], ['explorer'], 'explorer'],
  ])('%s', (_label, roles, kept, role) => {
    for (const at of ['sign-in', 'refresh'] as const) {
      const c = idClaims(raw(roles), at, () => {});
      expect(c?.roles).toEqual(kept);
      const row = stored({ groups: c?.groups ?? [], roles: c?.roles ?? [], country: c?.country ?? null });
      expect(row.roles).toEqual(kept);
      expect(roleOfClaims(row)).toBe(role);
    }
  });

  it('through the library: a code redeemed with roles ["admin", 7] stores no role and gives a Viewer', async () => {
    const kc = new FakeKeycloak();
    kc.claims = (c) => {
      c.roles = ['admin', 7];
    };
    const oidc = new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch, log: () => {} });
    const verifier = randomValue();
    const state = randomValue();
    const nonce = randomValue();
    const code = kc.issueCode(ALICE, nonce, await pkceChallenge(verifier));
    const url = new URL(ENDPOINTS.redirectUri);
    url.search = new URLSearchParams({ code, state, iss: ENDPOINTS.issuer }).toString();
    const t = await oidc.redeem(url, { verifier, state, nonce });
    expect(t.claims?.roles).toEqual([]);
    const row = stored({ groups: t.claims?.groups ?? [], roles: t.claims?.roles ?? [], country: null });
    expect(roleOfClaims(row)).toBe('viewer');

    // And a refresh whose ID token holds ["developer"] stores it: the role follows Keycloak at the next check.
    kc.claims = (c) => {
      c.roles = ['developer'];
    };
    const refreshed = await oidc.refresh(t.refreshToken ?? '');
    expect(refreshed.claims?.roles).toEqual(['developer']);
    expect(roleOfClaims(stored({ groups: [], roles: refreshed.claims?.roles ?? [], country: null }))).toBe('developer');
  });
});
