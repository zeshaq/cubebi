import { randomUUID } from 'node:crypto';
import type pg from 'pg';

const reasons = new Set([
  'end_turn',
  'max_tokens',
  'stop_sequence',
  'tool_use',
  'pause_turn',
  'server_timeout',
  'compaction',
  'refusal',
  'model_context_window_exceeded',
  'schema_enforcement_failed',
]);
function count(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 10_000_000;
}
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Standard API list price in nanodollars per token, 2026-12-24.
// https://platform.claude.com/docs/en/about-claude/pricing
function attempt(raw: unknown) {
  if (!record(raw)) return null;
  const { model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, hourWriteTokens } = raw;
  if (
    typeof model !== 'string' ||
    !/^claude-[a-z0-9-]{1,80}$/.test(model) ||
    !count(inputTokens) ||
    !count(outputTokens) ||
    !count(cacheReadTokens) ||
    !count(cacheWriteTokens) ||
    !count(hourWriteTokens) ||
    hourWriteTokens > cacheWriteTokens
  )
    return null;
  const opus = model === 'claude-opus-5-5' || model === 'claude-opus-5-6';
  // Cache reads are 5% of standard input for these three models.
  const base =
    4000 * inputTokens +
    20000 * outputTokens +
    200 * cacheReadTokens +
    5000 * cacheWriteTokens +
    3000 * hourWriteTokens;
  const nanoUsd = opus ? base : model === 'claude-sonnet-5-6' ? base / 2 : null;
  return { model, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, hourWriteTokens, nanoUsd };
}

export function parseUsage(value: unknown) {
  if (
    !record(value) ||
    !count(value.durationMs) ||
    typeof value.stopReason !== 'string' ||
    !Array.isArray(value.attempts) ||
    !value.attempts.length ||
    value.attempts.length > 10
  )
    return null;
  const attempts = [];
  let input = 0,
    output = 0,
    read = 0,
    write = 0;
  let cost: number | null = 0;
  for (const item of value.attempts) {
    const row = attempt(item);
    if (!row) return null;
    attempts.push(row);
    input += row.inputTokens;
    output += row.outputTokens;
    read += row.cacheReadTokens;
    write += row.cacheWriteTokens;
    cost = cost === null || row.nanoUsd === null ? null : cost + row.nanoUsd;
  }
  return {
    attempts,
    model: attempts[0]!.model,
    input,
    output,
    read,
    write,
    duration: value.durationMs,
    cost: cost === null ? null : (cost / 1e9).toFixed(9),
    reason: reasons.has(value.stopReason) ? value.stopReason : 'unknown',
  };
}

// Reserve a durable ID before the provider is reachable. When transport fails
// the counters stay unknown. An interrupted process leaves a pending row.
export async function beginCall(
  pool: pg.Pool,
  userSub: string,
  threadId: string | null,
  route: 'check' | 'chat' | 'analysis',
) {
  const id = randomUUID();
  await pool.query('INSERT INTO model_calls(id,user_sub,thread_id,route) VALUES ($1,$2,$3,$4)', [
    id,
    userSub,
    threadId,
    route,
  ]);
  const start = performance.now();
  return async (usage: ReturnType<typeof parseUsage>, success: boolean) => {
    const saved = await pool.query(
      `UPDATE model_calls SET status=$2,duration_ms=$3,model=$4,stop_reason=$5,input_tokens=$6,
       output_tokens=$7,cache_read_tokens=$8,cache_write_tokens=$9,cost_usd=$10,attempts=$11
       WHERE id=$1 AND status='pending'`,
      [
        id,
        success ? 'completed' : 'failed',
        usage?.duration ?? Math.round(performance.now() - start),
        usage?.model,
        usage?.reason,
        usage?.input,
        usage?.output,
        usage?.read,
        usage?.write,
        usage?.cost,
        usage ? JSON.stringify(usage.attempts) : null,
      ],
    );
    if (saved.rowCount !== 1) throw new Error('Could not record model usage');
  };
}
