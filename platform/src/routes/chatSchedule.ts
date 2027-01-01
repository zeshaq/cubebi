import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import type { Config } from '../config.js';
import { inTransaction } from '../db.js';
import { knownClaims } from '../directory.js';
import { HttpError, wrap } from '../errors.js';
import { deliveryContext } from '../jobs/dashboardDelivery.js';
import { requestId } from '../observability.js';
import { PATHS, roleHolds } from '../permissions.js';
import { sessionOf } from '../session.js';
import type { SessionRow } from '../sessionStore.js';
import { MAX_DB_ID, onlyKeys, parseDbId, type Body } from '../validate.js';
import { identityFor } from '../viewAs.js';
import { clearDelivery, deliveryStatus, lockSchedule, queueDelivery, saveDelivery } from './deliveryQueue.js';

type Existing = { id: number; run_now: boolean; current: boolean; ai_provider: string };

export function canScheduleQuestion(config: Config, session: SessionRow | undefined) {
  if (
    !session?.userSub ||
    session.viewAs != null ||
    !config.aiAgentSecret ||
    process.env.CUBEBI_DELIVERIES !== 'true' ||
    process.env.CUBEBI_SCHEDULED_AI !== 'true' ||
    config.governed ||
    config.provider?.external !== false ||
    !knownClaims(config.provider)
  )
    return false;
  const { role } = identityFor(session);
  return role !== 'viewer' && roleHolds(role, 'cube.query');
}

// One question per account and issuer. The client names the exact settings it read
// (null when creating), so an older tab cannot run, replace or remove a new question.
export function registerChatSchedule(app: Express, pool: pg.Pool, config: Config) {
  const provider = config.aiProvider ?? 'anthropic';
  const route = (method: 'GET' | 'PUT' | 'POST' | 'DELETE') =>
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const session = sessionOf(res);
      if (!session?.userSub) throw new HttpError(401, 'Not signed in');
      if (session.viewAs != null || config.governed || config.provider.external || !knownClaims(config.provider))
        throw new HttpError(409, 'Use your own standalone account');
      const owner = session.userSub;
      const issuer = config.provider.issuer;
      const enabled = canScheduleQuestion(config, session);
      const context = deliveryContext(session);
      if (method === 'GET') {
        const { rows } = await pool.query<Record<string, unknown>>(
          `SELECT d.id, s.form, d.ai_provider AS "aiProvider", d.chat_context=$3::jsonb AS current,
             CASE WHEN $4 AND d.chat_context=$3::jsonb THEN d.prompt END AS prompt, ${deliveryStatus('chat')}
           FROM report_deliveries d
           JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
           WHERE d.owner_sub=$1 AND d.issuer=$2 AND d.chat_context IS NOT NULL`,
          [owner, issuer, context, enabled],
        );
        res.json({
          enabled,
          ...(enabled && { aiProvider: provider, rowLimit: config.aiMaxRows ?? 100 }),
          delivery: rows[0] ?? null,
        });
        return;
      }

      const body = (req.body ?? {}) as Body;
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Expected an object');
      onlyKeys(body, method === 'PUT' ? ['id', 'form', 'prompt'] : method === 'POST' ? ['id'] : []);
      const id = method === 'DELETE' ? parseDbId(req.query.id) : body.id;
      if (
        !(method === 'PUT' && id === null) &&
        !(typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= MAX_DB_ID)
      )
        throw new HttpError(400, 'Invalid schedule ID');
      if (method !== 'DELETE') {
        if (!enabled) throw new HttpError(409, 'Scheduled AI unavailable');
        if (req.get('x-cubebi-ai-provider') !== provider)
          throw new HttpError(409, 'Review the AI provider and save the schedule again.');
      }

      const result = await inTransaction(pool, async (db) => {
        // Also serialize two first saves, before there is a row to lock.
        await db.query('SELECT pg_advisory_xact_lock(73115,hashtext($1))', [owner]);
        const old = (
          await db.query<Existing>(
            `SELECT id,run_now,ai_provider,chat_context=$3::jsonb AS current FROM report_deliveries
           WHERE owner_sub=$1 AND issuer=$2 AND chat_context IS NOT NULL FOR UPDATE`,
            [owner, issuer, context],
          )
        ).rows[0];
        if ((old?.id ?? null) !== id) throw new HttpError(409, 'The schedule changed. Refresh and review it.');
        const schedule = await lockSchedule(db, old, owner, issuer);
        const actor = actorOf(res);
        if (method === 'POST') {
          if (!old?.current || old.ai_provider !== provider || !schedule)
            throw new HttpError(409, 'Review your access and AI provider and save again.');
          const accepted = requestId(res) ?? randomUUID();
          await queueDelivery(db, old, 'chat', accepted);
          await writeRecord(db, { actor, action: 'chat.schedule.now' });
          return { ok: true, requestId: accepted };
        }
        const cancelled = old && (await clearDelivery(db, old, schedule, method === 'PUT'));
        if (method === 'DELETE') {
          await writeRecord(db, { actor, action: 'chat.schedule.delete' });
          return { ok: true, cancelled };
        }
        const prompt = body.prompt;
        if (
          typeof prompt !== 'string' ||
          !prompt.trim() ||
          prompt.length > 1000 ||
          /[\p{Cc}\p{Cs}]/u.test(prompt.replace(/[\n\r\t]/g, ''))
        )
          throw new HttpError(400, 'Enter a question of up to 1,000 characters');
        await saveDelivery(db, owner, issuer, body.form, {
          text: `INSERT INTO report_deliveries(owner_sub,issuer,chat_context,prompt,ai_provider,email)
            VALUES($1,$2,$3,$4,$5,false) RETURNING id`,
          values: [owner, issuer, context, prompt.trim(), provider],
        });
        await writeRecord(db, { actor, action: 'chat.schedule.save' });
        return { ok: true };
      });
      res.json(result);
    });
  app.get(PATHS.chatSchedule, route('GET'));
  app.put(PATHS.chatSchedule, route('PUT'));
  app.post(PATHS.chatScheduleNow, route('POST'));
  app.delete(PATHS.chatSchedule, route('DELETE'));
}
