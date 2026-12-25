// In-memory REST fixture. The canned numbers deliberately differ for the same query as different people.
import { validateQuery } from './query.mjs';

export const origin = 'https://reports.example.invalid';
const visible = new Map([
  ['reader-a', { 'orders.count': '19', 'orders.value': '53' }],
  ['reader-b', { 'orders.count': '7' }],
  ['reader-c', {}],
]);
const reply = (status, body) => Response.json(body, {
  status, headers: { 'cache-control': 'no-store', connection: 'close' },
});
const denied = () => reply(403, { error: 'forbidden' });
const missing = () => reply(404, { error: 'not_found' });

export function createMeasures({ consume, concurrency = 1, onLoad = () => {} }) {
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new RangeError('invalid concurrency');
  const running = new Map();
  return async function fetch(input, options) {
    const request = new Request(input, options);
    const url = new URL(request.url);
    if (url.origin !== origin) throw new Error('Unexpected origin');
    const bearer = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '');
    const sub = bearer && consume(bearer[1]);
    if (!sub) return reply(401, { error: 'invalid_token' });
    const values = visible.get(sub);
    if (!values || !Object.keys(values).length) return denied();
    if (url.pathname === '/meta' && request.method === 'GET') {
      return reply(200, { measures: Object.keys(values) });
    }
    if (request.method !== 'POST' || !['/load', '/cancel'].includes(url.pathname) || url.search) return missing();
    const body = await request.json().catch(() => null);
    const id = request.headers.get('x-request-id');
    if (!id) return reply(400, { error: 'invalid_request' });
    const pending = running.get(sub) ?? new Map();
    if (url.pathname === '/cancel') {
      if (!pending.has(id)) return missing();
      pending.get(id)();
      return reply(200, { cancelled: true });
    }
    if (!validateQuery(body)) return reply(400, { error: 'invalid_query' });
    if (body.measures.some(name => !Object.hasOwn(values, name))) return denied();
    if (pending.has(id)) return reply(409, { error: 'duplicate_id' });
    if (pending.size >= concurrency) return reply(429, { error: 'busy' });

    const cancelled = Promise.withResolvers();
    pending.set(id, () => cancelled.resolve(true));
    running.set(sub, pending);
    try {
      const completed = Promise.resolve(onLoad({ sub, id })).then(() => false);
      if (await Promise.race([cancelled.promise, completed])) return reply(409, { error: 'cancelled' });
      return reply(200, { data: [Object.fromEntries(body.measures.map(name => [name, values[name]]))] });
    } finally {
      pending.delete(id);
      if (pending.size === 0) running.delete(sub);
    }
  };
}
