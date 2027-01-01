import type pg from 'pg';
import { isDeepStrictEqual } from 'node:util';
import { currentReportSources, parseSummaryInput, type SummaryInput } from './summarySources.js';
import {
  contentIdentity,
  dashboardObject,
  loadContent,
  type ContentIdentity,
  type DashboardRow,
} from '../contentAccess.js';
import type { SessionRow } from '../sessionStore.js';
import { identityFor } from '../viewAs.js';
import type { Handler } from './runner.js';
import { fileApproval } from './fileApproval.js';
import { presetView } from '../routes/presets.js';
import { roleHolds } from '../permissions.js';
import { validReaderIds } from './dashboardReaders.js';
import { publishDashboardLinks } from './publishReaders.js';
import { StopDelivery } from './policy.js';

type Owner = Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'> & { email?: string | null };
type Job = Parameters<Handler['run']>[0];

export function deliveryContext(owner: Owner) {
  const { role, groups, country } = identityFor(owner);
  return JSON.stringify({ role, groups: [...groups].sort(), country });
}

// A link needs only dashboard access. Summaries and attachments must also
// match all approved report revisions and current tile permissions.
export async function checkDashboardDelivery(db: pg.PoolClient, job: Job, owner: Owner) {
  const who = contentIdentity(owner);
  const {
    rows: [row],
  } = await db.query<
    DashboardRow & {
      current: boolean;
      inbox_reminder: boolean;
      dashboard_summary: unknown;
      ai_provider: string;
      dashboard_file: unknown;
      dashboard_readers: unknown;
      dashboard_view: string;
      published_version: number;
    }
  >(
    `SELECT b.id,b.folder_id,b.owner_sub,b.published_version,d.inbox_reminder,d.dashboard_summary,d.ai_provider,d.dashboard_file,d.dashboard_view,d.dashboard_readers,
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
  const readers = row.dashboard_readers;
  if (!validReaderIds(readers, job.person_sub) || (readers.length && !roleHolds(who.role, 'content.write')))
    throw new StopDelivery();
  const summary = row.dashboard_summary == null ? null : parseSummaryInput(row.dashboard_summary);
  if (summary && !(await currentReportSources(db, owner, new Map([[row.id, summary]]))).has(row.id))
    throw new StopDelivery();
  let file = null;
  if (row.dashboard_file != null) {
    if (!row.inbox_reminder) throw new StopDelivery();
    try {
      file = {
        ...fileApproval(row.dashboard_file, owner, true),
        id: row.id,
        version: row.published_version,
        search: presetView({ view: row.dashboard_view }),
      };
    } catch {
      throw new StopDelivery();
    }
    if (!(await currentReportSources(db, owner, new Map([[row.id, file]]))).has(row.id)) throw new StopDelivery();
  }
  if (file || readers.length) {
    const current = await db.query(
      "SELECT 1 FROM job_runs WHERE id=$1 AND person_sub=$2 AND target_id=$3 AND schedule_id=$4 AND attempt=$5 AND kind='delivery' AND status='running'",
      [job.id, job.person_sub, job.target_id, job.schedule_id, job.attempt],
    );
    if (!current.rowCount) throw new StopDelivery();
  }
  const { id, owner_sub, folder_id, published_version } = row;
  return {
    board: { id, owner_sub, folder_id, published_version },
    readers,
    reminder: row.inbox_reminder,
    summary,
    provider: row.ai_provider,
    file,
  };
}

type Approval = Awaited<ReturnType<typeof checkDashboardDelivery>>;

export function dashboardPublisher(
  job: Job,
  owner: Owner,
  approval?: Approval,
  answer?: string,
  audience: ContentIdentity[] = [],
) {
  return async (db: pg.PoolClient) => {
    const current = await checkDashboardDelivery(db, job, owner);
    if (
      approval ? !isDeepStrictEqual(approval, current) : current.summary || current.reminder || current.readers.length
    )
      throw new StopDelivery();
    if (current.summary) {
      if (!answer) throw new Error('Summary unavailable');
      const saved = await db.query(
        `UPDATE report_deliveries SET answer=$2,answer_context=dashboard_context,answered_at=now(),
           answer_version=dashboard_version,answer_run_id=$3 WHERE id=$1 RETURNING id`,
        [job.target_id, answer, job.id],
      );
      if (saved.rowCount !== 1) throw new StopDelivery();
    }
    await publishDashboardLinks(db, job, current.board, current.readers, audience);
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

type SummaryAnswer = { answer?: string; answered_at?: Date };

// An older ready notice can still open the dashboard. Only the latest run
// can also open its summary, after a fresh check of every published chart.
export async function dashboardAnswers(
  db: pg.PoolClient,
  owner: Owner,
  issuer: string | undefined,
  ids: number[],
  read = false,
) {
  const found = new Map<number, SummaryAnswer>();
  const who = contentIdentity(owner);
  if (!ids.length || !issuer || !who.sub || owner.viewAs != null) return found;
  const { rows } = await db.query<DashboardRow & SummaryAnswer & { notice_id: number; dashboard_summary: unknown }>(
    `SELECT n.id AS notice_id,b.id,b.folder_id,b.owner_sub,d.dashboard_summary${read ? ',d.answer,d.answered_at' : ''}
       FROM notices n
       JOIN report_deliveries d ON d.id=(n.detail->>'deliveryId')::int AND d.owner_sub=n.person_sub
         AND d.answer_run_id=(n.detail->>'runId')::int
       JOIN dashboards b ON b.id=d.dashboard_id AND b.published_version=d.dashboard_version
       JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
       JOIN job_runs j ON j.id=d.answer_run_id AND j.status='ok' AND j.person_sub=d.owner_sub
         AND j.schedule_id=s.id AND j.kind=s.kind AND j.target_id=d.id
       WHERE n.kind='dashboard_ready' AND n.id=ANY($1::int[]) AND n.person_sub=$2 AND d.issuer=$3
         AND d.dashboard_summary IS NOT NULL AND d.answer_version=b.published_version
         AND d.dashboard_context=$4::jsonb AND d.answer_context=d.dashboard_context
         AND d.answered_at>now()-interval '1 day' AND s.state='active'`,
    [ids, who.sub, issuer, deliveryContext(owner)],
  );
  if (!rows.length) return found;
  const access = await loadContent(db, rows.map(dashboardObject));
  const checks = new Map<number, SummaryInput>();
  for (const row of rows) {
    if (!access.mayView(who, dashboardObject(row))) continue;
    try {
      checks.set(row.id, parseSummaryInput(row.dashboard_summary));
    } catch {
      // A malformed approval must not hide unrelated Inbox entries.
      continue;
    }
  }
  const current = await currentReportSources(db, owner, checks);
  for (const row of rows) {
    if (current.has(row.id)) found.set(row.notice_id, read ? { answer: row.answer, answered_at: row.answered_at } : {});
  }
  return found;
}
