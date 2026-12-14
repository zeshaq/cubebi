// The platform's OpenID Connect client for realm cubebi (plan 1.3, package 2 steps 1 and 2; ADR 0025): the library
// openid-client 6.9.1, configured explicitly, never from Keycloak's discovery document.
//
// - The server metadata is built from the two bases (step 2's table): the issuer and the authorization endpoint
//   under the public base (KEYCLOAK_PUBLIC_URL, what the browser reaches through the proxy), the token, keys and
//   revocation endpoints under the internal one (KEYCLOAK_URL, reached only inside the network). discovery() would
//   compare the document's issuer with the address it was read from, and inside the network those differ.
// - enableNonRepudiationChecks is mandatory: without it the library accepts an ID token from the token endpoint signed
//   by another key, with a changed payload or an unknown kid, because it relies on TLS (spike Q1), and the back
//   channel is plain HTTP here. With it, every ID token's signature is checked against the realm's keys (fetched from
//   the internal certificates endpoint and cached by the library), at sign-in and on every refresh.
// - id_token_signed_response_alg RS256 (the realm also advertises HS256, HS384 and HS512), the iss parameter of the
//   authorization response required, max_age 36000 at sign-in, and the clock tolerance 0 seconds: Keycloak and the
//   platform read the same clock (one host), so there is no skew to allow for, and every time limit is exact. The
//   earliest acceptable auth_time (the signed-out marker or per-user cut-off) is never handed to the library: src/routes/auth.ts
//   compares it itself, strictly.
// - allowInsecureRequests: the whole stack is plain HTTP on loopback until task 6.1.5 (ADR 0021); it goes with HTTPS.
// - Every call has a time limit of 5 seconds; the platform starts without Keycloak (nothing is fetched at start).
//
// The browser never holds a token (rule 1): this module hands its callers the ID token's claims and the refresh token
// only. The access token and the ID token itself are dropped here.
import * as client from 'openid-client';
import { consoleSink, writeAuthLog, type AuthLogSink } from './authLog.js';
import { cubeIdentity, groupsWarningLine, type GroupsProblem } from './cubeIdentity.js';
import { rolesFromClaim, ROLES_CLAIM, type Role } from './roles.js';

/** The client of realm cubebi that the platform is (keycloak/realm/0001_realm.json). */
export const CLIENT_ID = 'bi-platform';
/** The realm. */
export const REALM = 'cubebi';

/** The settings of plan 1.3 package 2 step 1, with their reasons in ADR 0025. */
export const OIDC_SETTINGS = {
  /** Every call to Keycloak is cut off after this many seconds (D-1.3-c's 5-second call limit). */
  callTimeoutSeconds: 5,
  /** max_age of the authorization request and maxAge of the code grant's checks: 10 hours (D-1.3-c). */
  maxAgeSeconds: 36000,
  /** The library's clock tolerance for exp, iat, nbf and auth_time with maxAge (its default is 30). */
  clockToleranceSeconds: 0,
  /** The only ID-token signing algorithm accepted. */
  idTokenAlg: 'RS256',
  /** The scope asked for: openid only (no offline_access, D-1.3-l). */
  scope: 'openid',
} as const;

/** Where the platform finds Keycloak and itself (all from the environment, rule 4). */
export interface OidcAddresses {
  /** KEYCLOAK_PUBLIC_URL, for example http://127.0.0.1:18450/auth. */
  keycloakPublicUrl: string;
  /** KEYCLOAK_URL, http://keycloak:8080/auth. */
  keycloakUrl: string;
  /** CUBEBI_PUBLIC_URL, for example http://127.0.0.1:18450. */
  publicUrl: string;
}

/** The endpoints of step 2's table, each chosen explicitly. */
export interface OidcEndpoints {
  issuer: string;
  authorization: string;
  token: string;
  jwks: string;
  revocation: string;
  /** Keycloak advertises it under the public base; the platform does not use it (sign-out revokes, D-1.3-k (d)). */
  endSession: string;
  /** The redirect URI the realm driver registers for bi-platform. */
  redirectUri: string;
}

export function oidcEndpoints(a: OidcAddresses): OidcEndpoints {
  const pub = `${a.keycloakPublicUrl}/realms/${REALM}`;
  const internal = `${a.keycloakUrl}/realms/${REALM}/protocol/openid-connect`;
  return {
    issuer: pub,
    authorization: `${pub}/protocol/openid-connect/auth`,
    token: `${internal}/token`,
    jwks: `${internal}/certs`,
    revocation: `${internal}/revoke`,
    endSession: `${pub}/protocol/openid-connect/logout`,
    redirectUri: `${a.publicUrl}/api/auth/callback`,
  };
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

/** The library's configuration for bi-platform, as step 1 sets it. */
export function buildConfiguration(
  a: OidcAddresses,
  clientSecret: string,
  opts: BuildOptions = {},
): client.Configuration {
  const e = oidcEndpoints(a);
  const server: client.ServerMetadata = {
    issuer: e.issuer,
    authorization_endpoint: e.authorization,
    token_endpoint: e.token,
    jwks_uri: e.jwks,
    revocation_endpoint: e.revocation,
    authorization_response_iss_parameter_supported: true,
  };
  const metadata: Partial<client.ClientMetadata> = {
    id_token_signed_response_alg: OIDC_SETTINGS.idTokenAlg,
    [client.clockTolerance]: OIDC_SETTINGS.clockToleranceSeconds,
  };
  const config = new client.Configuration(server, CLIENT_ID, metadata, client.ClientSecretBasic(clientSecret));
  if (!opts.withoutSignatureCheck) client.enableNonRepudiationChecks(config);
  // Plain HTTP on loopback and inside the network until task 6.1.5 (ADR 0021); goes with HTTPS (carried to 6.1.5).
  client.allowInsecureRequests(config);
  config.timeout = OIDC_SETTINGS.callTimeoutSeconds;
  if (opts.fetch) config[client.customFetch] = opts.fetch;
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
): IdClaims | null {
  if (!c || typeof c.sub !== 'string' || c.sub === '') return null;
  const sub = c.sub;
  const name = text(c.name) || [text(c.given_name), text(c.family_name)].filter(Boolean).join(' ');
  const identity = cubeIdentity(c, (problem) => {
    if (logsGroupsProblem(problem, at)) writeAuthLog(log, groupsWarningLine(sub, problem));
  });
  return {
    sub: c.sub,
    sid: typeof c.sid === 'string' ? c.sid : null,
    authTime: typeof c.auth_time === 'number' && Number.isInteger(c.auth_time) ? c.auth_time : null,
    username: text(c.preferred_username),
    displayName: name,
    email: text(c.email),
    groups: identity.groups,
    roles: rolesFromClaim(c[ROLES_CLAIM]),
    country: identity.country,
  };
}

/**
 * An ID token the platform refuses itself, after the library accepted it. The library compares azp with the client
 * only when aud lists more than one audience (oauth4webapi, validateIdTokenAuthorizedParty); Keycloak's ID tokens
 * name one audience and carry azp, so the platform requires azp, when present, to be bi-platform.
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
): Tokens {
  const c = t.claims();
  if (c && c.azp !== undefined && c.azp !== CLIENT_ID) throw new IdTokenRefused('azp');
  return {
    claims: idClaims(c, at, log),
    refreshToken: typeof t.refresh_token === 'string' && t.refresh_token !== '' ? t.refresh_token : null,
  };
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
  /** The log of the sign-in routes (src/authLog.ts); the container log by default. */
  log?: AuthLogSink;
}

/** The platform's calls to Keycloak. */
export class Oidc {
  readonly config: client.Configuration;
  readonly endpoints: OidcEndpoints;
  /** A plain property, not a #private field: the unit tests call these methods through a Proxy. */
  private readonly log: AuthLogSink;

  constructor(addresses: OidcAddresses, clientSecret: string, opts: OidcOptions = {}) {
    this.config = buildConfiguration(addresses, clientSecret, opts);
    this.endpoints = oidcEndpoints(addresses);
    this.log = opts.log ?? consoleSink;
  }

  /**
   * The authorization URL (step 4): client_id, response_type=code, redirect_uri, scope=openid, state, nonce, the S256
   * challenge, max_age=36000, and prompt=login only when asked. Nothing else.
   */
  authorizationUrl(r: AuthorizationRequest): string {
    const params: Record<string, string> = {
      response_type: 'code',
      redirect_uri: this.endpoints.redirectUri,
      scope: OIDC_SETTINGS.scope,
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
    return tokensOf(t, 'sign-in', this.log);
  }

  /** A refresh at the internal token endpoint (step 7). The caller compares sub; the library does not (Q1). */
  async refresh(refreshToken: string): Promise<Tokens> {
    return tokensOf(await client.refreshTokenGrant(this.config, refreshToken), 'refresh', this.log);
  }

  /** Revokes a refresh token at the internal revocation endpoint (step 9, RFC 7009). */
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
  if (e instanceof TypeError) return { kind: 'other', code: 'unreachable' };
  return { kind: 'other', code: 'other' };
}
