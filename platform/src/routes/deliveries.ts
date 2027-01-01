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
import { PATHS, roleHolds, type RefusalHook } from '../permissions.js';
import { approveReaders, displayReaders } from '../jobs/dashboardReaders.js';
import { clearDelivery, deliveryStatus, lockSchedule, queueDelivery, saveDelivery } from './deliveryQueue.js';
import { sessionOf } from '../session.js';
import { onlyKeys, parseDbId, type Body } from '../validate.js';
import { identityFor } from '../viewAs.js';
import { currentReportSources, parseSummaryInput, type SummaryInput } from '../jobs/summarySources.js';
import { canReceiveFile, fileApproval, type DashboardFile } from '../jobs/fileApproval.js';
import { canScheduleQuestion } from './chatSchedule.js';
import { deliveryContext } from '../jobs/dashboardDelivery.js';
import { requireAiProvider } from './ai.js';
import { DASHBOARD_SQL } from './dashboards.js';
import { presetView } from './presets.js';
import { REPORT_SQL } from './reports.js';

const currentCondition = '($6 AND d.condition_context=$4::jsonb AND d.condition_version=$5)';

type Method = 'GET' | 'PUT' | 'DELETE' | 'POST';
const currentView = '(d.dashboard_context=$4::jsonb AND d.dashboard_version=$5)';
function deliveryRoute(dashboard: boolean, method: Method) {
  if (dashboard) return method === 'POST' ? PATHS.dashboardDeliveryNow : PATHS.dashboardDelivery;
  return method === 'POST' ? PATHS.deliveryNow : PATHS.delivery;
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
      const targetKind = dashboard ? 'dashboard' : 'report';
      const { role } = identityFor(sessionOf(res)!);
      const enabled = process.env.CUBEBI_DELIVERIES === 'true';
      const canName = roleHolds(role, 'content.write');
      const emailEnabled = enabled && process.env.CUBEBI_MAIL_ENABLED === 'true';
      const session = sessionOf(res)!;
      const filesEnabled =
        dashboard &&
        emailEnabled &&
        process.env.CUBEBI_RENDERER === '1' &&
        process.env.CUBEBI_DELIVERY_FILES === 'true' &&
        canReceiveFile(session);
      const aiEnabled = dashboard
        ? canScheduleQuestion(config, sessionOf(res))
        : enabled && process.env.CUBEBI_SCHEDULED_AI === 'true' && role !== 'viewer' && !!config.aiAgentSecret;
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
          if (method === 'DELETE') onlyKeys(body, []);
        }
        const args = [id, owner, issuer];
        if (method === 'GET') {
          const fields = board
            ? `d.inbox_reminder AS email, ${currentView} AS current, CASE WHEN ${currentView} THEN d.dashboard_view END AS view,
               d.dashboard_readers AS "selectedIds",
               CASE WHEN cardinality(d.dashboard_readers)>0 THEN d.id END AS "readerId",
               d.dashboard_file->>'format' AS "fileFormat",
               CASE WHEN ${currentView} AND d.dashboard_file->>'format'='csv' THEN d.dashboard_file->'tiles' END AS "fileTiles",
               CASE WHEN d.dashboard_file IS NOT NULL THEN d.id END AS "fileId",
               CASE WHEN d.dashboard_summary IS NOT NULL THEN d.id END AS "summaryId",
               CASE WHEN d.dashboard_summary IS NOT NULL THEN d.ai_provider END AS "aiProvider"`
            : `d.email,d.prompt,CASE WHEN d.prompt<>'' THEN d.ai_provider END AS "aiProvider",
             CASE WHEN d.prompt_condition IS NOT NULL THEN ${currentCondition} END AS "conditionCurrent",
             CASE WHEN d.prompt_condition IS NOT NULL THEN d.id END AS "conditionId",
             CASE WHEN ${currentCondition} THEN d.prompt_condition END AS condition,
             CASE WHEN ${currentCondition} THEN d.condition_state->'latest' END AS "conditionResult",
             CASE WHEN $6 AND d.answer_context=$4::jsonb AND d.answer_version=$5 AND d.answered_at>now()-interval '1 day' THEN d.answer END AS answer`;
          const row = (
            await db.query<Record<string, unknown>>(
              `SELECT s.form,${fields},${deliveryStatus(targetKind)}
      FROM report_deliveries d JOIN schedules s ON s.target_id=d.id AND s.kind='delivery' AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
      WHERE d.${field}=$1 AND d.owner_sub=$2 AND d.issuer=$3`,
              board ? [...args, context, board.published_version] : [...args, context, report?.version, aiEnabled],
            )
          ).rows[0];
          if (board) {
            if (row) {
              const ids = row.selectedIds as string[];
              delete row.selectedIds;
              if (ids?.length) Object.assign(row, await displayReaders(db, owner, ids, canName));
            }
            return {
              enabled,
              readersEnabled: enabled && canName,
              emailEnabled,
              filesEnabled,
              aiEnabled,
              ...(aiEnabled && { aiProvider, rowLimit: config.aiMaxRows ?? 100 }),
              delivery: row ?? null,
            };
          }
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
            dashboard_summary?: unknown;
            dashboard_file?: unknown;
            readers?: string[];
          }>(
            `SELECT id,email,inbox_reminder,prompt,ai_provider,run_now${
              board
                ? ', dashboard_summary, dashboard_file, dashboard_readers AS readers, ' + currentView + ' AS current'
                : ', prompt_condition IS NOT NULL AS conditioned, (prompt_condition IS NULL OR (condition_context=$4::jsonb AND condition_version=$5)) AS current'
            } FROM report_deliveries${board ? ' d' : ''} WHERE ${field}=$1 AND owner_sub=$2 AND issuer=$3 FOR UPDATE`,
            [...args, context, board ? board.published_version : report?.version],
          )
        ).rows[0];
        let summary: SummaryInput | null = null;
        let attachment: DashboardFile | null = null;
        const readers =
          board && (method === 'PUT' || method === 'POST')
            ? await approveReaders(db, owner, canName, old && { id: old.id, readers: old.readers ?? [] }, method, body)
            : [];
        if (board && method !== 'DELETE') {
          // An older dialog cannot silently send, replace or remove an approved attachment.
          if (
            old?.dashboard_file != null
              ? body.fileId !== old.id || (method === 'PUT' && !Object.hasOwn(body, 'file'))
              : Object.hasOwn(body, 'fileId')
          )
            throw new HttpError(409, 'Refresh and review the current attachment setting');
          const file = method === 'POST' ? old?.dashboard_file : body.file;
          if (file != null) {
            if (!filesEnabled || !(method === 'POST' ? old?.inbox_reminder : body.email === true))
              throw new HttpError(409, 'Dashboard file unavailable');
            attachment = fileApproval(file, session, method === 'POST');
            const current = await currentReportSources(db, session, new Map([[id, attachment]]));
            if (!current.has(id)) throw new HttpError(409, 'Reload the dashboard and review the visible reports');
          }
          // A legacy or stale tab must never start or silently replace a recurring AI approval.
          const approved = old?.dashboard_summary != null;
          if (
            approved
              ? body.summaryId !== old.id || (method === 'PUT' && !Object.hasOwn(body, 'summary'))
              : Object.hasOwn(body, 'summaryId')
          )
            throw new HttpError(409, 'Refresh and review the current dashboard summary setting');
          const input = method === 'POST' ? old?.dashboard_summary : body.summary;
          if (input != null) {
            if (
              !aiEnabled ||
              req.get('x-cubebi-ai-provider') !== aiProvider ||
              (method === 'POST' && old?.ai_provider !== aiProvider)
            )
              throw new HttpError(409, 'Review the AI provider and save the schedule again.');
            summary = parseSummaryInput(input);
            const current = await currentReportSources(db, sessionOf(res)!, new Map([[id, summary]]));
            if (!current.has(id)) throw new HttpError(409, 'Reload the dashboard and review the visible reports');
          }
        }
        const schedule = await lockSchedule(db, old, owner, issuer);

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
          await queueDelivery(db, old, targetKind, accepted);
        } else {
          if (method === 'DELETE' && !old) throw new HttpError(404, 'Not found');
          if (old) cancelled = await clearDelivery(db, old, schedule, method === 'PUT');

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
                text: `INSERT INTO report_deliveries(dashboard_id,owner_sub,issuer,dashboard_version,dashboard_view,dashboard_context,inbox_reminder,email,prompt,dashboard_summary,ai_provider,dashboard_file,dashboard_readers)
                VALUES($1,$2,$3,$4,$5,$6,$7,false,'',$8,$9,$10,$11) RETURNING id`,
                values: [
                  ...args,
                  board.published_version,
                  view,
                  context,
                  body.email === true,
                  summary,
                  aiProvider,
                  attachment,
                  readers,
                ],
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
            await saveDelivery(db, owner, issuer, body.form, insert);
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
