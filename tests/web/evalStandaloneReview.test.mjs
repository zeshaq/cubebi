// Replay the published R18 outcomes without any private requests or credentials.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadSet } from '../evals/lib/questions.mjs';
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

test('the fresh R18 run preserves all exact results, one judge per review and separate token costs', () => {
  const record = read('2027-01-01-repeat');
  assert.equal(record.revision, 'be8d78aff219ccad32ec891f2ebc0a1b4ace901c');
  assert.equal(record.model, 'deepseek-flash');
  assert.equal(record.judge, 'deepseek-v4-pro');
  assert.equal(record.mode, 'live');
  const { questions } = loadSet(new URL('../../', import.meta.url));
  assert.equal(record.questionHash, createHash('sha256').update(JSON.stringify(questions)).digest('hex'));
  assert.equal(record.runs.length, 156);
  const ids = new Set();
  for (const [i, row] of record.runs.entries()) {
    assert.equal(row.seq, i + 1);
    assert.equal(row.id, questions[Math.floor(i / 3)].id);
    assert.equal(row.repetition, i % 3);
    if (row.expect === 'answer') assert.equal(typeof row.strictDateMatch, 'boolean');
    if (row.exact === 'review') {
      assert.notEqual(row.expect, 'answer');
      assert.equal(row.judgeModel, record.judge);
      assert.match(row.judgeCallId, /^[0-9a-f]{64}$/);
      assert.ok(!ids.has(row.judgeCallId));
      ids.add(row.judgeCallId);
      assert.ok(['pass', 'fail', 'error'].includes(row.verdict));
    } else {
      assert.equal(row.judgeCallId, undefined);
      assert.equal(row.verdict, row.exact);
    }
  }
  const a = record.answerUsage, j = record.judgeUsage;
  assert.equal(ids.size, j.calls);
  assert.ok(j.calls <= 66 && a.calls >= 156 && a.calls <= 624);
  assert.equal(a.cacheWriteTokens, 0);
  assert.equal(a.nanoUsd, a.inputTokens * 300 + a.cacheReadTokens * 6 + a.outputTokens * 1200);
  assert.equal(j.peakNanoUsd, j.inputTokens * 1320 + j.cacheReadTokens * 44 + j.outputTokens * 3960);
  assert.deepEqual(baselineCoverage(record), record.coverage);
  assert.equal(record.coverage.complete, true);
  assert.equal(record.coverage.meetsProposedScores, false);
  assert.equal(ids.size, 66);
  assert.deepEqual(record.runs.filter(row => row.verdict !== 'pass' || row.strictDateMatch === false)
    .map(row => [row.seq, row.id, row.verdict, row.strictDateMatch]), [[4, 'orders-first-half-2026', 'fail', false]]);
});
