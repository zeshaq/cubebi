import type pg from 'pg';
import { expect, it, vi } from 'vitest';
import { beginCall, parseUsage } from '../src/modelUsage.js';
import { configureSpend } from '../src/spend.js';

vi.mock('../src/db.js', () => ({
  inTransaction: (pool: unknown, run: (db: unknown) => Promise<unknown>) => run(pool),
}));

const stamp = '2026-12-31T12:00:00Z';
function spendingDecision(reason: 'day' | 'month' | 'invalid' | null) {
  const query = vi
    .fn<(sql: string, values?: unknown[]) => Promise<unknown>>()
    .mockResolvedValueOnce({ rows: [] }) // advisory lock
    .mockResolvedValueOnce({ rows: [{ reason, stamp }] })
    .mockResolvedValue({ rowCount: 1 });
  const pool = { query } as unknown as pg.Pool;
  configureSpend(pool, { userDailyUsd: 0.5, globalMonthlyUsd: 4, invalid: reason === 'invalid' });
  return { pool, query };
}

it.each(['day', 'month', 'invalid'] as const)('blocks OpenAI on a %s spending refusal', async (reason) => {
  const { pool, query } = spendingDecision(reason);
  await expect(beginCall(pool, 'user', null, 'chat', 1000, 'openai')).rejects.toThrow(/spending/);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM model_calls'), [
    'user',
    '0.134190000',
    0.5,
    4,
    reason === 'invalid',
  ]);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO model_limits'), ['user', reason, stamp]);
  expect(query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO model_calls'), expect.anything());
});

it('keeps the OpenAI reservation chargeable when the call fails without usable counters', async () => {
  const { pool, query } = spendingDecision(null);
  const finish = await beginCall(pool, 'user', null, 'check', 0, 'openai');
  const id = query.mock.calls[2]![1]![0];
  expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO model_calls'), [
    id,
    'user',
    null,
    'check',
    '0.079872000',
    stamp,
  ]);
  await finish(null, false);
  const [sql, values] = query.mock.calls[3]!;
  expect(sql).toContain('UPDATE model_calls');
  expect(values?.slice(0, 2)).toEqual([id, 'failed']);
  // pg binds missing cost as SQL NULL, so the spend totals still use reserved_usd.
  expect(values?.slice(9)).toEqual([undefined, null]);
});

it('records the actual OpenAI charge even when the answer fails after token use', async () => {
  const { pool, query } = spendingDecision(null);
  const finish = await beginCall(pool, 'user', null, 'chat', 1000, 'openai');
  const attempt = {
    model: 'gpt-5.4-mini-2026-03-17',
    inputTokens: 0,
    outputTokens: 1,
    cacheReadTokens: 1,
    cacheWriteTokens: 0,
    hourWriteTokens: 0,
  };
  const usage = parseUsage({ durationMs: 30, stopReason: 'refusal', attempts: [attempt] }, 'openai');
  await finish(usage, false);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('UPDATE model_calls'), [
    query.mock.calls[2]![1]![0],
    'failed',
    30,
    attempt.model,
    'refusal',
    0,
    1,
    1,
    0,
    '0.000004575',
    JSON.stringify([{ ...attempt, nanoUsd: 4575 }]),
  ]);
});
