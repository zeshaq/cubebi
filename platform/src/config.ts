// Reads and checks every environment variable the service uses, once, at start. A problem stops the service with a
// message that names the variable and never prints its value (the values are secrets or hold one).
//
// The identity provider (plan 1.4 package 4, task 1.4.8; ADR 0035): every fact about it that the platform held as a
// constant is a setting here, whose default is that constant, so that with none of the fourteen keys set nothing
// changes. They are read here only and handed to the modules that use them (src/app.ts). An empty value means unset
// (docker-compose.yml passes empty strings). The five addresses come all together or not at all, and are never read
// from a discovery document (D-1.4-o).
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { timeZoneList } from './timeZoneList.js';
import { ROLE_ORDER, type Role } from './roles.js';
import { parseSpendLimits, type SpendLimits } from './spend.js';

export interface Config {
  governed?: import('./governed.js').GovernedSettings & { caCertificates?: string };
  spendLimits?: SpendLimits;
  aiAgentSecret?: string;
  aiProvider?: AiProvider;
  aiMaxRows?: number;
  queryLogRetentionDays?: number;
  chatRetentionDays?: number;
  /** Port the HTTP server listens on inside the container. */
  port: number;
  /** Base URL of the Cube API, without a trailing path (for example http://cube:4000). */
  cubeUrl: string;
  /** Signs the JWTs the service sends to Cube. */
  cubeApiSecret: string;
  /** Connection URL of the bi_app database. */
  appDbUrl: string;
  /** Shared secret of the internal query-log endpoint; empty means the endpoint refuses every request. */
  internalToken: string;
  /** Extra host names the service answers to (lower case, no ports), from CUBEBI_ALLOWED_HOSTS. */
  extraAllowedHosts: string[];
  linkHosts: string[];
  timeZones: string[];
  /**
   * CUBEBI_PUBLIC_URL is the app's canonical address and the only origin the CSRF check accepts.
   */
  publicUrl: string;
  /** The 32 bytes of CUBEBI_SESSION_KEY, the key every sealing key is derived from (src/seal.ts). */
  sessionKey: Buffer;
  /**
   * Keycloak's public base, from KEYCLOAK_PUBLIC_URL: exactly CUBEBI_PUBLIC_URL followed by /auth (the proxy forwards
   * /auth on the app's own listener, ADR 0022). Realm cubebi's issuer and its authorization endpoint are under it.
   */
  keycloakPublicUrl: string;
  /** Internal KEYCLOAK_URL for tokens, keys and revocation. Local TLS pins it to https://keycloak:8443/auth. */
  keycloakUrl: string;
  /** Console links only. The directory reader always contacts the internal Keycloak address. */
  keycloakAdminUrl: string;
  directoryClientSecret: string;
  /** The client secret of bi-platform, from KEYCLOAK_PLATFORM_CLIENT_SECRET (the realm driver's rule). */
  platformClientSecret: string;
  /** The identity provider the platform signs people in with (plan 1.4 package 4): its addresses, client and claims. */
  provider: ProviderSettings;
  /**
   * The client secret sent to the provider (HTTP Basic by default, D-1.4-r): CUBEBI_OIDC_CLIENT_SECRET, else
   * KEYCLOAK_PLATFORM_CLIENT_SECRET (CubeBI's own Keycloak only: with another provider's addresses the key is required).
   */
  oidcClientSecret: string;
  /** CUBEBI_COOKIE_PREFIX (D-1.4-s): names the session cookie, the sign-in cookies and the signed-out marker. */
  cookiePrefix: string;
}

/** The names of the ID-token claims the platform reads (plan 1.4 package 4, D-1.4-p). */
export interface ClaimNames {
  /** The claim that carries the person's groups (CUBEBI_OIDC_GROUPS_CLAIM, default groups). */
  groups: string;
  /** The claim that carries the country (CUBEBI_OIDC_COUNTRY_CLAIM, default country); null: the provider has none. */
  country: string | null;
  /** The claim that carries role names (CUBEBI_OIDC_ROLES_CLAIM, default roles); may be the groups claim. */
  roles: string;
}

/** The provider's name for each of the four roles (CUBEBI_OIDC_ROLE_NAMES, D-1.4-p); by default each role's own name. */
export type RoleNames = Readonly<Record<Role, string>>;

/** Everything the platform knows about the identity provider. Nothing in it is a secret. */
export interface ProviderSettings {
  /** True when the five addresses are CUBEBI_OIDC_*'s (another provider); false: CubeBI's own Keycloak, as before. */
  external: boolean;
  /** The exact iss of its tokens, as written (compared exactly, never normalised). */
  issuer: string;
  /** Where the browser is sent; on the issuer's origin. */
  authorizationUrl: string;
  /** The back channel: the token, keys and revocation addresses. */
  tokenUrl: string;
  jwksUrl: string;
  revocationUrl: string;
  /** The platform's callback, the redirect URI registered with the provider: CUBEBI_PUBLIC_URL + /api/auth/callback. */
  redirectUri: string;
  /** HTTP Basic unless an external HTTPS provider requires credentials in the form body. */
  clientAuth?: 'client_secret_basic' | 'client_secret_post';
  /** CUBEBI_OIDC_CLIENT_ID (default bi-platform). */
  clientId: string;
  /** CUBEBI_OIDC_SCOPES (default openid): the scope asked for, names separated by single spaces. */
  scope: string;
  /**
   * The certificates of CUBEBI_OIDC_CA_FILE (PEM, read at start), or null when the key is unset. When set, the back
   * channel trusts these and no others (src/oidc.ts); no other outbound call's trust changes.
   */
  caCertificates: string | null;
  claims: ClaimNames;
  roleNames: RoleNames;
}

/** CubeBI's own realm and client (keycloak/realm/0001_realm.json): the defaults of the provider's settings. */
export const REALM = 'cubebi';
export const CLIENT_ID = 'bi-platform';
export const DEFAULT_SCOPE = 'openid';
export const DEFAULT_CLAIMS: Readonly<ClaimNames> = { groups: 'groups', country: 'country', roles: 'roles' };
export const DEFAULT_ROLE_NAMES: RoleNames = {
  viewer: 'viewer',
  explorer: 'explorer',
  developer: 'developer',
  admin: 'admin',
};
export const DEFAULT_COOKIE_PREFIX = 'cubebi';

/** Where the platform finds CubeBI's own Keycloak and itself (all from the environment, rule 4 of plan 1.3). */
export interface OidcAddresses {
  /** KEYCLOAK_PUBLIC_URL, for example http://127.0.0.1:18450/auth. */
  keycloakPublicUrl: string;
  /** KEYCLOAK_URL, normally http://keycloak:8080/auth. */
  keycloakUrl: string;
  /** CUBEBI_PUBLIC_URL, for example http://127.0.0.1:18450. */
  publicUrl: string;
}

/** The endpoints of CubeBI's own Keycloak (plan 1.3 package 2 step 2's table), each chosen explicitly. */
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

/**
 * The endpoints of CubeBI's own Keycloak: the issuer and the authorization endpoint under the public base (what the
 * browser reaches through the proxy), the token, keys and revocation endpoints under the internal one.
 */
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

/** The provider settings with none of the keys set: CubeBI's own Keycloak, exactly as before plan 1.4 package 4. */
export function defaultProviderSettings(a: OidcAddresses): ProviderSettings {
  const e = oidcEndpoints(a);
  return {
    external: false,
    issuer: e.issuer,
    authorizationUrl: e.authorization,
    tokenUrl: e.token,
    jwksUrl: e.jwks,
    revocationUrl: e.revocation,
    redirectUri: e.redirectUri,
    clientId: CLIENT_ID,
    scope: DEFAULT_SCOPE,
    caCertificates: null,
    claims: { ...DEFAULT_CLAIMS },
    roleNames: { ...DEFAULT_ROLE_NAMES },
  };
}

/**
 * The fields of Config that hold a secret or a value with a secret in it. loadConfig makes them non-enumerable, so a
 * Config that reaches console.log, util.inspect or JSON.stringify by mistake prints none of them (plan 1.3 package 2,
 * keeping the configuration out of everything logged). They are read as usual.
 */
export const SECRET_CONFIG_FIELDS = [
  'cubeApiSecret',
  'aiAgentSecret',
  'appDbUrl',
  'internalToken',
  'sessionKey',
  'platformClientSecret',
  'oidcClientSecret',
  'directoryClientSecret',
] as const satisfies readonly (keyof Config)[];

/** A configuration problem. Its message names the variable and never contains a value. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

function hasMeasuresSettings(env: Env): boolean {
  return Object.keys(env).some((k) => k.startsWith('CUBEBI_MEASURES_') && env[k]);
}

/** Local Keycloak over TLS is an explicit standalone deployment choice shared with the worker. */
export function localKeycloakTls(env: Env): boolean {
  const flag = env.CUBEBI_LOCAL_KEYCLOAK_TLS;
  if (flag === undefined || flag === '0') return false;
  if (flag !== '1') throw new ConfigError('CUBEBI_LOCAL_KEYCLOAK_TLS must be 0 or 1');
  if (env.CUBEBI_PROXY_TLS !== '1') {
    throw new ConfigError('CUBEBI_LOCAL_KEYCLOAK_TLS requires CUBEBI_PROXY_TLS=1');
  }
  if (hasMeasuresSettings(env)) {
    throw new ConfigError('CUBEBI_LOCAL_KEYCLOAK_TLS is refused in governed mode');
  }
  return true;
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (value === undefined || value === '') throw new ConfigError(`${name} is required but not set`);
  return value;
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** APP_DB_URL must be a postgres:// or postgresql:// URL with a host and a database name. */
export function checkDbUrl(name: string, value: string): string {
  const url = parseUrl(value);
  const database = url ? decodeURIComponentSafe(url.pathname.replace(/^\//, '')) : '';
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname === '' || !database) {
    throw new ConfigError(
      `${name} is malformed: expected postgres://user:password@host:port/database (the value is not printed)`,
    );
  }
  return value;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return '';
  }
}

/** Reads and checks the configuration. Throws ConfigError on the first problem. */
export function loadConfig(env: Env): Config {
  const localTls = localKeycloakTls(env);
  const governed = measuresSettings(env);
  const cubeApiSecret = governed ? '' : required(env, 'CUBEJS_API_SECRET');
  const appDbUrl = checkDbUrl('APP_DB_URL', required(env, 'APP_DB_URL'));

  const rawPort = env.PORT ?? '8080';
  const port = /^\d{1,5}$/.test(rawPort) ? Number(rawPort) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError('PORT is malformed: expected a port number from 1 to 65535');
  }

  const cubeUrl = governed ? '' : (env.CUBE_URL ?? 'http://cube:4000');
  const parsedCube = parseUrl(cubeUrl);
  if (!governed && (!parsedCube || !['http:', 'https:'].includes(parsedCube.protocol) || parsedCube.hostname === '')) {
    throw new ConfigError('CUBE_URL is malformed: expected an http:// or https:// URL such as http://cube:4000');
  }
  const publicUrl = checkPublicUrl(required(env, 'CUBEBI_PUBLIC_URL'), env.CUBEBI_PROXY_TLS);
  const sessionKey = checkSessionKey(required(env, 'CUBEBI_SESSION_KEY'));
  const keycloakPublicUrl = governed ? '' : checkKeycloakPublicUrl(required(env, 'KEYCLOAK_PUBLIC_URL'), publicUrl);
  const keycloakUrl = governed ? '' : checkKeycloakUrl(required(env, 'KEYCLOAK_URL'), localTls);
  const platformClientSecret = governed ? '' : checkClientSecret(required(env, 'KEYCLOAK_PLATFORM_CLIENT_SECRET'));
  const directoryClientSecret = governed
    ? ''
    : checkClientSecret(required(env, 'KEYCLOAK_DIRECTORY_CLIENT_SECRET'), 'KEYCLOAK_DIRECTORY_CLIENT_SECRET');
  const keycloakAdminUrl = governed ? '' : required(env, 'KEYCLOAK_ADMIN_URL');
  const admin = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/auth$/.exec(keycloakAdminUrl);
  if (!governed && (!admin || Number(admin[1]) > 65535 || Number(admin[1]) === 80)) {
    throw new ConfigError('KEYCLOAK_ADMIN_URL is malformed: expected http://127.0.0.1:<port>/auth');
  }
  const { provider, clientSecret } = loadProvider(
    env,
    { keycloakPublicUrl, keycloakUrl, publicUrl },
    platformClientSecret,
  );
  if (
    governed &&
    (!publicUrl.startsWith('https:') ||
      !provider.external ||
      provider.clientAuth !== 'client_secret_post' ||
      !env.CUBEBI_OIDC_CLIENT_ID ||
      provider.scope !== 'openid' ||
      env.AI_ENABLED === 'true')
  ) {
    throw new ConfigError(
      'Governed mode needs HTTPS, external client_secret_post sign-in, a client ID, openid only and AI off',
    );
  }
  const cookiePrefix = checkCookiePrefix(optional(env, 'CUBEBI_COOKIE_PREFIX') ?? DEFAULT_COOKIE_PREFIX);
  // CubeBI's own Keycloak sits behind cubebi-proxy, which removes the app's cookies on the way to it by their names
  // (every cookie whose name starts with cubebi_, proxy/Caddyfile). Another prefix there would hand the app's cookies to
  // Keycloak unseen, so it is refused unless another provider's addresses are set (fail closed; ADR 0035).
  if (cookiePrefix !== DEFAULT_COOKIE_PREFIX && !provider.external) {
    throw new ConfigError(
      "CUBEBI_COOKIE_PREFIX is refused: a prefix other than cubebi needs another provider's five addresses (CubeBI's " +
        'own Keycloak is reached through cubebi-proxy, which removes only cookies named cubebi_ on the way to it)',
    );
  }

  return hideSecrets({
    ...(governed ? { governed } : {}),
    aiProvider: env.AI_ENABLED === 'true' ? parseAiProvider(env.CUBEBI_AI_PROVIDER) : undefined,
    aiMaxRows: env.AI_ENABLED === 'true' ? parseAiRows(env.CUBEBI_AI_ROW_CAP) : undefined,
    queryLogRetentionDays: queryRetention(env.CUBEBI_QUERY_LOG_RETENTION_DAYS),
    chatRetentionDays: parseRetention(env.CUBEBI_AI_CHAT_RETENTION_DAYS),
    ...(env.CUBEBI_AI_LIMIT_USER_DAY_USD || env.CUBEBI_AI_LIMIT_MONTH_USD
      ? { spendLimits: parseSpendLimits(env) }
      : {}),
    aiAgentSecret:
      env.AI_ENABLED === 'true' && /^[!-~]{32,}$/.test(env.AI_AGENT_SECRET ?? '') ? env.AI_AGENT_SECRET : undefined,
    port,
    cubeUrl,
    cubeApiSecret,
    appDbUrl,
    internalToken: governed ? '' : (env.CUBEBI_INTERNAL_TOKEN ?? ''),
    extraAllowedHosts: frontHosts(env, publicUrl),
    linkHosts: parseLinkHosts(env, publicUrl),
    timeZones: configuredTimeZones(env.CUBEBI_TIME_ZONES),
    publicUrl,
    sessionKey,
    keycloakPublicUrl,
    keycloakUrl,
    platformClientSecret,
    directoryClientSecret,
    keycloakAdminUrl,
    provider,
    oidcClientSecret: clientSecret,
    cookiePrefix,
  });
}

/** Makes the secret fields of a Config non-enumerable (SECRET_CONFIG_FIELDS); answers the same object. */
export function hideSecrets(config: Config): Config {
  for (const field of SECRET_CONFIG_FIELDS) {
    Object.defineProperty(config, field, { value: config[field], enumerable: false, writable: false });
  }
  return config;
}

/**
 * KEYCLOAK_PUBLIC_URL: exactly CUBEBI_PUBLIC_URL + '/auth'. Both come from the anchors of docker-compose.yml (rule 4 of
 * plan 1.3), and the proxy answers /auth only on the one address, so any other value is a mistake. Not a secret.
 */
export function checkKeycloakPublicUrl(value: string, publicUrl: string): string {
  if (value !== `${publicUrl}/auth`) {
    throw new ConfigError('KEYCLOAK_PUBLIC_URL is malformed: expected exactly CUBEBI_PUBLIC_URL followed by /auth');
  }
  return value;
}

/** The local TLS listener has a fixed network name, port and path. */
export function checkKeycloakUrl(value: string, localTls = false): string {
  if (localTls) {
    if (value !== 'https://keycloak:8443/auth') {
      throw new ConfigError('KEYCLOAK_URL must match the internal Keycloak TLS listener');
    }
    return value;
  }
  const m = /^http:\/\/[a-z0-9.-]+:([1-9][0-9]{0,4})\/auth$/.exec(value);
  if (!m || Number(m[1]) > 65535) {
    throw new ConfigError(
      'KEYCLOAK_URL is malformed: expected http://<host>:<port>/auth, such as http://keycloak:8080/auth',
    );
  }
  return value;
}

/**
 * KEYCLOAK_PLATFORM_CLIENT_SECRET: at least 32 letters, digits or . _ ~ - (the realm driver's rule, which sets it on
 * the client bi-platform; scripts/init-env.sh makes one). The message never repeats the value.
 */
export function checkClientSecret(value: string, name = 'KEYCLOAK_PLATFORM_CLIENT_SECRET'): string {
  if (!/^[A-Za-z0-9._~-]{32,}$/.test(value)) {
    throw new ConfigError(
      `${name} is malformed: expected at least 32 letters, digits or . _ ~ - (the value is not printed)`,
    );
  }
  return value;
}

// Match the proxy entry point. Never accept an origin that a browser would normalise to another Host.
export function checkPublicUrl(value: string, tls = '0'): string {
  if (tls === '1') return checkHttpsOrigin(value);
  if (tls !== '0') throw new ConfigError('CUBEBI_PROXY_TLS must be 0 or 1');
  const m = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(value);
  const port = m ? Number(m[1]) : NaN;
  if (!m || port > 65535 || port === 80) {
    throw new ConfigError(
      'CUBEBI_PUBLIC_URL is malformed: expected exactly http://127.0.0.1:<port> (a port from 1 to 65535 other than 80, ' +
        'no leading zero, no path, no trailing slash, no query)',
    );
  }
  return value;
}

/** CUBEBI_SESSION_KEY: exactly 64 hexadecimal characters (32 bytes; scripts/init-env.sh makes it with rand 32). */
export function checkSessionKey(value: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new ConfigError(
      'CUBEBI_SESSION_KEY is malformed: expected exactly 64 hexadecimal characters (the value is not printed)',
    );
  }
  return Buffer.from(value, 'hex');
}

/** The configuration of the migration runner (src/migrate.ts): APP_DB_URL and nothing else. */
export interface MigrateConfig {
  /** Connection URL of the bi_app database; the runner connects as the role it names. */
  appDbUrl: string;
}

/**
 * Reads the runner's configuration. It reads APP_DB_URL only, so the cubebi-migrate container needs no other
 * variable and no other secret. Throws ConfigError, which never holds the value.
 */
export function loadMigrateConfig(env: Env): MigrateConfig {
  return { appDbUrl: checkDbUrl('APP_DB_URL', required(env, 'APP_DB_URL')) };
}

/** CUBEBI_ALLOWED_HOSTS: comma-separated, trimmed, lower-cased, empty entries dropped. */
export function parseHostList(raw: string): string[] {
  return raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

// ---- The identity provider (plan 1.4 package 4, task 1.4.8; ADR 0035) -----------------------------------------------

/** An optional key: its value, or undefined when it is unset or empty (docker-compose.yml passes empty strings). */
function optional(env: Env, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

/** The five addresses of another provider, all set or none (D-1.4-o). */
export const PROVIDER_ADDRESS_KEYS = [
  'CUBEBI_OIDC_ISSUER',
  'CUBEBI_OIDC_AUTHORIZATION_URL',
  'CUBEBI_OIDC_TOKEN_URL',
  'CUBEBI_OIDC_JWKS_URL',
  'CUBEBI_OIDC_REVOCATION_URL',
] as const;

/**
 * An address with no user part, query or fragment, parsed; null when it is not an absolute URL or has one of them. The
 * raw text is checked for '?' and '#' too, so an empty query or fragment ("…/x?") is refused as well, and for spaces and
 * control characters, which the URL parser would trim or drop while the raw value (the issuer is used as written) keeps
 * them.
 */
function plainUrl(value: string): URL | null {
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(value)) return null;
  const url = parseUrl(value);
  if (!url || url.username !== '' || url.password !== '' || value.includes('?') || value.includes('#')) return null;
  return url;
}

/**
 * The issuer and the authorization address (what the browser is sent to): absolute, no user part, query or fragment;
 * https, or http only on host 127.0.0.1 (the copies and the tests). The value is used as written.
 */
export function checkFrontUrl(name: string, value: string): string {
  const url = plainUrl(value);
  const ok = url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === '127.0.0.1'));
  if (!ok) {
    throw new ConfigError(
      `${name} is malformed: expected an absolute https:// address (http:// only on 127.0.0.1) with no user part, ` +
        'query or fragment (the value is not printed)',
    );
  }
  return value;
}

/**
 * A back-channel address (token, keys, revocation): absolute, no user part, query or fragment; https for any host, or
 * http only for a single-label host name that begins with a letter (a container name on the stack's own network). An
 * all-digit or 0x… label is an address to the URL parser (it becomes dotted) and is refused.
 */
export function checkBackChannelUrl(name: string, value: string): string {
  const url = plainUrl(value);
  const ok =
    url !== null && (url.protocol === 'https:' || (url.protocol === 'http:' && /^[a-z][a-z0-9-]*$/.test(url.hostname)));
  if (!ok) {
    throw new ConfigError(
      `${name} is malformed: expected an absolute https:// address, or http:// to a single-label container name that ` +
        'begins with a letter, with no user part, query or fragment (the value is not printed)',
    );
  }
  return value;
}

/** The client id and the claim names: 1 to 255 letters, digits, _, - and . (a claim name is one top-level key). */
export function checkIdentifier(name: string, value: string): string {
  if (!/^[A-Za-z0-9_.-]{1,255}$/.test(value)) {
    throw new ConfigError(
      `${name} is malformed: expected 1 to 255 letters, digits, _, - or . (the value is not printed)`,
    );
  }
  return value;
}

/** CUBEBI_COOKIE_PREFIX: a letter, then letters, digits and _, at most 32 (so never __, which browsers reserve). */
export function checkCookiePrefix(value: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(value)) {
    throw new ConfigError(
      'CUBEBI_COOKIE_PREFIX is malformed: expected a letter followed by letters, digits or _, at most 32 characters',
    );
  }
  return value;
}

/**
 * CUBEBI_OIDC_SCOPES: names separated by single spaces, each of lower-case letters, digits, _, ., : and -; openid must
 * be among them and offline_access is refused (D-1.3-l: no offline token).
 */
export function checkScopes(value: string): string {
  if (!/^[a-z0-9_.:-]+( [a-z0-9_.:-]+)*$/.test(value)) {
    throw new ConfigError(
      'CUBEBI_OIDC_SCOPES is malformed: expected scope names of lower-case letters, digits, _, ., : or - separated by ' +
        'single spaces',
    );
  }
  const names = value.split(' ');
  if (!names.includes('openid')) throw new ConfigError('CUBEBI_OIDC_SCOPES is refused: it must include openid');
  if (names.includes('offline_access')) {
    throw new ConfigError('CUBEBI_OIDC_SCOPES is refused: offline_access is not allowed (no offline tokens, D-1.3-l)');
  }
  return value;
}

/** A provider's role name: 1 to 64 characters of letters, digits, _, - and ., with an optional leading /. */
const ROLE_NAME = /^(?=.{1,64}$)\/?[A-Za-z0-9_.-]+$/;

/**
 * CUBEBI_OIDC_ROLE_NAMES: exactly four pairs role=name separated by commas, in any order, naming each of viewer,
 * explorer, developer and admin once, with four different names (D-1.4-p).
 */
export function checkRoleNames(value: string): RoleNames {
  const bad = (why: string): ConfigError =>
    new ConfigError(
      `CUBEBI_OIDC_ROLE_NAMES is malformed: ${why}; expected viewer=<name>,explorer=<name>,developer=<name>,` +
        'admin=<name> (in any order; each name 1 to 64 letters, digits, _, - or ., with an optional leading /)',
    );
  const pairs = value.split(',');
  if (pairs.length !== 4) throw bad('not exactly four pairs');
  const names: Partial<Record<Role, string>> = {};
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    const role = eq < 0 ? '' : pair.slice(0, eq);
    const name = eq < 0 ? '' : pair.slice(eq + 1);
    if (!(ROLE_ORDER as readonly string[]).includes(role)) throw bad('a pair does not name one of the four roles');
    if (names[role as Role] !== undefined) throw bad('a role is named twice');
    if (!ROLE_NAME.test(name)) throw bad('a name has another character or length');
    names[role as Role] = name;
  }
  const values = Object.values(names);
  if (new Set(values).size !== 4) throw bad('two roles have the same name');
  return names as RoleNames;
}

/**
 * CUBEBI_OIDC_CA_FILE: a PEM file that can be read and holds at least one certificate, every certificate block in it
 * parsing. Answers the certificate blocks only (nothing else of the file is kept). The message never names the path.
 */
export function readCaFile(path: string, name = 'CUBEBI_OIDC_CA_FILE'): string {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new ConfigError(name + ' cannot be read (the value is not printed)');
  }
  const blocks = text.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  if (blocks.length === 0) throw new ConfigError(name + ' holds no PEM certificate');
  for (const block of blocks) {
    try {
      new X509Certificate(block);
    } catch {
      throw new ConfigError(name + ' holds a certificate that does not parse');
    }
  }
  return `${blocks.join('\n')}\n`;
}

/** The worker also calls loadProvider directly, without loadConfig's address and cookie checks. */
function checkLocalTlsSettings(env: Env, own: OidcAddresses): void {
  const publicUrl = checkHttpsOrigin(required(env, 'CUBEBI_PUBLIC_URL'));
  const publicBase = checkKeycloakPublicUrl(required(env, 'KEYCLOAK_PUBLIC_URL'), publicUrl);
  const internalBase = required(env, 'KEYCLOAK_URL');
  if (own.publicUrl !== publicUrl || own.keycloakPublicUrl !== publicBase || own.keycloakUrl !== internalBase) {
    throw new ConfigError(
      'Local provider addresses must match CUBEBI_PUBLIC_URL, KEYCLOAK_PUBLIC_URL and KEYCLOAK_URL',
    );
  }
  if (env.CUBEBI_COOKIE_PREFIX && env.CUBEBI_COOKIE_PREFIX !== DEFAULT_COOKIE_PREFIX) {
    throw new ConfigError('CUBEBI_COOKIE_PREFIX must be cubebi with CUBEBI_LOCAL_KEYCLOAK_TLS');
  }
  for (const key of Object.keys(env)) {
    if (key.startsWith('CUBEBI_OIDC_') && key !== 'CUBEBI_OIDC_CA_FILE' && env[key]) {
      throw new ConfigError(`${key} is refused with CUBEBI_LOCAL_KEYCLOAK_TLS`);
    }
  }
}

/**
 * Reads the provider's settings and the client secret (plan 1.4 package 4, steps 2 and 3). With none of the keys set,
 * the result is defaultProviderSettings and the secret KEYCLOAK_PLATFORM_CLIENT_SECRET: nothing changes.
 */
export function loadProvider(
  env: Env,
  own: OidcAddresses,
  keycloakClientSecret: string,
): { provider: ProviderSettings; clientSecret: string } {
  const localTls = localKeycloakTls(env);
  if (localTls) checkLocalTlsSettings(env, own);
  const set = PROVIDER_ADDRESS_KEYS.filter((k) => optional(env, k) !== undefined);
  if (set.length > 0 && set.length < PROVIDER_ADDRESS_KEYS.length) {
    const missing = PROVIDER_ADDRESS_KEYS.filter((k) => optional(env, k) === undefined);
    throw new ConfigError(
      `the provider's five addresses are set together or not at all: ${missing.join(', ')} not set while ` +
        `${set.join(', ')} ${set.length === 1 ? 'is' : 'are'}`,
    );
  }
  const base = defaultProviderSettings(own);
  let provider: ProviderSettings = base;
  if (set.length === PROVIDER_ADDRESS_KEYS.length) {
    const issuer = checkFrontUrl('CUBEBI_OIDC_ISSUER', required(env, 'CUBEBI_OIDC_ISSUER'));
    const authorizationUrl = checkFrontUrl(
      'CUBEBI_OIDC_AUTHORIZATION_URL',
      required(env, 'CUBEBI_OIDC_AUTHORIZATION_URL'),
    );
    if (new URL(authorizationUrl).origin !== new URL(issuer).origin) {
      throw new ConfigError("CUBEBI_OIDC_AUTHORIZATION_URL is refused: it must lie on CUBEBI_OIDC_ISSUER's origin");
    }
    provider = {
      ...base,
      external: true,
      issuer,
      authorizationUrl,
      tokenUrl: checkBackChannelUrl('CUBEBI_OIDC_TOKEN_URL', required(env, 'CUBEBI_OIDC_TOKEN_URL')),
      jwksUrl: checkBackChannelUrl('CUBEBI_OIDC_JWKS_URL', required(env, 'CUBEBI_OIDC_JWKS_URL')),
      revocationUrl: checkBackChannelUrl('CUBEBI_OIDC_REVOCATION_URL', required(env, 'CUBEBI_OIDC_REVOCATION_URL')),
    };
  }

  if (!provider.external && own.keycloakUrl) checkKeycloakUrl(own.keycloakUrl, localTls);
  if (own.publicUrl.startsWith('https:')) checkHttpsProvider(provider, localTls);

  const auth = optional(env, 'CUBEBI_OIDC_CLIENT_AUTH');
  if (auth !== undefined && auth !== 'client_secret_basic' && auth !== 'client_secret_post') {
    throw new ConfigError('CUBEBI_OIDC_CLIENT_AUTH must be client_secret_basic or client_secret_post');
  }
  if (auth === 'client_secret_post') {
    if (
      !provider.external ||
      [provider.tokenUrl, provider.revocationUrl].some((u) => new URL(u).protocol !== 'https:')
    ) {
      throw new ConfigError(
        'CUBEBI_OIDC_CLIENT_AUTH requires an external provider with HTTPS token and revocation URLs',
      );
    }
    provider.clientAuth = auth;
  }

  const rawSecret = optional(env, 'CUBEBI_OIDC_CLIENT_SECRET');
  if (provider.external && rawSecret === undefined) {
    throw new ConfigError(
      "CUBEBI_OIDC_CLIENT_SECRET is required when the provider's addresses are set (the Keycloak client's secret is " +
        'never sent to another provider)',
    );
  }
  const clientSecret =
    rawSecret === undefined ? keycloakClientSecret : checkClientSecret(rawSecret, 'CUBEBI_OIDC_CLIENT_SECRET');

  const clientIdRaw = optional(env, 'CUBEBI_OIDC_CLIENT_ID');
  const scopeRaw = optional(env, 'CUBEBI_OIDC_SCOPES');
  const groupsRaw = optional(env, 'CUBEBI_OIDC_GROUPS_CLAIM');
  const countryRaw = optional(env, 'CUBEBI_OIDC_COUNTRY_CLAIM');
  const rolesRaw = optional(env, 'CUBEBI_OIDC_ROLES_CLAIM');
  const roleNamesRaw = optional(env, 'CUBEBI_OIDC_ROLE_NAMES');
  const caFile = localTls ? required(env, 'CUBEBI_OIDC_CA_FILE') : optional(env, 'CUBEBI_OIDC_CA_FILE');

  let caCertificates: string | null = null;
  if (caFile !== undefined) {
    const backChannel = [provider.tokenUrl, provider.jwksUrl, provider.revocationUrl];
    if (!backChannel.some((u) => new URL(u).protocol === 'https:')) {
      throw new ConfigError(
        'CUBEBI_OIDC_CA_FILE is refused: no back-channel address in use is https (a certificate file with http ' +
          'addresses only is a mistake)',
      );
    }
    caCertificates = readCaFile(caFile);
  }

  return {
    provider: {
      ...provider,
      clientId: clientIdRaw === undefined ? CLIENT_ID : checkIdentifier('CUBEBI_OIDC_CLIENT_ID', clientIdRaw),
      scope: scopeRaw === undefined ? DEFAULT_SCOPE : checkScopes(scopeRaw),
      caCertificates,
      claims: {
        groups:
          groupsRaw === undefined ? DEFAULT_CLAIMS.groups : checkIdentifier('CUBEBI_OIDC_GROUPS_CLAIM', groupsRaw),
        country:
          countryRaw === undefined
            ? DEFAULT_CLAIMS.country
            : countryRaw === '-'
              ? null
              : checkIdentifier('CUBEBI_OIDC_COUNTRY_CLAIM', countryRaw),
        roles: rolesRaw === undefined ? DEFAULT_CLAIMS.roles : checkIdentifier('CUBEBI_OIDC_ROLES_CLAIM', rolesRaw),
      },
      roleNames: roleNamesRaw === undefined ? { ...DEFAULT_ROLE_NAMES } : checkRoleNames(roleNamesRaw),
    },
    clientSecret,
  };
}

// Public destinations for model links. An empty configuration permits no external sites.
function parseLinkHosts(env: Env, publicUrl: string): string[] {
  const raw = env.CUBEBI_LINK_HOSTS?.trim();
  if (!raw) return [];
  const own = frontHosts(env, publicUrl);
  const hosts = raw.split(',').map((h) => h.trim().toLowerCase());
  if (hosts.length > 50) throw new ConfigError('CUBEBI_LINK_HOSTS accepts up to 50 hosts');
  for (const [i, host] of hosts.entries()) {
    const [name] = host.split(':');
    const url = parseUrl('https://' + host);
    if (
      !name ||
      name.length > 253 ||
      !/^[a-z0-9.-]+(?::[1-9][0-9]{0,4})?$/.test(host) ||
      !url ||
      url.host !== host ||
      !name.includes('.') ||
      own.includes(name) ||
      name.endsWith('.localhost') ||
      name.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      /\.[0-9]+$/.test(name)
    ) {
      throw new ConfigError('CUBEBI_LINK_HOSTS invalid host at position ' + (i + 1));
    }
  }
  return [...new Set(hosts)];
}

function configuredTimeZones(raw: string | undefined): string[] {
  try {
    return timeZoneList(raw);
  } catch {
    throw new ConfigError('CUBEBI_TIME_ZONES requires UTC and at most 16 distinct time zone names');
  }
}

export function parseAiRows(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 100;
  if (!/^(?:[1-9]\d?|100)$/.test(raw)) throw new ConfigError('CUBEBI_AI_ROW_CAP must be an integer from 1 to 100');
  return Number(raw);
}

function queryRetention(value: string | undefined): number {
  if (!value) return 30;
  if (!/^[1-9][0-9]{0,3}$/.test(value) || Number(value) > 3650)
    throw new ConfigError('CUBEBI_QUERY_LOG_RETENTION_DAYS must be empty or 1 to 3650');
  return Number(value);
}

export function parseRetention(value: string | undefined) {
  if (!value) return undefined;
  if (!/^[1-9][0-9]{0,3}$/.test(value) || Number(value) > 3650)
    throw new ConfigError('CUBEBI_AI_CHAT_RETENTION_DAYS must be empty or 1 to 3650');
  return Number(value);
}

// Keep the development allow-list unchanged. The TLS front accepts one authority, derived from its origin.
function frontHosts(env: Env, publicUrl: string): string[] {
  if (!publicUrl.startsWith('https:')) return parseHostList(env.CUBEBI_ALLOWED_HOSTS ?? '');
  const { hostname } = new URL(publicUrl);
  if (env.CUBEBI_ALLOWED_HOSTS && env.CUBEBI_ALLOWED_HOSTS !== hostname) {
    throw new ConfigError('CUBEBI_ALLOWED_HOSTS must be empty or match the HTTPS host exactly');
  }
  return [hostname];
}

function measuresSettings(env: Env): Config['governed'] {
  if (!hasMeasuresSettings(env)) return undefined;
  const origin = checkHttpsOrigin(required(env, 'CUBEBI_MEASURES_URL'), 'CUBEBI_MEASURES_URL');
  const audience = required(env, 'CUBEBI_MEASURES_AUDIENCE');
  const scope = required(env, 'CUBEBI_MEASURES_SCOPE');
  const limit = required(env, 'CUBEBI_MEASURES_PER_PERSON');
  if (
    !/^[!-~]{1,256}$/.test(audience) ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(scope) ||
    !/^(?:[1-9]|[12][0-9]|3[0-2])$/.test(limit)
  ) {
    throw new ConfigError('Invalid measures audience, single scope or per-person concurrency (1 to 32)');
  }
  const ca = env.CUBEBI_MEASURES_CA_FILE;
  return {
    origin,
    audience,
    scope,
    perPerson: Number(limit),
    ...(ca ? { caCertificates: readCaFile(ca, 'CUBEBI_MEASURES_CA_FILE') } : {}),
  };
}

function checkHttpsOrigin(value: string, name = 'CUBEBI_PUBLIC_URL'): string {
  const url = parseUrl(value);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.origin !== value ||
    url.hostname.length > 253 ||
    !url.hostname.includes('.') ||
    /\.(?:localhost|[0-9]+)$/.test(url.hostname) ||
    url.hostname.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    url.port === '0'
  ) {
    throw new ConfigError(name + ' must be a canonical HTTPS origin with a lower-case DNS name');
  }
  return value;
}

function checkHttpsProvider(provider: ProviderSettings, localTls: boolean): void {
  const urls = [
    provider.issuer,
    provider.authorizationUrl,
    provider.tokenUrl,
    provider.jwksUrl,
    provider.revocationUrl,
  ];
  if (provider.external === localTls || urls.some((url) => new URL(url).protocol !== 'https:')) {
    if (localTls) throw new ConfigError('CUBEBI_LOCAL_KEYCLOAK_TLS requires five local HTTPS provider addresses');
    throw new ConfigError('CUBEBI_PROXY_TLS requires an external provider with five HTTPS CUBEBI_OIDC addresses');
  }
}

export type AiProvider = 'anthropic' | 'deepseek' | 'openai';

export function parseAiProvider(value: string | undefined): AiProvider {
  if (value === undefined || value === 'anthropic') return 'anthropic';
  if (value === 'deepseek' || value === 'openai') return value;
  throw new ConfigError('CUBEBI_AI_PROVIDER must be anthropic, deepseek or openai');
}
