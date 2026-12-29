import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileDeepSeek } from '../operations/evals/deepseek-usage.mjs';

function call(id = 'call-1', input = 7, output = 2, read = 11, nanoUsd = 4566, cost = '0.000004566') {
  const model = 'deepseek-flash';
  return {
    id, status: 'completed', model, cost_usd: cost,
    input_tokens: input, output_tokens: output, cache_read_tokens: read, cache_write_tokens: 0,
    attempts: [{
      model, inputTokens: input, outputTokens: output, cacheReadTokens: read,
      cacheWriteTokens: 0, hourWriteTokens: 0, nanoUsd,
    }],
  };
}

test('reconciles peak cost with uncached input and separate cache reads, returning only totals', () => {
  const first = { ...call(), provider: 'deepseek', input_tokens: '7', cache_read_tokens: '11' };
  const second = call('call-2', 0, 1_000_000, 0, 1_200_000_000, '1.2');
  second.attempts[0].nanoUsd = '1200000000';
  assert.deepEqual(reconcileDeepSeek([first, second]), {
    calls: 2, inputTokens: 7, outputTokens: 1_000_002, cacheReadTokens: 11, cacheWriteTokens: 0,
    nanoUsd: 1_200_004_566,
  });
  assert.equal(reconcileDeepSeek([call('zero', 0, 0, 0, 0, '0')]).nanoUsd, 0);
});

test('requires distinct completed calls with one DeepSeek Flash attempt each', () => {
  const row = call();
  for (const rows of [null, [], [null], [row, row], [row, { ...call('other'), provider: 'anthropic' }]]) {
    assert.throws(() => reconcileDeepSeek(rows));
  }
  for (const patch of [
    { id: '' }, { id: ' ' }, { id: null }, { status: 'failed' }, { status: 'pending' },
    { model: 'other' }, { attempts: [] }, { attempts: [null] }, { attempts: [...row.attempts, ...row.attempts] },
    { attempts: JSON.stringify(row.attempts) },
  ]) assert.throws(() => reconcileDeepSeek([{ ...row, ...patch }]));
  const other = call('other');
  row.attempts[0].id = other.attempts[0].id = 'same-attempt';
  assert.throws(() => reconcileDeepSeek([row, other]));
});

test('requires every aggregate and attempt field, including zero counts', () => {
  for (const key of Object.keys(call())) {
    const row = call();
    delete row[key];
    assert.throws(() => reconcileDeepSeek([row]));
  }
  for (const key of Object.keys(call().attempts[0])) {
    const row = call();
    delete row.attempts[0][key];
    assert.throws(() => reconcileDeepSeek([row]));
  }
});

test('rejects conflicting attempt data and even matching cache writes', () => {
  for (const patch of [
    { model: 'other' }, { provider: 'anthropic' }, { inputTokens: 8 }, { outputTokens: 3 },
    { cacheReadTokens: 12 }, { cacheWriteTokens: 1 }, { hourWriteTokens: 1 }, { nanoUsd: 4567 },
  ]) {
    const row = call();
    Object.assign(row.attempts[0], patch);
    assert.throws(() => reconcileDeepSeek([row]));
  }
  const row = call();
  row.cache_write_tokens = row.attempts[0].cacheWriteTokens = 1;
  assert.throws(() => reconcileDeepSeek([row]));
});

test('rejects noncanonical integers even if coercion would give the expected cost', () => {
  for (const value of [null, false, '', -1, 0.5, NaN, Infinity, 2 ** 53, '9007199254740992',
    '00', ' 0', '+0', '-0', '0.0', '0e0', '0x0']) {
    assert.throws(() => reconcileDeepSeek([call('bad', value, 0, 0, 0, '0')]));
    const row = call();
    row.attempts[0].hourWriteTokens = value;
    assert.throws(() => reconcileDeepSeek([row]));
  }
});

test('requires exact decimal dollars and independently checks the peak rate', () => {
  for (const cost_usd of [null, 0.000004566, '', '0.000004567', '0.0000045660', '4.566e-6',
    '.000004566', '00.000004566', '+0.000004566', ' 0.000004566', '9007199.254740992']) {
    assert.throws(() => reconcileDeepSeek([{ ...call(), cost_usd }]));
  }
  assert.throws(() => reconcileDeepSeek([call('undercharged', 7, 2, 11, 4500, '0.000004500')]));
});

test('preserves exact nanodollars near the safe limit and refuses row or aggregate overflow', () => {
  const large = call('large', 0, 7_505_999_378_950, 165, '9007199254740990', '9007199.254740990');
  assert.equal(reconcileDeepSeek([large]).nanoUsd, Number.MAX_SAFE_INTEGER - 1);
  assert.throws(() => reconcileDeepSeek([large, call()]));
  assert.throws(() => reconcileDeepSeek([call('overflow', 0, 7_505_999_378_950, 166,
    '9007199254740996', '9007199.254740996')]));
});

test('errors omit identifiers, unrelated data and rejected values', () => {
  const row = { ...call('private-id'), user_sub: 'private-user', cost_usd: 'private-value' };
  assert.throws(() => reconcileDeepSeek([row]), error => {
    assert.doesNotMatch(error.message, /private|user_sub/);
    return true;
  });
});
