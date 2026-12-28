import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import type { Config } from '../config.js';
import { contentRoute, loadContent, reportObject, type ReportRow } from '../contentAccess.js';
import { inTransaction } from '../db.js';
import { requestId } from '../observability.js';
import { knownClaims } from '../directory.js';
import { HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { nextRun, parseSchedule } from '../schedule.js';
import { sessionOf } from '../session.js';
import { parseDbId } from '../validate.js';
import { identityFor } from '../viewAs.js';
import { requireAiProvider } from './ai.js';
import { REPORT_SQL } from './reports.js';

const unfinished = "status IN ('queued','running','waiting','held')";
const busy = `(d.run_now OR EXISTS(SELECT 1 FROM job_runs WHERE schedule_id=s.id AND ${unfinished}))`;
const recent = `(EXISTS(SELECT 1 FROM audit_log WHERE action='delivery.now' AND actor_sub=d.owner_sub
    AND object_id=d.report_id::text AND at>now()-interval '1 minute')
  OR EXISTS(SELECT 1 FROM job_runs WHERE schedule_id=s.id AND created_at>now()-interval '1 minute'))`;

export function registerDeliveries(app: Express, pool: pg.Pool, config: Config, onRefused: RefusalHook) {
  const aiProvider = config.aiProvider ?? 'anthropic';
  const route = (method: 'GET' | 'PUT' | 'DELETE' | 'POST') =>
    contentRoute(method, method === 'POST' ? PATHS.deliveryNow : PATHS.delivery, onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      if (!who.sub || config.governed || config.provider.external || !knownClaims(config.provider))
        throw new HttpError(409, 'Use your own standalone account');
      const id = parseDbId(req.params.id);
      const issuer = config.provider.issuer;
      const owner = who.sub;
      const { role, groups, country } = identityFor(sessionOf(res)!);
      const enabled = process.env.CUBEBI_DELIVERIES === 'true';
      const emailEnabled = enabled && process.env.CUBEBI_MAIL_ENABLED === 'true';
      const aiEnabled =
        enabled && process.env.CUBEBI_SCHEDULED_AI === 'true' && role !== 'viewer' && !!config.aiAgentSecret;
      const context = JSON.stringify({ role, groups: [...groups].sort(), country });
      const result = await inTransaction(pool, async (db) => {
        const report = (
          await db.query<ReportRow & { version: number }>(method === 'GET' ? REPORT_SQL.one : REPORT_SQL.lock, [id])
        ).rows[0];
        if (!report) throw new HttpError(404, 'Not found');
        const obj = reportObject(report);
        (await loadContent(db, [obj])).require(who, obj, 'view');
        const args = [id, owner, issuer];
        if (method === 'GET') {
          const row = (
            await db.query<Record<string, unknown>>(
              `SELECT s.form,d.email,d.prompt,CASE WHEN d.prompt<>'' THEN d.ai_provider END AS "aiProvider",s.state,s.reason,s.next_run_at AS "nextRunAt",
      ${busy} AS busy, ${recent} AS recent,
      CASE WHEN d.run_now THEN jsonb_build_object('requestId',d.pending_request_id,'status','queued')
        ELSE (SELECT jsonb_build_object('requestId',request_id,'status',status) FROM job_runs
              WHERE schedule_id=s.id AND trigger='now' ORDER BY id DESC LIMIT 1) END AS manual,
      CASE WHEN d.run_now THEN 'queued' ELSE (SELECT status FROM job_runs WHERE schedule_id=s.id
        ORDER BY (${unfinished}) DESC,id DESC LIMIT 1) END AS "lastStatus",
      CASE WHEN $6 AND d.answer_context=$4::jsonb AND d.answer_version=$5 AND d.answered_at>now()-interval '1 day' THEN d.answer END AS answer
      FROM report_deliveries d JOIN schedules s ON s.target_id=d.id AND s.kind='delivery' AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
      WHERE d.report_id=$1 AND d.owner_sub=$2 AND d.issuer=$3`,
              [...args, context, report.version, aiEnabled],
            )
          ).rows[0];
          return {
            emailEnabled,
            aiEnabled,
            ...(aiEnabled ? { aiProvider, rowLimit: config.aiMaxRows ?? 100 } : {}),
            delivery: row ?? null,
          };
        }
        const old = (
          await db.query<{ id: number; email: boolean; prompt: string; ai_provider: string; run_now: boolean }>(
            `SELECT id,email,prompt,ai_provider,run_now FROM report_deliveries WHERE report_id=$1 AND owner_sub=$2 AND issuer=$3 FOR UPDATE`,
            args,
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
          if (!old || (!old.email && !old.prompt) || (old.email && !emailEnabled) || (old.prompt && !aiEnabled))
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
            const body = req.body as { form?: unknown; email?: unknown; prompt?: unknown } | undefined;
            if (
              report.query_kind !== 'json' ||
              !body ||
              typeof body.email !== 'boolean' ||
              typeof body.prompt !== 'string' ||
              body.prompt.length > 1000 ||
              body.prompt.includes('\0')
            )
              throw new HttpError(400, 'Invalid report delivery');
            const prompt = body.prompt.trim();
            if (!body.email && !prompt) throw new HttpError(400, 'Choose email or AI');
            if ((body.email && !emailEnabled) || (prompt && !aiEnabled))
              throw new HttpError(409, 'Channel unavailable');
            if (prompt) requireAiProvider(req, aiProvider);
            const form = parseSchedule(body.form, { forms: ['day'] });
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
            const saved = (
              await db.query<{ id: number }>(
                'INSERT INTO report_deliveries(report_id,owner_sub,issuer,email,prompt,ai_provider) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
                [...args, body.email, prompt, aiProvider],
              )
            ).rows[0]!;
            await db.query(
              "INSERT INTO schedules(kind,target_id,owner_sub,issuer,form,next_run_at) VALUES('delivery',$1,$2,$3,$4,$5)",
              [saved.id, owner, issuer, form, nextRun(form, new Date())],
            );
          }
        }
        await writeRecord(db, {
          actor: actorOf(res),
          action: method === 'PUT' ? 'delivery.save' : method === 'POST' ? 'delivery.now' : 'delivery.delete',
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
}
