// The OpenID Connect client (src/oidc.ts; plan 1.3 package 2 step 1 and its acceptance list "ID token, at sign-in and
// at refresh"): the pinned library, its settings, and the ID tokens it refuses, against a stand-in Keycloak reached
// through the library's custom fetch, with keys made in the test.
import { readFileSync } from 'node:fs';
import * as client from 'openid-client';
import { describe, expect, it } from 'vitest';
import {
  buildConfiguration,
  classifyCallError,
  IdTokenRefused,
  logCode,
  logsGroupsProblem,
  Oidc,
  OIDC_SETTINGS,
  oidcEndpoints,
  pkceChallenge,
  type Tokens,
} from '../src/oidc.js';
import { randomValue } from '../src/signinCookies.js';
import {
  ADDRESSES,
  ALICE,
  CLIENT_SECRET,
  ENDPOINTS,
  FakeKeycloak,
  newKey,
  nowSeconds,
  signJwt,
  tamper,
} from './helpers/keycloak.js';

/** One sign-in's code redeemed through the library (src/oidc.ts, Oidc.redeem), as the callback does it. */
async function redeemWith(kc: FakeKeycloak, oidc: Oidc, authTime = nowSeconds()): Promise<Tokens> {
  const verifier = randomValue();
  const state = randomValue();
  const nonce = randomValue();
  const code = kc.issueCode(ALICE, nonce, await pkceChallenge(verifier), authTime);
  const url = new URL(ENDPOINTS.redirectUri);
  url.search = new URLSearchParams({ code, state, session_state: 'made-up', iss: ENDPOINTS.issuer }).toString();
  return oidc.redeem(url, { verifier, state, nonce });
}

const oidcFor = (kc: FakeKeycloak, withoutSignatureCheck = false): Oidc =>
  new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch, withoutSignatureCheck });

describe('the library and its versions (step 1)', () => {
  it('the lockfile holds exactly openid-client 6.9.1, oauth4webapi 3.8.9 and jose 6.3.0 with the spike integrity values', () => {
    const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')) as {
      packages: Record<string, { version?: string; integrity?: string }>;
    };
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies['openid-client']).toBe('6.9.1');
    const pinned = {
      'node_modules/openid-client': [
        '6.9.1',
        'sha512-wysSRjtNRRpu1S/HCVaQ7LRPSNc42lhS1szB1SihVTcA2kAarpzKyvAd+sjFX41ky7iDblGerORC8ASwpt3zqA==',
      ],
      'node_modules/oauth4webapi': [
        '3.8.9',
        'sha512-gyn4jpaxyYFm1epl3mwqc1sFShLjT9eq/63JW+Nvk286Lz6FC72pVv/SyhJHxo+sQiHEcjIHs4TtFKX/+Md07A==',
      ],
      'node_modules/jose': [
        '6.3.0',
        'sha512-LlJZRLi7aBKfJWPFaikQ28HrxWWDU6a0j6zW0L/N+4rpZ5zdTWuf6QlBwGlsJufZuh/rajqt1Hx4JIZ6LaSqFg==',
      ],
    };
    for (const [path, [version, integrity]] of Object.entries(pinned)) {
      expect(lock.packages[path]?.version, path).toBe(version);
      expect(lock.packages[path]?.integrity, path).toBe(integrity);
    }
    // No second copy of any of them anywhere in the tree.
    const copies = Object.keys(lock.packages).filter((p) =>
      /(^|\/)node_modules\/(openid-client|oauth4webapi|jose)$/.test(p),
    );
    expect(copies.sort()).toEqual(Object.keys(pinned).sort());
  });

  it('the lockfile holds exactly undici 8.14.1 with its integrity value, once (plan 1.4 package 4, D-1.4-u)', () => {
    const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')) as {
      packages: Record<string, { version?: string; integrity?: string; dependencies?: Record<string, string> }>;
    };
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(pkg.dependencies.undici).toBe('8.14.1');
    expect(lock.packages['node_modules/undici']?.version).toBe('8.14.1');
    expect(lock.packages['node_modules/undici']?.integrity).toBe(
      'sha512-mZ8eZekRw1Cv94xAigmXNwZJqvLz8VSt4w61TYkf61twqjTMog818vNzOIbnnuUeyWE5VrKQHG3607WVwRHEGQ==',
    );
    // It brings no package of its own, and no second copy of it exists anywhere in the tree.
    expect(lock.packages['node_modules/undici']?.dependencies).toBeUndefined();
    expect(Object.keys(lock.packages).filter((p) => /(^|\/)node_modules\/undici$/.test(p))).toEqual([
      'node_modules/undici',
    ]);
  });
});

describe('the configuration (steps 1 and 2)', () => {
  it('is built by hand from the two bases, with the settings of step 1', () => {
    const config = buildConfiguration(ADDRESSES, CLIENT_SECRET);
    expect(config.serverMetadata()).toMatchObject({
      issuer: 'http://127.0.0.1:18550/auth/realms/cubebi',
      authorization_endpoint: 'http://127.0.0.1:18550/auth/realms/cubebi/protocol/openid-connect/auth',
      token_endpoint: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/token',
      jwks_uri: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/certs',
      revocation_endpoint: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/revoke',
      authorization_response_iss_parameter_supported: true,
    });
    expect(config.serverMetadata().end_session_endpoint).toBeUndefined();
    expect(config.clientMetadata()).toMatchObject({ client_id: 'bi-platform', id_token_signed_response_alg: 'RS256' });
    expect(config.timeout).toBe(5);
    expect(OIDC_SETTINGS).toEqual({
      callTimeoutSeconds: 5,
      maxAgeSeconds: 36000,
      clockToleranceSeconds: 0,
      idTokenAlg: 'RS256',
      scope: 'openid',
    });
  });

  it('the endpoints of step 2: issuer, authorization and end-session public; token, keys and revocation internal', () => {
    expect(oidcEndpoints(ADDRESSES)).toEqual({
      issuer: 'http://127.0.0.1:18550/auth/realms/cubebi',
      authorization: 'http://127.0.0.1:18550/auth/realms/cubebi/protocol/openid-connect/auth',
      token: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/token',
      jwks: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/certs',
      revocation: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/revoke',
      endSession: 'http://127.0.0.1:18550/auth/realms/cubebi/protocol/openid-connect/logout',
      redirectUri: 'http://127.0.0.1:18550/api/auth/callback',
    });
  });

  it('the authorization URL carries exactly the parameters of step 4 (prompt only when asked)', async () => {
    const oidc = oidcFor(new FakeKeycloak());
    const challenge = await pkceChallenge(randomValue());
    for (const promptLogin of [false, true]) {
      const u = new URL(
        oidc.authorizationUrl({ state: 's'.repeat(43), nonce: 'n'.repeat(43), codeChallenge: challenge, promptLogin }),
      );
      expect(u.origin + u.pathname).toBe(ENDPOINTS.authorization);
      const expected: Record<string, string> = {
        client_id: 'bi-platform',
        response_type: 'code',
        redirect_uri: 'http://127.0.0.1:18550/api/auth/callback',
        scope: 'openid',
        state: 's'.repeat(43),
        nonce: 'n'.repeat(43),
        code_challenge: challenge,
        code_challenge_method: 'S256',
        max_age: '36000',
      };
      if (promptLogin) expected.prompt = 'login';
      expect(Object.fromEntries(u.searchParams)).toEqual(expected);
      expect([...u.searchParams.keys()].length).toBe(Object.keys(expected).length);
    }
  });

  it('PKCE: the token request carries the verifier of the challenge, and client authentication is HTTP Basic', async () => {
    const kc = new FakeKeycloak();
    const tokens = await redeemWith(kc, oidcFor(kc));
    expect(tokens.claims?.sub).toBe(ALICE.sub);
    const req = kc.requests.find((r) => r.url === ENDPOINTS.token);
    expect(req?.form.get('grant_type')).toBe('authorization_code');
    expect(req?.form.get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(req?.form.get('client_secret')).toBeNull();
    expect(req?.authorization).toMatch(/^Basic /);
    // A wrong verifier: the stand-in refuses as Keycloak does (invalid_grant).
    const verifier = randomValue();
    const code = kc.issueCode(ALICE, 'n', await pkceChallenge(randomValue()));
    const url = new URL(`${ENDPOINTS.redirectUri}?code=${code}&state=s&iss=${encodeURIComponent(ENDPOINTS.issuer)}`);
    const e = await oidcFor(kc)
      .redeem(url, { verifier, state: 's', nonce: 'n' })
      .catch((x: unknown) => x);
    expect(classifyCallError(e)).toEqual({ kind: 'invalid_grant', code: 'invalid_grant' });
  });

  it('the claims kept: sub, sid, auth_time, names, groups, roles and country; nothing of the tokens themselves', async () => {
    const kc = new FakeKeycloak();
    const authTime = nowSeconds() - 5;
    const t = await redeemWith(kc, oidcFor(kc), authTime);
    expect(t.claims).toEqual({
      sub: ALICE.sub,
      sid: 'made-up-sid',
      authTime,
      username: 'made-up-alice',
      displayName: 'Alice Madeup',
      email: 'alice@example.invalid',
      groups: ['finance'],
      roles: ['viewer'],
      country: 'France',
    });
    expect(t.refreshToken).toMatch(/^made-up-refresh-/);
    expect(Object.keys(t).sort()).toEqual(['claims', 'refreshToken']);
  });
});

type Bad = [label: string, make: (kc: FakeKeycloak) => void];
const now = (): number => nowSeconds();
/** ID tokens refused at sign-in and on refresh. */
const REFUSED_BOTH: Bad[] = [
  [
    'the right kid signed by another key',
    (kc) => (kc.idToken = (c) => signJwt(c, { kind: 'rs256', key: newKey(kc.key.kid) })),
  ],
  [
    'the payload changed after signing',
    (kc) =>
      (kc.idToken = (c) => tamper(signJwt(c, { kind: 'rs256', key: kc.key }), (p) => (p.email = 'x@example.invalid'))),
  ],
  ['alg none', (kc) => (kc.idToken = (c) => signJwt(c, { kind: 'none' }))],
  ['HS256 signed with the public key', (kc) => (kc.idToken = (c) => signJwt(c, { kind: 'hs256-public', key: kc.key }))],
  ['an unknown kid', (kc) => (kc.idToken = (c) => signJwt(c, { kind: 'rs256', key: newKey('made-up-unknown-kid') }))],
  ['a wrong iss', (kc) => (kc.claims = (c) => (c.iss = 'http://127.0.0.1:18550/auth/realms/master'))],
  ['a wrong aud', (kc) => (kc.claims = (c) => (c.aud = 'account'))],
  ['a wrong azp', (kc) => (kc.claims = (c) => (c.azp = 'account'))],
  ['expired a minute ago', (kc) => (kc.claims = (c) => (c.exp = now() - 60))],
  ['expired 1 second ago (the tolerance is 0)', (kc) => (kc.claims = (c) => (c.exp = now() - 1))],
  ['no sub', (kc) => (kc.claims = (c) => delete c.sub)],
];
/** Refused at sign-in only (the code grant's own checks). */
const REFUSED_AT_SIGN_IN: Bad[] = [
  ['a wrong nonce', (kc) => (kc.claims = (c) => (c.nonce = 'made-up-other-nonce'))],
  ['no auth_time', (kc) => (kc.claims = (c) => delete c.auth_time)],
  ['auth_time older than max_age (36060 s)', (kc) => (kc.claims = (c) => (c.auth_time = now() - 36060))],
  [
    'auth_time 36001 s old (the default tolerance of 30 s let it through, Q1)',
    (kc) => (kc.claims = (c) => (c.auth_time = now() - 36001)),
  ],
];

describe('ID tokens refused at sign-in (S1)', () => {
  it.each([...REFUSED_BOTH, ...REFUSED_AT_SIGN_IN])('%s', async (_label, make) => {
    const kc = new FakeKeycloak();
    make(kc);
    await expect(redeemWith(kc, oidcFor(kc))).rejects.toBeInstanceOf(Error);
  });

  it('an auth_time just inside max_age passes (35999 s old)', async () => {
    const kc = new FakeKeycloak();
    kc.claims = (c) => (c.auth_time = nowSeconds() - 35999);
    await expect(redeemWith(kc, oidcFor(kc))).resolves.toBeDefined();
  });

  it.each([REFUSED_BOTH[0], REFUSED_BOTH[1], REFUSED_BOTH[4]] as Bad[])(
    'without enableNonRepudiationChecks, %s passes: the setting is what refuses it (Q1)',
    async (_label, make) => {
      const kc = new FakeKeycloak();
      make(kc);
      await expect(redeemWith(kc, oidcFor(kc, true))).resolves.toBeDefined();
      await expect(redeemWith(kc, oidcFor(kc))).rejects.toBeInstanceOf(Error);
    },
  );

  it('the callback without iss, or with another iss, is refused before the code is redeemed', async () => {
    const kc = new FakeKeycloak();
    const verifier = randomValue();
    const code = kc.issueCode(ALICE, 'n', await pkceChallenge(verifier));
    for (const iss of [null, 'http://127.0.0.1:18550/auth/realms/master', 'http://keycloak:8080/auth/realms/cubebi']) {
      const url = new URL(`${ENDPOINTS.redirectUri}?code=${code}&state=s`);
      if (iss) url.searchParams.set('iss', iss);
      await expect(oidcFor(kc).redeem(url, { verifier, state: 's', nonce: 'n' })).rejects.toBeInstanceOf(Error);
    }
    expect(kc.requests.filter((r) => r.url === ENDPOINTS.token)).toEqual([]);
  });

  it('an error answer of the authorization (access_denied) is classified by its error value', async () => {
    const url = new URL(
      `${ENDPOINTS.redirectUri}?error=access_denied&state=s&iss=${encodeURIComponent(ENDPOINTS.issuer)}`,
    );
    const e = await oidcFor(new FakeKeycloak())
      .redeem(url, { verifier: 'v', state: 's', nonce: 'n' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(client.AuthorizationResponseError);
    expect(classifyCallError(e)).toEqual({ kind: 'other', code: 'access_denied' });
  });
});

describe('ID tokens refused on refresh (S1)', () => {
  it.each(REFUSED_BOTH)('%s', async (_label, make) => {
    const kc = new FakeKeycloak();
    const oidc = oidcFor(kc);
    const first = await redeemWith(kc, oidc);
    make(kc);
    await expect(oidc.refresh(first.refreshToken ?? '')).rejects.toBeInstanceOf(Error);
  });

  it.each([REFUSED_BOTH[0], REFUSED_BOTH[1], REFUSED_BOTH[4]] as Bad[])(
    'without enableNonRepudiationChecks, %s passes on refresh too',
    async (_label, make) => {
      const kc = new FakeKeycloak();
      const oidc = oidcFor(kc, true);
      const first = await redeemWith(kc, oidc);
      make(kc);
      await expect(oidc.refresh(first.refreshToken ?? '')).resolves.toBeDefined();
    },
  );

  it('the library does not compare sub on refresh (Q1): the platform must (src/session.ts)', async () => {
    const kc = new FakeKeycloak();
    const oidc = oidcFor(kc);
    const first = await redeemWith(kc, oidc);
    kc.claims = (c) => (c.sub = 'made-up-other-sub');
    const t = await oidc.refresh(first.refreshToken ?? '');
    expect(t.claims?.sub).toBe('made-up-other-sub');
  });

  it('a refresh answer without an ID token gives claims null (the platform ends the session)', async () => {
    const kc = new FakeKeycloak();
    const oidc = oidcFor(kc);
    const first = await redeemWith(kc, oidc);
    kc.refreshWithoutIdToken = true;
    expect((await oidc.refresh(first.refreshToken ?? '')).claims).toBeNull();
  });
});

describe('the claim rules where the raw claims are read (plan 1.4 package 1, step 2)', () => {
  type Case = [
    label: string,
    change: (c: Record<string, unknown>) => void,
    groups: string[],
    country: string | null,
    warning: string | null,
  ];
  const sub = ALICE.sub;
  const CASES: Case[] = [
    ['normal', () => undefined, ['finance'], 'France', null],
    ['/finance', (c) => (c.groups = ['/finance']), ['finance'], 'France', null],
    [
      'two groups, unsorted, one twice',
      (c) => (c.groups = ['sales', 'finance', '/sales']),
      ['finance', 'sales'],
      'France',
      null,
    ],
    ['groups missing', (c) => delete c.groups, [], 'France', `missing, no groups (subject ${sub})`],
    [
      'groups of the wrong type (a string)',
      (c) => (c.groups = 'finance'),
      [],
      'France',
      `malformed, no groups (subject ${sub})`,
    ],
    [
      'groups ["finance", 7]: an empty list',
      (c) => (c.groups = ['finance', 7]),
      [],
      'France',
      `malformed, no groups (subject ${sub})`,
    ],
    [
      'groups ["finance", ""]: an empty list',
      (c) => (c.groups = ['finance', '']),
      [],
      'France',
      `malformed, no groups (subject ${sub})`,
    ],
    ['country an empty string: left out', (c) => (c.country = ''), ['finance'], null, null],
    ['two countries: left out', (c) => (c.country = ['France', 'Germany']), ['finance'], null, null],
    ['a one-entry list for country: left out', (c) => (c.country = ['France']), ['finance'], null, null],
    ['country missing', (c) => delete c.country, ['finance'], null, null],
  ];

  it.each(CASES)('at sign-in: %s', async (_label, change, groups, country, warning) => {
    const kc = new FakeKeycloak();
    kc.claims = change;
    const lines: string[] = [];
    const t = await redeemWith(kc, new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch, log: (l) => lines.push(l) }));
    expect([t.claims?.groups, t.claims?.country]).toEqual([groups, country]);
    expect(lines).toEqual(warning ? [`cube identity: groups claim ${warning}`] : []);
  });

  // The same claim rules at the session check; only the log differs: a missing claim is written at sign-in only (a
  // person in no group has none, and the check runs once a minute; G1 fix round 1), a malformed one at every read.
  it.each(CASES)('at the session check (refresh): %s', async (_label, change, groups, country, warning) => {
    const kc = new FakeKeycloak();
    const lines: string[] = [];
    const oidc = new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch, log: (l) => lines.push(l) });
    const first = await redeemWith(kc, oidc);
    expect(lines).toEqual([]);
    kc.claims = change;
    const t = await oidc.refresh(first.refreshToken ?? '');
    expect([t.claims?.groups, t.claims?.country]).toEqual([groups, country]);
    const atRefresh = warning !== null && warning.startsWith('malformed') ? warning : null;
    expect(lines).toEqual(atRefresh ? [`cube identity: groups claim ${atRefresh}`] : []);
  });

  it('a person in no group: one line at sign-in, none at the refreshes after it; a malformed claim at every refresh', async () => {
    const kc = new FakeKeycloak();
    kc.claims = (c) => delete c.groups;
    const lines: string[] = [];
    const oidc = new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch, log: (l) => lines.push(l) });
    const first = await redeemWith(kc, oidc);
    expect(first.claims?.groups).toEqual([]);
    expect(lines).toEqual([`cube identity: groups claim missing, no groups (subject ${sub})`]);
    let refreshToken = first.refreshToken ?? '';
    for (let i = 0; i < 3; i++) {
      const t = await oidc.refresh(refreshToken);
      expect(t.claims?.groups).toEqual([]);
      refreshToken = t.refreshToken ?? '';
    }
    expect(lines).toHaveLength(1);
    kc.claims = (c) => (c.groups = ['finance', 7]);
    for (let i = 0; i < 2; i++) {
      const t = await oidc.refresh(refreshToken);
      expect(t.claims?.groups).toEqual([]);
      refreshToken = t.refreshToken ?? '';
    }
    expect(lines).toEqual([
      `cube identity: groups claim missing, no groups (subject ${sub})`,
      `cube identity: groups claim malformed, no groups (subject ${sub})`,
      `cube identity: groups claim malformed, no groups (subject ${sub})`,
    ]);
  });

  it('logsGroupsProblem: malformed at sign-in and at refresh, missing at sign-in only', () => {
    expect(logsGroupsProblem('malformed', 'sign-in')).toBe(true);
    expect(logsGroupsProblem('malformed', 'refresh')).toBe(true);
    expect(logsGroupsProblem('missing', 'sign-in')).toBe(true);
    expect(logsGroupsProblem('missing', 'refresh')).toBe(false);
  });

  it('a subject unfit for the log is not shown in the warning', async () => {
    const kc = new FakeKeycloak();
    kc.claims = (c) => {
      c.sub = 'alice@example.invalid';
      delete c.groups;
    };
    const lines: string[] = [];
    await redeemWith(kc, new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch, log: (l) => lines.push(l) }));
    expect(lines).toEqual(['cube identity: groups claim missing, no groups (subject not shown)']);
  });
});

describe('classifyCallError and logCode (rule 3; gate P pass 7 S3)', () => {
  it('logs an OAuth error value only when it is lower-case letters and underscores, at most 40', () => {
    expect(logCode('invalid_grant')).toBe('invalid_grant');
    expect(logCode('x'.repeat(40))).toBe('x'.repeat(40));
    for (const v of [
      'x'.repeat(41),
      'Invalid',
      'x\nsession check ended: invalid_grant',
      'a b',
      '',
      'a-b',
      'é',
      5,
      null,
    ]) {
      expect(logCode(v)).toBe('other');
    }
  });

  it('reads only the class and the error value, never a message or a description', async () => {
    const kc = new FakeKeycloak();
    const oidc = oidcFor(kc);
    const first = await redeemWith(kc, oidc);
    kc.onRefresh = () =>
      new Response(JSON.stringify({ error: 'invalid_client', error_description: 'made-up http://keycloak:8080/x' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    const e = await oidc.refresh(first.refreshToken ?? '').catch((x: unknown) => x);
    expect(classifyCallError(e)).toEqual({ kind: 'other', code: 'invalid_client' });
    kc.onRefresh = () => new Response('<html>made-up 502</html>', { status: 502 });
    expect(classifyCallError(await oidc.refresh(first.refreshToken ?? '').catch((x: unknown) => x)).kind).toBe('other');
    expect(classifyCallError(new TypeError('fetch failed'))).toEqual({ kind: 'other', code: 'unreachable' });
    expect(classifyCallError(Object.assign(new Error('x'), { name: 'TimeoutError' }))).toEqual({
      kind: 'other',
      code: 'timeout',
    });
    expect(classifyCallError(new IdTokenRefused('azp'))).toEqual({ kind: 'other', code: 'id_token_azp' });
    expect(classifyCallError('a string')).toEqual({ kind: 'other', code: 'other' });
  });
});
