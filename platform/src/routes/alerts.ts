// A definition belongs to one person and watches the report as saved.
// Only report and definition IDs go to audit.
import { checkAlert, visibleChecks, type StoredCheck, type AlertLoad } from '../alerts/check.js';
import { queryHash } from '../alerts/state.js';
import { changeDaily, dailyView, DAILY_SQL, type DailyRow } from '../alerts/daily.js';
import { parseSchedule } from '../schedule.js';
import { sessionOf } from '../session.js';
import type { Express } from 'express';
import type pg from 'pg';
import { parseAlert } from '../alerts/definition.js';
import { alertTarget, type AlertRule } from '../alerts/target.js';
import { actorOf, writeRecord } from '../audit.js';
import { contentRoute, loadContent, reportObject, type ContentIdentity, type ReportRow } from '../contentAccess.js';
import { inSnapshot, inTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { parseDbId } from '../validate.js';
import { REPORT_SQL } from './reports.js';

interface SavedAlert {
  id: number;
  measure: string;
  rule: AlertRule;
}

export const ALERT_SQL = {
  check: `SELECT measure,rule,generation,basis,check_state,earlier FROM report_alerts
    WHERE report_id=$1 AND owner_sub=$2 AND id=$3`,
  save: `UPDATE report_alerts SET generation=generation+1,basis=$5,check_state=$6,earlier=$7
    WHERE report_id=$1 AND owner_sub=$2 AND id=$3 AND generation=$4`,
  list: `SELECT id, measure, rule, basis, check_state FROM report_alerts
    WHERE report_id=$1 AND owner_sub=$2 ORDER BY id`,
  lock: 'SELECT pg_advisory_xact_lock(73113, hashtext($1))',
  watched: `SELECT r.id, r.folder_id, r.owner_sub FROM report_alerts a
    JOIN reports r ON r.id=a.report_id WHERE a.owner_sub=$1`,
  insert: 'INSERT INTO report_alerts(report_id,owner_sub,measure,rule) VALUES($1,$2,$3,$4) RETURNING id, measure, rule',
  delete: 'DELETE FROM report_alerts WHERE report_id=$1 AND owner_sub=$2 AND id=$3 RETURNING id',
} as const;

function owner(who: ContentIdentity): string {
  if (who.sub === null) throw new HttpError(409, 'End view as before changing alerts');
  return who.sub;
}

async function reportFor(db: pg.PoolClient, who: ContentIdentity, id: number, lock: boolean) {
  const row = (await db.query<ReportRow>(lock ? REPORT_SQL.lock : REPORT_SQL.one, [id])).rows[0];
  if (!row) throw new HttpError(404, 'Not found');
  const object = reportObject(row);
  const state = await loadContent(db, [object]);
  state.require(who, object, 'view');
  return row;
}

export function registerAlerts(
  app: Express,
  pool: pg.Pool,
  onRefused: RefusalHook,
  load?: AlertLoad,
  issuer?: string,
): void {
  const schedulingEnabled =
    !!issuer && process.env.CUBEBI_DELIVERIES === 'true' && process.env.CUBEBI_DAILY_ALERTS === 'true';
  app.get(
    PATHS.reportAlerts,
    contentRoute('GET', PATHS.reportAlerts, onRefused, async (req, res, who) => {
      const id = parseDbId(req.params.id);
      const data = await inSnapshot(pool, async (db) => {
        const report = await reportFor(db, who, id, false);
        if (who.sub === null) return { items: [], measures: [], reason: null, viewAs: true };
        const session = sessionOf(res);
        if (!session) throw new HttpError(401, 'Not signed in');
        const { rows } = await db.query<SavedAlert & Pick<StoredCheck, 'basis' | 'check_state'>>(ALERT_SQL.list, [
          id,
          who.sub,
        ]);
        const result = alertTarget(report);
        const daily = new Map<number, DailyRow>();
        if (issuer && rows.length) {
          const schedules = await db.query<DailyRow>(DAILY_SQL.list, [who.sub, issuer, rows.map((r) => r.id)]);
          for (const schedule of schedules.rows) daily.set(schedule.target_id, schedule);
        }
        const target = 'target' in result ? result.target : undefined;
        return {
          ...(schedulingEnabled ? { schedulingEnabled } : {}),
          items: rows.map((row) => ({
            id: row.id,
            measure: row.measure,
            rule: row.rule,
            checks: target ? visibleChecks(session, id, target, row) : [],
            ...(daily.has(row.id) ? { schedule: dailyView(session, id, target, row, daily.get(row.id)!) } : {}),
          })),
          measures: 'target' in result ? result.target.measures.filter((m) => m.length <= 255) : [],
          reason: 'reason' in result ? result.reason : null,
          viewAs: false,
        };
      });
      res.set('Cache-Control', 'no-store').json(data);
    }),
  );
  app.post(
    PATHS.reportAlerts,
    contentRoute('POST', PATHS.reportAlerts, onRefused, async (req, res, who) => {
      const sub = owner(who);
      const id = parseDbId(req.params.id);
      const alert = await inTransaction(pool, async (db) => {
        const result = alertTarget(await reportFor(db, who, id, true));
        if ('reason' in result) throw new HttpError(400, 'This report cannot be watched');
        const { measure, rule } = parseAlert(req.body, result.target.measures);
        // Serialize the cap across different reports owned or watched by this person.
        await db.query(ALERT_SQL.lock, [sub]);
        // Only count conditions the owner can still see and remove. Keep
        // inaccessible definitions private if the original grant is restored.
        const watched = await db.query<Pick<ReportRow, 'id' | 'folder_id' | 'owner_sub'>>(ALERT_SQL.watched, [sub]);
        if (watched.rows.length >= 20) {
          const objects = watched.rows.map(reportObject);
          const state = await loadContent(db, objects);
          if (objects.filter((obj) => state.mayView(who, obj)).length >= 20)
            throw new HttpError(409, 'You can save up to 20 alerts');
        }
        const row = (await db.query<SavedAlert>(ALERT_SQL.insert, [id, sub, measure, rule])).rows[0];
        if (!row) throw new Error('Missing alert');
        await writeRecord(db, {
          actor: actorOf(res),
          action: 'alert.create',
          objectId: id,
          detail: { alert_id: row.id },
        });
        return row;
      });
      res.status(201).set('Cache-Control', 'no-store').json(alert);
    }),
  );
  app.post(
    PATHS.reportAlertCheck,
    contentRoute('POST', PATHS.reportAlertCheck, onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      const sub = owner(who);
      const id = parseDbId(req.params.id);
      const alertId = parseDbId(req.params.alertId);
      const body: unknown = req.body;
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length ||
        Object.keys(req.query).length
      )
        throw new HttpError(400, 'A check uses only the saved alert and report');
      const session = sessionOf(res);
      if (!session) throw new HttpError(401, 'Not signed in');
      const key = [id, sub, alertId];
      const { target, saved } = await inSnapshot(pool, async (db) => {
        const report = await reportFor(db, who, id, false);
        const saved = (await db.query<StoredCheck>(ALERT_SQL.check, key)).rows[0];
        if (!saved) throw new HttpError(404, 'Not found');
        const plan = alertTarget(report);
        if ('reason' in plan || !plan.target.measures.includes(saved.measure))
          throw new HttpError(409, 'This report no longer supports the saved condition');
        return { target: plan.target, saved };
      });
      if (!load) throw new HttpError(503, 'Alert checks unavailable');
      const check = await checkAlert(session, id, target, saved, load);
      // No transaction spans Cube. A revocation, edited query, removal or
      // competing check prevents the result from being published.
      await inTransaction(pool, async (db) => {
        const current = await reportFor(db, who, id, true);
        if (current.query_kind !== 'json' || queryHash(current.query) !== check.basis.queryHash)
          throw new HttpError(409, 'Report changed during the check');
        const stored = await db.query(ALERT_SQL.save, [
          ...key,
          saved.generation,
          check.basis,
          check.state,
          JSON.stringify(check.history),
        ]);
        if (!stored.rowCount) throw new HttpError(409, 'Alert changed during the check');
        await writeRecord(db, {
          actor: actorOf(res),
          action: 'alert.check',
          objectId: id,
          detail: { alert_id: alertId },
        });
      });
      res.json(check.result);
    }),
  );
  app.put(
    PATHS.reportAlert,
    contentRoute('PUT', PATHS.reportAlert, onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      owner(who);
      if (!issuer) throw new HttpError(409, 'Use your own standalone account');
      const session = sessionOf(res);
      if (!session) throw new HttpError(401, 'Not signed in');
      const id = parseDbId(req.params.id);
      const alertId = parseDbId(req.params.alertId);
      const body = req.body as { schedule?: unknown } | undefined;
      if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'schedule') || Object.keys(req.query).length)
        throw new HttpError(400, 'Expected a daily schedule or null');
      const form = body.schedule === null ? null : parseSchedule(body.schedule, { forms: ['day'] });
      if (form && !schedulingEnabled) throw new HttpError(409, 'Daily checks are unavailable');
      const schedule = await inTransaction(pool, async (db) => {
        const plan = alertTarget(await reportFor(db, who, id, true));
        const saved = await changeDaily(
          db,
          session,
          issuer,
          id,
          alertId,
          'target' in plan ? plan.target : undefined,
          form,
        );
        await writeRecord(db, {
          actor: actorOf(res),
          action: form ? 'alert.schedule' : 'alert.unschedule',
          objectId: id,
          detail: { alert_id: alertId },
        });
        return saved;
      });
      res.json({ schedule });
    }),
  );
  app.delete(
    PATHS.reportAlert,
    contentRoute('DELETE', PATHS.reportAlert, onRefused, async (req, res, who) => {
      const sub = owner(who);
      const id = parseDbId(req.params.id);
      const alertId = parseDbId(req.params.alertId);
      await inTransaction(pool, async (db) => {
        await reportFor(db, who, id, true);
        const deleted = await db.query(ALERT_SQL.delete, [id, sub, alertId]);
        if (!deleted.rowCount) throw new HttpError(404, 'Not found');
        await writeRecord(db, {
          actor: actorOf(res),
          action: 'alert.delete',
          objectId: id,
          detail: { alert_id: alertId },
        });
      });
      res.status(204).end();
    }),
  );
}
