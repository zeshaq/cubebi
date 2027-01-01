import type pg from 'pg';
import { contentIdentity, loadContent, reportObject, type ReportRow } from '../contentAccess.js';
import { alertTarget, type AlertRule } from './target.js';
import { visibleChecks, type AlertOwner } from './check.js';
import type { DailyState, Match } from './daily.js';

type Target = ReportRow & {
  name: string;
  alert_id: number;
  measure: string;
  rule: AlertRule;
  alert_state: DailyState;
};
type Notice = {
  object: { kind: 'report'; id: number; name: string };
  detail: { measure: string; rule: AlertRule; numbers: Match['numbers'] };
};

// The database check constrains alert notices to just these two positive IDs.
type Pointer = { alertId: number; runId: number };

// Called in the inbox snapshot. Missing or stale references become tombstones
// with no object id, link, user text, condition or number.
export async function alertNotices(
  db: pg.PoolClient,
  owner: AlertOwner,
  issuer: string | undefined,
  items: { id: number; kind: string; detail: unknown }[],
) {
  const found = new Map<number, Notice>();
  const pointers = items
    .filter((i) => i.kind === 'alert_fired')
    .map((i) => ({ id: i.id, pointer: i.detail as Pointer }));
  const who = contentIdentity(owner);
  if (!pointers.length || !issuer || !who.sub) return found;
  const { rows } = await db.query<Target>(
    `SELECT r.id,r.name,r.folder_id,r.owner_sub,r.query_kind,r.query,a.id AS alert_id,a.measure,a.rule,s.alert_state
      FROM report_alerts a JOIN reports r ON a.report_id=r.id
      JOIN schedules s ON s.kind='alert' AND s.target_id=a.id AND s.owner_sub=a.owner_sub
      WHERE a.owner_sub=$1 AND s.issuer=$2 AND a.id=ANY($3::int[])
        AND s.alert_state IS NOT NULL AND s.state='active'`,
    [who.sub, issuer, pointers.map((i) => i.pointer.alertId)],
  );
  const access = await loadContent(db, rows.map(reportObject));
  for (const row of rows) {
    if (!access.mayView(who, reportObject(row))) continue;
    const plan = alertTarget(row);
    if (!('target' in plan)) continue;
    const { id, name, measure, rule, alert_state: saved } = row;
    const history = visibleChecks(owner, id, plan.target, {
      measure,
      rule,
      basis: saved.basis,
      check_state: saved.check_state,
    });
    for (const { id: noticeId, pointer } of pointers) {
      if (pointer.alertId !== row.alert_id) continue;
      const match = saved.matches.find((m) => m.runId === pointer.runId);
      if (!match || !history.some((c) => c.fired && c.checkedAt === match.checkedAt)) continue;
      const { value, percent, low, high } = match.numbers;
      found.set(noticeId, {
        object: { kind: 'report', id, name },
        detail: { measure, rule, numbers: { value, percent, low, high } },
      });
    }
  }
  return found;
}
