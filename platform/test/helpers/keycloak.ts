// A stand-in for Keycloak's realm cubebi in the unit tests, reached through the library's custom fetch (src/oidc.ts,
// BuildOptions.fetch): the token endpoint (codes with PKCE S256, refresh tokens), the certificates endpoint (one RSA
// key made in the test) and the revocation endpoint. Every value here is made up; no key, token or secret is real.
import { createHash, createHmac, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type { OidcAddresses } from '../../src/oidc.js';
import { oidcEndpoints } from '../../src/oidc.js';

export const ADDRESSES: OidcAddresses = {
  keycloakPublicUrl: 'http://127.0.0.1:18550/auth',
  keycloakUrl: 'http://keycloak:8080/auth',
  publicUrl: 'http://127.0.0.1:18550',
};
export const ENDPOINTS = oidcEndpoints(ADDRESSES);
/** A made-up client secret, in the realm driver's shape. */
export const CLIENT_SECRET = 'made-up-client-secret-for-unit-tests-0123456789';

const b64u = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

export interface SigningKey {
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
}

export function newKey(kid = `kid-${randomBytes(4).toString('hex')}`): SigningKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { kid, privateKey, publicKey };
}

/** How a token is signed: by a key (RS256), with alg none, or HS256 with the public key's PEM as the secret. */
export type Signing =
  { kind: 'rs256'; key: SigningKey; kid?: string } | { kind: 'none' } | { kind: 'hs256-public'; key: SigningKey };

export function signJwt(payload: Record<string, unknown>, how: Signing): string {
  if (how.kind === 'none')
    return `${b64u(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${b64u(JSON.stringify(payload))}.`;
  if (how.kind === 'hs256-public') {
    const head = `${b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: how.key.kid }))}.${b64u(JSON.stringify(payload))}`;
    const pem = how.key.publicKey.export({ type: 'spki', format: 'pem' });
    return `${head}.${b64u(createHmac('sha256', pem).update(head).digest())}`;
  }
  const head = `${b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: how.kid ?? how.key.kid }))}.${b64u(JSON.stringify(payload))}`;
  return `${head}.${b64u(sign('sha256', Buffer.from(head), how.key.privateKey))}`;
}

/** The token with its payload changed after signing (the signature kept). */
export function tamper(jwt: string, change: (p: Record<string, unknown>) => void): string {
  const [h, p, s] = jwt.split('.');
  const payload = JSON.parse(Buffer.from(p ?? '', 'base64url').toString()) as Record<string, unknown>;
  change(payload);
  return `${h}.${b64u(JSON.stringify(payload))}.${s}`;
}

export interface Account {
  sub: string;
  username: string;
  name: string;
  email: string;
  groups?: string[];
  roles?: string[];
  country?: string;
}

export const ALICE: Account = {
  sub: 'made-up-sub-alice',
  username: 'made-up-alice',
  name: 'Alice Madeup',
  email: 'alice@example.invalid',
  groups: ['finance'],
  roles: ['viewer'],
  country: 'France',
};

interface PendingCode {
  account: Account;
  nonce: string;
  challenge: string;
  authTime: number;
  used: boolean;
}

interface RefreshRecord {
  account: Account;
  authTime: number;
  nonce: string;
  revoked: boolean;
}

type Answer = Response | Promise<Response>;
/** What the token endpoint answers a refresh with (replaces the normal answer). */
export type RefreshBehaviour = (r: { refreshToken: string; normal: () => Response }) => Answer;

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Never answers (until the request's signal aborts it, which the library's own 5-second limit does). */
export function hang(signal?: AbortSignal | null): Promise<Response> {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
  });
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

/** What a stand-in provider answers as: its addresses and the client it knows (CubeBI's own Keycloak by default). */
export interface FakeProviderShape {
  issuer: string;
  token: string;
  jwks: string;
  revocation: string;
  redirectUri: string;
  clientId: string;
  clientSecret: string;
}

export class FakeKeycloak {
  /** The addresses and the client of this stand-in (plan 1.4 package 4: another provider's in some tests). */
  shape: FakeProviderShape;
  key = newKey();

  constructor(shape: Partial<FakeProviderShape> = {}) {
    this.shape = { ...ENDPOINTS, clientId: 'bi-platform', clientSecret: CLIENT_SECRET, ...shape };
  }

  /** Every request the library sent: the URL, the method, the form parameters and the Authorization header. */
  requests: { url: string; method: string; form: URLSearchParams; authorization: string | null }[] = [];
  codes = new Map<string, PendingCode>();
  refreshTokens = new Map<string, RefreshRecord>();
  /** Changes the ID token of the next answers (code grant and refresh). */
  idToken: (claims: Record<string, unknown>) => string = (claims) => signJwt(claims, { kind: 'rs256', key: this.key });
  /** Changes the claims of the next ID tokens. */
  claims: (c: Record<string, unknown>) => void = () => undefined;
  /** Replaces the refresh answer. */
  onRefresh: RefreshBehaviour | null = null;
  /** Pauses or replaces a valid code redemption. */
  onCode: ((r: { normal: () => Response }) => Answer) | null = null;
  /** Replaces the revocation answer. */
  onRevoke: ((signal?: AbortSignal | null) => Answer) | null = null;
  /** Drops the ID token from refresh answers. */
  refreshWithoutIdToken = false;

  /** A code as Keycloak gives one after the password, for this nonce and PKCE challenge. */
  issueCode(account: Account, nonce: string, challenge: string, authTime = nowSeconds()): string {
    const code = `made-up-code-${randomBytes(8).toString('hex')}`;
    this.codes.set(code, { account, nonce, challenge, authTime, used: false });
    return code;
  }

  idTokenClaims(account: Account, nonce: string, authTime: number): Record<string, unknown> {
    const now = nowSeconds();
    const c: Record<string, unknown> = {
      iss: this.shape.issuer,
      aud: this.shape.clientId,
      azp: this.shape.clientId,
      sub: account.sub,
      sid: 'made-up-sid',
      exp: now + 300,
      iat: now,
      auth_time: authTime,
      nonce,
      preferred_username: account.username,
      name: account.name,
      email: account.email,
      roles: account.roles ?? [],
      country: account.country,
    };
    if (account.groups && account.groups.length) c.groups = account.groups;
    this.claims(c);
    return c;
  }

  #tokens(r: RefreshRecord, withIdToken: boolean): Response {
    const refreshToken = `made-up-refresh-${randomBytes(8).toString('hex')}`;
    this.refreshTokens.set(refreshToken, { ...r, revoked: false });
    const body: Record<string, unknown> = {
      access_token: `made-up-access-${randomBytes(8).toString('hex')}`,
      token_type: 'Bearer',
      expires_in: 300,
      refresh_token: refreshToken,
      scope: 'openid',
    };
    if (withIdToken) body.id_token = this.idToken(this.idTokenClaims(r.account, r.nonce, r.authTime));
    return json(200, body);
  }

  /** The library's fetch. */
  fetch = async (
    url: string,
    init: { method?: string; body?: unknown; headers?: unknown; signal?: AbortSignal | null },
  ): Promise<Response> => {
    const headers = new Headers(init.headers as ConstructorParameters<typeof Headers>[0]);
    const form = new URLSearchParams(
      typeof init.body === 'string' ? init.body : init.body instanceof URLSearchParams ? init.body : '',
    );
    this.requests.push({ url, method: init.method ?? 'GET', form, authorization: headers.get('authorization') });
    // HTTP Basic with both parts form-urlencoded (RFC 6749 2.3.1), as Keycloak reads it.
    const basic = /^Basic (.+)$/.exec(headers.get('authorization') ?? '')?.[1] ?? '';
    const [id, secret] = Buffer.from(basic, 'base64')
      .toString()
      .split(':')
      .map((x) => decodeURIComponent(x));
    const clientOk = id === this.shape.clientId && secret === this.shape.clientSecret;
    if (url === this.shape.jwks) {
      const jwk = this.key.publicKey.export({ format: 'jwk' });
      return json(200, { keys: [{ ...jwk, kid: this.key.kid, alg: 'RS256', use: 'sig' }] });
    }
    if (url === this.shape.revocation) {
      if (this.onRevoke) return this.onRevoke(init.signal);
      const rec = this.refreshTokens.get(form.get('token') ?? '');
      if (rec) rec.revoked = true;
      return new Response(null, { status: 200 });
    }
    if (url !== this.shape.token) return json(404, { error: 'not_found' });
    if (!clientOk) return json(401, { error: 'unauthorized_client' });
    const grant = form.get('grant_type');
    if (grant === 'authorization_code') {
      const pending = this.codes.get(form.get('code') ?? '');
      if (!pending || pending.used) return json(400, { error: 'invalid_grant', error_description: 'Code not valid' });
      pending.used = true;
      const verifier = form.get('code_verifier') ?? '';
      if (createHash('sha256').update(verifier).digest('base64url') !== pending.challenge) {
        return json(400, { error: 'invalid_grant', error_description: 'PKCE verification failed' });
      }
      if (form.get('redirect_uri') !== this.shape.redirectUri) return json(400, { error: 'invalid_grant' });
      const normal = (): Response =>
        this.#tokens(
          { account: pending.account, authTime: pending.authTime, nonce: pending.nonce, revoked: false },
          true,
        );
      if (this.onCode) return this.onCode({ normal });
      return normal();
    }
    if (grant === 'refresh_token') {
      const token = form.get('refresh_token') ?? '';
      const rec = this.refreshTokens.get(token);
      const normal = (): Response =>
        !rec || rec.revoked
          ? json(400, { error: 'invalid_grant', error_description: 'Session not active' })
          : this.#tokens(rec, !this.refreshWithoutIdToken);
      if (this.onRefresh) return this.onRefresh({ refreshToken: token, normal });
      return normal();
    }
    return json(400, { error: 'unsupported_grant_type' });
  };
}

/** The body of the answers Keycloak 26.8.2 gave in spike Q8 and Q9 (fixtures; the platform reads only "error"). */
export const Q8_BODIES = {
  disabled: { error: 'invalid_grant', error_description: 'User disabled' },
  deleted: { error: 'invalid_grant', error_description: 'Session not active' },
  adminLogout: { error: 'invalid_grant', error_description: 'Session not active' },
  codeReplay: { error: 'invalid_grant', error_description: "Session doesn't have required client" },
} as const;

export { json as jsonAnswer };
