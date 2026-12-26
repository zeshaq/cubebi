import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';

describe('query history filters and detail', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  beforeEach(() => app.reset());
  afterAll(() => app.stop());

  it.each(['viewer', 'explorer'] as const)('refuses the %s before any query lookup', async (role) => {
    const result = await app.raw(await app.session(role), 'GET', '/api/query-log?id=1');
    expect(result.status).toBe(403);
    expect(app.texts().some((s) => s.includes('FROM query_log'))).toBe(false);
  });

  it.each([
    'user=',
    'user=a&user=b',
    'api=rest&api=sql',
    'api=%00',
    'api=' + 'a'.repeat(65),
    'user=' + 'a'.repeat(256),
    'id=0',
    'id=9223372036854775808',
    'id=2.0',
    'id=2e3',
    'id=1&id=2',
    'id=-1',
    'status=other',
    'status=error&status=success',
    'minMs=3&maxMs=2',
    'minMs=1.5',
    'maxMs=2147483648',
    'minMs=-1',
    'maxMs=1&maxMs=2',
    'from=2025-02-29T00:00Z',
    'to=2025-01-01T12:00',
    'from=2026-01-01T12:00Z&to=2026-01-01T13:00%2B02:00',
  ])('rejects %s before querying the database', async (q) => {
    const result = await app.raw(await app.session('developer'), 'GET', '/api/query-log?' + q);
    expect(result.status).toBe(400);
    expect(app.texts()).toEqual([]);
  });

  it('binds all filters, preserves bigint IDs and converts timestamps before ordering and limiting', async () => {
    const user = "a' or 1=1 --";
    const query = new URLSearchParams({
      user,
      status: 'success',
      id: '9223372036854775807',
      api: 'sql',
      minMs: '0',
      maxMs: '2147483647',
      from: '2026-01-01T02:00+02:00',
      to: '2026-01-02T00:00Z',
      limit: '10',
    });
    const result = await app.raw(await app.session('developer'), 'GET', '/api/query-log?' + query.toString());
    expect(result.status).toBe(200);
    expect(result.headers['cache-control']).toBe('no-store');
    const [request] = app.seen;
    expect(request!.values).toEqual([
      10,
      'success',
      '9223372036854775807',
      user,
      'sql',
      0,
      2147483647,
      new Date('2026-01-01T00:00Z'),
      new Date('2026-01-02T00:00Z'),
      30,
    ]);
    expect(request!.text).not.toContain(user);
    const sql = request!.text.replace(/\s+/g, ' ');
    expect(sql).toContain('q.user_sub = $4 OR (SELECT a.actor_name');
    expect(sql).toContain(
      "q.api_type = $5 AND q.duration_ms >= $6 AND q.duration_ms <= $7 AND q.at >= $8 AND q.at < $9 AND q.at >= now() - $10::int * interval '24 hours' ORDER BY q.at DESC, q.id DESC LIMIT $1",
    );
  });

  it('selects missing API types without confusing null with a string', async () => {
    const result = await app.send(await app.session('admin'), 'GET', '/api/query-log?api=missing');
    expect(result.status).toBe(200);
    expect(app.texts()[0]).toContain('WHERE q.api_type IS NULL');
  });
});
