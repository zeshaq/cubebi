import type pg from 'pg';
import type { AiProvider } from './config.js';
import { inTransaction } from './db.js';
import { HttpError } from './errors.js';

export interface SpendLimits {
  userDailyUsd: number;
  globalMonthlyUsd: number;
  invalid: boolean;
}
const defaults = { userDailyUsd: 2, globalMonthlyUsd: 25, invalid: false };
function parseSpendLimit(value: string | undefined, fallback: number) {
  if (value === undefined || value === '') return fallback;
  return /^(?:\d{1,9}(?:\.\d{1,6})?|\.\d{1,6})$/.test(value) ? Number(value) : null;
}

export function parseSpendLimits(env: Readonly<Record<string, string | undefined>>): SpendLimits {
  const day = parseSpendLimit(env.CUBEBI_AI_LIMIT_USER_DAY_USD, defaults.userDailyUsd);
  const month = parseSpendLimit(env.CUBEBI_AI_LIMIT_MONTH_USD, defaults.globalMonthlyUsd);
  if (day === null || month === null) {
    console.error('Invalid CUBEBI_AI_LIMIT_USER_DAY_USD or CUBEBI_AI_LIMIT_MONTH_USD. AI spending is blocked.');
    return { userDailyUsd: 0, globalMonthlyUsd: 0, invalid: true };
  }
  return { userDailyUsd: day, globalMonthlyUsd: month, invalid: false };
}

const limitsByPool = new WeakMap<pg.Pool, SpendLimits>();
export function configureSpend(pool: pg.Pool, limits: SpendLimits = defaults) {
  limitsByPool.set(pool, limits);
}
export function spendLimits(pool: pg.Pool) {
  return limitsByPool.get(pool) ?? defaults;
}

// DeepSeek Flash peak list prices, in nanodollars per token. Off-peak
// discounts are excluded from both estimates and reservations.
// https://api-docs.deepseek.com/quick_start/pricing
export function deepSeekNanoUsd(input: number, output: number, read = 0) {
  return input * 300 + output * 1200 + read * 6;
}

// GPT-5.4 mini standard prices in nanodollars per token. Input excludes cache reads.
// https://openai.com/api/pricing/
export function openAiNanoUsd(input: number, output: number, read = 0) {
  return input * 750 + output * 4500 + read * 75;
}

// Allow one input token per byte plus room for instructions, tools and framing.
// Reserve uncached input for one attempt, plus a fallback only for Anthropic.
export function reservation(route: string, inputBytes: number, provider: AiProvider = 'anthropic') {
  if (!Number.isSafeInteger(inputBytes) || inputBytes < 0) throw new Error('Invalid prompt size');
  const input = inputBytes + 80 * 1024;
  const output = route === 'check' ? 4096 : 16000;
  if (provider === 'openai') return (openAiNanoUsd(input, output) / 1e9).toFixed(9);
  if (provider === 'deepseek') return (deepSeekNanoUsd(input, output) / 1e9).toFixed(9);
  return ((2 * (input * 4 + output * 20)) / 1e6).toFixed(9);
}

export async function reserve(
  pool: pg.Pool,
  id: string,
  user: string,
  thread: string | null,
  route: string,
  inputBytes: number,
  provider: AiProvider,
) {
  const { userDailyUsd, globalMonthlyUsd, invalid } = spendLimits(pool);
  const amount = reservation(route, inputBytes, provider);
  const blocked = await inTransaction(pool, async (db) => {
    // Separate statements ensure a fresh READ COMMITTED snapshot after the wait.
    await db.query('SELECT pg_advisory_xact_lock(3701, 119)');
    const result = await db.query<{ reason: 'day' | 'month' | 'invalid' | null; stamp: string }>(
      `
 SELECT statement_timestamp()::text AS stamp, CASE
 WHEN $5::boolean THEN 'invalid'
 WHEN coalesce(sum(coalesce(cost_usd,reserved_usd)) FILTER (WHERE user_sub=$1 AND
 started_at>=date_trunc('day',statement_timestamp(),'UTC')),0)+$2::numeric>$3::numeric THEN 'day'
 WHEN coalesce(sum(coalesce(cost_usd,reserved_usd)),0)+$2::numeric>$4::numeric THEN 'month'
 END AS reason
 FROM model_calls WHERE started_at>=date_trunc('month',statement_timestamp(),'UTC')`,
      [user, amount, userDailyUsd, globalMonthlyUsd, invalid],
    );
    const decision = result.rows[0];
    if (!decision) throw new Error('Missing spending decision');
    if (decision.reason) {
      await db.query('INSERT INTO model_limits(user_sub,reason,at) VALUES ($1,$2,$3)', [
        user,
        decision.reason,
        decision.stamp,
      ]);
    } else {
      await db.query(
        'INSERT INTO model_calls(id,user_sub,thread_id,route,reserved_usd,started_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [id, user, thread, route, amount, decision.stamp],
      );
    }
    return decision.reason;
  });
  if (blocked === 'invalid') throw new HttpError(503, 'AI spending settings are invalid. Contact your administrator.');
  if (blocked)
    throw new HttpError(
      429,
      blocked === 'day'
        ? 'Daily AI spending limit reached. Resets at 00:00 UTC.'
        : 'Monthly AI spending limit reached. Resets on the first of next month at 00:00 UTC.',
    );
}
