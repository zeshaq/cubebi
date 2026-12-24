// A definition belongs to one person and watches the report as saved.
// Only report and definition IDs go to audit. There is no scheduler here.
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
  list: 'SELECT id, measure, rule FROM report_alerts WHERE report_id=$1 AND owner_sub=$2 ORDER BY id',
  lock: 'SELECT pg_advisory_xact_lock(73113, hashtext($1))',
  count: 'SELECT count(*)::int AS count FROM report_alerts WHERE owner_sub=$1',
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

export function registerAlerts(app: Express, pool: pg.Pool, onRefused: RefusalHook): void {
  app.get(
    PATHS.reportAlerts,
    contentRoute('GET', PATHS.reportAlerts, onRefused, async (req, res, who) => {
      const id = parseDbId(req.params.id);
      const data = await inSnapshot(pool, async (db) => {
        const report = await reportFor(db, who, id, false);
        if (who.sub === null) return { items: [], measures: [], reason: null, viewAs: true };
        const items = (await db.query<SavedAlert>(ALERT_SQL.list, [id, who.sub])).rows;
        const result = alertTarget(report);
        return {
          items,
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
        const count = (await db.query<{ count: number }>(ALERT_SQL.count, [sub])).rows[0];
        if (!count) throw new Error('Missing alert count');
        if (count.count >= 20) throw new HttpError(409, 'You can save up to 20 alerts');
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
