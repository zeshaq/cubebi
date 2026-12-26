// The identity provider as settings (plan 1.4 package 4, task 1.4.8; ADR 0035): every validation rule of step 3 with a
// refusal that names its key and never holds a value, the defaults, the claim and role names, the client id in the
// ID token's checks, the issuer of the sessions, and the cookie prefix in all three names and their seals, through the
// whole application with a stand-in provider. Every value is made up.
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rootCertificates } from 'node:tls';
import * as client from 'openid-client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import {
  ConfigError,
  defaultProviderSettings,
  loadConfig,
  loadProvider,
  localKeycloakTls,
  PROVIDER_ADDRESS_KEYS,
  type ProviderSettings,
} from '../src/config.js';
import {
  cookieNames,
  DEFAULT_COOKIE_NAMES,
  newToken,
  sessionCookieHeader,
  sessionCookieValue,
  sessionIdHash,
} from '../src/cookies.js';
import { cubeIdentity } from '../src/cubeIdentity.js';
import {
  caFetch,
  classifyCallError,
  idClaims,
  IdTokenRefused,
  needsInsecureRequests,
  Oidc,
  pkceChallenge,
  tlsCode,
} from '../src/oidc.js';
import { effectiveRole, rolesFromClaim, roleOfClaims } from '../src/roles.js';
import { Sealer } from '../src/seal.js';
import { markerHeader, readMarker, signinCookieHeader, signinCookieName, signinCookies } from '../src/signinCookies.js';
import { RecordingAudit } from './helpers/audit.js';
import { ALICE, FakeKeycloak, nowSeconds } from './helpers/keycloak.js';
import { FakeClock, MemoryStore } from './helpers/memory.js';

const PUBLIC = 'http://127.0.0.1:18550';
const HOST = '127.0.0.1:18550';
const KC_SECRET = `made-up-keycloak-secret-${randomBytes(8).toString('hex')}`;
const IDP_SECRET = `made-up-idp-secret-${randomBytes(12).toString('hex')}`;
const SESSION_KEY = randomBytes(32);
const base = {
  CUBEJS_API_SECRET: 'made-up-cube-secret-for-unit-tests',
  APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
  CUBEBI_PUBLIC_URL: PUBLIC,
  CUBEBI_SESSION_KEY: SESSION_KEY.toString('hex'),
  KEYCLOAK_PUBLIC_URL: `${PUBLIC}/auth`,
  KEYCLOAK_URL: 'http://keycloak:8080/auth',
  KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
  KEYCLOAK_PLATFORM_CLIENT_SECRET: KC_SECRET,
};
/** Another provider's five addresses (made up): the issuer and authorization on one https origin, the back channel. */
const IDP = {
  CUBEBI_OIDC_ISSUER: 'https://idp.example.invalid/realms/made-up',
  CUBEBI_OIDC_AUTHORIZATION_URL: 'https://idp.example.invalid/realms/made-up/authorize',
  CUBEBI_OIDC_TOKEN_URL: 'https://idp-back.example.invalid/token',
  CUBEBI_OIDC_JWKS_URL: 'https://idp-back.example.invalid/keys',
  CUBEBI_OIDC_REVOCATION_URL: 'https://idp-back.example.invalid/revoke',
  CUBEBI_OIDC_CLIENT_SECRET: IDP_SECRET,
};

/** The ConfigError of loadConfig for env, or a failed expectation. */
function refusal(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return e as ConfigError;
  }
  throw new Error('loadConfig accepted the configuration');
}

/** The user:secret of the first request's HTTP Basic header, each part form-decoded (RFC 6749 2.3.1). */
function basicOf(kc: FakeKeycloak): string {
  const raw = Buffer.from((kc.requests[0]?.authorization ?? '').slice(6), 'base64').toString();
  return raw
    .split(':')
    .map((x) => decodeURIComponent(x))
    .join(':');
}

/** The message of the library's original error (openid-client wraps it as the cause of a ClientError). */
function causeOf(e: unknown): string {
  const cause = typeof e === 'object' && e !== null ? (e as { cause?: unknown }).cause : undefined;
  return cause instanceof Error ? cause.message : '';
}

/** Refused, with a message that names the key and does not hold the value. */
function refusedNaming(key: string, value: string, extra: Record<string, string> = {}): ConfigError {
  const e = refusal({ ...base, ...extra, [key]: value });
  expect(e.message, `${key}=${value}`).toContain(key);
  if (value.length >= 4) expect(e.message, `${key}=${value}`).not.toContain(value);
  return e;
}

describe('the settings with none of the keys (step 2: nothing changes)', () => {
  it('every key empty is the same as unset (docker-compose.yml passes empty strings)', () => {
    const keys = [
      ...PROVIDER_ADDRESS_KEYS,
      'CUBEBI_OIDC_CLIENT_AUTH',
      'CUBEBI_OIDC_CLIENT_ID',
      'CUBEBI_OIDC_CLIENT_SECRET',
      'CUBEBI_OIDC_SCOPES',
      'CUBEBI_OIDC_CA_FILE',
      'CUBEBI_OIDC_GROUPS_CLAIM',
      'CUBEBI_OIDC_COUNTRY_CLAIM',
      'CUBEBI_OIDC_ROLES_CLAIM',
      'CUBEBI_OIDC_ROLE_NAMES',
      'CUBEBI_COOKIE_PREFIX',
    ];
    expect(keys).toHaveLength(15);
    const empty = Object.fromEntries(keys.map((k) => [k, '']));
    const c = loadConfig({ ...base, ...empty });
    expect(c.provider).toEqual(loadConfig(base).provider);
    expect(c.cookiePrefix).toBe('cubebi');
    expect(c.oidcClientSecret).toBe(KC_SECRET);
  });
});

describe('validation at start (step 3): each refusal names its key and never prints a value', () => {
  it('the five addresses come together or not at all, naming the missing keys', () => {
    for (let n = 1; n < 5; n++) {
      const present = PROVIDER_ADDRESS_KEYS.slice(0, n);
      const env: Record<string, string> = { ...base, CUBEBI_OIDC_CLIENT_SECRET: IDP_SECRET };
      for (const k of present) env[k] = IDP[k];
      const e = refusal(env);
      for (const k of PROVIDER_ADDRESS_KEYS.slice(n)) expect(e.message).toContain(`${k}`);
      expect(e.message).toMatch(/set together or not at all/);
      for (const k of present) expect(e.message).not.toContain(IDP[k]);
    }
    // One missing at a time, anywhere in the list.
    for (const k of PROVIDER_ADDRESS_KEYS) {
      const e = refusal({ ...base, ...IDP, [k]: '' });
      expect(e.message).toContain(`${k} not set`);
    }
    const c = loadConfig({ ...base, ...IDP });
    expect(c.provider).toMatchObject({
      external: true,
      issuer: IDP.CUBEBI_OIDC_ISSUER,
      authorizationUrl: IDP.CUBEBI_OIDC_AUTHORIZATION_URL,
      tokenUrl: IDP.CUBEBI_OIDC_TOKEN_URL,
      jwksUrl: IDP.CUBEBI_OIDC_JWKS_URL,
      revocationUrl: IDP.CUBEBI_OIDC_REVOCATION_URL,
      redirectUri: `${PUBLIC}/api/auth/callback`,
    });
    expect(c.oidcClientSecret).toBe(IDP_SECRET);
  });

  it.each([
    ['plain http on a host other than 127.0.0.1', 'http://idp.example.invalid/realms/x'],
    ['http on localhost', 'http://localhost:18951/realms/x'],
    ['a user part', 'https://made-up-user:made-up-pw@idp.example.invalid/realms/x'],
    ['a query', 'https://idp.example.invalid/realms/x?made-up=1'],
    ['an empty query', 'https://idp.example.invalid/realms/x?'],
    ['a fragment', 'https://idp.example.invalid/realms/x#made-up'],
    ['not absolute', '/realms/made-up-relative'],
    ['another scheme', 'ftp://idp.example.invalid/realms/x'],
    ['a trailing space (the parser would trim it, the comparison would not)', 'https://idp.example.invalid/realms/x '],
    ['a tab inside', 'https://idp.example.invalid/realms/\tx'],
  ])('the issuer is refused with %s', (_why, value) => {
    refusedNaming('CUBEBI_OIDC_ISSUER', value, {
      ...IDP,
      CUBEBI_OIDC_AUTHORIZATION_URL: value.startsWith('http') ? value : IDP.CUBEBI_OIDC_AUTHORIZATION_URL,
    });
  });

  it('the issuer is used as written (no normalisation); http is accepted on 127.0.0.1 only', () => {
    const issuer = 'http://127.0.0.1:18951/auth/realms/Made-Up/';
    const c = loadConfig({
      ...base,
      ...IDP,
      CUBEBI_OIDC_ISSUER: issuer,
      CUBEBI_OIDC_AUTHORIZATION_URL: `${issuer}auth`,
    });
    expect(c.provider.issuer).toBe(issuer);
  });

  it.each([
    ['plain http elsewhere', 'http://idp.example.invalid/realms/made-up/authorize'],
    ['a query', 'https://idp.example.invalid/authorize?made-up=1'],
    ['a fragment', 'https://idp.example.invalid/authorize#made-up'],
    ['a user part', 'https://made-up@idp.example.invalid/authorize'],
  ])('the authorization address is refused with %s', (_why, value) => {
    refusedNaming('CUBEBI_OIDC_AUTHORIZATION_URL', value, IDP);
  });

  it.each([
    ['another host', 'https://elsewhere.example.invalid/realms/made-up/authorize'],
    ['another port', 'https://idp.example.invalid:8443/realms/made-up/authorize'],
    ['another scheme', 'http://127.0.0.1/realms/made-up/authorize'],
  ])("the authorization address is refused on another origin than the issuer's (%s)", (_why, value) => {
    const e = refusedNaming('CUBEBI_OIDC_AUTHORIZATION_URL', value, IDP);
    expect(e.message).toMatch(/origin/);
  });

  for (const key of ['CUBEBI_OIDC_TOKEN_URL', 'CUBEBI_OIDC_JWKS_URL', 'CUBEBI_OIDC_REVOCATION_URL'] as const) {
    it.each([
      ['http to a dotted host', 'http://idp.example.invalid/made-up'],
      ['http to an IP address', 'http://10.246.13.5/made-up'],
      ['http to an all-digit label', 'http://2130706433/made-up'],
      ['http to a 0x label', 'http://0x7f000001/made-up'],
      ['http to a label that begins with a digit', 'http://1keycloak:8080/made-up'],
      ['http to localhost-like name with a dot', 'http://keycloak.internal:8080/made-up'],
      ['a user part', 'https://made-up-user:made-up-pw@idp.example.invalid/made-up'],
      ['a query', 'https://idp.example.invalid/made-up?x=1'],
      ['a fragment', 'https://idp.example.invalid/made-up#x'],
      ['not absolute', 'made-up/relative'],
      ['a leading space', ' https://idp.example.invalid/made-up'],
      ['a newline inside', 'https://idp.example.invalid/made\nup'],
    ])(`${key} is refused with %s`, (_why, value) => {
      refusedNaming(key, value, IDP);
    });

    it(`${key} accepts https anywhere and http to a single-label container name`, () => {
      expect(loadConfig({ ...base, ...IDP, [key]: 'https://10.246.13.5:8443/made-up' }).provider.external).toBe(true);
      expect(loadConfig({ ...base, ...IDP, [key]: 'http://made-up-keycloak:8080/made-up' }).provider.external).toBe(
        true,
      );
    });
  }

  it("another provider's addresses need CUBEBI_OIDC_CLIENT_SECRET: the Keycloak client's secret is never sent there", () => {
    const e = refusal({ ...base, ...IDP, CUBEBI_OIDC_CLIENT_SECRET: '' });
    expect(e.message).toContain('CUBEBI_OIDC_CLIENT_SECRET is required');
    expect(e.message).not.toContain(KC_SECRET);
  });

  it("the secret's shape: at least 32 of the listed characters; the message never holds it", () => {
    for (const bad of [
      'made-up-too-short',
      `made-up secret with spaces ${'x'.repeat(32)}`,
      `made-up/${'y'.repeat(32)}`,
    ]) {
      const e = refusedNaming('CUBEBI_OIDC_CLIENT_SECRET', bad, IDP);
      expect(e.message).toMatch(/at least 32/);
    }
    // With CubeBI's own Keycloak a set secret replaces the default one (the same shape rule).
    const own = `made-up-own-secret-${randomBytes(12).toString('hex')}`;
    expect(loadConfig({ ...base, CUBEBI_OIDC_CLIENT_SECRET: own }).oidcClientSecret).toBe(own);
  });

  it.each([
    ['CUBEBI_OIDC_CLIENT_ID', 'made up client'],
    ['CUBEBI_OIDC_CLIENT_ID', 'made/up'],
    ['CUBEBI_OIDC_CLIENT_ID', 'x'.repeat(256)],
    ['CUBEBI_OIDC_GROUPS_CLAIM', 'made up'],
    ['CUBEBI_OIDC_GROUPS_CLAIM', 'made/up'],
    ['CUBEBI_OIDC_COUNTRY_CLAIM', 'made:up'],
    ['CUBEBI_OIDC_ROLES_CLAIM', 'made"up'],
  ])('%s is refused when it is not a plain identifier (%s)', (key, value) => {
    const e = refusedNaming(key, value);
    expect(e.message).toMatch(/letters, digits/);
  });

  it.each([
    ['begins with _', '_madeup'],
    ['begins with __ (the browsers reserve it)', '__Host'],
    ['begins with a digit', '1madeup'],
    ['holds a dash', 'made-up'],
    ['holds a dot', 'made.up'],
    ['is longer than 32', `a${'b'.repeat(32)}`],
  ])('CUBEBI_COOKIE_PREFIX is refused when it %s', (_why, value) => {
    refusedNaming('CUBEBI_COOKIE_PREFIX', value);
  });

  it('CUBEBI_COOKIE_PREFIX: a letter, then letters, digits and _, up to 32', () => {
    expect(loadConfig({ ...base, ...IDP, CUBEBI_COOKIE_PREFIX: 'idp_2' }).cookiePrefix).toBe('idp_2');
    expect(loadConfig({ ...base, ...IDP, CUBEBI_COOKIE_PREFIX: `a${'b'.repeat(31)}` }).cookiePrefix).toHaveLength(32);
  });

  it("CUBEBI_COOKIE_PREFIX other than cubebi is refused with CubeBI's own Keycloak (the proxy removes only cubebi_ cookies on the way to it)", () => {
    const e = refusal({ ...base, CUBEBI_COOKIE_PREFIX: 'idp' });
    expect(e.message).toMatch(
      /^CUBEBI_COOKIE_PREFIX is refused: a prefix other than cubebi needs another provider's five addresses/,
    );
    // The default prefix, named explicitly, is accepted.
    expect(loadConfig({ ...base, CUBEBI_COOKIE_PREFIX: 'cubebi' }).cookiePrefix).toBe('cubebi');
  });

  it.each([
    ['without openid', 'profile email', /must include openid/],
    ['with offline_access', 'openid offline_access', /offline_access is not allowed/],
    ['with an upper-case letter', 'openid Profile', /malformed/],
    ['with another character', 'openid pro@file', /malformed/],
    ['with two spaces', 'openid  profile', /malformed/],
    ['with a leading space', ' openid', /malformed/],
  ])('CUBEBI_OIDC_SCOPES is refused %s', (_why, value, why) => {
    const e = refusal({ ...base, CUBEBI_OIDC_SCOPES: value });
    expect(e.message).toContain('CUBEBI_OIDC_SCOPES');
    expect(e.message).toMatch(why);
  });

  it('CUBEBI_OIDC_SCOPES accepts openid with other names', () => {
    expect(loadConfig({ ...base, CUBEBI_OIDC_SCOPES: 'openid profile made_up:scope.x-y' }).provider.scope).toBe(
      'openid profile made_up:scope.x-y',
    );
  });

  it.each([
    ['three pairs', 'viewer=a,explorer=b,developer=c'],
    ['five pairs', 'viewer=a,explorer=b,developer=c,admin=d,admin=e'],
    ['a role twice', 'viewer=a,viewer=b,developer=c,admin=d'],
    ['an unknown role', 'viewer=a,explorer=b,developer=c,owner=d'],
    ['a role in other letter case', 'Viewer=a,explorer=b,developer=c,admin=d'],
    ['two roles with one name', 'viewer=a,explorer=a,developer=c,admin=d'],
    ['an empty name', 'viewer=,explorer=b,developer=c,admin=d'],
    ['a pair without =', 'viewer,explorer=b,developer=c,admin=d'],
    ['a space', 'viewer=made up,explorer=b,developer=c,admin=d'],
    ['two slashes', 'viewer=//made-up,explorer=b,developer=c,admin=d'],
    ['a name of 65 characters', `viewer=${'n'.repeat(65)},explorer=b,developer=c,admin=d`],
  ])('CUBEBI_OIDC_ROLE_NAMES is refused with %s', (_why, value) => {
    const e = refusal({ ...base, CUBEBI_OIDC_ROLE_NAMES: value });
    expect(e.message).toContain('CUBEBI_OIDC_ROLE_NAMES');
  });

  it('CUBEBI_OIDC_ROLE_NAMES: four pairs in any order, a leading / allowed', () => {
    const c = loadConfig({
      ...base,
      CUBEBI_OIDC_ROLE_NAMES: 'admin=/made-up-admins,viewer=made.up_viewers,developer=Made-Up-Devs,explorer=x',
    });
    expect(c.provider.roleNames).toEqual({
      viewer: 'made.up_viewers',
      explorer: 'x',
      developer: 'Made-Up-Devs',
      admin: '/made-up-admins',
    });
  });

  describe('CUBEBI_OIDC_CA_FILE', () => {
    let dir = '';
    beforeAll(() => {
      dir = mkdtempSync(path.join(tmpdir(), 'cubebi-unit-ca-'));
      // A public certificate Node itself ships (no key exists here): a file that holds one certificate that parses.
      writeFileSync(path.join(dir, 'good.pem'), `${rootCertificates[0]}\n`);
      writeFileSync(path.join(dir, 'none.pem'), 'made-up text with no certificate in it\n');
      writeFileSync(
        path.join(dir, 'broken.pem'),
        `${rootCertificates[0]}\n-----BEGIN CERTIFICATE-----\nbWFkZS11cA==\n-----END CERTIFICATE-----\n`,
      );
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    it('is read at start: the certificates of the file, for the back channel', () => {
      const c = loadConfig({ ...base, ...IDP, CUBEBI_OIDC_CA_FILE: path.join(dir, 'good.pem') });
      expect(c.provider.caCertificates).toBe(`${rootCertificates[0]}\n`);
    });

    it('is refused when it cannot be read, holds no certificate, or holds one that does not parse', () => {
      for (const [file, why] of [
        ['missing.pem', /cannot be read/],
        ['none.pem', /no PEM certificate/],
        ['broken.pem', /does not parse/],
      ] as const) {
        const value = path.join(dir, file);
        const e = refusedNaming('CUBEBI_OIDC_CA_FILE', value, IDP);
        expect(e.message).toMatch(why);
      }
    });

    it('is refused as a mistake when no back-channel address in use is https (the defaults, or http containers)', () => {
      const file = path.join(dir, 'good.pem');
      expect(refusal({ ...base, CUBEBI_OIDC_CA_FILE: file }).message).toMatch(/CUBEBI_OIDC_CA_FILE is refused/);
      const httpOnly = {
        ...IDP,
        CUBEBI_OIDC_TOKEN_URL: 'http://made-up-idp:8080/token',
        CUBEBI_OIDC_JWKS_URL: 'http://made-up-idp:8080/keys',
        CUBEBI_OIDC_REVOCATION_URL: 'http://made-up-idp:8080/revoke',
      };
      expect(refusal({ ...base, ...httpOnly, CUBEBI_OIDC_CA_FILE: file }).message).toMatch(/no back-channel address/);
    });
  });
});

describe('the claim and role names (steps 2 and 4, D-1.4-p)', () => {
  const names = (claims: Partial<ProviderSettings['claims']>, roleNames?: Partial<ProviderSettings['roleNames']>) => ({
    claims: { groups: 'groups', country: 'country', roles: 'roles', ...claims },
    roleNames: { viewer: 'viewer', explorer: 'explorer', developer: 'developer', admin: 'admin', ...roleNames },
  });
  const token = (c: Record<string, unknown>) => ({ sub: 'made-up-sub', iss: 'x', aud: 'x', exp: 1, iat: 1, ...c });

  it('the groups and the country are read through the configured claim names; the row keeps its own keys', () => {
    const n = names({ groups: 'member_of', country: 'region' });
    const c = idClaims(
      token({ member_of: ['/made-up-a', 'made-up-b'], region: 'Germany', groups: ['other'], country: 'France' }),
      'sign-in',
      () => {},
      n,
    );
    expect(c).toMatchObject({ groups: ['made-up-a', 'made-up-b'], country: 'Germany' });
    // The stored row is read by its fixed keys, with no second mapping.
    expect(cubeIdentity({ groups: c?.groups, country: c?.country })).toEqual({
      groups: ['made-up-a', 'made-up-b'],
      country: 'Germany',
    });
  });

  it('a claim name is one top-level key, read as an own property: a . is part of the name, never a path', () => {
    const n = names({ groups: 'made.up', country: 'made.region' });
    expect(idClaims(token({ 'made.up': ['g'], 'made.region': 'Spain' }), 'refresh', () => {}, n)).toMatchObject({
      groups: ['g'],
      country: 'Spain',
    });
    const lines: string[] = [];
    expect(idClaims(token({ made: { up: ['g'], region: 'Spain' } }), 'sign-in', (l) => lines.push(l), n)).toMatchObject(
      { groups: [], country: null },
    );
    expect(lines).toEqual(['cube identity: groups claim missing, no groups (subject made-up-sub)']);
    // An inherited property is no claim either.
    const inherited = Object.create({ region: 'Spain' }) as Record<string, unknown>;
    Object.assign(inherited, token({}));
    expect(idClaims(inherited as never, 'refresh', () => {}, names({ country: 'region' }))?.country).toBeNull();
  });

  it('country claim "-": nobody has a country, even when the token carries one', () => {
    const c = idClaims(token({ country: 'France', groups: ['g'] }), 'sign-in', () => {}, names({ country: null }));
    expect(c).toMatchObject({ country: null, groups: ['g'] });
    expect(loadConfig({ ...base, CUBEBI_OIDC_COUNTRY_CLAIM: '-' }).provider.claims.country).toBeNull();
  });

  const MAP = {
    viewer: '/idp-viewers',
    explorer: '/idp-explorers',
    developer: '/idp-developers',
    admin: '/idp-admins',
  };
  it.each([
    [['/idp-viewers'], ['viewer'], 'viewer'],
    [['/idp-explorers'], ['explorer'], 'explorer'],
    [['/idp-developers'], ['developer'], 'developer'],
    [['/idp-admins'], ['admin'], 'admin'],
    [['/idp-viewers', '/idp-developers'], ['developer', 'viewer'], 'developer'],
    [['/finance', '/idp-admins', '/other'], ['admin'], 'admin'],
    [['/finance'], [], 'viewer'],
    [['/IDP-Admins'], [], 'viewer'],
    [['idp-admins'], [], 'viewer'],
    [['admin'], [], 'viewer'],
    [['/idp-admins', 7], [], 'viewer'],
    ['/idp-admins', [], 'viewer'],
  ])('the provider name maps to the role, exactly: %j gives %j (%s)', (claim, roles, role) => {
    const r = rolesFromClaim(claim, MAP);
    expect(r).toEqual(roles);
    expect(effectiveRole(r)).toBe(role);
  });

  it('the same claim may carry the groups and the role names', () => {
    const n = names({ groups: 'member_of', roles: 'member_of' }, MAP);
    const c = idClaims(token({ member_of: ['/finance', '/idp-explorers'] }), 'refresh', () => {}, n);
    expect(c).toMatchObject({ groups: ['finance', 'idp-explorers'], roles: ['explorer'] });
    // The row stores the roles' own names, and is read by them.
    expect(roleOfClaims({ roles: c?.roles })).toBe('explorer');
  });

  it('the defaults are unchanged: roles from roles by their own names', () => {
    expect(rolesFromClaim(['admin', 'made-up'])).toEqual(['admin']);
    expect(rolesFromClaim(['Admin', '/admin'])).toEqual([]);
  });
});

describe('the client id, the issuer and the transport in the library (step 4)', () => {
  const settings = (over: Partial<ProviderSettings> = {}): ProviderSettings => ({
    ...loadConfig({ ...base, ...IDP, CUBEBI_OIDC_CLIENT_ID: 'made-up-client' }).provider,
    ...over,
  });
  const shape = (s: ProviderSettings) => ({
    issuer: s.issuer,
    token: s.tokenUrl,
    jwks: s.jwksUrl,
    revocation: s.revocationUrl,
    redirectUri: s.redirectUri,
    clientId: s.clientId,
    clientSecret: IDP_SECRET,
  });
  async function redeem(kc: FakeKeycloak, oidc: Oidc, iss: string) {
    const verifier = newToken();
    const state = newToken();
    const nonce = newToken();
    const code = kc.issueCode(ALICE, nonce, await pkceChallenge(verifier), nowSeconds());
    const url = new URL(oidc.provider.redirectUri);
    url.search = new URLSearchParams({ code, state, iss }).toString();
    return oidc.redeem(url, { verifier, state, nonce });
  }

  it('requires an external provider and HTTPS for both credential endpoints with form authentication', () => {
    const key = 'CUBEBI_OIDC_CLIENT_AUTH';
    const post = { [key]: 'client_secret_post' };
    refusedNaming(key, 'unknown-method', IDP);
    expect(refusal({ ...base, ...post }).message).toContain(key);
    for (const endpoint of ['CUBEBI_OIDC_TOKEN_URL', 'CUBEBI_OIDC_REVOCATION_URL']) {
      expect(refusal({ ...base, ...IDP, ...post, [endpoint]: 'http://idp:8080/endpoint' }).message).toContain(key);
    }
    expect(loadConfig({ ...base, ...IDP, ...post }).provider.clientAuth).toBe('client_secret_post');
    expect(loadConfig({ ...base, [key]: 'client_secret_basic' }).provider).toEqual(loadConfig(base).provider);
  });

  it('never retries a rejected form credential with Basic or puts it in the authorization URL', async () => {
    const s = settings({ clientAuth: 'client_secret_post' });
    const kc = new FakeKeycloak(shape(s));
    const oidc = new Oidc(s, IDP_SECRET, { fetch: kc.fetch, log: () => {} });
    const url = new URL(oidc.authorizationUrl({ state: 's', nonce: 'n', codeChallenge: 'c', promptLogin: false }));
    expect(url.searchParams.has('client_secret')).toBe(false);
    await expect(redeem(kc, oidc, s.issuer)).rejects.toThrow();
    expect(kc.requests).toHaveLength(1);
    expect(kc.requests[0]?.authorization).toBeNull();
    expect(kc.requests[0]?.form.getAll('client_secret')).toEqual([IDP_SECRET]);
    expect(kc.requests[0]?.form.getAll('client_id')).toEqual([s.clientId]);
  });

  it('signs in with another client id: Basic with that id and the configured secret; the authorization URL', async () => {
    const s = settings();
    const kc = new FakeKeycloak(shape(s));
    const oidc = new Oidc(s, IDP_SECRET, { fetch: kc.fetch, log: () => {} });
    const t = await redeem(kc, oidc, s.issuer);
    expect(t.claims?.sub).toBe(ALICE.sub);
    expect(basicOf(kc)).toBe(`made-up-client:${IDP_SECRET}`);
    expect(kc.requests.map((r) => r.url)).toEqual([s.tokenUrl, s.jwksUrl]);
    const u = new URL(oidc.authorizationUrl({ state: 's', nonce: 'n', codeChallenge: 'c', promptLogin: false }));
    expect(u.origin + u.pathname).toBe(s.authorizationUrl);
    expect(u.searchParams.get('client_id')).toBe('made-up-client');
    expect(u.searchParams.get('redirect_uri')).toBe(`${PUBLIC}/api/auth/callback`);
  });

  it('refuses an ID token whose audience is not the configured client id', async () => {
    const s = settings();
    const kc = new FakeKeycloak(shape(s));
    kc.claims = (c) => {
      c.aud = 'bi-platform';
      c.azp = 'bi-platform';
    };
    const error = await redeem(kc, new Oidc(s, IDP_SECRET, { fetch: kc.fetch, log: () => {} }), s.issuer).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(Error);
    expect(String((error as { code?: string }).code)).toBe('OAUTH_JWT_CLAIM_COMPARISON_FAILED');
    expect(causeOf(error)).toMatch(/unexpected JWT "aud"/);
  });

  it("refuses an ID token whose azp is bi-platform when another client id is configured (the platform's own check)", async () => {
    const s = settings();
    const kc = new FakeKeycloak(shape(s));
    kc.claims = (c) => {
      c.azp = 'bi-platform';
    };
    const error = await redeem(kc, new Oidc(s, IDP_SECRET, { fetch: kc.fetch, log: () => {} }), s.issuer).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(IdTokenRefused);
    expect(classifyCallError(error).code).toBe('id_token_azp');
  });

  it("compares the ID token's own iss with the configured issuer (the authorization response's iss being right)", async () => {
    const s = settings();
    const kc = new FakeKeycloak(shape(s));
    kc.claims = (c) => {
      c.iss = 'https://idp.example.invalid/realms/made-up-other';
    };
    const error = await redeem(kc, new Oidc(s, IDP_SECRET, { fetch: kc.fetch, log: () => {} }), s.issuer).catch(
      (e: unknown) => e,
    );
    expect(String((error as { code?: string }).code)).toBe('OAUTH_JWT_CLAIM_COMPARISON_FAILED');
    expect(causeOf(error)).toMatch(/unexpected JWT "iss"/);
  });

  it("refuses an authorization response whose iss is another issuer's, before the code is redeemed", async () => {
    const s = settings();
    const kc = new FakeKeycloak(shape(s));
    const error = await redeem(
      kc,
      new Oidc(s, IDP_SECRET, { fetch: kc.fetch, log: () => {} }),
      'https://idp.example.invalid/realms/made-up-other',
    ).catch((e: unknown) => e);
    expect(causeOf(error)).toMatch(/unexpected "iss" \(issuer\) response parameter value/);
    expect(classifyCallError(error).code).toBe('oauth_invalid_response');
    expect(kc.requests).toHaveLength(0);
  });

  it('needs plain http only when an address the library is handed is http', () => {
    expect(needsInsecureRequests(settings())).toBe(false);
    expect(needsInsecureRequests(loadConfig(base).provider)).toBe(true);
    expect(needsInsecureRequests(settings({ tokenUrl: 'http://made-up-idp:8080/token' }))).toBe(true);
    expect(needsInsecureRequests(settings({ authorizationUrl: 'http://127.0.0.1:18951/authorize' }))).toBe(true);
    // The issuer is never called by the library.
    expect(needsInsecureRequests(settings({ issuer: 'http://127.0.0.1:18951/realms/x' }))).toBe(false);
  });

  it('the transport: undici with its own authority only when the file is set; Node fetch otherwise', () => {
    const log = (): void => {};
    expect(new Oidc(settings(), IDP_SECRET, { log }).config[client.customFetch]).toBeUndefined();
    expect(new Oidc(loadConfig(base).provider, KC_SECRET, { log }).config[client.customFetch]).toBeUndefined();
    const withCa = new Oidc(settings({ caCertificates: `${rootCertificates[0]}\n` }), IDP_SECRET, { log });
    expect(typeof withCa.config[client.customFetch]).toBe('function');
    expect(typeof caFetch(`${rootCertificates[0]}\n`)).toBe('function');
  });

  it('classifies a failed TLS connection by its code only', () => {
    const fetchFailed = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
    expect(classifyCallError(fetchFailed('ERR_TLS_CERT_ALTNAME_INVALID')).code).toBe('tls_host_name');
    for (const code of [
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'SELF_SIGNED_CERT_IN_CHAIN',
      'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
    ]) {
      expect(classifyCallError(fetchFailed(code)).code).toBe('tls_untrusted');
    }
    expect(classifyCallError(fetchFailed('CERT_HAS_EXPIRED')).code).toBe('tls_other');
    expect(classifyCallError(fetchFailed('ECONNREFUSED')).code).toBe('unreachable');
    expect(tlsCode(undefined)).toBeNull();
  });
});

describe('the cookie prefix (D-1.4-s): all three names and their seals', () => {
  const idp = cookieNames('idp');
  const sealer = new Sealer(SESSION_KEY);

  it('names the three cookies', () => {
    expect(idp.session).toBe('idp_session');
    expect(idp.signinPrefix).toBe('idp_signin_');
    expect(idp.marker).toBe('idp_signed_out');
    expect(idp.signinName.test('idp_signin_0123abcd')).toBe(true);
    expect(idp.signinName.test('cubebi_signin_0123abcd')).toBe(false);
    expect(DEFAULT_COOKIE_NAMES.session).toBe('cubebi_session');
    expect(() => cookieNames('a.b')).toThrow();
  });

  it('a cookie of the other prefix is not read', () => {
    const v = newToken();
    expect(sessionCookieValue(`cubebi_session=${v}`, idp)).toBeNull();
    expect(sessionCookieValue(`idp_session=${v}`, idp)).toBe(v);
    expect(sessionCookieValue(`idp_session=${v}`)).toBeNull();
    expect(sessionCookieHeader(v, 10, idp)).toMatch(/^idp_session=/);
    expect([...signinCookies('cubebi_signin_0123abcd=x; idp_signin_0123abcd=y', idp).keys()]).toEqual([
      'idp_signin_0123abcd',
    ]);
  });

  it("the seals follow the names: a marker or sign-in value moved to the other prefix's name does not open", () => {
    const marker = markerHeader(sealer, 1_800_000_000, idp);
    expect(marker).toMatch(/^idp_signed_out=/);
    const value = marker.slice('idp_signed_out='.length, marker.indexOf(';'));
    expect(readMarker(sealer, `idp_signed_out=${value}`, idp)).toBe(1_800_000_000);
    expect(readMarker(sealer, `cubebi_signed_out=${value}`)).toBe('unreadable');
    const s = {
      state: 'made-up-state',
      nonce: 'n',
      verifier: 'v',
      return_to: '#/x',
      issued_at: 1,
      min_auth_time: null,
      retried: false,
    };
    const header = signinCookieHeader(sealer, s, idp);
    const name = signinCookieName(s.state, idp);
    expect(header.startsWith(`${name}=`)).toBe(true);
    const sealed = header.slice(name.length + 1, header.indexOf(';'));
    expect(sealer.openText('signin-cookie', sealed, name)).not.toBeNull();
    expect(sealer.openText('signin-cookie', sealed, signinCookieName(s.state))).toBeNull();
  });
});

const origins = [PUBLIC, 'https://reports.example.test:9443', 'https://reports.example.test'];
describe.each(origins)('through the application: external sign-in at %s', (origin) => {
  const https = origin.startsWith('https:');
  const sessionName = https ? '__Host-idp_session' : 'idp_session';
  const config = loadConfig({
    ...base,
    ...IDP,
    CUBEBI_OIDC_CLIENT_ID: 'made-up-client',
    CUBEBI_COOKIE_PREFIX: 'idp',
    CUBEBI_PROXY_TLS: https ? '1' : '0',
    CUBEBI_PUBLIC_URL: origin,
    KEYCLOAK_PUBLIC_URL: origin + '/auth',
  });
  const clock = new FakeClock();
  clock.t = Date.now();
  const store = new MemoryStore(clock);
  const kc = new FakeKeycloak({
    issuer: config.provider.issuer,
    token: config.provider.tokenUrl,
    jwks: config.provider.jwksUrl,
    revocation: config.provider.revocationUrl,
    redirectUri: config.provider.redirectUri,
    clientId: 'made-up-client',
    clientSecret: IDP_SECRET,
  });
  let server: http.Server;
  let port = 0;
  beforeAll(async () => {
    const pool = {
      query: (sql: string) => {
        expect(sql).toBe('SELECT 1');
        return Promise.resolve({ rows: [] });
      },
    } as unknown as pg.Pool;
    const app = createApp(config, pool, {
      oidc: new Oidc(config.provider, config.oidcClientSecret, { fetch: kc.fetch, log: () => {} }),
      store,
      sealer: new Sealer(SESSION_KEY),
      clock,
      log: () => {},
      audit: new RecordingAudit(),
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  const send = (method: string, p: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; location: string; setCookies: string[]; body: string }>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, method, path: p, headers: { host: new URL(origin).host, ...headers } },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => (body += c));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              location: String(res.headers.location ?? ''),
              setCookies: res.headers['set-cookie'] ?? [],
              body,
            }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });

  if (https) {
    it('requires the configured public host and port before sign-in', async () => {
      const { hostname, port } = new URL(origin);
      for (const host of [
        hostname + ':8080',
        port ? hostname : hostname + ':443',
        'localhost',
        'platform:8080',
        '127.0.0.1:8080',
      ]) {
        expect((await send('GET', '/api/auth/login', { host })).status).toBe(403);
      }
      // The image health check runs on loopback with its internal port.
      expect((await send('GET', '/api/health', { host: '127.0.0.1:8080' })).status).toBe(200);
      expect((await send('GET', '/api/health', { host: '127.0.0.1:9000' })).status).toBe(403);
    });
  }

  it('sign-in, the session, sign-out: every cookie carries the prefix idp, none the default; the client is the configured one', async () => {
    const login = await send('GET', '/api/auth/login?return_to=%23%2Fdashboards');
    expect(login.status).toBe(302);
    const to = new URL(login.location);
    expect(to.searchParams.get('redirect_uri')).toBe(origin + '/api/auth/callback');
    expect(to.origin + to.pathname).toBe(IDP.CUBEBI_OIDC_AUTHORIZATION_URL);
    expect(to.searchParams.get('client_id')).toBe('made-up-client');
    expect(login.setCookies.map((c) => c.split('=')[0])).toEqual([expect.stringMatching(/^idp_signin_[0-9a-f]{8}$/)]);
    const signin = login.setCookies[0]?.split(';')[0] ?? '';
    const code = kc.issueCode(ALICE, to.searchParams.get('nonce') ?? '', to.searchParams.get('code_challenge') ?? '');
    const q = new URLSearchParams({ code, state: to.searchParams.get('state') ?? '', iss: config.provider.issuer });
    const cb = await send('GET', `/api/auth/callback?${q.toString()}`, { cookie: signin });
    expect(cb.status).toBe(302);
    expect(cb.location).toBe(`${origin}/#/dashboards`);
    const names = cb.setCookies.map((c) => c.split('=')[0]);
    expect(names).toContain(sessionName);
    expect(cb.setCookies.find((c) => c.startsWith(sessionName + '='))).toContain(
      'HttpOnly; Secure; SameSite=Strict; Path=/;',
    );
    expect(names.every((n) => n === sessionName || n?.startsWith('idp_'))).toBe(true);
    const session = cb.setCookies.find((c) => c.startsWith(sessionName + '='))?.split(';')[0] ?? '';
    // The token endpoint got the configured client id and the provider's own secret, never the Keycloak client's.
    expect(basicOf(kc)).toBe(`made-up-client:${IDP_SECRET}`);
    expect(basicOf(kc)).not.toContain(KC_SECRET);

    const me = await send('GET', '/api/me', { cookie: session });
    expect(me.status).toBe(200);
    expect(JSON.parse(me.body)).toMatchObject({ sub: ALICE.sub, groups: ['finance'] });
    // The same value under the default name is no session here.
    const other = await send('GET', '/api/me', {
      cookie: session.replace(sessionName, https ? 'idp_session' : 'cubebi_session'),
    });
    expect(other.status).toBe(401);

    const csrf = (JSON.parse(me.body) as { csrfToken: string }).csrfToken;
    if (https) {
      const wrong = await send('POST', '/api/auth/logout', { cookie: session, 'x-csrf-token': csrf, origin: PUBLIC });
      expect(wrong.status).toBe(403);
    }
    const out = await send('POST', '/api/auth/logout', { cookie: session, 'x-csrf-token': csrf, origin });
    expect(out.status).toBe(200);
    const outNames = out.setCookies.map((c) => c.split('=')[0]);
    expect(outNames).toEqual([sessionName, 'idp_signed_out']);
  });
});

describe('the issuer of the sessions (step 5): the store is bound to the configured issuer', () => {
  it('the load of a request names the configured issuer; another issuer is "none"', async () => {
    const config = loadConfig({ ...base, ...IDP, CUBEBI_COOKIE_PREFIX: 'idp' });
    const queries: { text: string; values?: unknown[] }[] = [];
    const pool = {
      query: (text: string, values?: unknown[]) => {
        queries.push({ text, values });
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
    } as unknown as pg.Pool;
    const app = createApp(config, pool, { log: () => {} });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as AddressInfo).port;
    const value = newToken();
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'GET',
          path: '/api/me',
          headers: { host: HOST, cookie: `idp_session=${value}` },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end();
    });
    await new Promise<void>((r) => server.close(() => r()));
    expect(status).toBe(401);
    const load = queries.find((q) => q.text.includes('FROM public.sessions WHERE id_hash = $1'));
    expect(load?.values).toEqual([sessionIdHash(value), IDP.CUBEBI_OIDC_ISSUER]);
    expect(load?.text).toContain('AND issuer = $2');
  });
});

describe('local Keycloak TLS', () => {
  const own = {
    publicUrl: 'https://reports.example.test:9443',
    keycloakPublicUrl: 'https://reports.example.test:9443/auth',
    keycloakUrl: 'https://keycloak:8443/auth',
  };
  const local = {
    ...base,
    CUBEBI_LOCAL_KEYCLOAK_TLS: '1',
    CUBEBI_PROXY_TLS: '1',
    CUBEBI_PUBLIC_URL: own.publicUrl,
    KEYCLOAK_PUBLIC_URL: own.keycloakPublicUrl,
    KEYCLOAK_URL: own.keycloakUrl,
    CUBEBI_OIDC_CA_FILE: '',
  };
  const pem = rootCertificates[0]!.trim() + '\n';
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'cubebi-local-tls-'));
    local.CUBEBI_OIDC_CA_FILE = path.join(dir, 'ca.pem');
    writeFileSync(local.CUBEBI_OIDC_CA_FILE, pem);
    writeFileSync(path.join(dir, 'invalid.pem'), 'invalid');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('uses the local defaults and CA for the platform and the worker without enabling insecure requests', () => {
    const env = { ...local, CUBEBI_OIDC_CLIENT_SECRET: '', CUBEBI_OIDC_ISSUER: '', CUBEBI_COOKIE_PREFIX: 'cubebi' };
    expect(localKeycloakTls(env)).toBe(true);
    const config = loadConfig(env);
    expect(config.provider).toEqual({ ...defaultProviderSettings(own), caCertificates: pem });
    expect(config.oidcClientSecret).toBe(KC_SECRET);
    expect(config.cookiePrefix).toBe('cubebi');
    expect(needsInsecureRequests(config.provider)).toBe(false);
    expect(loadProvider(env, own, '')).toEqual({ provider: config.provider, clientSecret: '' });
  });

  it('keeps HTTP defaults and external-only HTTPS unless explicitly enabled', () => {
    for (const flag of [undefined, '0']) {
      const env = { ...base, CUBEBI_LOCAL_KEYCLOAK_TLS: flag };
      expect(localKeycloakTls(env)).toBe(false);
      expect(loadConfig(env).provider).toEqual(loadConfig(base).provider);
      const internalTls = { ...env, KEYCLOAK_URL: own.keycloakUrl };
      const httpFront = { ...own, publicUrl: PUBLIC, keycloakPublicUrl: base.KEYCLOAK_PUBLIC_URL };
      expect(refusal(internalTls).message).toContain('KEYCLOAK_URL');
      expect(() => loadProvider(internalTls, httpFront, '')).toThrow('KEYCLOAK_URL');
      const front = {
        ...env,
        CUBEBI_PROXY_TLS: '1',
        CUBEBI_PUBLIC_URL: own.publicUrl,
        KEYCLOAK_PUBLIC_URL: own.keycloakPublicUrl,
      };
      expect(refusal(front).message).toContain('CUBEBI_PROXY_TLS');
      expect(loadConfig({ ...front, ...IDP }).provider.external).toBe(true);
    }
  });

  function refusedByBoth(overrides: Record<string, string | undefined>, key: string) {
    const env = { ...local, ...overrides };
    expect(refusal(env).message).toContain(key);
    expect(() => loadProvider(env, own, '')).toThrow(key);
  }

  it('requires an explicit flag, canonical HTTPS front, exact local listener and valid CA', () => {
    for (const flag of ['', 'true', '01', '2', '1 ']) {
      refusedByBoth({ CUBEBI_LOCAL_KEYCLOAK_TLS: flag }, 'CUBEBI_LOCAL_KEYCLOAK_TLS');
    }
    for (const flag of [undefined, '0']) refusedByBoth({ CUBEBI_PROXY_TLS: flag }, 'CUBEBI_PROXY_TLS');
    for (const url of [PUBLIC, 'https://REPORTS.example.test', own.publicUrl + '/']) {
      refusedByBoth({ CUBEBI_PUBLIC_URL: url, KEYCLOAK_PUBLIC_URL: url + '/auth' }, 'CUBEBI_PUBLIC_URL');
    }
    refusedByBoth({ KEYCLOAK_PUBLIC_URL: base.KEYCLOAK_PUBLIC_URL }, 'KEYCLOAK_PUBLIC_URL');
    for (const url of [
      undefined,
      base.KEYCLOAK_URL,
      'https://other:8443/auth',
      'https://keycloak:8444/auth',
      own.keycloakUrl + '/',
    ]) {
      refusedByBoth({ KEYCLOAK_URL: url }, 'KEYCLOAK_URL');
    }
    for (const file of [undefined, '', path.join(dir, 'invalid.pem')]) {
      refusedByBoth({ CUBEBI_OIDC_CA_FILE: file }, 'CUBEBI_OIDC_CA_FILE');
    }
    expect(() => loadProvider(local, { ...own, keycloakUrl: base.KEYCLOAK_URL }, '')).toThrow('KEYCLOAK_URL');
    expect(() =>
      loadProvider({ ...local, KEYCLOAK_URL: base.KEYCLOAK_URL }, { ...own, keycloakUrl: base.KEYCLOAK_URL }, ''),
    ).toThrow('KEYCLOAK_URL');
  });

  it('refuses governed mode, other cookie prefixes and all nonempty provider overrides except the CA', () => {
    refusedByBoth({ CUBEBI_MEASURES_URL: 'https://measures.example.test' }, 'CUBEBI_LOCAL_KEYCLOAK_TLS');
    refusedByBoth({ CUBEBI_COOKIE_PREFIX: 'other' }, 'CUBEBI_COOKIE_PREFIX');
    refusedByBoth(IDP, 'CUBEBI_OIDC_ISSUER');
    for (const [key, value] of Object.entries({
      ...IDP,
      CUBEBI_OIDC_CLIENT_ID: 'bi-platform',
      CUBEBI_OIDC_CLIENT_AUTH: 'client_secret_basic',
      CUBEBI_OIDC_SCOPES: 'openid',
      CUBEBI_OIDC_GROUPS_CLAIM: 'groups',
      CUBEBI_OIDC_COUNTRY_CLAIM: '-',
      CUBEBI_OIDC_ROLES_CLAIM: 'roles',
      CUBEBI_OIDC_ROLE_NAMES: 'viewer=v,explorer=e,developer=d,admin=a',
      CUBEBI_OIDC_UNKNOWN: ' ',
    })) {
      refusedByBoth({ [key]: value }, key);
    }
    expect(refusal({ ...local, CUBEBI_OIDC_CLIENT_SECRET: IDP_SECRET }).message).not.toContain(IDP_SECRET);
  });
});

describe('the opt-in HTTPS front', () => {
  const tls = {
    ...base,
    ...IDP,
    CUBEBI_PROXY_TLS: '1',
    CUBEBI_PUBLIC_URL: 'https://reports.example.test:9443',
    KEYCLOAK_PUBLIC_URL: 'https://reports.example.test:9443/auth',
  };
  it('derives a single permitted hostname and disables plain HTTP at the provider', () => {
    const config = loadConfig(tls);
    expect(config.extraAllowedHosts).toEqual(['reports.example.test']);
    expect(needsInsecureRequests(config.provider)).toBe(false);
    expect(loadConfig({ ...tls, CUBEBI_ALLOWED_HOSTS: 'reports.example.test' }).publicUrl).toBe(tls.CUBEBI_PUBLIC_URL);
    expect(refusal({ ...tls, CUBEBI_ALLOWED_HOSTS: 'extra.example.test' }).message).toContain('CUBEBI_ALLOWED_HOSTS');
    expect(refusal({ ...tls, CUBEBI_LINK_HOSTS: 'reports.example.test' }).message).toContain('CUBEBI_LINK_HOSTS');
    expect(refusal({ ...tls, CUBEBI_PROXY_TLS: 'true' }).message).toContain('CUBEBI_PROXY_TLS');
    expect(refusal({ ...tls, CUBEBI_PROXY_TLS: undefined }).message).toContain('CUBEBI_PUBLIC_URL');
  });

  it.each([
    'http://127.0.0.1:9999',
    'https://localhost',
    'https://x.localhost',
    'https://127.0.0.1:9443',
    'https://[::1]:9443',
    'https://reports.example.test:443',
    'https://reports.example.test:0',
    'https://reports.example.test:65536',
    'https://reports.example.test:0443',
    'https://reports.example.test/',
    'https://reports.example.test#',
    'https://user@host.test',
    'https://bad-.example.test',
    'https://REPORTS.example.test',
    'https://reports.example.test\n',
    'https://*.example.test',
    'https://a..b.test',
  ])('refuses a malformed or noncanonical front %j', (value) => {
    expect(refusal({ ...tls, CUBEBI_PUBLIC_URL: value, KEYCLOAK_PUBLIC_URL: value + '/auth' }).message).toContain(
      'CUBEBI_PUBLIC_URL',
    );
  });

  it('requires an external provider with HTTPS front and back channels', () => {
    expect(
      refusal({
        ...base,
        CUBEBI_PROXY_TLS: '1',
        CUBEBI_PUBLIC_URL: tls.CUBEBI_PUBLIC_URL,
        KEYCLOAK_PUBLIC_URL: tls.KEYCLOAK_PUBLIC_URL,
      }).message,
    ).toContain('CUBEBI_PROXY_TLS');
    expect(
      refusal({ ...tls, CUBEBI_OIDC_ISSUER: PUBLIC, CUBEBI_OIDC_AUTHORIZATION_URL: PUBLIC + '/authorize' }).message,
    ).toContain('CUBEBI_PROXY_TLS');
    for (const key of ['CUBEBI_OIDC_TOKEN_URL', 'CUBEBI_OIDC_JWKS_URL', 'CUBEBI_OIDC_REVOCATION_URL']) {
      expect(refusal({ ...tls, [key]: 'http://idp-back:8080/example' }).message).toContain('CUBEBI_PROXY_TLS');
    }
  });
});
