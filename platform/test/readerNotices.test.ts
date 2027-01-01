import type pg from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadContent, visibleDashboard, type ContentIdentity } from '../src/contentAccess.js';
import { HttpError } from '../src/errors.js';
import { leaveReader, readerNotices } from '../src/jobs/readerNotices.js';

vi.mock('../src/contentAccess.js', () => ({
  dashboardObject: ({ id }: { id: number }) => ({ kind: 'dashboard', id }),
  loadContent: vi.fn(() => Promise.resolve({})),
  visibleDashboard: vi.fn(),
}));

const who: ContentIdentity = { role: 'viewer', groups: [], sub: 'reader' };
const issuer = 'issuer';
const items = [{ id: 7, kind: 'dashboard_ready' }];
const dashboard = {
  notice_id: 7,
  id: 12,
  name: 'Forecast',
  folder_id: 3,
  owner_sub: 'sender',
  published_version: 4,
  dashboard_version: 4,
};

function client(rows: unknown[] = []) {
  const query = vi.fn<(sql: string, params: unknown[]) => Promise<{ rows: unknown[] }>>().mockResolvedValue({ rows });
  return { db: { query } as unknown as pg.PoolClient, query };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(visibleDashboard).mockReturnValue(true);
});

describe('dashboard reader identity', () => {
  it.each([
    { person: { ...who, sub: null }, realm: issuer },
    { person: { ...who, governed: true }, realm: issuer },
    { person: who, realm: undefined },
  ])('refuses lookup and leave before querying for %o', async ({ person, realm }) => {
    const { db, query } = client();
    expect(await readerNotices(db, person, realm, items)).toEqual(new Map());
    await expect(leaveReader(db, person, realm, 7)).rejects.toMatchObject(new HttpError(404, 'Not found'));
    expect(query).not.toHaveBeenCalled();
  });

  it('requires a named non-owner recipient and a successful run as the sender for both operations', async () => {
    const { db, query } = client();
    expect(await readerNotices(db, who, issuer, items)).toEqual(new Map());
    await expect(leaveReader(db, who, issuer, 7)).rejects.toMatchObject(new HttpError(404, 'Not found'));
    expect(query).toHaveBeenCalledTimes(2);
    for (const [sql] of query.mock.calls) {
      expect(sql).toContain("n.kind='dashboard_ready' AND n.person_sub=$1 AND d.issuer=$2");
      expect(sql).toContain('n.person_sub=ANY(d.dashboard_readers) AND d.owner_sub<>n.person_sub');
      expect(sql).toContain("d.id=(n.detail->>'deliveryId')::int");
      expect(sql).toContain("s.kind='delivery' AND s.target_id=d.id");
      expect(sql).toContain('s.owner_sub=d.owner_sub AND s.issuer=d.issuer');
      expect(sql).toContain("r.id=(n.detail->>'runId')::int AND r.schedule_id=s.id AND r.person_sub=d.owner_sub");
      expect(sql).toContain("r.kind=s.kind AND r.target_id=d.id AND r.status='ok'");
    }
    expect(loadContent).not.toHaveBeenCalled();
  });
});

describe('readerNotices', () => {
  it('skips unrelated notices', async () => {
    const { db, query } = client();
    expect(await readerNotices(db, who, issuer, [{ id: 7, kind: 'shared' }])).toEqual(new Map());
    expect(query).not.toHaveBeenCalled();
  });

  it('returns only the current visible dashboard, without private delivery fields', async () => {
    const { db, query } = client([
      { ...dashboard, dashboard_view: 'private', answer: 'summary', dashboard_readers: ['reader', 'other'] },
    ]);
    const result = await readerNotices(db, who, issuer, [...items, { id: 8, kind: 'report_answer' }]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("s.state='active'"), [who.sub, issuer, [7]]);
    const sql = query.mock.calls[0]?.[0];
    expect(sql).toContain('NOT EXISTS');
    expect(sql).toContain('FROM dashboard_reader_leaves');
    expect(sql).not.toMatch(/dashboard_view|dashboard_summary|answer|UPDATE|INSERT/);
    expect(visibleDashboard).toHaveBeenCalledWith(expect.anything(), who, expect.objectContaining(dashboard));
    expect([...result]).toEqual([
      [7, { sharedSchedule: true, object: { kind: 'dashboard', id: 12, name: 'Forecast' } }],
    ]);
  });

  it('keeps only the leave action after access ends', async () => {
    const { db } = client([dashboard]);
    vi.mocked(visibleDashboard).mockReturnValue(false);
    expect((await readerNotices(db, who, issuer, items)).get(7)).toEqual({ sharedSchedule: true, object: null });
  });

  it.each([5, 0, null])('redacts a changed or missing publication (%s) before resolving access', async (version) => {
    const { db } = client([{ ...dashboard, published_version: version }]);
    expect((await readerNotices(db, who, issuer, items)).get(7)).toEqual({ sharedSchedule: true, object: null });
    expect(loadContent).not.toHaveBeenCalled();
  });
});

describe('leaveReader', () => {
  it('allows leaving after pause or access loss and marks only matching unread notices', async () => {
    const { db, query } = client([{ dashboard_id: 12 }]);
    await expect(leaveReader(db, who, issuer, 7)).resolves.toBe(12);
    expect(loadContent).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledWith(expect.stringContaining('WHERE n.id=$3'), [who.sub, issuer, 7]);
    const sql = query.mock.calls[0]?.[0];
    expect(sql).not.toMatch(/s\.state|JOIN dashboards|pg_advisory/);
    expect(sql).toContain('FOR KEY SHARE OF d');
    expect(sql).toContain('INSERT INTO dashboard_reader_leaves(dashboard_id,owner_sub,issuer,person_sub)');
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(sql).toContain('WHERE person_sub=$1 AND read_at IS NULL AND id IN');
    expect(sql).toContain('JOIN selected x ON x.dashboard_id=d.dashboard_id AND x.owner_sub=d.owner_sub');
    expect(sql).toContain('x.issuer=d.issuer AND x.person_sub=n.person_sub');
  });
});
