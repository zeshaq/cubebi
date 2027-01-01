import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { readModelHistory } from '../src/modelHistory.js';
import { MAX_DB_ID } from '../src/validate.js';

function client(rows: unknown[] = []) {
  const query = vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>>().mockResolvedValue({ rows });
  return { db: { query } as unknown as pg.PoolClient, query };
}

const createdAt = new Date('2026-12-01T12:00:00Z');
const draft = {
  revision: 7,
  created_at: createdAt,
  author: 'Alex',
  author_sub: 'private-subject',
  source: 'views: []\n',
  path: 'private-path',
  body: 'private-body',
  actor_name: 'other-name',
};

describe('model history', () => {
  it('lists only revision metadata and resolves the author at the time of each draft', async () => {
    const { db, query } = client([
      draft,
      { ...draft, revision: 6, author: null },
      { ...draft, revision: 5, author: '' },
      { ...draft, revision: 2, author: ' \t\n' },
    ]);
    await expect(readModelHistory(db, 'sales', { history: '1' })).resolves.toStrictEqual({
      revisions: [
        { revision: 7, author: 'Alex', createdAt },
        { revision: 6, author: null, createdAt },
        { revision: 5, author: null, createdAt },
        { revision: 2, author: null, createdAt },
      ],
      nextBefore: null,
    });
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] ?? [''];
    expect(params).toEqual(['sales', null]);
    const statement = sql.replace(/\s+/g, ' ');
    expect(statement).toContain('SELECT a.actor_name FROM public.audit_log a');
    expect(statement).toContain("WHERE a.action='sign-in' AND a.actor_sub=d.author_sub AND a.at <= d.created_at");
    expect(statement).toContain('ORDER BY a.at DESC, a.id DESC LIMIT 1) AS author');
    expect(statement).toContain(
      'FROM public.model_drafts d WHERE d.name=$1 AND ($2::integer IS NULL OR d.revision < $2)',
    );
    expect(statement).toMatch(/ORDER BY d\.revision DESC LIMIT 21$/);
    expect(statement).not.toMatch(/\b(source|body|path)\b|\*/i);
  });

  it('uses the last displayed revision as the exclusive cursor and hides the lookahead row', async () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({ ...draft, revision: 50 - i * 2 }));
    const { db, query } = client(rows);
    const result = await readModelHistory(db, 'orders_overview', { before: '51', history: '1' });
    expect(query).toHaveBeenCalledWith(expect.any(String), ['orders_overview', 51]);
    expect(result).toStrictEqual({
      revisions: rows.slice(0, 20).map(({ revision }) => ({ revision, author: 'Alex', createdAt })),
      nextBefore: 12,
    });
  });

  it('ends a full page when there is no lookahead row', async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ ...draft, revision: 20 - i }));
    const { db, query } = client(rows);
    const result = await readModelHistory(db, 'sales', { history: '1', before: String(MAX_DB_ID) });
    expect(query).toHaveBeenCalledWith(expect.any(String), ['sales', MAX_DB_ID]);
    expect(result).toStrictEqual({
      revisions: rows.map(({ revision }) => ({ revision, author: 'Alex', createdAt })),
      nextBefore: null,
    });
  });

  it('returns an empty page before the first revision', async () => {
    const { db, query } = client();
    await expect(readModelHistory(db, 'sales', { history: '1', before: '1' })).resolves.toStrictEqual({
      revisions: [],
      nextBefore: null,
    });
    expect(query).toHaveBeenCalledWith(expect.any(String), ['sales', 1]);
  });

  it.each([1, MAX_DB_ID])('returns only the exact saved YAML and revision for %i', async (revision) => {
    const { db, query } = client([{ ...draft, revision }]);
    await expect(readModelHistory(db, 'orders_overview', { revision: String(revision) })).resolves.toStrictEqual({
      revision,
      yaml: draft.source,
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      'SELECT revision, source FROM public.model_drafts WHERE name=$1 AND revision=$2',
      ['orders_overview', revision],
    );
  });

  it('returns a generic 404 without falling back to another revision or view', async () => {
    const { db, query } = client();
    await expect(readModelHistory(db, 'sales', { revision: '17' })).rejects.toMatchObject({
      status: 404,
      message: 'Revision not found',
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.any(String), ['sales', 17]);
  });

  it.each([
    {},
    { before: '7' },
    { history: '0' },
    { history: '01' },
    { history: 1 },
    { history: ['1'] },
    { history: ['1', '1'] },
    { history: '1', revision: '7' },
    { history: '1', before: '8', revision: '7' },
    { revision: '7', before: '8' },
    { revision: '7', extra: '' },
    { history: '1', limit: '1' },
    { history: '1', before: '8', offset: '0' },
    { History: '1' },
  ])('rejects invalid query shape %o before querying', async (input) => {
    const { db, query } = client();
    await expect(readModelHistory(db, 'sales', input)).rejects.toMatchObject({ status: 400 });
    expect(query).not.toHaveBeenCalled();
  });

  const invalidIds = [
    undefined,
    null,
    true,
    1,
    {},
    ['1'],
    ['1', '2'],
    '',
    '0',
    '01',
    '-1',
    '+1',
    ' 1',
    '1 ',
    '1\n',
    '1.0',
    '1e2',
    '0x10',
    '１',
    String(MAX_DB_ID + 1),
    '10000000000',
  ];
  it.each(invalidIds.map((value) => ({ value })))('rejects invalid revision or cursor %o', async ({ value }) => {
    const { db, query } = client();
    await expect(readModelHistory(db, 'sales', { revision: value })).rejects.toMatchObject({ status: 400 });
    const page = readModelHistory(db, 'sales', { history: '1', before: value });
    await expect(page).rejects.toMatchObject({ status: 400 });
    expect(query).not.toHaveBeenCalled();
  });
});
