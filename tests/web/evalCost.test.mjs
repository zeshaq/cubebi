// The eval cost estimate and spend budget (plan 3.2 package 8b, task 3.6.2). Offline, no model and no key:
// node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ESTIMATE, PRICES_USD_PER_MILLION, budget, estimate, estimateBreakdown } from '../evals/lib/cost.mjs';

test('the defaults and prices are the labelled, repo ones', () => {
  assert.deepEqual(DEFAULT_ESTIMATE, { repetitions: 3, agentCallsPerRun: 12, judgeCallsPerRun: 1, inputTokens: 20000, outputTokens: 4000 });
  assert.deepEqual(PRICES_USD_PER_MILLION, {
    agent: { model: 'claude-opus-5-5', input: 4, output: 20 },
    judge: { model: 'claude-sonnet-5-6', input: 2, output: 10 },
  });
});

test('with defaults, one question is 12 agent calls and one judge call per repetition', () => {
  // 3 repetitions x (12 + 1) calls = 39 calls; agent: 36 x ($0.08 + $0.08) = $5.76, judge: 3 x $0.08 = $0.24.
  assert.deepEqual(estimate({ questions: 1 }), { usd: 6, inputTokens: 39 * 20000, outputTokens: 39 * 4000, calls: 39 });
  assert.deepEqual(estimate({ questions: 40 }), { usd: 240, inputTokens: 1560 * 20000, outputTokens: 1560 * 4000, calls: 1560 });
});

test('DeepSeek prices four Flash calls and only eligible Pro reviews at their own peak rates', () => {
  const scenario = { questions: 52, repetitions: 3 };
  const defaults = estimate(scenario);
  assert.equal(defaults.usd, 312);
  assert.deepEqual(estimate({ ...scenario, provider: 'anthropic' }), defaults);
  const options = { ...scenario, provider: 'deepseek', reviewQuestions: 22 };
  const breakdown = estimateBreakdown(options);
  assert.deepEqual(breakdown, {
    agent: { model: 'deepseek-flash', calls: 624, inputTokens: 12480000, outputTokens: 2496000, usd: 6.7392 },
    judge: { model: 'deepseek-v4-pro', calls: 66, inputTokens: 1320000, outputTokens: 67584, usd: 2.01003264 },
    total: { calls: 690, inputTokens: 13800000, outputTokens: 2563584, usd: 8.74923264 },
  });
  assert.deepEqual(estimate(options), breakdown.total);
  const single = { questions: 1, repetitions: 1, provider: 'deepseek' };
  assert.equal(estimate({ ...single, inputTokens: 1, outputTokens: 0 }).usd, (4 * 300 + 1320) / 1e9);
  assert.equal(estimate({ ...single, inputTokens: 0, outputTokens: 1 }).usd, (4 * 1200 + 3960) / 1e9);
  assert.equal(estimate({ ...single, reviewQuestions: 0 }).usd, 0.0432);
  assert.equal(estimate(single).usd, 0.07365504);
  for (const reviewQuestions of [null, -1, 2, 0.5, '1']) {
    assert.throws(() => estimate({ ...single, reviewQuestions }), /reviewQuestions/);
  }
});

test('estimate rejects invalid and unknown providers', () => {
  for (const provider of [undefined, null, false, 1, {}, ['deepseek'], '', 'DeepSeek', 'anthropic ', 'other', '__proto__']) {
    assert.throws(() => estimate({ questions: 1, provider }), /provider/);
  }
});

test('tokens given are per call, and the agent and judge are priced apart', () => {
  // 2 questions x 1 repetition: 24 agent calls + 2 judge calls.
  assert.deepEqual(estimate({ questions: 2, repetitions: 1, inputTokens: 1000, outputTokens: 100 }), {
    usd: 0.15,
    inputTokens: 26000,
    outputTokens: 2600,
    calls: 26,
  });
  // One million input tokens, no output: 12 x $4 + 1 x $2 = $50.
  assert.equal(estimate({ questions: 1, repetitions: 1, inputTokens: 1000000, outputTokens: 0 }).usd, 50);
  assert.equal(estimate({ questions: 1, repetitions: 1, inputTokens: 0, outputTokens: 1000000 }).usd, 12 * 20 + 10);
});

test('zero questions and zero tokens cost nothing, but calls are still counted', () => {
  assert.deepEqual(estimate({ questions: 0 }), { usd: 0, inputTokens: 0, outputTokens: 0, calls: 0 });
  assert.deepEqual(estimate({ questions: 1, repetitions: 1, inputTokens: 0, outputTokens: 0 }), {
    usd: 0,
    inputTokens: 0,
    outputTokens: 0,
    calls: 13,
  });
});

test('estimate refuses counts that are not whole, negative, missing or unknown', () => {
  for (const bad of [undefined, null, [], '3', 1.5, -1, NaN]) {
    assert.throws(() => estimate({ questions: bad }), /questions/, String(bad));
  }
  assert.throws(() => estimate({ questions: Number.MAX_SAFE_INTEGER }), /too large to count exactly/);
  assert.throws(() => estimate(), /estimate needs an object/);
  assert.throws(() => estimate({ questions: 1, repetitions: 0 }), /repetitions/);
  assert.throws(() => estimate({ questions: 1, repetitions: 2.5 }), /repetitions/);
  assert.throws(() => estimate({ questions: 1, inputTokens: -1 }), /inputTokens/);
  assert.throws(() => estimate({ questions: 1, outputTokens: 'many' }), /outputTokens/);
  assert.throws(() => estimate({ questions: 1, agentCalls: 12 }), /unknown estimate option agentCalls/);
});

test('budget reserves before spending and refuses overspend without deducting', () => {
  const b = budget(2);
  assert.equal(b.maxUsd, 2);
  assert.equal(b.reserve(0.5), 1.5);
  assert.deepEqual([b.reserved, b.remaining], [0.5, 1.5]);
  assert.throws(() => b.reserve(1.500000001), /exceeds the remaining budget/);
  assert.deepEqual([b.reserved, b.remaining], [0.5, 1.5], 'a refused reserve deducts nothing');
  assert.equal(b.reserve(1.5), 0, 'spending exactly the remainder is allowed');
  assert.throws(() => b.reserve(0.000000001), /exceeds the remaining budget/);
});

test('budget arithmetic is exact in decimal, not binary floating point', () => {
  const b = budget(0.3);
  b.reserve(0.1);
  b.reserve(0.1);
  assert.equal(b.reserve(0.1), 0);
  assert.throws(() => b.reserve(0.1), /exceeds/);
  const c = budget('1.005');
  assert.equal(c.reserve('0.005'), 1);
  assert.equal(c.reserve(0), 1, 'reserving nothing is allowed');
  assert.deepEqual([budget(0).reserve(0), budget(0).remaining], [0, 0]);
});

test('budget refuses negative, non-finite and over-precise amounts', () => {
  for (const bad of [-1, NaN, Infinity, 'lots', null, true, '1e999', '9'.repeat(1000)]) assert.throws(() => budget(bad), /maxUsd/, String(bad));
  assert.throws(() => budget(1.0000000001), /nine decimal places/);
  const b = budget(1);
  for (const bad of [-0.1, NaN, Infinity, '0.0000000001']) assert.throws(() => b.reserve(bad), /usd/, String(bad));
  assert.equal(b.remaining, 1, 'refused reserves deduct nothing');
});
