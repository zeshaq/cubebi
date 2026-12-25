// The platform's OpenID Connect client (plan 1.3, package 2 steps 1 and 2; ADR 0025): the library openid-client 6.9.1,
// configured explicitly, never from a discovery document. Since plan 1.4 package 4 (task 1.4.8, ADR 0035) every fact
// about the provider is a setting read in src/config.ts (ProviderSettings), whose defaults are CubeBI's own Keycloak
// (realm cubebi, client bi-platform) exactly as before; this module only uses them.
//
// - The server metadata is the five addresses as configured (D-1.4-o): by default the issuer and the authorization
//   endpoint under the public base (KEYCLOAK_PUBLIC_URL, what the browser reaches through the proxy), the token, keys
//   and revocation endpoints under the internal one (KEYCLOAK_URL, reached only inside the network). discovery() would
//   compare the document's issuer with the address it was read from, and inside the network those differ; and a
//   document fetched at start would decide where the client secret is sent.
// - enableNonRepudiationChecks is mandatory: without it the library accepts an ID token from the token endpoint signed
//   by another key, with a changed payload or an unknown kid, because it relies on TLS (spike Q1), and the default back
//   channel is plain HTTP. With it, every ID token's signature is checked against the provider's keys (fetched from the
//   keys address and cached by the library), at sign-in and on every refresh.
// - id_token_signed_response_alg RS256 (the realm also advertises HS256, HS384 and HS512), the iss parameter of the
//   authorization response required, max_age 36000 at sign-in, and the clock tolerance 0 seconds: Keycloak and the
//   platform read the same clock (one host), so there is no skew to allow for, and every time limit is exact. Another
//   provider's clock must be within one second of the platform's (ADR 0035); no tolerance is taken. The earliest
//   acceptable auth_time (the signed-out marker or per-user cut-off) is never handed to the library: src/routes/auth.ts
//   compares it itself, strictly.
// - allowInsecureRequests is given only when an address the library is handed (the authorization address or a
//   back-channel one) is plain http: by default the whole stack is plain HTTP on loopback until task 6.1.5 (ADR 0021).
//   The library holds the permission per configuration, and it checks the authorization address against it too
//   (buildAuthorizationUrl), so an http authorization address needs it as well.
// - The transport (D-1.4-u): with CUBEBI_OIDC_CA_FILE set, every call to the provider goes through undici's fetch with a
//   dispatcher of its own that trusts the file's certificates and no others; host-name checking, the time limit and
//   "no redirect followed" (the library sends redirect: 'manual') stay. Without the key the package undici is never
//   loaded and the library uses Node's own fetch, as before. In both cases every other outbound call (the Cube proxy's,
//   and any other fetch in the process) keeps Node's own fetch and dispatcher, its transport and its trust: undici is
//   loaded on demand by loadUndici(), which puts back the global dispatcher that undici replaces when it loads
//   (test/transport.test.ts, test/transportPlanted.test.ts).
// - Every call has a time limit of 5 seconds; the platform starts without the provider (nothing is fetched at start).
//
// The browser never holds a token (rule 1): this module hands its callers the ID token's claims and the refresh token
// only by default. Governed sessions also seal the opaque access token for server-side exchange.
import { createRequire } from 'node:module';
import * as client from 'openid-client';
import type * as Undici from 'undici';
import { consoleSink, writeAuthLog, type AuthLogSink } from './authLog.js';
import {
  CLIENT_ID,
  DEFAULT_CLAIMS,
  DEFAULT_ROLE_NAMES,
  defaultProviderSettings,
  oidcEndpoints,
  REALM,
  type OidcAddresses,
  type OidcEndpoints,
  type ProviderSettings,
} from './config.js';
import { cubeIdentity, groupsWarningLine, type GroupsProblem } from './cubeIdentity.js';
import { rolesFromClaim, type Role } from './roles.js';

export { CLIENT_ID, oidcEndpoints, REALM, type OidcAddresses, type OidcEndpoints };

/** The settings of plan 1.3 package 2 step 1, with their reasons in ADR 0025. */
export const OIDC_SETTINGS = {
  /** Every call to the provider is cut off after this many seconds (D-1.3-c's 5-second call limit). */
  callTimeoutSeconds: 5,
  /** max_age of the authorization request and maxAge of the code grant's checks: 10 hours (D-1.3-c). */
  maxAgeSeconds: 36000,
  /** The library's clock tolerance for exp, iat, nbf and auth_time with maxAge (its default is 30). */
  clockToleranceSeconds: 0,
  /** The only ID-token signing algorithm accepted. */
  idTokenAlg: 'RS256',
  /** The default scope: openid only (no offline_access, D-1.3-l); CUBEBI_OIDC_SCOPES may add others. */
  scope: 'openid',
} as const;

/** The provider's settings for a caller that gives CubeBI's own Keycloak's addresses (the defaults) or the settings. */
function settingsOf(p: ProviderSettings | OidcAddresses): ProviderSettings {
  return 'keycloakPublicUrl' in p ? defaultProviderSettings(p) : p;
}

/** Whether the library must be allowed plain http: an address it is handed is http (the issuer is never called). */
export function needsInsecureRequests(p: ProviderSettings): boolean {
  return [p.authorizationUrl, p.tokenUrl, p.jwksUrl, p.revocationUrl].some((u) => new URL(u).protocol === 'http:');
}

/**
 * Where Node's own fetch reads its dispatcher (Node 22 bundles undici 6, which reads the first) and where undici 8 keeps
 * its own (a later Node that bundles undici 8 would read it). undici 8 writes both when it loads and finds the second
 * unset: the first becomes a wrapper of its own Agent, which would move every fetch of the process onto it.
 */
const GLOBAL_DISPATCHER_KEYS = [Symbol.for('undici.globalDispatcher.1'), Symbol.for('undici.globalDispatcher.2')];

let undiciModule: typeof Undici | null = null;

/**
 * The package undici, loaded on the first call only (only when CUBEBI_OIDC_CA_FILE is set, D-1.4-u), with both global
 * dispatcher slots put back to what they held before the load: Node's own fetch keeps its dispatcher. Throws, and the
 * platform does not start, when a slot cannot be put back. undici's own fetch is always given a dispatcher here.
 */
export function loadUndici(): typeof Undici {
  if (undiciModule) return undiciModule;
  const slots = globalThis as unknown as Record<symbol, unknown>;
  const saved = GLOBAL_DISPATCHER_KEYS.map((key) => slots[key]);
  let loaded: typeof Undici;
  try {
    loaded = createRequire(import.meta.url)('undici') as typeof Undici;
  } finally {
    GLOBAL_DISPATCHER_KEYS.forEach((key, i) => {
      if (slots[key] !== saved[i]) slots[key] = saved[i];
    });
  }
  if (GLOBAL_DISPATCHER_KEYS.some((key, i) => slots[key] !== saved[i])) {
    throw new Error('undici replaced the global dispatcher and it could not be put back');
  }
  undiciModule = loaded;
  return loaded;
}

/**
 * The fetch of the back channel when CUBEBI_OIDC_CA_FILE is set (D-1.4-u): undici's fetch with one dispatcher whose TLS
 * connections trust exactly these certificates (Node's ca option replaces the default authorities); host-name
 * checking is Node's default and stays on. The library's own options (method, headers, body, redirect: 'manual',
 * signal) are passed on unchanged.
 */
export function caFetch(caCertificates: string): client.CustomFetch {
  const { Agent, fetch: undiciFetch } = loadUndici();
  const dispatcher = new Agent({ connect: { ca: caCertificates, rejectUnauthorized: true } });
  return (url, options) => undiciFetch(url, { ...options, dispatcher }) as unknown as Promise<Response>;
}

/** Options of buildConfiguration, for the unit tests only. */
export interface BuildOptions {
  /** A fetch for every call the library makes (the unit tests' stand-in Keycloak). */
  fetch?: client.CustomFetch;
  /**
   * Leave the signature check out. Only the unit tests use it, to show that this setting is what refuses an ID token
   * signed by another key; the platform never does.
   */
  withoutSignatureCheck?: boolean;
}

/** The library's configuration for the client, as step 1 of plan 1.3 package 2 sets it, with the provider's settings. */
export function buildConfiguration(
  provider: ProviderSettings | OidcAddresses,
  clientSecret: string,
  opts: BuildOptions = {},
): client.Configuration {
  const p = settingsOf(provider);
  const server: client.ServerMetadata = {
    issuer: p.issuer,
    authorization_endpoint: p.authorizationUrl,
    token_endpoint: p.tokenUrl,
    jwks_uri: p.jwksUrl,
    revocation_endpoint: p.revocationUrl,
    authorization_response_iss_parameter_supported: true,
  };
  const metadata: Partial<client.ClientMetadata> = {
    id_token_signed_response_alg: OIDC_SETTINGS.idTokenAlg,
    [client.clockTolerance]: OIDC_SETTINGS.clockToleranceSeconds,
  };
  const authenticate = p.clientAuth === 'client_secret_post' ? client.ClientSecretPost : client.ClientSecretBasic;
  const config = new client.Configuration(server, p.clientId, metadata, authenticate(clientSecret));
  if (!opts.withoutSignatureCheck) client.enableNonRepudiationChecks(config);
  // Plain HTTP only where an address is http (by default the whole stack until task 6.1.5, ADR 0021).
  if (needsInsecureRequests(p)) client.allowInsecureRequests(config);
  config.timeout = OIDC_SETTINGS.callTimeoutSeconds;
  if (opts.fetch) config[client.customFetch] = opts.fetch;
  else if (p.caCertificates !== null) config[client.customFetch] = caFetch(p.caCertificates);
  return config;
}

/** The claims of an ID token the platform keeps (rule 2: identity is sub; the rest is shown or used by epic 1.4). */
export interface IdClaims {
  sub: string;
  /** Keycloak's session id: required for new callback sessions; null remains possible on legacy/refresh paths. */
  sid: string | null;
  /** auth_time in whole seconds; null when absent (a refresh may leave it out). */
  authTime: number | null;
  username: string;
  displayName: string;
  email: string;
  /** After the claim rules of src/cubeIdentity.ts: sorted, no leading "/", empty when the claim is missing or malformed. */
  groups: string[];
  /** After the role claim rules of src/roles.ts: the sorted known roles, empty when the claim is missing or malformed. */
  roles: Role[];
  /** After the claim rules of src/cubeIdentity.ts: one non-empty string, else null. */
  country: string | null;
}

/** What a code grant or a refresh gives the platform: the ID token's claims and the refresh token. */
export interface Tokens {
  subjectToken?: { access: string; expires: number };
  /** The ID token's claims; null when the answer held no ID token. */
  claims: IdClaims | null;
  /** The refresh token; null when the answer held none. */
  refreshToken: string | null;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Where an ID token's claims are read: at sign-in (the code grant) or at a session check (the refresh grant). */
export type ClaimsRead = 'sign-in' | 'refresh';

/**
 * Whether a groups claim that gave an empty list is written to the log (plan 1.4 package 1, step 2; G1 fix round 1).
 * A malformed claim is written wherever it is read. A missing one only at sign-in: Keycloak leaves the claim out for a
 * person in no group, which is normal, and a line at every session check (once a minute) would make the normal case
 * look like a misconfigured provider and leave a per-minute trace of that person's subject in the log.
 */
export function logsGroupsProblem(problem: GroupsProblem, at: ClaimsRead): boolean {
  return problem === 'malformed' || at === 'sign-in';
}

/**
 * The claims the platform keeps, from the library's parsed ID token. roles goes through the role claim rules of
 * src/roles.ts (plan 1.5 package 1: a raw ["admin", 7] is stored as [], a Viewer), and groups and country through the
 * claim rules of src/cubeIdentity.ts, here, where the raw claims are read (plan 1.4 package 1, step 2), so the session
 * row stores their result; a groups claim that gave an empty list is written to the log once, with the subject only,
 * when logsGroupsProblem says so (malformed: at every read; missing: at sign-in only). The claim rules are the same at
 * both.
 */
export function idClaims(
  c: client.IDToken | undefined,
  at: ClaimsRead,
  log: AuthLogSink = consoleSink,
  names: Pick<ProviderSettings, 'claims' | 'roleNames'> = DEFAULT_NAMES,
): IdClaims | null {
  if (!c || typeof c.sub !== 'string' || c.sub === '') return null;
  const sub = c.sub;
  const name = text(c.name) || [text(c.given_name), text(c.family_name)].filter(Boolean).join(' ');
  const identity = cubeIdentity(
    c,
    (problem) => {
      if (logsGroupsProblem(problem, at)) writeAuthLog(log, groupsWarningLine(sub, problem));
    },
    names.claims,
  );
  const rolesClaim = Object.prototype.hasOwnProperty.call(c, names.claims.roles) ? c[names.claims.roles] : undefined;
  return {
    sub: c.sub,
    sid: typeof c.sid === 'string' ? c.sid : null,
    authTime: typeof c.auth_time === 'number' && Number.isInteger(c.auth_time) ? c.auth_time : null,
    username: text(c.preferred_username),
    displayName: name,
    email: text(c.email),
    groups: identity.groups,
    roles: rolesFromClaim(rolesClaim, names.roleNames),
    country: identity.country,
  };
}

/** The claim names and role names of CubeBI's own Keycloak (the defaults of src/config.ts). */
const DEFAULT_NAMES: Pick<ProviderSettings, 'claims' | 'roleNames'> = {
  claims: DEFAULT_CLAIMS,
  roleNames: DEFAULT_ROLE_NAMES,
};

/**
 * An ID token the platform refuses itself, after the library accepted it. The library compares azp with the client
 * only when aud lists more than one audience (oauth4webapi, validateIdTokenAuthorizedParty); Keycloak's ID tokens
 * name one audience and carry azp, so the platform requires azp, when present, to be the configured client id.
 */
export class IdTokenRefused extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`ID token refused: ${code}`);
    this.name = 'IdTokenRefused';
    this.code = code;
  }
}

function tokensOf(
  t: client.TokenEndpointResponse & client.TokenEndpointResponseHelpers,
  at: ClaimsRead,
  log: AuthLogSink,
  p: ProviderSettings,
  retainAccess: boolean,
): Tokens {
  const c = t.claims();
  if (c && c.azp !== undefined && c.azp !== p.clientId) throw new IdTokenRefused('azp');
  const result: Tokens = {
    claims: idClaims(c, at, log, p),
    refreshToken: typeof t.refresh_token === 'string' && t.refresh_token !== '' ? t.refresh_token : null,
  };
  if (retainAccess) {
    const lifetime = t.expires_in;
    if (
      t.token_type.toLowerCase() !== 'bearer' ||
      !t.access_token ||
      !lifetime ||
      lifetime <= 0 ||
      !Number.isSafeInteger(Date.now() + lifetime * 1000)
    )
      throw new IdTokenRefused('access_lifetime');
    Object.defineProperty(result, 'subjectToken', {
      value: { access: t.access_token, expires: Date.now() + lifetime * 1000 },
    });
  }
  return result;
}

/** What the authorization request carries besides the fixed parameters. */
export interface AuthorizationRequest {
  state: string;
  nonce: string;
  codeChallenge: string;
  /** prompt=login: Keycloak asks for the password even with a live sign-in session (the signed-out marker). */
  promptLogin: boolean;
}

/** The PKCE S256 challenge of a verifier. */
export function pkceChallenge(verifier: string): Promise<string> {
  return client.calculatePKCECodeChallenge(verifier);
}

/** Options of the Oidc class: those of buildConfiguration, and where the claim rules' warnings go. */
export interface OidcOptions extends BuildOptions {
  retainAccess?: boolean;
  /** The log of the sign-in routes (src/authLog.ts); the container log by default. */
  log?: AuthLogSink;
}

/** The platform's calls to the identity provider (CubeBI's own Keycloak by default). */
export class Oidc {
  readonly config: client.Configuration;
  /** The provider's settings (src/config.ts); for CubeBI's own Keycloak, built from its addresses. */
  readonly provider: ProviderSettings;
  /** A plain property, not a #private field: the unit tests call these methods through a Proxy. */
  private readonly log: AuthLogSink;
  private readonly retainAccess: boolean;

  constructor(provider: ProviderSettings | OidcAddresses, clientSecret: string, opts: OidcOptions = {}) {
    this.provider = settingsOf(provider);
    this.config = buildConfiguration(this.provider, clientSecret, opts);
    this.retainAccess = opts.retainAccess === true;
    this.log = opts.log ?? consoleSink;
  }

  /**
   * The authorization URL (step 4): client_id, response_type=code, redirect_uri, scope (openid by default), state,
   * nonce, the S256 challenge, max_age=36000, and prompt=login only when asked. Nothing else.
   */
  authorizationUrl(r: AuthorizationRequest): string {
    const params: Record<string, string> = {
      response_type: 'code',
      redirect_uri: this.provider.redirectUri,
      scope: this.provider.scope,
      state: r.state,
      nonce: r.nonce,
      code_challenge: r.codeChallenge,
      code_challenge_method: 'S256',
      max_age: String(OIDC_SETTINGS.maxAgeSeconds),
    };
    if (r.promptLogin) params.prompt = 'login';
    return client.buildAuthorizationUrl(this.config, params).href;
  }

  /**
   * Redeems the code of a callback (step 6). callbackUrl is rebuilt by the caller from CUBEBI_PUBLIC_URL and the
   * request's query, never from Host. The library checks iss in the response, state, the exchange with the verifier,
   * the ID token's signature and alg, iss, aud, azp, exp, iat, nonce and auth_time against max_age.
   */
  async redeem(callbackUrl: URL, checks: { verifier: string; state: string; nonce: string }): Promise<Tokens> {
    const t = await client.authorizationCodeGrant(this.config, callbackUrl, {
      pkceCodeVerifier: checks.verifier,
      expectedState: checks.state,
      expectedNonce: checks.nonce,
      idTokenExpected: true,
      maxAge: OIDC_SETTINGS.maxAgeSeconds,
    });
    return tokensOf(t, 'sign-in', this.log, this.provider, this.retainAccess);
  }

  /** A refresh at the token address (step 7). The caller compares sub; the library does not (Q1). */
  async refresh(refreshToken: string): Promise<Tokens> {
    return tokensOf(
      await client.refreshTokenGrant(this.config, refreshToken),
      'refresh',
      this.log,
      this.provider,
      this.retainAccess,
    );
  }

  /** Revokes a refresh token at the revocation address (step 9, RFC 7009). */
  async revoke(refreshToken: string): Promise<void> {
    await client.tokenRevocation(this.config, refreshToken, { token_type_hint: 'refresh_token' });
  }
}

/** How a failed call to Keycloak is handled, and the code it is logged with (rule 3; gate P pass 7 S3). */
export interface CallFailure {
  /** invalid_grant from the token endpoint: the session ends. Anything else: the service did not answer usefully. */
  kind: 'invalid_grant' | 'other';
  /** A code for the log: an OAuth error value only when it matches ^[a-z_]{1,40}$, a fixed word otherwise. */
  code: string;
}

/** A value fit for the log: lower-case letters and underscores, at most 40; anything else is "other". */
export function logCode(value: unknown): string {
  return typeof value === 'string' && /^[a-z_]{1,40}$/.test(value) ? value : 'other';
}

/**
 * Classifies an error thrown by a call to Keycloak. Only the error's class and its OAuth error value are read, never
 * its message, description or cause (which can hold a URL or a response body).
 */
export function classifyCallError(e: unknown): CallFailure {
  if (e instanceof IdTokenRefused) return { kind: 'other', code: logCode(`id_token_${e.code}`) };
  if (e instanceof client.ResponseBodyError) {
    return { kind: e.error === 'invalid_grant' ? 'invalid_grant' : 'other', code: logCode(e.error) };
  }
  if (e instanceof client.AuthorizationResponseError) return { kind: 'other', code: logCode(e.error) };
  if (e instanceof client.WWWAuthenticateChallengeError) return { kind: 'other', code: 'challenge' };
  const name = typeof e === 'object' && e !== null ? (e as { name?: unknown }).name : undefined;
  if (name === 'TimeoutError' || name === 'AbortError') return { kind: 'other', code: 'timeout' };
  const cause = typeof e === 'object' && e !== null ? (e as { cause?: unknown }).cause : undefined;
  const causeName = typeof cause === 'object' && cause !== null ? (cause as { name?: unknown }).name : undefined;
  if (causeName === 'TimeoutError' || causeName === 'AbortError') return { kind: 'other', code: 'timeout' };
  if (e instanceof client.ClientError) {
    const code = typeof e.code === 'string' ? e.code.toLowerCase() : '';
    return { kind: 'other', code: logCode(code) };
  }
  if (e instanceof TypeError) return { kind: 'other', code: tlsCode(cause) ?? 'unreachable' };
  return { kind: 'other', code: 'other' };
}

/** The certificate errors of Node's TLS that mean "not signed by an authority this transport trusts". */
const UNTRUSTED = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'CERT_UNTRUSTED',
  'CERT_SIGNATURE_FAILURE',
]);

/**
 * A fixed word for a failed TLS connection to the provider (plan 1.4 package 4: the back channel's refusals are
 * classified in the log), from the error code of fetch's cause only: tls_host_name (the certificate is for another host
 * name), tls_untrusted (no trusted authority signed it), tls_other (another certificate or TLS error); null otherwise.
 */
export function tlsCode(cause: unknown): string | null {
  const code = typeof cause === 'object' && cause !== null ? (cause as { code?: unknown }).code : undefined;
  if (typeof code !== 'string') return null;
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return 'tls_host_name';
  if (UNTRUSTED.has(code)) return 'tls_untrusted';
  if (code.startsWith('ERR_TLS_') || code.startsWith('CERT_') || code.startsWith('ERR_SSL_')) return 'tls_other';
  return null;
}
