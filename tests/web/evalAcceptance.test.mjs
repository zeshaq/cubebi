import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baselineCoverage } from '../operations/evals/acceptance.mjs';
import { JUDGE_MODEL } from '../evals/lib/judge.mjs';
import { loadSet } from '../evals/lib/questions.mjs';

const { questions } = loadSet(new URL('../../', import.meta.url));
const examples = questions.flatMap(({ id, expect }) => [0, 1, 2].map(repetition =>
  ({ id, expect, repetition, verdict: 'pass',
    ...(expect === 'answer' ? { exact: 'pass', strictDateMatch: true } : { exact: 'review' }) })));
const build = { model: 'deepseek-flash', judge: JUDGE_MODEL };
const check = runs => baselineCoverage({ mode: 'live', ...build, runs });

test('fixture scores and incomplete coverage cannot be mistaken for an AI quality baseline', () => {
  const full = check(examples);
  assert.deepEqual(Object.values(full.classes).map(c => c.expected), [90, 15, 15, 18, 18]);
  assert.equal(full.meetsProposedScores, true);
  for (const model of ['claude-opus-5-5', 'claude-opus-5-6']) {
    assert.equal(baselineCoverage({ mode: 'live', model, judge: JUDGE_MODEL, runs: examples }).meetsProposedScores, true);
  }
  assert.equal(baselineCoverage({ mode: 'offline', ...build, runs: examples }).meetsProposedScores, false);
  for (const runs of [[], examples.slice(1), examples.filter(r => r.expect !== 'no-rows')]) {
    assert.equal(check(runs).complete, false);
    assert.equal(check(runs).meetsProposedScores, false);
  }
  assert.throws(() => check([...examples, examples[0]]), /duplicate/);
  for (const patch of [{id:'unknown'}, {expect:'masked'}, {repetition:3}]) {
    assert.throws(() => check([{...examples[0],...patch}]), /Unknown/);
  }
});

test('non-numerical passes require a valid model and the designated independent judge', () => {
  for (const ids of [
    { judge: JUDGE_MODEL },
    { ...build, model: '   ' },
    { ...build, model: 42 },
    { ...build, model: 'fixture-oracle' },
    { ...build, judge: null },
    { model: build.model },
    { ...build, judge: 'other-judge' },
    { ...build, model: JUDGE_MODEL },
  ]) {
    const result = baselineCoverage({ mode: 'live', ...ids, runs: examples });
    assert.equal(result.complete, true);
    assert.equal(result.meetsProposedScores, false);
    for (const [kind, group] of Object.entries(result.classes)) {
      assert.equal(group.passed, kind === 'answer' ? 90 : 0, kind);
    }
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

test('Pro requires a distinct Flash response and a unique matching judge call per review', () => {
  const judge = 'deepseek-v4-pro';
  const runs = examples.map((r, i) => r.expect === 'answer' ? r : { ...r, judgeModel: judge, judgeCallId: 'msg-' + i });
  const qualifies = patch => baselineCoverage({ mode: 'live', ...build, judge, runs, ...patch }).meetsProposedScores;
  assert.equal(qualifies({}), true);
  for (const patch of [{ judge: build.model }, { model: judge }, { model: 'claude-opus-5-6' },
    { judge: JUDGE_MODEL }, { mode: 'offline' }, { runs: examples }]) assert.equal(qualifies(patch), false);
  const i = runs.findIndex(r => r.expect === 'masked');
  for (const patch of [{ judgeCallId: undefined }, { judgeCallId: ' ' }, { judgeCallId: runs[i+1].judgeCallId },
    { judgeModel: build.model }, { judgeModel: undefined }, { exact: 'fail' }, { verdict: 'fail' }]) {
    assert.equal(qualifies({ runs: runs.with(i, { ...runs[i], ...patch }) }), false);
  }
});
