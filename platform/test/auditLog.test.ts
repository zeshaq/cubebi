// The audit search (src/routes/auditLog.ts; plan 1.7 package 2, task 1.7.2): the checks of its query string, and the
// route's answer with a stand-in database. Who may call it is the gate's (test/permissions.test.ts).
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, AUDIT_OUTCOMES } from '../src/audit.js';
import { HttpError } from '../src/errors.js';
import { auditLogParams, escapeLike, registerAuditLog } from '../src/routes/auditLog.js';

/** The refusal of a query: its status and message, or null when it was accepted. */
function refusal(query: Record<string, unknown>): { status: number; message: string } | null {
  try {
    auditLogParams(query);
    return null;
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return { status: e.status, message: e.message };
  }
}
const BAD = { status: 400, message: 'Bad request' };

describe('auditLogParams', () => {
  it('without a parameter: no condition, the newest 100', () => {
    expect(auditLogParams({})).toEqual({ where: '', values: [], limit: 100 });
  });

  it('ignores parameters it does not know, a bracketed one as the query parser names it among them', () => {
    expect(auditLogParams({ nosuch: 'x', detail: ['a', 'b'], 'actor_sub[x]': '1' })).toEqual({
      where: '',
      values: [],
      limit: 100,
    });
  });

  it.each([
    ['actor_sub', 'some-subject', 'actor_sub = $1', 'some-subject'],
    ['actor_name', 'ann', 'actor_name ILIKE $1', '%ann%'],
    ['action', 'sign-in', 'action = $1', 'sign-in'],
    ['outcome', 'refused', 'outcome = $1', 'refused'],
    ['from', '2026-12-01T10:00:00Z', 'at >= $1', new Date('2026-12-01T10:00:00Z')],
    ['to', '2026-12-01T10:00:00Z', 'at < $1', new Date('2026-12-01T10:00:00Z')],
  ])('%s alone: one condition, its value bound and never in the text', (key, value, where, bound) => {
    expect(auditLogParams({ [key]: value })).toEqual({ where, values: [bound], limit: 100 });
  });

  it('every filter together: the conditions joined with AND, the values in order', () => {
    const search = auditLogParams({
      limit: '25',
      to: '2026-12-02T00:00Z',
      from: '2026-12-01T00:00Z',
      outcome: 'ok',
      action: 'report.create',
      actor_name: 'ann',
      actor_sub: 's',
    });
    expect(search.where).toBe(
      'actor_sub = $1 AND actor_name ILIKE $2 AND action = $3 AND outcome = $4 AND at >= $5 AND at < $6',
    );
    expect(search.values).toEqual([
      's',
      '%ann%',
      'report.create',
      'ok',
      new Date('2026-12-01T00:00:00Z'),
      new Date('2026-12-02T00:00:00Z'),
    ]);
    expect(search.limit).toBe(25);
  });

  it('accepts every action and outcome of the writer', () => {
    for (const action of AUDIT_ACTIONS) expect(refusal({ action }), action).toBeNull();
    for (const outcome of AUDIT_OUTCOMES) expect(refusal({ outcome }), outcome).toBeNull();
  });

  it('a person is 1 to 255 characters, counted as characters', () => {
    for (const key of ['actor_sub', 'actor_name']) {
      expect(refusal({ [key]: 'a'.repeat(255) })).toBeNull();
      expect(refusal({ [key]: '😀'.repeat(255) })).toBeNull();
      expect(refusal({ [key]: 'a'.repeat(256) })).toEqual(BAD);
      expect(refusal({ [key]: '' })).toEqual(BAD);
      expect(refusal({ [key]: 'a\0b' }), 'a NUL, which Postgres refuses').toEqual(BAD);
    }
  });

  it('a name is a literal text: % _ and \\ are escaped', () => {
    expect(escapeLike('50%_a\\b')).toBe('50\\%\\_a\\\\b');
    expect(auditLogParams({ actor_name: '%' }).values).toEqual(['%\\%%']);
    expect(auditLogParams({ actor_name: '_' }).values).toEqual(['%\\_%']);
    expect(auditLogParams({ actor_name: '\\' }).values).toEqual(['%\\\\%']);
    expect(auditLogParams({ actor_sub: '50%_a\\b' }).values, 'an exact match needs no escaping').toEqual(['50%_a\\b']);
  });

  it.each([
    ['action', 'nosuch'],
    ['action', ''],
    ['action', 'SIGN-IN'],
    ['action', 'constructor'],
    ['outcome', 'success'],
    ['outcome', ''],
  ])('%s=%j is refused', (key, value) => {
    expect(refusal({ [key]: value })).toEqual(BAD);
  });

  it.each([
    ['2026-12-01T10:00Z', '2026-12-01T10:00:00.000Z'],
    ['2026-12-01T10:00:30Z', '2026-12-01T10:00:30.000Z'],
    ['2026-12-01T10:00:30.125Z', '2026-12-01T10:00:30.125Z'],
    ['2026-12-01T02:00:00+05:30', '2026-11-30T20:30:00.000Z'],
    ['2026-12-31T23:30-01:00', '2027-01-01T00:30:00.000Z'],
    ['2028-02-29T00:00Z', '2028-02-29T00:00:00.000Z'],
    ['2000-02-29T00:00Z', '2000-02-29T00:00:00.000Z'],
  ])('the time %s is the instant %s', (value, iso) => {
    for (const key of ['from', 'to'])
      expect((auditLogParams({ [key]: value }).values[0] as Date).toISOString()).toBe(iso);
  });

  it.each([
    ['a bare date', '2026-12-01'],
    ['no zone', '2026-12-01T10:00:00'],
    ['a number', '1764583200000'],
    ['nothing', ''],
    ['a word', 'yesterday'],
    ['a space for the T', '2026-12-01 10:00Z'],
    ['a small t and z', '2026-12-01t10:00z'],
    ['an offset without a colon', '2026-12-01T10:00+0530'],
    ['a plus sign that was not encoded', '2026-12-01T10:00 05:30'],
    ['a five-digit year', '12026-12-01T10:00Z'],
    ['a signed year', '+002026-12-01T10:00Z'],
    ['year 0, which Postgres has not', '0000-12-01T10:00Z'],
    ['text after it', '2026-12-01T10:00Zx'],
    ['a line break after it', '2026-12-01T10:00Z\n'],
    ['31 February at 25:61', '2026-02-31T25:61Z'],
    ['31 February', '2026-02-31T10:00Z'],
    ['29 February of a common year', '2026-02-29T10:00Z'],
    ['29 February 2100', '2100-02-29T10:00Z'],
    ['31 April', '2026-04-31T10:00Z'],
    ['month 0', '2026-00-10T10:00Z'],
    ['month 13', '2026-13-10T10:00Z'],
    ['day 0', '2026-12-00T10:00Z'],
    ['hour 24', '2026-12-01T24:00Z'],
    ['minute 60', '2026-12-01T10:60Z'],
    ['second 60', '2026-12-01T10:00:60Z'],
    ['an offset of 24 hours', '2026-12-01T10:00+24:00'],
    ['an offset of 60 minutes', '2026-12-01T10:00+05:60'],
  ])('a time that is %s is refused', (_what, value) => {
    expect(refusal({ from: value })).toEqual(BAD);
    expect(refusal({ to: value })).toEqual(BAD);
  });

  it('from after to is refused, compared as instants; the same instant is accepted', () => {
    expect(refusal({ from: '2026-12-02T00:00Z', to: '2026-12-01T00:00Z' })).toEqual(BAD);
    expect(refusal({ from: '2026-12-01T00:00Z', to: '2026-12-01T05:00+05:30' })).toEqual(BAD);
    expect(refusal({ from: '2026-12-01T05:30+05:30', to: '2026-12-01T00:00Z' })).toBeNull();
  });

  it('limit: 100 when absent, an integer clamped to 1..200, anything else refused', () => {
    const limitOf = (limit: string) => auditLogParams({ limit }).limit;
    expect(['1', '25', '200', '201', '99999999999999999999', '0', '-5'].map(limitOf)).toEqual([
      1, 25, 200, 200, 200, 1, 1,
    ]);
    for (const limit of ['1.5', '1.0', '', 'abc', '1e2', '0x10', ' 5', '5 ', 'NaN', 'Infinity', '--1'])
      expect(refusal({ limit }), JSON.stringify(limit)).toEqual(BAD);
  });

  it.each(['actor_sub', 'actor_name', 'action', 'outcome', 'from', 'to', 'limit'])(
    '%s that is not one text (repeated, or an object) is refused',
    (key) => {
      expect(refusal({ [key]: ['sign-in', 'sign-in'] })).toEqual(BAD);
      expect(refusal({ [key]: { x: '1' } })).toEqual(BAD);
      expect(refusal({ [key]: 5 })).toEqual(BAD);
      expect(refusal({ [key]: null })).toEqual(BAD);
    },
  );
});

describe('GET /api/audit-log, with a stand-in database', () => {
  const servers: Server[] = [];
  afterEach(() => {
    for (const s of servers.splice(0)) s.close();
  });
  const row = (id: number) => ({ id: String(id), action: 'sign-in', actor_name: 'apitest-unit', detail: {} });

  /** The route over a database that holds `count` rows and honours the LIMIT it is sent (the last value). */
  async function route(count: number) {
    const asked: Array<{ text: string; values: unknown[] }> = [];
    const pool = {
      query: (text: string, values: unknown[]) => {
        asked.push({ text, values });
        const rows = Array.from({ length: count }, (_, i) => row(count - i)).slice(0, Number(values.at(-1)));
        return Promise.resolve({ rows });
      },
    } as unknown as pg.Pool;
    const app = express();
    registerAuditLog(app, pool);
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/audit-log`, asked };
  }

  it.each([
    ['fewer rows than the limit', 2, 2, false],
    ['exactly the limit', 3, 3, false],
    ['one more than the limit', 4, 3, true],
  ])('%s: { rows, truncated } and no-store', async (_what, held, shown, truncated) => {
    const { url, asked } = await route(held);
    const res = await fetch(`${url}?limit=3&action=sign-in`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { rows: unknown[]; truncated: boolean };
    expect(Object.keys(body).sort()).toEqual(['rows', 'truncated']);
    expect(body.truncated).toBe(truncated);
    expect(body.rows).toEqual(Array.from({ length: shown }, (_, i) => row(held - i)));
    expect(asked).toHaveLength(1);
    expect(asked[0]?.values).toEqual(['sign-in', 4]);
    expect(asked[0]?.text.replace(/\s+/g, ' ')).toBe(
      'SELECT id, at, actor_sub, actor_name, action, outcome, object_type, object_id, detail FROM audit_log ' +
        'WHERE action = $1 ORDER BY at DESC, id DESC LIMIT $2',
    );
  });

  it('without a filter there is no WHERE, and 100 rows are answered', async () => {
    const { url, asked } = await route(150);
    const body = (await (await fetch(url)).json()) as { rows: unknown[]; truncated: boolean };
    expect([body.rows.length, body.truncated]).toEqual([100, true]);
    expect(asked[0]?.text).not.toContain('WHERE');
    expect(asked[0]?.values).toEqual([101]);
  });

  it.each(['limit=1.5', 'action=nosuch', 'from=2026-12-01', 'actor_sub=a&actor_sub=b', 'actor_name=%00'])(
    '?%s: 400 with the fixed body, no-store, and the database is not asked',
    async (query) => {
      const { url, asked } = await route(1);
      const res = await fetch(`${url}?${query}`);
      expect([res.status, await res.text()]).toEqual([400, '{"error":"Bad request"}']);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(asked).toEqual([]);
    },
  );
});
