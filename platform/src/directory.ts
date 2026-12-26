// A read-only Keycloak client. Nothing received from Keycloak is logged or copied wholesale into a response.
import { writeAuthLog, type AuthLogSink } from './authLog.js';
import { CLIENT_ID, DEFAULT_CLAIMS, DEFAULT_SCOPE, REALM, type Config, type ProviderSettings } from './config.js';
import { countryFromClaim, groupsFromClaim } from './cubeIdentity.js';
import { directoryFetch, type DirectoryFetch, type DirectoryOptions } from './directoryTransport.js';
import { HttpError } from './errors.js';
import { ROLE_ORDER, rolesFromClaim, effectiveRole } from './roles.js';

type Failure = 'timeout' | 'network' | 'token_refused' | 'forbidden' | 'bad_answer';
class DirectoryFailure extends Error {
  readonly code: Failure;
  constructor(code: Failure = 'bad_answer') {
    super(code);
    this.code = code;
  }
}
const notFound = () => new HttpError(404, 'Not found');
type Row = Record<string, unknown>;
function object(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DirectoryFailure();
  return value as Row;
}
function rows(value: unknown): Row[] {
  if (!Array.isArray(value)) throw new DirectoryFailure();
  return value.map(object);
}
function text(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new DirectoryFailure();
  return value;
}
function optional(value: unknown): string | null {
  return value == null || value === '' ? null : text(value);
}
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function idOf(item: Row) {
  const id = text(item.id);
  if (!UUID.test(id)) throw new DirectoryFailure();
  return id;
}
function countries(item: Row): string[] {
  if (item.attributes == null) return [];
  const value = object(item.attributes).country;
  if (value == null) return [];
  if (!Array.isArray(value)) throw new DirectoryFailure();
  return value.map(text);
}
function person(item: Row) {
  if (item.serviceAccountClientId != null) throw notFound();
  if (typeof item.enabled !== 'boolean') throw new DirectoryFailure();
  return {
    id: idOf(item),
    username: text(item.username),
    name: [optional(item.firstName), optional(item.lastName)].filter(Boolean).join(' '),
    email: optional(item.email),
    enabled: item.enabled,
    country: countryFromClaim(countries(item)[0]),
  };
}
function group(item: Row) {
  return { id: idOf(item), name: text(item.name), path: text(item.path) };
}
export function knownClaims(provider: ProviderSettings) {
  const { clientId, scope, claims, roleNames } = provider;
  return (
    clientId === CLIENT_ID &&
    scope === DEFAULT_SCOPE &&
    claims.roles === DEFAULT_CLAIMS.roles &&
    claims.groups === DEFAULT_CLAIMS.groups &&
    claims.country === DEFAULT_CLAIMS.country &&
    ROLE_ORDER.every((role) => roleNames[role] === role)
  );
}
export interface Page {
  first: number;
  limit: number;
  search?: string;
}
type Token = { value: string; renewAt: number };
type Settings = Pick<Config, 'provider' | 'directoryClientSecret' | 'keycloakUrl' | 'keycloakAdminUrl'>;
export type DirectoryArea = 'people' | 'groups';

export class Directory {
  private token?: Token;
  private renewing?: Promise<Token>;
  private readonly config: Settings;
  private readonly log: AuthLogSink;
  private readonly send: DirectoryFetch;
  constructor(config: Settings, log: AuthLogSink, send: DirectoryFetch = directoryFetch(config.provider)) {
    this.config = config;
    this.log = log;
    this.send = send;
  }
  private async call(
    url: string,
    init: DirectoryOptions,
    deadline: number,
  ): Promise<{ status: number; body: unknown }> {
    const remaining = Math.min(5000, deadline - Date.now());
    if (remaining <= 0) throw new DirectoryFailure('timeout');
    const signal = AbortSignal.timeout(remaining);
    try {
      const result = await this.send(url, { ...init, redirect: 'manual', signal });
      if (result.status !== 200) {
        await result.body?.cancel();
        return { status: result.status, body: null };
      }
      if (!/^application\/json(?:;|$)/i.test(result.headers.get('content-type') ?? '')) {
        await result.body?.cancel();
        throw new DirectoryFailure();
      }
      return { status: result.status, body: await result.json() };
    } catch (e) {
      if (signal.aborted) throw new DirectoryFailure('timeout');
      if (e instanceof DirectoryFailure || e instanceof SyntaxError) throw new DirectoryFailure();
      throw new DirectoryFailure('network');
    }
  }
  private async renew(): Promise<Token> {
    const start = Date.now();
    const credentials = Buffer.from('bi-directory:' + this.config.directoryClientSecret).toString('base64');
    const { status, body } = await this.call(
      this.config.keycloakUrl + '/realms/' + REALM + '/protocol/openid-connect/token',
      {
        method: 'POST',
        headers: { Authorization: 'Basic ' + credentials },
        body: new URLSearchParams({ grant_type: 'client_credentials' }),
      },
      start + 5000,
    );
    if (status !== 200) throw new DirectoryFailure('token_refused');
    const response = object(body);
    const seconds = response.expires_in;
    if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0) throw new DirectoryFailure();
    this.token = { value: text(response.access_token), renewAt: start + 1000 * (seconds - Math.min(30, seconds / 2)) };
    return this.token;
  }
  // A late 401 must not discard a newer token. Each caller has its own deadline while awaiting a shared renewal.
  private async current(deadline: number): Promise<Token> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new DirectoryFailure('timeout');
    if (this.token && this.token.renewAt > Date.now()) return this.token;
    this.renewing ??= this.renew().finally(() => {
      this.renewing = undefined;
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.renewing,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new DirectoryFailure('timeout')), remaining);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  private async get(path: string, deadline: number, params: Record<string, string> = {}): Promise<unknown> {
    const url = new URL(this.config.keycloakUrl + '/admin/realms/' + REALM + '/' + path);
    url.search = new URLSearchParams(params).toString();
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.current(deadline);
      const { status, body } = await this.call(
        url.href,
        { method: 'GET', headers: { Authorization: 'Bearer ' + token.value } },
        deadline,
      );
      if (status === 200) return body;
      if (status === 404) throw notFound();
      if (status === 401) {
        if (this.token === token) this.token = undefined;
        if (!attempt) continue;
      }
      throw new DirectoryFailure(status === 401 || status === 403 ? 'forbidden' : 'bad_answer');
    }
    throw new DirectoryFailure('forbidden');
  }

  async read(area: DirectoryArea, id: string | undefined, page: Page) {
    if (this.config.provider.external) throw new HttpError(501, 'People are managed in your identity provider');
    if (id !== undefined && !UUID.test(id)) throw notFound();
    const deadline = Date.now() + 10000;
    const root = area === 'people' ? 'users' : 'groups';
    const paging = { first: String(page.first), max: String(page.limit + 1), briefRepresentation: 'false' };
    const fixed = { first: '0', max: '101', briefRepresentation: 'false' };
    try {
      if (id === undefined) {
        const params = page.search && area === 'people' ? { ...paging, search: page.search } : paging;
        const list = rows(await this.get(root, deadline, params));
        const visible = list.slice(0, page.limit);
        return {
          rows: area === 'people' ? visible.map(person) : visible.map(group),
          truncated: list.length > page.limit,
        };
      }
      const path = root + '/' + id;
      const item = object(await this.get(path, deadline));
      if (idOf(item) !== id) throw new DirectoryFailure();
      if (area === 'people' && item.serviceAccountClientId != null) throw notFound();
      const roles = rolesFromClaim(
        rows(await this.get(path + '/role-mappings/realm/composite', deadline)).map((r) => text(r.name)),
      );
      const consoleUrl = this.config.keycloakUrl.startsWith('https:')
        ? undefined
        : this.config.keycloakAdminUrl + '/admin/master/console/#/' + REALM + '/' + path;
      if (area === 'groups') {
        const children = rows(await this.get(path + '/children', deadline, fixed));
        const members = rows(await this.get(path + '/members', deadline, paging));
        return {
          ...group(item),
          country: countryFromClaim(countries(item)[0]),
          roles,
          subgroups: children.slice(0, 100).map(group),
          subgroupsTruncated: children.length > 100,
          members: members.slice(0, page.limit).map(person),
          truncated: members.length > page.limit,
          consoleUrl,
        };
      }
      const user = person(item);
      const memberships = rows(await this.get(path + '/groups', deadline, fixed));
      const groups = memberships.slice(0, 100).map(group);
      const groupsTruncated = memberships.length > 100;
      const names = groupsFromClaim(groups.map((g) => g.name)).groups;
      const member = (name: string) => (names.includes(name) ? true : groupsTruncated ? null : false);
      // A group or an ancestor may supply a country in the absence of a personal value.
      // Do not label that person as having no rows when the source cannot be established.
      const uncertainCountry =
        groupsTruncated ||
        memberships.some((g) => countries(g).length > 0 || g.parentId != null || text(g.path).slice(1).includes('/'));
      const effective = knownClaims(this.config.provider)
        ? {
            role: effectiveRole(roles),
            country: user.country,
            countryFrom: user.country ? 'person' : uncertainCountry ? 'uncertain' : null,
            allCountries: member('all-countries'),
            finance: member('finance'),
          }
        : null;
      return { ...user, roles, groups, groupsTruncated, consoleUrl: consoleUrl && consoleUrl + '/settings', effective };
    } catch (e) {
      if (e instanceof HttpError) throw e;
      writeAuthLog(this.log, 'directory failed: ' + (e instanceof DirectoryFailure ? e.code : 'bad_answer'));
      throw new HttpError(503, 'Directory unavailable');
    }
  }
}
