import type pg from 'pg';
import {
  contentIdentity,
  dashboardObject,
  loadContent,
  visibleDashboard,
  type ContentIdentity,
  type DashboardRow,
} from '../contentAccess.js';
import type { resolveOwner } from './owner.js';
import type { Handler } from './runner.js';

type Job = Parameters<Handler['run']>[0];

// Do directory I/O outside the final transaction. A missing, disabled or
// unresolvable reader is skipped. No other identity may stand in for them.
export async function resolveReaders(
  pool: pg.Pool,
  job: Job,
  dashboardId: number,
  ids: string[],
  signal: AbortSignal,
  lookup: (sub: string) => ReturnType<typeof resolveOwner>,
) {
  const { rows } = await pool.query<{ person_sub: string }>(
    `SELECT person_sub FROM dashboard_reader_leaves
       WHERE dashboard_id=$1 AND owner_sub=$2 AND issuer=$3 AND person_sub=ANY($4::text[])`,
    [dashboardId, job.person_sub, job.issuer, ids],
  );
  const left = new Set(rows.map((row) => row.person_sub));
  const selected = ids.filter((sub) => !left.has(sub));
  const readers: ContentIdentity[] = [];
  for (let start = 0; start < selected.length; start += 4) {
    signal.throwIfAborted();
    await Promise.all(
      selected.slice(start, start + 4).map(async (sub) => {
        const reader = await lookup(sub).catch(() => null);
        signal.throwIfAborted();
        if (reader && reader.userSub === sub) readers.push(contentIdentity(reader));
      }),
    );
  }
  return readers;
}

export async function publishDashboardLinks(
  db: pg.PoolClient,
  job: Job,
  board: DashboardRow,
  ids: string[],
  readers: ContentIdentity[],
) {
  const recipients = new Set<string>();
  if (ids.length && readers.length) {
    const access = await loadContent(db, [dashboardObject(board)]);
    for (const who of readers) {
      if (
        who.sub &&
        !who.governed &&
        who.sub !== job.person_sub &&
        ids.includes(who.sub) &&
        visibleDashboard(access, who, board)
      )
        recipients.add(who.sub);
    }
  }
  // Always take Inbox locks in the same order, even for reciprocal schedules.
  // Check leaves again in a fresh statement after any concurrent leave commits.
  const people = [job.person_sub, ...recipients];
  await db.query(
    `SELECT pg_advisory_xact_lock(73112, lock_id)
       FROM (SELECT DISTINCT hashtext(p) AS lock_id FROM unnest($1::text[]) AS ids(p) ORDER BY 1) locks`,
    [people],
  );
  await db.query(
    `INSERT INTO notices(person_sub,kind,detail)
       SELECT p,'dashboard_ready',$2::jsonb FROM unnest($1::text[]) AS ids(p)
       WHERE p=$3 OR NOT EXISTS (
         SELECT 1 FROM dashboard_reader_leaves l
           WHERE l.dashboard_id=$5 AND l.owner_sub=$3 AND l.issuer=$4 AND l.person_sub=p
       )`,
    [people, { deliveryId: job.target_id, runId: job.id }, job.person_sub, job.issuer, board.id],
  );
}
