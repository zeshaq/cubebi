import { test } from 'node:test';
import assert from 'node:assert/strict';

const { report } = await import(new URL('../../tests/evals/lib/report.mjs', import.meta.url).href);
const { score } = await import(new URL('../../tests/evals/lib/score.mjs', import.meta.url).href);

const META = { commit: 'abc1234', models: ['claude-opus-5-6', 'claude-sonnet-5-6'], promptHash: 'prompt-42', usd: 1.5, mode: 'offline' };
const run = (id, expect, verdict, extra = {}) => ({ id, expect, verdict, ...extra });
const RUNS = [
  run('a', 'answer', 'pass'),
  run('a', 'answer', 'pass'),
  run('a', 'answer', 'fail'),
  run('a', 'answer', 'error'),
  run('b', 'answer', 'pass'),
  run('c', 'answer', 'error'),
  run('d', 'masked', 'review'),
  run('e', 'decline', 'review'),
  run('f', 'no-rows', 'fail'),
];
const SECRET = {
  rows: [{ 'sales.revenue': 'SECRET-ROW-1234567.8' }],
  text: 'SECRET-TEXT 1234567.8',
  answer: 'SECRET-ANSWER',
  reason: 'SECRET-REASON',
  question: 'SECRET-QUESTION',
  persona: 'SECRET-PERSONA',
};
const secretRuns = RUNS.map((entry) => ({ ...entry, ...SECRET }));

test('report returns markdown and json strings, with scores from score(runs)', () => {
  const out = report({ runs: RUNS, ...META });
  assert.equal(typeof out.markdown, 'string');
  assert.equal(typeof out.json, 'string');
  const data = JSON.parse(out.json);
  assert.deepEqual(data, {
    commit: META.commit,
    models: META.models,
    promptHash: META.promptHash,
    usd: META.usd,
    mode: META.mode,
    scores: score(RUNS),
    nonpasses: score(RUNS).questions.filter((q) => q.rate !== 1),
  });
  assert.deepEqual(data.nonpasses.map((q) => q.id), ['a', 'c', 'd', 'e', 'f']);
  assert.deepEqual(Object.keys(data), ['commit', 'models', 'promptHash', 'usd', 'mode', 'scores', 'nonpasses']);
});

test('report recomputes scores from runs and ignores a supplied scores value', () => {
  const data = JSON.parse(report({ runs: RUNS, scores: score([]), ...META }).json);
  assert.deepEqual(data.scores, score(RUNS));
});

test('report accepts scores alone and keeps only safe summary fields', () => {
  const data = JSON.parse(report({ scores: score(RUNS), ...META }).json);
  assert.deepEqual(data.scores, score(RUNS));
  assert.deepEqual(data.nonpasses.map((q) => q.id), ['a', 'c', 'd', 'e', 'f']);
});

test('markdown carries the metadata, both parts with intervals, and every non-pass', () => {
  const { markdown } = report({ runs: RUNS, ...META });
  for (const text of [META.commit, ...META.models, META.promptHash, META.mode, '1.5', 'answered', 'refused', '\n- a ', '\n- c ', '\n- d ', '\n- e ', '\n- f ']) {
    assert.ok(markdown.includes(text), text);
  }
  assert.ok(!markdown.includes('\n- b '), 'a fully passed question is not a non-pass');
  const data = JSON.parse(report({ runs: RUNS, ...META }).json);
  assert.ok(markdown.includes(`[${data.scores.answered.interval.low}, ${data.scores.answered.interval.high}]`));
  assert.ok(markdown.includes(`[${data.scores.refused.interval.low}, ${data.scores.refused.interval.high}]`));
});

test('no raw run data reaches either output', () => {
  const out = report({ runs: secretRuns, ...META });
  for (const secret of ['SECRET-ROW-1234567.8', 'SECRET-TEXT', 'SECRET-ANSWER', 'SECRET-REASON', 'SECRET-QUESTION', 'SECRET-PERSONA', '1234567.8']) {
    assert.ok(!out.markdown.includes(secret), `markdown: ${secret}`);
    assert.ok(!out.json.includes(secret), `json: ${secret}`);
  }
  for (const question of JSON.parse(out.json).scores.questions) {
    assert.deepEqual(Object.keys(question), ['id', 'expect', 'pass', 'fail', 'review', 'error', 'rate']);
  }
});

test('mode must be offline or live, and models must be an array of strings', () => {
  for (const mode of ['paid', 'LIVE', '', undefined, null, 1]) assert.throws(() => report({ runs: RUNS, ...META, mode }), /mode is not one of offline, live/);
  for (const models of ['claude-opus-5-6', [1], [null], ['ok', {}], 1]) assert.throws(() => report({ runs: RUNS, ...META, models }), /models is not an array of strings/);
  assert.equal(JSON.parse(report({ runs: RUNS, ...META, models: [], mode: 'live' }).json).mode, 'live');
});

test('usd must be a finite number of at least 0, and runs an array', () => {
  for (const usd of [-1, Number.NaN, Number.POSITIVE_INFINITY, '1.5', null]) assert.throws(() => report({ runs: RUNS, ...META, usd }), /usd is not/);
  for (const runs of ['x', {}, null]) assert.throws(() => report({ runs, ...META }), /runs is not an array/);
  assert.throws(() => report({ runs: [{ id: 'a', expect: 'answer', verdict: 'passed' }], ...META }), /unknown verdict/);
});

test('empty runs give null rates and intervals, and no non-passes', () => {
  const out = report({ runs: [], ...META, usd: 0 });
  const data = JSON.parse(out.json);
  assert.deepEqual([data.scores.answered.rate, data.scores.answered.interval, data.scores.refused.rate, data.scores.refused.interval], [null, null, null, null]);
  assert.deepEqual(data.nonpasses, []);
  assert.match(out.markdown, /## Non-passes\n\nNone\./);
});

test('a successful graded attempt cannot hide an error on a repeat', () => {
  const runs = [run('mixed', 'answer', 'pass'), run('mixed', 'answer', 'error')];
  const { json, markdown } = report({ runs, ...META });
  assert.equal(JSON.parse(json).nonpasses[0].id, 'mixed');
  assert.ok(markdown.includes('\n- mixed '));
});
