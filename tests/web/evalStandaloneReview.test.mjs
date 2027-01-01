// Replay the published R18 outcomes without any private requests or credentials.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baselineCoverage } from '../operations/evals/acceptance.mjs';

const read = day => JSON.parse(readFileSync(new URL('../../docs/history/evals/' + day + '.json', import.meta.url)));

test('the R18 follow-up accounts for each saved review once and preserves numerical evidence', () => {
  const record = read('2027-01-01');
  const build = read('2026-12-31').builds.find(b => b.revision === record.revision);
  assert.equal(build.model, record.model);
  assert.equal(build.judge, null);
  assert.equal(build.coverage.classes.answer.passed, 90);
  const pending = build.runs.filter(r => r.exact === 'review');
  assert.equal(pending.length, 66);
  assert.deepEqual(record.reviews.map(r => r.seq), pending.map(r => r.seq));
  const ids = new Set();
  for (const [i, review] of record.reviews.entries()) {
    assert.match(review.judgeCallId, /^[0-9a-f]{64}$/);
    assert.ok(['pass', 'fail'].includes(review.verdict));
    ids.add(review.judgeCallId);
    Object.assign(pending[i], { judgeCallId: review.judgeCallId, judgeModel: record.judge, verdict: review.verdict });
  }
  assert.equal(ids.size, 66);
  assert.equal(record.usage.calls, 66);
  const { inputTokens, cacheReadTokens, outputTokens, peakNanoUsd } = record.usage;
  assert.equal(peakNanoUsd, inputTokens * 1320 + cacheReadTokens * 44 + outputTokens * 3960);
  assert.deepEqual(baselineCoverage({ ...build, judge: record.judge }), record.score);
});
