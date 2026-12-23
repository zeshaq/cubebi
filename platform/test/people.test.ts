import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PEOPLE_SQL } from '../src/routes/people.js';
import { TestApp } from './helpers/app.js';

describe('people by exact sign-in name', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());

  it.each([
    '',
    '?username=',
    '?username=%20',
    '?username=a&username=b',
    '?username=%00',
    '?username=' + 'a'.repeat(256),
  ])('rejects %s before a lookup', async (suffix) => {
    const a = await app.raw(await app.session('explorer'), 'GET', '/api/people' + suffix);
    expect([a.status, a.headers['cache-control'], app.texts()]).toEqual([400, 'no-store', []]);
  });

  it('binds the exact name in one query and never records a lookup', async () => {
    const s = await app.session('explorer');
    const path = '/api/people?username=Ab%2Bc';
    expect(await app.send(s, 'GET', path)).toEqual({ status: 200, body: [] });
    const rows = [{ sub: 'example', username: 'Ab+c' }];
    app.answer = () => ({ rows });
    const a = await app.raw(s, 'GET', path);
    expect([a.status, a.body, a.headers['cache-control']]).toEqual([200, rows, 'no-store']);
    expect(app.values(PEOPLE_SQL.lookup)).toEqual(['Ab+c']);
    expect(app.texts()).toEqual([PEOPLE_SQL.lookup, PEOPLE_SQL.lookup]);
    expect(app.audit.records).toEqual([]);
  });
});
