import type pg from 'pg';
import {
  dashboardObject,
  loadContent,
  visibleDashboard,
  type ContentIdentity,
  type DashboardRow,
} from '../contentAccess.js';
import { HttpError } from '../errors.js';

type ReaderNotice = {
  sharedSchedule: true;
  object: { kind: 'dashboard'; id: number; name: string } | null;
};

// The recipient owns the notice. Only the sender's scheduled run can back it.
const readerSource = `FROM notices n
  JOIN report_deliveries d ON d.id=(n.detail->>'deliveryId')::int AND d.dashboard_id IS NOT NULL
    AND n.kind='dashboard_ready' AND n.person_sub=$1 AND d.issuer=$2
    AND n.person_sub=ANY(d.dashboard_readers) AND d.owner_sub<>n.person_sub
  JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
  JOIN job_runs r ON r.id=(n.detail->>'runId')::int AND r.schedule_id=s.id AND r.person_sub=d.owner_sub
    AND r.kind=s.kind AND r.target_id=d.id AND r.status='ok' AND r.parent_id IS NULL`;

const notLeft = `NOT EXISTS (
  SELECT 1 FROM dashboard_reader_leaves l
  WHERE l.dashboard_id=d.dashboard_id AND l.owner_sub=d.owner_sub AND l.issuer=d.issuer AND l.person_sub=n.person_sub
)`;

export async function readerNotices(
  db: pg.PoolClient,
  who: ContentIdentity,
  issuer: string | undefined,
  items: { id: number; kind: string }[],
) {
  const found = new Map<number, ReaderNotice>();
  const ids = items.filter((i) => i.kind === 'dashboard_ready').map((i) => i.id);
  if (!who.sub || who.governed || !issuer || !ids.length) return found;
  const { rows } = await db.query<DashboardRow & { notice_id: number; name: string; dashboard_version: number }>(
    `SELECT n.id AS notice_id,CASE WHEN s.state='active' THEN d.dashboard_version ELSE 0 END AS dashboard_version,b.id,b.name,b.folder_id,b.owner_sub,b.published_version
     ${readerSource}
     LEFT JOIN dashboards b ON b.id=d.dashboard_id
     WHERE n.id=ANY($3::int[]) AND ${notLeft}`,
    [who.sub, issuer, ids],
  );
  // Leaving stays available even after the dashboard changes or access ends.
  for (const row of rows) found.set(row.notice_id, { sharedSchedule: true, object: null });
  const current = rows.filter((row) => row.dashboard_version > 0 && row.published_version === row.dashboard_version);
  if (!current.length) return found;
  const access = await loadContent(db, current.map(dashboardObject));
  for (const row of current) {
    if (visibleDashboard(access, who, row)) {
      found.set(row.notice_id, {
        sharedSchedule: true,
        object: { kind: 'dashboard', id: row.id, name: row.name },
      });
    }
  }
  return found;
}

// The caller holds the recipient's Inbox advisory lock. Block deletion on
// replacement without taking the schedule lock held by a publisher.
export async function leaveReader(
  db: pg.PoolClient,
  who: ContentIdentity,
  issuer: string | undefined,
  noticeId: number,
): Promise<number> {
  if (!who.sub || who.governed || !issuer) throw new HttpError(404, 'Not found');
  const { rows } = await db.query<{ dashboard_id: number }>(
    `WITH selected AS (
       SELECT d.dashboard_id,d.owner_sub,d.issuer,n.person_sub
       ${readerSource}
       WHERE n.id=$3 AND ${notLeft}
       FOR KEY SHARE OF d
     ), saved AS (
       INSERT INTO dashboard_reader_leaves(dashboard_id,owner_sub,issuer,person_sub)
       SELECT dashboard_id,owner_sub,issuer,person_sub FROM selected
       ON CONFLICT DO NOTHING
     ), marked AS (
       UPDATE notices SET read_at=now()
       WHERE person_sub=$1 AND read_at IS NULL AND id IN (
         SELECT n.id ${readerSource}
         JOIN selected x ON x.dashboard_id=d.dashboard_id AND x.owner_sub=d.owner_sub
           AND x.issuer=d.issuer AND x.person_sub=n.person_sub
       )
     )
     SELECT dashboard_id FROM selected`,
    [who.sub, issuer, noticeId],
  );
  if (!rows[0]) throw new HttpError(404, 'Not found');
  return rows[0].dashboard_id;
}
