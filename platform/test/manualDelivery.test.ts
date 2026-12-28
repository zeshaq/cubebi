import type pg from 'pg';
import type { PgBoss } from 'pg-boss';
import { expect, it, vi } from 'vitest';
import { dispatch, recover, tick } from '../src/jobs/runner.js';

const run = {
  id: 41,
  kind: 'delivery' as const,
  target_id: 11,
  schedule_id: 21,
  person_sub: 'owner',
  issuer: 'issuer',
  request_id: '9ecfc27c-95b1-4567-8595-d26f3302d518',
  attempt: 0,
};

function worker(answer: (sql: string, values: unknown[]) => { rows?: unknown[]; rowCount?: number }) {
  const query = vi.fn((sql: string, values: unknown[] = []) =>
    Promise.resolve({
      rows: [],
      rowCount: 0,
      ...answer(sql, values),
    }),
  );
  const pool = {
    connect: () => Promise.resolve({ query, on: vi.fn(), off: vi.fn(), release: vi.fn() }),
  } as unknown as pg.Pool;
  const send = vi.fn(() => Promise.resolve('transport-id'));
  const complete = vi.fn();
  const boss = {
    createQueue: vi.fn(),
    deleteAllJobs: vi.fn(),
    send,
    fetch: () => Promise.resolve([{ id: 'transport-id', data: { id: run.id } }]),
    complete,
  } as unknown as PgBoss;
  const execute = vi.fn(async () => {});
  const handlers = new Map([[run.kind, { repeatable: false, run: execute }]]);
  return { args: [pool, boss, handlers] as const, query, send, complete, execute };
}

it('retains a conflicting request, then queues it once and records an overlapping daily occurrence', async () => {
  let conflict = true;
  const clock = new Date('2026-12-28T02:00:00Z');
  const scheduled = {
    id: run.schedule_id,
    kind: run.kind,
    owner_sub: run.person_sub,
    target_id: run.target_id,
    form: { every: 'day', time: '08:00', timeZone: 'Asia/Dhaka' },
    next_run_at: clock,
    clock,
  };
  const w = worker((sql) => {
    if (sql.includes('WITH pending AS')) {
      expect(sql).toContain("pending_accepted_at,'now',status,pending_request_id");
      expect(sql).toContain('FROM recorded r WHERE d.id=r.target_id AND d.pending_request_id=r.request_id');
      return { rows: conflict ? [] : [{ id: run.id, status: 'queued' }] };
    }
    if (!conflict && sql.includes('FROM public.schedules s WHERE')) return { rows: [scheduled] };
    if (sql.includes('SELECT 1 FROM public.job_runs WHERE schedule_id')) return { rowCount: 1 };
    if (sql.includes('INSERT INTO public.job_runs')) return { rows: [{ id: 42 }] };
    return {};
  });
  await tick(...w.args);
  expect(w.send).not.toHaveBeenCalled();
  conflict = false;
  await tick(...w.args);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(w.send).toHaveBeenCalledWith('cubebi', { id: run.id }, expect.anything());
  const occurrence = w.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO public.job_runs'));
  expect(occurrence?.[1]).toEqual([21, 'owner', 'delivery', 11, clock, 'missed', 'still_running', 1]);
});

it.each(['tick', 'restart'])('expires pending and queued requests before enqueue on %s', async (phase) => {
  const w = worker((sql) => {
    if (sql.includes('WITH pending AS'))
      return {
        rows: [
          { id: 40, status: 'missed' },
          { id: 41, status: 'queued' },
        ],
      };
    if (sql.includes('AS recent')) return { rows: [{ ...run, recent: true, status: 'queued', delay: 0 }] };
    return {};
  });
  if (phase === 'tick') await tick(...w.args);
  else await recover(...w.args);
  const statements = w.query.mock.calls.map(([sql]) => sql);
  expect(statements.some((sql) => sql.includes("pending_accepted_at<statement_timestamp()-interval '6 hours'"))).toBe(
    true,
  );
  expect(statements.some((sql) => sql.includes("planned_for<statement_timestamp()-interval '6 hours'"))).toBe(true);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(w.send).toHaveBeenCalledWith('cubebi', { id: 41 }, expect.anything());
});

it('rechecks expiry on dispatch after a busy owner delays a manual run', async () => {
  let expired = false;
  const w = worker((sql, values) => {
    if (sql.includes('FOR UPDATE OF r')) return { rows: [run] };
    if (sql.includes("status='missed'")) {
      expect(values).toEqual([run.id]);
      expect(sql).toContain("kind='delivery' AND trigger='now' AND status='queued'");
      return { rowCount: expired ? 1 : 0 };
    }
    if (sql.includes('SELECT 1 FROM public.job_runs WHERE person_sub')) return { rowCount: 1 };
    return {};
  });
  await dispatch(...w.args);
  expect(w.send).toHaveBeenCalledWith('cubebi', { id: run.id }, expect.objectContaining({ startAfter: 20 }));
  expired = true;
  await dispatch(...w.args);
  expect(w.send).toHaveBeenCalledTimes(1);
  expect(w.complete).toHaveBeenCalledTimes(2);
  expect(w.execute).not.toHaveBeenCalled();
});

it('passes the accepted id to the handler for a current request', async () => {
  const w = worker((sql) => (sql.includes('FOR UPDATE OF r') ? { rows: [run] } : {}));
  await dispatch(...w.args);
  expect(w.execute).toHaveBeenCalledWith({ ...run, attempt: 1 }, expect.anything());
});
