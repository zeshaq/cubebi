import type pg from 'pg';
import type { ContentKind } from './contentAccess.js';

const columns = { report: 'report_id', dashboard: 'dashboard_id', folder: 'folder_id' } as const;

/** The id is also the page cursor. Move a repeat to the front and past any earlier mark-all boundary. */
export async function shareNotice(db: pg.PoolClient, personSub: string, kind: ContentKind, id: number): Promise<void> {
  const column = columns[kind];
  // Allocate cursors in commit order for one inbox so mark-all cannot swallow a late commit.
  await db.query('SELECT pg_advisory_xact_lock(73112, hashtext($1))', [personSub]);
  await db.query(
    `INSERT INTO notices (person_sub,kind,${column}) VALUES ($1,'shared',$2)
    ON CONFLICT (person_sub,kind,${column}) WHERE read_at IS NULL AND ${column} IS NOT NULL
    DO UPDATE SET id=DEFAULT, count=notices.count+1, updated_at=now()`,
    [personSub, id],
  );
}

/** Bound the number of deleted rows so housekeeping never holds all the inbox locks. */
export async function purgeNotices(pool: pg.Pool): Promise<number> {
  const result = await pool.query(`DELETE FROM notices WHERE id IN (
    SELECT id FROM (
      SELECT id,updated_at,row_number() OVER (PARTITION BY person_sub ORDER BY id DESC) AS position
      FROM notices
    ) AS ranked WHERE position>500 OR updated_at<now()-interval '90 days' LIMIT 1000
  )`);
  return result.rowCount ?? 0;
}
