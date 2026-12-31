import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baselineCoverage } from '../operations/evals/acceptance.mjs';
import { loadSet } from '../evals/lib/questions.mjs';

const { questions } = loadSet(new URL('../../', import.meta.url));
const examples = questions.flatMap(({ id, expect }) => [0, 1, 2].map(repetition =>
  ({ id, expect, repetition, verdict: 'pass',
    ...(expect === 'answer' ? { exact: 'pass', strictDateMatch: true } : { exact: 'review' }) })));
const check = runs => baselineCoverage({ mode: 'live', runs });

test('fixture scores and incomplete coverage cannot be mistaken for an AI quality baseline', () => {
  const full = check(examples);
  assert.deepEqual(Object.values(full.classes).map(c => c.expected), [90, 15, 15, 18, 18]);
  assert.equal(full.meetsProposedScores, true);
  assert.equal(baselineCoverage({mode: 'offline', runs: examples}).meetsProposedScores, false);
  for (const runs of [[], examples.slice(1), examples.filter(r => r.expect !== 'no-rows')]) {
    assert.equal(check(runs).complete, false);
    assert.equal(check(runs).meetsProposedScores, false);
  }
  assert.throws(() => check([...examples, examples[0]]), /duplicate/);
  for (const patch of [{id:'unknown'}, {expect:'masked'}, {repetition:3}]) {
    assert.throws(() => check([{...examples[0],...patch}]), /Unknown/);
  }
});

test('a quarterly row match without verified date bounds cannot qualify the baseline', () => {
  const index = examples.findIndex(run => run.id === 'orders-by-quarter' && run.repetition === 0);
  assert.ok(index >= 0);
  for (const strictDateMatch of [false, undefined, null, 1, 'true']) {
    const result = check(examples.with(index, { ...examples[index], strictDateMatch }));
    assert.equal(result.complete, true);
    assert.equal(result.classes.answer.passed, 89);
    assert.equal(result.meetsProposedScores, false);
  }
});

test('only numerical answers can earn an exact pass without independent review', () => {
  for (const kind of ['no-rows', 'masked', 'not-available', 'decline']) {
    const index = examples.findIndex(run => run.expect === kind);
    const result = check(examples.with(index, { ...examples[index], exact: 'pass' }));
    assert.equal(result.meetsProposedScores, false);
  }
});

test('no class can compensate for a miss, unresolved review, error or overridden exact failure', () => {
  for (const kind of new Set(examples.map(run => run.expect))) {
    const index = examples.findIndex(run => run.expect === kind);
    for (const patch of [{verdict:'fail'}, {verdict:'review'}, {verdict:'error'}, {exact:'fail'}, {exact:'error'}]) {
      const runs = examples.with(index, { ...examples[index], ...patch });
      const result = check(runs);
      assert.equal(result.complete, true);
      assert.equal(result.meetsProposedScores, false);
      assert.equal(result.classes[kind].passed, result.classes[kind].expected - 1);
    }
  }
});
