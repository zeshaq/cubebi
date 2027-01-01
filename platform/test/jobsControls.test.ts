import { beforeEach, describe, expect, it, vi } from 'vitest';
import type pg from 'pg';

const { readSchedule, nextRun } = vi.hoisted(() => ({
  readSchedule: vi.fn(),
  nextRun: vi.fn(),
}));
vi.mock('../src/schedule.js', () => ({ readSchedule, nextRun }));

import { controlSchedule } from '../src/jobs/controls.js';

const SELECT =
  'SELECT id, form, state, next_run_at, reason, failures, updated_at FROM public.schedules WHERE id = $1 FOR UPDATE';
const PAUSE_UPDATE =
  "UPDATE public.schedules SET state = 'paused', reason = 'admin', alert_state = NULL, updated_at = now() WHERE id = $1";
const RESUME_UPDATE =
  "UPDATE public.schedules SET state = 'active', reason = '', next_run_at = $2, updated_at = now() WHERE id = $1";
const DB_NOW = new Date('2026-12-24T12:00:00.000Z');
const NEXT = new Date('2026-12-25T09:00:00.000Z');
const FORM = { every: 'day', time: '09:00', timeZone: 'UTC' };
const PARSED = { parsed: true };

interface Call {
  text: string;
  values: unknown[] | undefined;
}

function row(state: string) {
  return {
    id: 7,
    form: FORM,
    state,
    next_run_at: new Date('2026-12-25T09:00:00.000Z'),
    reason: state === 'paused' ? 'admin' : '',
    failures: 0,
    updated_at: new Date('2026-12-24T11:00:00.000Z'),
  };
}

function fakeDb(responses: { rows: unknown[] }[]): { db: Pick<pg.PoolClient, 'query'>; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...responses];
  const db = {
    query: (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      const answer = queue.shift() ?? { rows: [] };
      return Promise.resolve({ rows: answer.rows, rowCount: answer.rows.length });
    },
  } as unknown as Pick<pg.PoolClient, 'query'>;
  return { db, calls };
}

beforeEach(() => {
  vi.clearAllMocks();
  readSchedule.mockReturnValue(PARSED);
  nextRun.mockReturnValue(NEXT);
});

describe('pause', () => {
  it('pauses an active schedule with reason admin', async () => {
    const { db, calls } = fakeDb([{ rows: [row('active')] }, { rows: [] }]);
    await expect(controlSchedule(db, 7, 'pause')).resolves.toBe(true);
    expect(calls).toEqual([
      { text: SELECT, values: [7] },
      { text: PAUSE_UPDATE, values: [7] },
    ]);
    expect(readSchedule).not.toHaveBeenCalled();
    expect(nextRun).not.toHaveBeenCalled();
  });

  it.each(['paused', 'stopped'])('returns false and writes nothing for a %s schedule', async (state) => {
    const { db, calls } = fakeDb([{ rows: [row(state)] }]);
    await expect(controlSchedule(db, 7, 'pause')).resolves.toBe(false);
    expect(calls).toEqual([{ text: SELECT, values: [7] }]);
  });

  it('returns false for an absent schedule', async () => {
    const { db, calls } = fakeDb([{ rows: [] }]);
    await expect(controlSchedule(db, 7, 'pause')).resolves.toBe(false);
    expect(calls).toEqual([{ text: SELECT, values: [7] }]);
  });
});

describe('resume', () => {
  it('resumes a paused schedule at the next run after the database now()', async () => {
    const { db, calls } = fakeDb([{ rows: [row('paused')] }, { rows: [{ now: DB_NOW }] }, { rows: [] }]);
    await expect(controlSchedule(db, 7, 'resume')).resolves.toBe(true);
    expect(calls).toEqual([
      { text: SELECT, values: [7] },
      { text: 'SELECT clock_timestamp() AS now', values: undefined },
      { text: RESUME_UPDATE, values: [7, NEXT] },
    ]);
    expect(readSchedule).toHaveBeenCalledWith(FORM);
    expect(nextRun).toHaveBeenCalledWith(PARSED, DB_NOW);
  });

  it.each(['active', 'stopped'])('returns false and writes nothing for a %s schedule', async (state) => {
    const { db, calls } = fakeDb([{ rows: [row(state)] }]);
    await expect(controlSchedule(db, 7, 'resume')).resolves.toBe(false);
    expect(calls).toEqual([{ text: SELECT, values: [7] }]);
    expect(readSchedule).not.toHaveBeenCalled();
    expect(nextRun).not.toHaveBeenCalled();
  });

  it('returns false for an absent schedule', async () => {
    const { db, calls } = fakeDb([{ rows: [] }]);
    await expect(controlSchedule(db, 7, 'resume')).resolves.toBe(false);
    expect(calls).toEqual([{ text: SELECT, values: [7] }]);
  });

  it('writes nothing when the stored form is refused', async () => {
    readSchedule.mockImplementation(() => {
      throw new Error('bad form');
    });
    const { db, calls } = fakeDb([{ rows: [row('paused')] }, { rows: [{ now: DB_NOW }] }]);
    await expect(controlSchedule(db, 7, 'resume')).rejects.toThrow('bad form');
    expect(calls.map((call) => call.text)).toEqual([SELECT, 'SELECT clock_timestamp() AS now']);
  });
});
