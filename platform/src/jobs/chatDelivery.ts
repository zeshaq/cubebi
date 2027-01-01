import type pg from 'pg';
import { roleHolds } from '../permissions.js';
import { identityFor } from '../viewAs.js';
import { deliveryContext } from './dashboardDelivery.js';
import { DisabledOwnerError } from './owner.js';
import { StopDelivery } from './policy.js';
import type { Handler } from './runner.js';
import { scheduledQuestion } from './summary.js';

type Job = Parameters<Handler['run']>[0];
type Settings = Parameters<typeof scheduledQuestion>[1];
type Owner = Parameters<typeof scheduledQuestion>[2];

export async function chatDelivery(
  pool: pg.Pool,
  job: Job,
  signal: AbortSignal,
  lookup: () => Promise<Owner>,
  config: Settings,
  enabled: () => boolean,
) {
  const checkSettings = () => {
    if (config.provider.external !== false || !config.aiProvider || !enabled()) throw Error('AI unavailable');
  };
  const resolve = async () => {
    signal.throwIfAborted();
    checkSettings();
    const owner = await lookup().catch((error: unknown) => {
      if (error instanceof DisabledOwnerError) throw new StopDelivery();
      throw Error('Owner unavailable');
    });
    signal.throwIfAborted();
    const { role } = identityFor(owner);
    if (
      owner.userSub !== job.person_sub ||
      owner.viewAs != null ||
      role === 'viewer' ||
      !roleHolds(role, 'cube.query')
    )
      throw new StopDelivery();
    return owner;
  };
  const owner = await resolve();
  const context = deliveryContext(owner);
  const read = async (db: pg.Pool | pg.PoolClient, lock = false) => {
    const {
      rows: [row],
    } = await db.query<{ prompt: string; ai_provider: string }>(
      `SELECT d.prompt,d.ai_provider
       FROM report_deliveries d JOIN schedules s
         ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
       WHERE d.id=$1 AND d.owner_sub=$2 AND d.issuer=$3 AND s.id=$4 AND s.state='active'
         AND d.chat_context=$5::jsonb AND d.report_id IS NULL AND d.dashboard_id IS NULL
         AND NOT d.email AND NOT d.inbox_reminder AND d.prompt_condition IS NULL
       ${lock ? 'FOR UPDATE OF s,d' : ''}`,
      [job.target_id, job.person_sub, job.issuer, job.schedule_id, context],
    );
    checkSettings();
    if (!row) throw new StopDelivery();
    if (row.ai_provider !== config.aiProvider) throw Error('AI unavailable');
    return row.prompt;
  };
  const prompt = await read(pool);
  const refreshOwner = async () => {
    if (deliveryContext(await resolve()) !== context) throw new StopDelivery();
  };
  const answer = await scheduledQuestion(pool, config, owner, prompt, signal, async () => {
    await refreshOwner();
    if ((await read(pool)) !== prompt) throw new StopDelivery();
  });
  // Directory I/O must finish before the runner opens its publication transaction.
  await refreshOwner();
  return async (db: pg.PoolClient) => {
    if ((await read(db, true)) !== prompt) throw new StopDelivery();
    const saved = await db.query(
      `UPDATE report_deliveries SET answer=$2,answer_context=chat_context,answered_at=now(),
         answer_version=NULL,answer_run_id=$3 WHERE id=$1`,
      [job.target_id, answer, job.id],
    );
    if (saved.rowCount !== 1) throw new StopDelivery();
    await db.query('SELECT pg_advisory_xact_lock(73112, hashtext($1))', [job.person_sub]);
    await db.query("INSERT INTO notices(person_sub,kind,detail) VALUES($1,'chat_answer',$2)", [
      job.person_sub,
      { deliveryId: job.target_id, runId: job.id },
    ]);
  };
}
