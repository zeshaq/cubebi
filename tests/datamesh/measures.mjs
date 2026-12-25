// Offline single-request transport. Rows are canned for the fixture's people, never computed from SQL.
import { dimensions, limits, validateQuery } from './query.mjs';

export const origin = 'https://reports.example.invalid';
const visible = new Map([
  ['reader-a', { 'orders.count': '19', 'orders.value': '53' }],
  ['reader-b', { 'orders.count': '7' }],
  ['reader-c', {}],
  ['reader-d', { 'orders.count': '5' }],
  ['reader-e', { 'orders.count': '9' }],
]);
const reply = (status, body) => Response.json(body, {
  status, headers: { 'cache-control': 'no-store', connection: 'close' },
});
const refused = status => reply(status, { refused: 'Request refused' });
const validId = /^[A-Za-z0-9+=._:@~-]{1,128}$/;

async function readQuery(request, url, max) {
  try {
    const body = request.method === 'GET'
      ? url.searchParams.get('query') : await request.text();
    if (!body || Buffer.byteLength(body) > max.bytes) return null;
    const parsed = JSON.parse(body);
    if (request.method === 'GET') return parsed;
    if (!parsed || Object.keys(parsed).length !== 1 || !Object.hasOwn(parsed, 'query')) return null;
    return typeof parsed.query === 'string' ? JSON.parse(parsed.query) : parsed.query;
  } catch {
    return null;
  }
}

export function createMeasures({ consume, max = limits, onRead = () => {} }) {
  const running = new Set();
  return async function fetch(input, options) {
    const request = new Request(input, options);
    const url = new URL(request.url);
    if (url.origin !== origin) throw new Error('Unexpected origin');
    const meta = url.pathname === '/cubejs-api/v1/meta';
    const load = url.pathname === '/cubejs-api/v1/load';
    const cancel = /^\/cubejs-api\/v1\/running-query\/([^/]+)$/.exec(url.pathname);
    if (!meta && !load && !(cancel && validId.test(cancel[1]))) return refused(404);
    if (!(load ? ['GET', 'POST'] : [meta ? 'GET' : 'DELETE']).includes(request.method)) return refused(405);
    if (load && request.method === 'GET'
      ? url.searchParams.size !== 1 || !url.searchParams.has('query') : url.search) return refused(400);

    const bearer = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '');
    const caller = bearer && consume(bearer[1]);
    if (!caller) return refused(401);
    const { sub, clientId } = caller;
    const values = visible.get(sub);
    if (!values || !Object.keys(values).length) return refused(403);
    const id = load ? request.headers.get('x-request-id') : cancel?.[1];
    const key = id == null ? null : JSON.stringify([sub, clientId, id]);
    const listed = Object.keys(values);
    const query = load && await readQuery(request, url, max);
    if (load && ((id !== null && !validId.test(id)) ||
      !validateQuery(query, [...listed, ...dimensions], max))) return refused(400);

    const active = [...running];
    const existing = key && active.find(r => r.key === key);
    if (cancel) {
      if (!existing) return refused(404);
      existing.stop(true);
      return reply(200, { cancelled: true });
    }
    if (running.size >= max.total || active.filter(r => r.sub === sub).length >= max.perPerson) return refused(429);
    if (existing) return refused(409);

    const cancelled = Promise.withResolvers();
    const entry = { sub, key, stop: cancelled.resolve };
    running.add(entry);
    try {
      const completed = Promise.resolve(onRead({ sub, id, meta })).then(() => false);
      if (await Promise.race([cancelled.promise, completed])) return refused(409);
      if (meta) return reply(200, { cubes: [{
        name: 'orders', measures: listed.map(name => ({ name, type: 'number' })),
        dimensions: dimensions.map(name => ({ name, type: name === 'orders.day' ? 'time' : 'string' })),
      }] });
      const row = Object.fromEntries([...(query.measures || []), ...(query.dimensions || [])]
        .map(name => [name, values[name] ?? 'sample']));
      return reply(200, { query: { limit: max.rows, ...query }, data: [row], annotation: {} });
    } finally {
      running.delete(entry);
    }
  };
}
