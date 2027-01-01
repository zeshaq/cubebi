import { randomUUID } from 'node:crypto';
import { parseAlert } from '../alerts/definition.js';
import { alertTarget } from '../alerts/target.js';
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import type { Config } from '../config.js';
import {
  contentRoute,
  dashboardObject,
  loadContent,
  reportObject,
  type DashboardRow,
  type ReportRow,
} from '../contentAccess.js';
import { inTransaction } from '../db.js';
import { requestId } from '../observability.js';
import { knownClaims } from '../directory.js';
import { HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { nextRun, parseSchedule } from '../schedule.js';
import { sessionOf } from '../session.js';
import { onlyKeys, parseDbId, type Body } from '../validate.js';
import { identityFor } from '../viewAs.js';
import { deliveryContext } from '../jobs/dashboardDelivery.js';
import { requireAiProvider } from './ai.js';
import { DASHBOARD_SQL } from './dashboards.js';
import { presetView } from './presets.js';
import { REPORT_SQL } from './reports.js';

const currentCondition = '($6 AND d.condition_context=$4::jsonb AND d.condition_version=$5)';
const unfinished = "status IN ('queued','running','waiting','held')";
const busy = `(d.run_now OR EXISTS(SELECT 1 FROM job_runs WHERE schedule_id=s.id AND ${unfinished}))`;
// The two resource kinds share quota and job state, but have separate
// rate limits and audit object types. Both SQL fragments are server constants.
type Method = 'GET' | 'PUT' | 'DELETE' | 'POST';
const currentView = '(d.dashboard_context=$4::jsonb AND d.dashboard_version=$5)';
function deliveryRoute(dashboard: boolean, method: Method) {
  if (dashboard) return method === 'POST' ? PATHS.dashboardDeliveryNow : PATHS.dashboardDelivery;
  return method === 'POST' ? PATHS.deliveryNow : PATHS.delivery;
}
function recentRun(dashboard: boolean) {
  const action = dashboard ? 'dashboard.delivery.now' : 'delivery.now';
  const field = dashboard ? 'dashboard_id' : 'report_id';
  return `(EXISTS(SELECT 1 FROM audit_log WHERE action='${action}' AND actor_sub=d.owner_sub
    AND object_id=d.${field}::text AND at>now()-interval '1 minute')
  OR EXISTS(SELECT 1 FROM job_runs WHERE schedule_id=s.id AND created_at>now()-interval '1 minute'))`;
}

export function registerDeliveries(app: Express, pool: pg.Pool, config: Config, onRefused: RefusalHook) {
  const aiProvider = config.aiProvider ?? 'anthropic';
  const route = (method: Method, dashboard = false) =>
    contentRoute(method, deliveryRoute(dashboard, method), onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      if (!who.sub || config.governed || config.provider.external || !knownClaims(config.provider))
        throw new HttpError(409, 'Use your own standalone account');
      const id = parseDbId(req.params.id);
      const issuer = config.provider.issuer;
      const owner = who.sub;
      const field = dashboard ? 'dashboard_id' : 'report_id';
      const recent = recentRun(dashboard);
      const { role } = identityFor(sessionOf(res)!);
      const enabled = process.env.CUBEBI_DELIVERIES === 'true';
      const emailEnabled = enabled && process.env.CUBEBI_MAIL_ENABLED === 'true';
      const aiEnabled =
        enabled && process.env.CUBEBI_SCHEDULED_AI === 'true' && role !== 'viewer' && !!config.aiAgentSecret;
      const context = deliveryContext(sessionOf(res)!);
      const result = await inTransaction(pool, async (db) => {
        const board = dashboard
          ? (
              await db.query<DashboardRow & { updated_at: Date; published_version: number }>(
                method === 'GET' ? DASHBOARD_SQL.one : DASHBOARD_SQL.lock,
                [id],
              )
            ).rows[0]
          : undefined;
        const report = dashboard
          ? undefined
          : (await db.query<ReportRow & { version: number }>(method === 'GET' ? REPORT_SQL.one : REPORT_SQL.lock, [id]))
              .rows[0];
        const obj =
          board && board.published_version > 0 ? dashboardObject(board) : report ? reportObject(report) : null;
        if (!obj) throw new HttpError(404, 'Not found');
        (await loadContent(db, [obj])).require(who, obj, 'view');
        const body = (req.body === undefined ? {} : req.body) as Body;
        if (board && method !== 'GET') {
          if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected an object');
          if (method === 'PUT') {
            onlyKeys(body, ['form', 'updatedAt', 'view', 'email']);
            if (Object.hasOwn(body, 'email') && typeof body.email !== 'boolean')
              throw new HttpError(400, 'Invalid reminder setting');
          } else if (Object.keys(body).length) throw new HttpError(400, 'No delivery settings can be given here');
        }
        const args = [id, owner, issuer];
        if (method === 'GET') {
          const fields = board
            ? `d.inbox_reminder AS email, ${currentView} AS current, CASE WHEN ${currentView} THEN d.dashboard_view END AS view`
            : `d.email,d.prompt,CASE WHEN d.prompt<>'' THEN d.ai_provider END AS "aiProvider",
             CASE WHEN d.prompt_condition IS NOT NULL THEN ${currentCondition} END AS "conditionCurrent",
             CASE WHEN d.prompt_condition IS NOT NULL THEN d.id END AS "conditionId",
             CASE WHEN ${currentCondition} THEN d.prompt_condition END AS condition,
             CASE WHEN ${currentCondition} THEN d.condition_state->'latest' END AS "conditionResult",
             CASE WHEN $6 AND d.answer_context=$4::jsonb AND d.answer_version=$5 AND d.answered_at>now()-interval '1 day' THEN d.answer END AS answer`;
          const row = (
            await db.query<Record<string, unknown>>(
              `SELECT s.form,${fields},s.state,s.reason,s.next_run_at AS "nextRunAt",
      ${busy} AS busy, ${recent} AS recent,
      CASE WHEN d.run_now THEN jsonb_build_object('requestId',d.pending_request_id,'status','queued')
        ELSE (SELECT jsonb_build_object('requestId',request_id,'status',status) FROM job_runs
              WHERE schedule_id=s.id AND trigger='now' ORDER BY id DESC LIMIT 1) END AS manual,
      CASE WHEN d.run_now THEN 'queued' ELSE (SELECT status FROM job_runs WHERE schedule_id=s.id
        ORDER BY (${unfinished}) DESC,id DESC LIMIT 1) END AS "lastStatus"
      FROM report_deliveries d JOIN schedules s ON s.target_id=d.id AND s.kind='delivery' AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
      WHERE d.${field}=$1 AND d.owner_sub=$2 AND d.issuer=$3`,
              board ? [...args, context, board.published_version] : [...args, context, report?.version, aiEnabled],
            )
          ).rows[0];
          if (board) return { enabled, emailEnabled, delivery: row ?? null };
          const target = aiEnabled && report ? alertTarget(report) : null;
          return {
            emailEnabled,
            aiEnabled,
            ...(aiEnabled
              ? {
                  aiProvider,
                  rowLimit: config.aiMaxRows ?? 100,
                  reportVersion: report?.version,
                  conditionMeasures: target && 'target' in target ? target.target.measures : [],
                }
              : {}),
            delivery: row ?? null,
          };
        }
        const old = (
          await db.query<{
            id: number;
            email: boolean;
            inbox_reminder: boolean;
            prompt: string;
            ai_provider: string;
            run_now: boolean;
            current?: boolean;
            conditioned?: boolean;
          }>(
            `SELECT id,email,inbox_reminder,prompt,ai_provider,run_now${
              board
                ? ', ' + currentView + ' AS current'
                : ', prompt_condition IS NOT NULL AS conditioned, (prompt_condition IS NULL OR (condition_context=$4::jsonb AND condition_version=$5)) AS current'
            } FROM report_deliveries${board ? ' d' : ''} WHERE ${field}=$1 AND owner_sub=$2 AND issuer=$3 FOR UPDATE`,
            [...args, context, board ? board.published_version : report?.version],
          )
        ).rows[0];
        // Serialize with scheduled tick before taking a fresh snapshot of runs.
        const schedule = old
          ? (
              await db.query<{ id: number }>(
                "SELECT id FROM schedules WHERE kind='delivery' AND target_id=$1 AND owner_sub=$2 AND issuer=$3 FOR UPDATE",
                [old.id, owner, issuer],
              )
            ).rows[0]
          : undefined;
        let accepted: string | undefined;
        let cancelled = false;
        if (method === 'POST') {
          if (
            !old ||
            (board
              ? !enabled || !old.current || (old.inbox_reminder && !emailEnabled)
              : old.current === false ||
                (!old.email && !old.prompt) ||
                (old.email && !emailEnabled) ||
                (old.prompt && !aiEnabled))
          )
            throw new HttpError(409, 'Schedule unavailable');
          if (old.prompt) {
            requireAiProvider(req, aiProvider);
            if (old.ai_provider !== aiProvider)
              throw new HttpError(409, 'Review the new AI provider and save the schedule again.');
          }
          accepted = requestId(res) ?? randomUUID();
          const queued = await db.query(
            `UPDATE report_deliveries d SET run_now=true,pending_request_id=$2,pending_accepted_at=clock_timestamp()
             FROM schedules s WHERE d.id=$1 AND s.kind='delivery' AND s.target_id=d.id AND s.state='active'
             AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer AND NOT ${busy} AND NOT ${recent}`,
            [old.id, accepted],
          );
          if (!queued.rowCount) throw new HttpError(409, 'Schedule paused, busy or recently run');
        } else {
          if (method === 'DELETE' && !old) throw new HttpError(404, 'Not found');
          if (old) {
            if (old.run_now && method === 'PUT') throw new HttpError(409, 'Delivery pending');
            const active = schedule
              ? (
                  await db.query<{ id: number; status: string }>(
                    `SELECT id,status FROM job_runs WHERE schedule_id=$1 AND ${unfinished} LIMIT 1`,
                    [schedule.id],
                  )
                ).rows[0]
              : undefined;
            if (active) {
              if (method === 'PUT' || active.status !== 'queued') throw new HttpError(409, 'Delivery busy');
              // The cleanup trigger records cancellation. Refuse if dispatch won the claim.
              const locked = await db.query("SELECT id FROM job_runs WHERE id=$1 AND status='queued' FOR UPDATE", [
                active.id,
              ]);
              if (!locked.rowCount) throw new HttpError(409, 'Delivery busy');
            }
            cancelled = old.run_now || !!active;
            await db.query('DELETE FROM report_deliveries WHERE id=$1', [old.id]);
          }
          if (method === 'PUT') {
            let insert: { text: string; values: unknown[] };
            if (board) {
              const view = presetView(body);
              if (!enabled || (body.email && !emailEnabled)) throw new HttpError(409, 'Delivery unavailable');
              if (old?.inbox_reminder && body.email === undefined)
                throw new HttpError(409, 'Review the email reminder and save again');
              if (body.updatedAt !== board.updated_at.toISOString())
                throw new HttpError(409, 'Reload the dashboard and check your controls');
              insert = {
                text: `INSERT INTO report_deliveries(dashboard_id,owner_sub,issuer,dashboard_version,dashboard_view,dashboard_context,inbox_reminder,email,prompt)
                VALUES($1,$2,$3,$4,$5,$6,$7,false,'') RETURNING id`,
                values: [...args, board.published_version, view, context, body.email === true],
              };
            } else {
              if (
                report?.query_kind !== 'json' ||
                !body ||
                typeof body.email !== 'boolean' ||
                typeof body.prompt !== 'string' ||
                body.prompt.length > 1000 ||
                body.prompt.includes('\0')
              )
                throw new HttpError(400, 'Invalid report delivery');
              onlyKeys(body, ['form', 'email', 'prompt', 'condition', 'reportVersion', 'removeConditionId']);
              // A stale tab must not silently turn a filtered prompt into a recurring unconditional one.
              if (Object.hasOwn(body, 'removeConditionId') && (Object.hasOwn(body, 'condition') || !old?.conditioned))
                throw new HttpError(409, 'Refresh and review the current condition');
              if (old?.conditioned && !Object.hasOwn(body, 'condition') && body.removeConditionId !== old.id)
                throw new HttpError(409, 'Refresh and confirm removal of the current condition');
              const prompt = body.prompt.trim();
              if (!body.email && !prompt) throw new HttpError(400, 'Choose email or AI');
              if ((body.email && !emailEnabled) || (prompt && !aiEnabled))
                throw new HttpError(409, 'Channel unavailable');
              if (prompt) requireAiProvider(req, aiProvider);
              if (Object.hasOwn(body, 'condition') || Object.hasOwn(body, 'reportVersion')) {
                if (!prompt || body.email || !Number.isSafeInteger(body.reportVersion) || !body.condition)
                  throw new HttpError(400, 'A condition requires a report version and an AI prompt without email');
                if (body.reportVersion !== report.version)
                  throw new HttpError(409, 'Reload the report and review the condition');
                const plan = alertTarget(report);
                if (!('target' in plan)) throw new HttpError(400, 'This report cannot be checked');
                const condition = parseAlert(body.condition, plan.target.measures);
                insert = {
                  text: `INSERT INTO report_deliveries(report_id,owner_sub,issuer,email,prompt,ai_provider,
                    prompt_condition,condition_context,condition_version) VALUES($1,$2,$3,false,$4,$5,$6,$7,$8) RETURNING id`,
                  values: [...args, prompt, aiProvider, condition, context, report.version],
                };
              } else {
                insert = {
                  text: 'INSERT INTO report_deliveries(report_id,owner_sub,issuer,email,prompt,ai_provider) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
                  values: [...args, body.email, prompt, aiProvider],
                };
              }
            }
            const form = parseSchedule(body.form, { forms: ['day', 'week', 'month'] });
            await db.query('SELECT pg_advisory_xact_lock(73114,hashtext($1))', [owner]);
            const quota = await db.query(
              `SELECT 1 FROM report_deliveries WHERE owner_sub=$1 AND NOT EXISTS (
                SELECT 1 FROM schedules s WHERE s.kind='delivery' AND s.target_id=report_deliveries.id
                AND s.owner_sub=report_deliveries.owner_sub AND s.issuer=report_deliveries.issuer
                AND s.state='stopped' AND s.reason='no_access'
              ) LIMIT 20`,
              [owner],
            );
            if (quota.rows.length >= 20) throw new HttpError(409, 'Limit of 20 schedules');
            const saved = (await db.query<{ id: number }>(insert.text, insert.values)).rows[0]!;
            await db.query(
              "INSERT INTO schedules(kind,target_id,owner_sub,issuer,form,next_run_at) VALUES('delivery',$1,$2,$3,$4,$5)",
              [saved.id, owner, issuer, form, nextRun(form, new Date())],
            );
          }
        }
        await writeRecord(db, {
          actor: actorOf(res),
          action: board
            ? method === 'PUT'
              ? 'dashboard.delivery.save'
              : method === 'POST'
                ? 'dashboard.delivery.now'
                : 'dashboard.delivery.delete'
            : method === 'PUT'
              ? 'delivery.save'
              : method === 'POST'
                ? 'delivery.now'
                : 'delivery.delete',
          objectId: id,
        });
        if (method === 'POST') return { ok: true, requestId: accepted };
        if (method === 'DELETE') return { ok: true, cancelled };
        return { ok: true };
      });
      res.json(result);
    });
  app.get(PATHS.delivery, route('GET'));
  app.put(PATHS.delivery, route('PUT'));
  app.delete(PATHS.delivery, route('DELETE'));
  app.post(PATHS.deliveryNow, route('POST'));
  app.get(PATHS.dashboardDelivery, route('GET', true));
  app.put(PATHS.dashboardDelivery, route('PUT', true));
  app.delete(PATHS.dashboardDelivery, route('DELETE', true));
  app.post(PATHS.dashboardDeliveryNow, route('POST', true));
}
