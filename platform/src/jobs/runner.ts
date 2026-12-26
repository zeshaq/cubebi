// The worker has one advisory lock. The public tables own all retries and
// history. pg-boss transports only a run id, in the same transaction.
import { observeAttempt } from '../observability.js';
import type pg from 'pg';
import { PgBoss } from 'pg-boss';
import { inTransaction } from '../db.js';
import { catchUp, readSchedule, StoredScheduleError } from '../schedule.js';
import { JobTimeout, retryDelay, runWithTimeout } from './policy.js';

const queue = 'cubebi';
const sixHours = 6 * 60 * 60 * 1000;
export type Kind = 'report.run' | 'alert' | 'delivery';
type Run = {
  id: number;
  kind: Kind;
  person_sub: string;
  target_id: number;
  schedule_id: number | null;
  attempt: number;
  issuer: string;
  request_id: string;
};
type ScheduleRow = {
  id: number;
  kind: Kind;
  owner_sub: string;
  target_id: number;
  form: unknown;
  next_run_at: Date;
  clock: Date;
};
export type Handler = { repeatable: boolean; run: (row: Readonly<Run>, signal: AbortSignal) => Promise<void> };
type Handlers = ReadonlyMap<Kind, Handler>;

export function makeQueue(connectionString: string) {
  const boss = new PgBoss({
    connectionString,
    schema: 'cubebi_jobs',
    migrate: false,
    createSchema: false,
    schedule: false,
    registerInstance: false,
    openTelemetry: { enabled: false },
  });
  boss.on('error', () => console.error('Queue connection failed'));
  return boss;
}

async function enqueue(db: pg.PoolClient, boss: PgBoss, id: number, delay = 0) {
  const sent = await boss.send(
    queue,
    { id },
    {
      db: { executeSql: (text, values) => db.query(text, values) },
      retryLimit: 0,
      expireInSeconds: 1200,
      startAfter: delay / 1000,
    },
  );
  if (!sent) throw Error('Could not queue run');
}

export async function recover(pool: pg.Pool, boss: PgBoss, handlers: Handlers) {
  await boss.createQueue(queue);
  await boss.deleteAllJobs(queue);
  await inTransaction(pool, async (db) => {
    const { rows } = await db.query<Run & { recent: boolean; status: string; delay: number }>(
      `
      SELECT id,kind,status,attempt,planned_for>=now()-interval '6 hours' AS recent,
       greatest(0,extract(epoch from (retry_at-now()))*1000)::int AS delay
      FROM public.job_runs WHERE status IN ('queued','running') AND kind=ANY($1) FOR UPDATE`,
      [[...handlers.keys()]],
    );
    for (const row of rows) {
      if (row.status === 'queued' && !row.recent) {
        await db.query(
          "UPDATE public.job_runs SET status='missed',reason='downtime',missed_count=1,ended_at=now() WHERE id=$1",
          [row.id],
        );
        continue;
      }
      if (row.status === 'running') {
        if (!handlers.get(row.kind)?.repeatable || row.attempt >= 3 || !row.recent) {
          await finishFailure(db, row.id, 'interrupted');
          continue;
        }
        await db.query("UPDATE public.job_runs SET status='queued' WHERE id=$1", [row.id]);
      }
      await enqueue(db, boss, row.id, row.delay);
    }
  });
}

export async function tick(pool: pg.Pool, boss: PgBoss, handlers: Handlers) {
  await inTransaction(pool, async (db) => {
    await db.query(`DELETE FROM public.job_runs WHERE id IN (
      SELECT id FROM public.job_runs WHERE ended_at < now()-interval '90 days' ORDER BY id LIMIT 500)`);
    if (handlers.has('delivery')) {
      await db.query(
        "UPDATE report_deliveries SET answer=NULL,answer_context=NULL,answer_version=NULL,answered_at=NULL WHERE answered_at<=now()-interval '1 day'",
      );
      const pending = await db.query<{
        id: number;
        schedule_id: number;
        owner_sub: string;
        pending_request_id: string | null;
      }>(`
        SELECT d.id,s.id AS schedule_id,s.owner_sub,d.pending_request_id FROM report_deliveries d
        JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.issuer=d.issuer AND s.owner_sub=d.owner_sub
        WHERE d.run_now AND s.state='active' ORDER BY d.id LIMIT 50 FOR UPDATE OF d,s SKIP LOCKED`);
      for (const request of pending.rows) {
        const queued = await db.query<{ id: number }>(
          `
          INSERT INTO job_runs(schedule_id,person_sub,kind,target_id,planned_for,trigger,status,request_id)
          VALUES($1,$2,'delivery',$3,now(),'now','queued',$4) ON CONFLICT DO NOTHING RETURNING id`,
          [request.schedule_id, request.owner_sub, request.id, request.pending_request_id],
        );
        if (queued.rows[0]) await enqueue(db, boss, queued.rows[0].id);
        await db.query('UPDATE report_deliveries SET run_now=false,pending_request_id=NULL WHERE id=$1', [request.id]);
      }
    }
    const { rows } = await db.query<ScheduleRow>(
      `
      SELECT id,kind,owner_sub,target_id,form,next_run_at,now() AS clock
      FROM public.schedules WHERE state='active' AND next_run_at<=now() AND kind=ANY($1)
      ORDER BY next_run_at,id LIMIT 50 FOR UPDATE SKIP LOCKED`,
      [[...handlers.keys()]],
    );
    for (const s of rows) {
      let due;
      try {
        due = catchUp(readSchedule(s.form), s.next_run_at, s.clock, { maxAgeMs: sixHours });
      } catch (e) {
        if (!(e instanceof StoredScheduleError)) throw e;
        await db.query(
          "UPDATE public.schedules SET state='stopped',reason='bad_schedule',updated_at=now() WHERE id=$1",
          [s.id],
        );
        continue;
      }
      await db.query('UPDATE public.schedules SET next_run_at=$2,updated_at=now() WHERE id=$1', [s.id, due.next]);
      async function record(at: Date, reason: string | null, count: number) {
        const inserted = await db.query<{ id: number }>(
          `
          INSERT INTO public.job_runs(schedule_id,person_sub,kind,target_id,planned_for,trigger,status,reason,missed_count,ended_at)
          VALUES($1,$2,$3,$4,$5,'schedule',$6,$7,$8,CASE WHEN $7::text IS NULL THEN NULL ELSE now() END)
          ON CONFLICT DO NOTHING RETURNING id`,
          [s.id, s.owner_sub, s.kind, s.target_id, at, reason ? 'missed' : 'queued', reason, count],
        );
        const row = inserted.rows[0];
        if (row && !reason) await enqueue(db, boss, row.id);
      }
      if (due.missed) await record(s.next_run_at, 'downtime', due.missed);
      if (!due.run) continue;
      const busy = await db.query(
        "SELECT 1 FROM public.job_runs WHERE schedule_id=$1 AND parent_id IS NULL AND status IN ('queued','running','waiting','held')",
        [s.id],
      );
      await record(due.run, busy.rowCount ? 'still_running' : null, busy.rowCount ? 1 : 0);
    }
  });
}

async function finishFailure(db: pg.PoolClient, id: number, reason: string) {
  // The top-level person is the owner when this run was created. A retry,
  // a child or a duplicate finalization must never generate an owner notice.
  const { rows } = await db.query<{
    schedule_id: number | null;
    parent_id: number | null;
    person_sub: string;
    kind: string;
  }>(
    `UPDATE public.job_runs SET status='failed',ended_at=now(),reason=$2
     WHERE id=$1 AND status='running' RETURNING schedule_id,parent_id,person_sub,kind`,
    [id, reason],
  );
  const run = rows[0];
  if (!run) return;
  await db.query(
    `UPDATE public.schedules SET failures=failures+1,updated_at=now(),
      state=CASE WHEN failures>=4 THEN 'stopped' ELSE state END,
      reason=CASE WHEN failures>=4 THEN 'failures' ELSE reason END
    WHERE id=$1`,
    [run.schedule_id],
  );
  if (run.parent_id !== null) return;
  await db.query('SELECT pg_advisory_xact_lock(73112, hashtext($1))', [run.person_sub]);
  await db.query("INSERT INTO public.notices(person_sub,kind,detail) VALUES($1,'job_failed',$2)", [
    run.person_sub,
    { runId: id, kind: run.kind, reason },
  ]);
}

async function processRun(pool: pg.Pool, boss: PgBoss, handlers: Handlers, id: number) {
  const row = await inTransaction(pool, async (db) => {
    const run = (
      await db.query<Run>(
        `SELECT r.id,r.kind,r.target_id,r.person_sub,r.schedule_id,r.attempt,s.issuer,COALESCE(r.request_id,gen_random_uuid()) AS request_id
        FROM public.job_runs r LEFT JOIN public.schedules s ON s.id=r.schedule_id
        WHERE r.id=$1 AND r.status='queued' FOR UPDATE OF r`,
        [id],
      )
    ).rows[0];
    if (!run) return;
    if (!run.schedule_id) {
      await db.query("UPDATE public.job_runs SET status='refused',reason='target_gone',ended_at=now() WHERE id=$1", [
        id,
      ]);
      return;
    }
    await db.query('SELECT pg_advisory_xact_lock(418,hashtext($1))', [run.person_sub]);
    const busy = await db.query("SELECT 1 FROM public.job_runs WHERE person_sub=$1 AND status='running'", [
      run.person_sub,
    ]);
    if (busy.rowCount) {
      await enqueue(db, boss, id, 20000);
      return;
    }
    await db.query(
      "UPDATE public.job_runs SET status='running',started_at=now(),attempt=attempt+1,retry_at=NULL,request_id=$2 WHERE id=$1",
      [id, run.request_id],
    );
    return { ...run, attempt: run.attempt + 1 };
  });
  if (!row) return;
  const handler = handlers.get(row.kind);
  if (!handler) throw Error('Unknown job kind');
  try {
    await observeAttempt(row.request_id, () => runWithTimeout((signal) => handler.run(row, signal), 300000));
  } catch (e) {
    await inTransaction(pool, async (db) => {
      const delay = handler.repeatable ? retryDelay(row.attempt) : null;
      if (delay === null) return finishFailure(db, id, e instanceof JobTimeout ? 'time' : 'error');
      await db.query(
        "UPDATE public.job_runs SET status='queued',retry_at=now()+$2*interval '1 millisecond' WHERE id=$1",
        [id, delay],
      );
      await enqueue(db, boss, id, delay);
    });
    return;
  }
  await inTransaction(pool, async (db) => {
    await db.query("UPDATE public.job_runs SET status='ok',ended_at=now() WHERE id=$1", [id]);
    await db.query('UPDATE public.schedules SET failures=0,updated_at=now() WHERE id=$1', [row.schedule_id]);
  });
}

export async function dispatch(pool: pg.Pool, boss: PgBoss, handlers: Handlers) {
  const jobs = await boss.fetch<{ id: number }>(queue, { batchSize: 2 });
  // Claims take a per-person transaction lock so two jobs for one person cannot both start.
  const work: Promise<void>[] = [];
  for (const job of jobs) {
    const promise = processRun(pool, boss, handlers, job.data.id);
    work.push(
      promise.then(async () => {
        await boss.complete(queue, job.id);
      }),
    );
  }
  // On a failed status write the supervisor terminates this process. Do not
  // release the worker lock until sibling jobs have settled. Startup recovery
  // checks the committed state before attempting any repeatable job again.
  const results = await Promise.allSettled(work);
  if (results.some((r) => r.status === 'rejected')) throw Error('Dispatch failed');
}
