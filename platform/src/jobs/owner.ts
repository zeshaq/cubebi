import type { ReadableStreamReadResult } from 'node:stream/web';
import { REALM, loadProvider, localKeycloakTls, type Config } from '../config.js';
import { knownClaims } from '../directory.js';
import { directoryFetch, type DirectoryFetch, type DirectoryOptions } from '../directoryTransport.js';
import { COUNTRY_CLAIM, GROUPS_CLAIM, countryFromClaim, groupsFromClaim } from '../cubeIdentity.js';
import { ROLES_CLAIM, rolesFromClaim } from '../roles.js';

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const MAX_BYTES = 256 * 1024;
const MAX_GROUPS = 100;
type Row = Record<string, unknown>;

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid directory response');
}

function object(value: unknown): Row {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Row;
}

function text(value: unknown): string {
  check(typeof value === 'string' && value.trim() !== '' && !/[\r\n\0]/.test(value));
  return value;
}

async function read(
  send: DirectoryFetch,
  url: string,
  init: DirectoryOptions,
  deadline: AbortSignal,
): Promise<unknown> {
  deadline.throwIfAborted();
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(5000)]);
  const response = await send(url, { ...init, redirect: 'error', signal });
  if (
    response.status !== 200 ||
    !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
    Number(response.headers.get('content-length')) > MAX_BYTES
  ) {
    await response.body?.cancel();
    throw new Error('Directory request failed');
  }

  // Count decoded bytes too. A response can be compressed or have no Content-Length.
  check(response.body);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let size = 0;
  for (;;) {
    const chunk: ReadableStreamReadResult<Uint8Array> = await reader.read();
    signal.throwIfAborted();
    if (chunk.done) break;
    if (size + chunk.value.length > MAX_BYTES) {
      await reader.cancel();
      throw new Error('Directory response too large');
    }
    bytes.set(chunk.value, size);
    size += chunk.value.length;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
}

function countryOf(user: Row): string | null {
  if (user.attributes === undefined) return null;
  const values = object(user.attributes).country;
  if (values === undefined) return null;
  check(Array.isArray(values) && values.length === 1);
  return countryFromClaim(text(values[0]));
}

function verifiedEmail(user: Row): string | null {
  if (user.emailVerified !== true || user.email == null || user.email === '') return null;
  const email = text(user.email);
  check(/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(email));
  return email;
}

/** Internal distinction for the worker. Keep the public error identical. */
export class DisabledOwnerError extends Error {
  constructor() {
    super('Owner unavailable');
  }
}

/** Resolve a standalone Keycloak job owner afresh, using only the directory service account. */
export async function resolveOwner(
  config: Pick<Config, 'keycloakUrl' | 'directoryClientSecret'>,
  sub: string,
  signal: AbortSignal,
  send: DirectoryFetch = fetch,
): Promise<{ userSub: string; claims: Record<string, unknown>; viewAs: null; email: string | null }> {
  let disabled = false;
  try {
    check(typeof sub === 'string' && UUID.test(sub));
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
    const credentials = Buffer.from('bi-directory:' + text(config.directoryClientSecret)).toString('base64');
    const token = object(
      await read(
        send,
        config.keycloakUrl + '/realms/' + REALM + '/protocol/openid-connect/token',
        {
          method: 'POST',
          headers: { Authorization: 'Basic ' + credentials },
          body: new URLSearchParams({ grant_type: 'client_credentials' }),
        },
        deadline,
      ),
    );
    check(typeof token.expires_in === 'number' && Number.isSafeInteger(token.expires_in) && token.expires_in > 0);
    const headers = { Authorization: 'Bearer ' + text(token.access_token) };
    const url = config.keycloakUrl + '/admin/realms/' + REALM + '/users/' + sub;
    const get = (suffix: string) => read(send, url + suffix, { method: 'GET', headers }, deadline);

    const user = object(await get(''));
    check(user.id === sub && user.serviceAccountClientId == null);
    const country = countryOf(user);
    const email = verifiedEmail(user);
    deadline.throwIfAborted();
    disabled = user.enabled === false;
    check(user.enabled === true);

    // Fetch one extra membership so a truncated page can never become a job identity.
    const memberships = await get('/groups?first=0&max=' + (MAX_GROUPS + 1) + '&briefRepresentation=false');
    check(Array.isArray(memberships) && memberships.length <= MAX_GROUPS);
    const paths = memberships.map((item) => {
      const path = text(object(item).path);
      check(path.startsWith('/') && !path.endsWith('/') && !path.includes('//'));
      return path;
    });
    const { groups, problem } = groupsFromClaim(paths);
    check(!problem);

    const mappings = await get('/role-mappings/realm/composite');
    check(Array.isArray(mappings));
    const roles = rolesFromClaim(
      mappings.map((item) => {
        const role = object(item);
        check(role.clientRole === undefined || role.clientRole === false);
        return text(role.name);
      }),
    );
    deadline.throwIfAborted();
    return {
      userSub: sub,
      claims: { [GROUPS_CLAIM]: groups, [COUNTRY_CLAIM]: country, [ROLES_CLAIM]: roles },
      viewAs: null,
      email,
    };
  } catch {
    // Fetch errors, abort reasons and parse failures may contain private directory data.
    if (disabled) throw new DisabledOwnerError();
    throw new Error('Owner unavailable');
  }
}

export function jobDirectory(env: NodeJS.ProcessEnv) {
  const origin = env.CUBEBI_PUBLIC_URL;
  const keycloakUrl = localKeycloakTls(env) ? 'https://keycloak:8443/auth' : 'http://keycloak:8080/auth';
  if (!origin || env.CUBEBI_OIDC_ISSUER || env.CUBEBI_MEASURES_URL || env.KEYCLOAK_URL !== keycloakUrl)
    throw Error('Delivery requires the standalone directory');
  const { provider } = loadProvider(env, { publicUrl: origin, keycloakPublicUrl: origin + '/auth', keycloakUrl }, '');
  if (provider.external || !knownClaims(provider)) throw Error('Delivery requires the standalone directory');
  const send = directoryFetch(provider);
  const directory = {
    keycloakUrl,
    directoryClientSecret: env.KEYCLOAK_DIRECTORY_CLIENT_SECRET ?? '',
  };
  return { origin, provider, send, directory };
}
