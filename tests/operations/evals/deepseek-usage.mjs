const counters = [
  ['input_tokens', 'inputTokens'],
  ['output_tokens', 'outputTokens'],
  ['cache_read_tokens', 'cacheReadTokens'],
  ['cache_write_tokens', 'cacheWriteTokens'],
];

function integer(value) {
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid usage integer');
  return value;
}

function dollarsToNanoUsd(value) {
  const parts = typeof value === 'string' && /^(0|[1-9]\d*)(?:\.(\d{1,9}))?$/.exec(value);
  if (!parts) throw new Error('Invalid recorded cost');
  const [, dollars, fraction = ''] = parts;
  return integer(Number(dollars + fraction.padEnd(9, '0')));
}

function checkModel(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record) || record.model !== 'deepseek-flash'
    || ('provider' in record && record.provider !== 'deepseek')) {
    throw new Error('Unexpected usage model or provider');
  }
}

function remember(ids, id) {
  if (typeof id !== 'string' || !id || id.trim() !== id || ids.has(id)) {
    throw new Error('Missing, invalid or duplicate usage ID');
  }
  ids.add(id);
}

// R18 takes model_calls rows already scoped to one evaluation. Each completed
// row has id, status, model, the four counters above, cost_usd (decimal text)
// and attempts (decoded JSONB). Its sole attempt has model, the corresponding
// camel-case counters, hourWriteTokens and nanoUsd. Validate provider and
// attempt.id too if supplied. Integer fields accept canonical pg text or numbers.
// Return totals for the four DB counters, calls and nanoUsd. Hour writes are
// a subset of cache writes. Reconciliation does not authorize spending.
export function reconcileDeepSeek(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Expected evaluation usage rows');
  const calls = new Set();
  const attempts = new Set();
  const totals = { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, nanoUsd: 0 };
  for (const row of rows) {
    if (row?.status !== 'completed' || !Array.isArray(row.attempts) || row.attempts.length !== 1) {
      throw new Error('Expected a completed call with one attempt');
    }
    const [attempt] = row.attempts;
    remember(calls, row.id);
    checkModel(row);
    checkModel(attempt);
    if ('id' in attempt) remember(attempts, attempt.id);

    const usage = {};
    for (const [column, key] of counters) {
      const count = integer(row[column]);
      if (count !== integer(attempt[key])) throw new Error('Inconsistent usage counters');
      usage[key] = count;
      totals[key] = integer(totals[key] + count);
    }
    if (usage.cacheWriteTokens || integer(attempt.hourWriteTokens)) throw new Error('Unexpected cache writes');

    // input_tokens already excludes cache reads. Apply peak prices separately.
    const nanoUsd = integer(usage.inputTokens * 300 + usage.outputTokens * 1200 + usage.cacheReadTokens * 6);
    if (nanoUsd !== dollarsToNanoUsd(row.cost_usd) || nanoUsd !== integer(attempt.nanoUsd)) {
      throw new Error('Inconsistent usage cost');
    }
    totals.nanoUsd = integer(totals.nanoUsd + nanoUsd);
    totals.calls++;
  }
  return totals;
}
