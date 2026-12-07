// Reads and checks every environment variable the service uses, once, at start. A problem stops the service with a
// message that names the variable and never prints its value (the values are secrets or hold one).

export interface Config {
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
  /**
   * The app's one address, from CUBEBI_PUBLIC_URL: exactly http://127.0.0.1:<port> (plan 1.3, D-1.3-a and D-1.3-i).
   * It is also the only origin the CSRF check accepts.
   */
  publicUrl: string;
  /** The 32 bytes of CUBEBI_SESSION_KEY, the key every sealing key is derived from (src/seal.ts). */
  sessionKey: Buffer;
  /**
   * Keycloak's public base, from KEYCLOAK_PUBLIC_URL: exactly CUBEBI_PUBLIC_URL followed by /auth (the proxy forwards
   * /auth on the app's own listener, ADR 0022). Realm cubebi's issuer and its authorization endpoint are under it.
   */
  keycloakPublicUrl: string;
  /** Keycloak inside the network, from KEYCLOAK_URL (http://keycloak:8080/auth): the token, keys and revocation. */
  keycloakUrl: string;
  /** The client secret of bi-platform, from KEYCLOAK_PLATFORM_CLIENT_SECRET (the realm driver's rule). */
  platformClientSecret: string;
}

/**
 * The fields of Config that hold a secret or a value with a secret in it. loadConfig makes them non-enumerable, so a
 * Config that reaches console.log, util.inspect or JSON.stringify by mistake prints none of them (plan 1.3 package 2,
 * keeping the configuration out of everything logged). They are read as usual.
 */
export const SECRET_CONFIG_FIELDS = [
  'cubeApiSecret',
  'appDbUrl',
  'internalToken',
  'sessionKey',
  'platformClientSecret',
] as const satisfies readonly (keyof Config)[];

/** A configuration problem. Its message names the variable and never contains a value. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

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
  const cubeApiSecret = required(env, 'CUBEJS_API_SECRET');
  const appDbUrl = checkDbUrl('APP_DB_URL', required(env, 'APP_DB_URL'));

  const rawPort = env.PORT ?? '8080';
  const port = /^\d{1,5}$/.test(rawPort) ? Number(rawPort) : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError('PORT is malformed: expected a port number from 1 to 65535');
  }

  const cubeUrl = env.CUBE_URL ?? 'http://cube:4000';
  const parsedCube = parseUrl(cubeUrl);
  if (!parsedCube || !['http:', 'https:'].includes(parsedCube.protocol) || parsedCube.hostname === '') {
    throw new ConfigError('CUBE_URL is malformed: expected an http:// or https:// URL such as http://cube:4000');
  }

  const publicUrl = checkPublicUrl(required(env, 'CUBEBI_PUBLIC_URL'));
  const sessionKey = checkSessionKey(required(env, 'CUBEBI_SESSION_KEY'));
  const keycloakPublicUrl = checkKeycloakPublicUrl(required(env, 'KEYCLOAK_PUBLIC_URL'), publicUrl);
  const keycloakUrl = checkKeycloakUrl(required(env, 'KEYCLOAK_URL'));
  const platformClientSecret = checkClientSecret(required(env, 'KEYCLOAK_PLATFORM_CLIENT_SECRET'));

  return hideSecrets({
    port,
    cubeUrl,
    cubeApiSecret,
    appDbUrl,
    internalToken: env.CUBEBI_INTERNAL_TOKEN ?? '',
    extraAllowedHosts: parseHostList(env.CUBEBI_ALLOWED_HOSTS ?? ''),
    publicUrl,
    sessionKey,
    keycloakPublicUrl,
    keycloakUrl,
    platformClientSecret,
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

/** KEYCLOAK_URL: Keycloak inside the network, http://<host>:<port>/auth (the realm driver's shape). Not a secret. */
export function checkKeycloakUrl(value: string): string {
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
export function checkClientSecret(value: string): string {
  if (!/^[A-Za-z0-9._~-]{32,}$/.test(value)) {
    throw new ConfigError(
      'KEYCLOAK_PLATFORM_CLIENT_SECRET is malformed: expected at least 32 letters, digits or . _ ~ - (the value is not printed)',
    );
  }
  return value;
}

/**
 * CUBEBI_PUBLIC_URL: exactly the shape proxy/entrypoint.sh accepts, http://127.0.0.1:<port> with a port from 1 to
 * 65535, no leading zero, not 80 (a browser leaves :80 out of Host and Origin, so nothing would ever match), no path,
 * no trailing slash, no query. https:// waits for task 6.1.5, which changes the proxy and the platform together. The
 * value is not a secret, but the message still does not repeat it.
 */
export function checkPublicUrl(value: string): string {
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
