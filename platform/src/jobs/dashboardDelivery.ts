import type pg from 'pg';
import { contentIdentity, dashboardObject, loadContent, type DashboardRow } from '../contentAccess.js';
import type { SessionRow } from '../sessionStore.js';
import { identityFor } from '../viewAs.js';
import type { Handler } from './runner.js';
import { StopDelivery } from './policy.js';

type Owner = Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'>;
type Job = Parameters<Handler['run']>[0];

export function deliveryContext(owner: Owner) {
  const { role, groups, country } = identityFor(owner);
  return JSON.stringify({ role, groups: [...groups].sort(), country });
}

// No dashboard data is rendered here. The normal dashboard and per-tile
// permissions, including current Cube policy, apply when the owner follows the link.
export async function checkDashboardDelivery(db: pg.PoolClient, job: Job, owner: Owner) {
  const who = contentIdentity(owner);
  const {
    rows: [row],
  } = await db.query<DashboardRow & { current: boolean; inbox_reminder: boolean }>(
    `SELECT b.id,b.folder_id,b.owner_sub,d.inbox_reminder,
        (b.published_version=d.dashboard_version AND d.dashboard_context=$5::jsonb) AS current
       FROM report_deliveries d JOIN dashboards b ON b.id=d.dashboard_id
       JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
       WHERE d.id=$1 AND d.owner_sub=$2 AND d.issuer=$3 AND s.id=$4 AND s.state='active'
       FOR SHARE OF b,d FOR UPDATE OF s`,
    [job.target_id, job.person_sub, job.issuer, job.schedule_id, deliveryContext(owner)],
  );
  if (!row) throw new Error('Schedule unavailable');
  if (
    !row.current ||
    who.sub !== job.person_sub ||
    !(await loadContent(db, [dashboardObject(row)])).mayView(who, dashboardObject(row))
  )
    throw new StopDelivery();
  return row.inbox_reminder;
}

export function dashboardPublisher(job: Job, owner: Owner) {
  return async (db: pg.PoolClient) => {
    await checkDashboardDelivery(db, job, owner);
    await db.query('SELECT pg_advisory_xact_lock(73112, hashtext($1))', [job.person_sub]);
    await db.query("INSERT INTO notices(person_sub,kind,detail) VALUES($1,'dashboard_ready',$2)", [
      job.person_sub,
      { deliveryId: job.target_id, runId: job.id },
    ]);
  };
}

type Link = {
  object: { kind: 'dashboard'; id: number; name: string };
  detail: { view: string };
};

// Read in the same snapshot as the Inbox. Never return stored controls solely
// because a prior run was successful. A replaced delivery gets a new ID.
export async function dashboardNotices(
  db: pg.PoolClient,
  owner: Owner,
  issuer: string | undefined,
  items: { id: number; kind: string }[],
) {
  const found = new Map<number, Link>();
  const ids = items.filter((i) => i.kind === 'dashboard_ready').map((i) => i.id);
  const who = contentIdentity(owner);
  if (!ids.length || !issuer || !who.sub) return found;
  const { rows } = await db.query<DashboardRow & { notice_id: number; name: string; dashboard_view: string }>(
    `SELECT n.id AS notice_id,b.id,b.name,b.folder_id,b.owner_sub,d.dashboard_view
     FROM notices n
     JOIN report_deliveries d ON d.id=(n.detail->>'deliveryId')::int AND d.owner_sub=n.person_sub
     JOIN dashboards b ON b.id=d.dashboard_id AND b.published_version=d.dashboard_version
     JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
     JOIN job_runs r ON r.id=(n.detail->>'runId')::int AND r.schedule_id=s.id AND r.person_sub=d.owner_sub
       AND r.kind=s.kind AND r.target_id=d.id AND r.status='ok'
     WHERE n.kind='dashboard_ready' AND n.id=ANY($1::int[]) AND n.person_sub=$2 AND d.issuer=$3
       AND d.dashboard_context=$4::jsonb AND s.state='active'`,
    [ids, who.sub, issuer, deliveryContext(owner)],
  );
  const access = await loadContent(db, rows.map(dashboardObject));
  for (const row of rows) {
    if (access.mayView(who, dashboardObject(row))) {
      found.set(row.notice_id, {
        object: { kind: 'dashboard', id: row.id, name: row.name },
        detail: { view: row.dashboard_view },
      });
    }
  }
  return found;
}
