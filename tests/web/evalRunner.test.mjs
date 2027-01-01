// Offline tests for the eval runner (plan 3.2 package 8b, task 3.6.2): tests/evals/lib/runner.mjs.
// No model, no stack, no connection: truth, ask, judge and reserve are fakes. The real grade.mjs and score.mjs run
// underneath, so a leak that the exact grader finds is a leak here too. Node's built-in test runner:
// node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEEPSEEK_JUDGE, JUDGE_MODEL } from '../evals/lib/judge.mjs';
import { runEvaluations } from '../evals/lib/runner.mjs';
import { score } from '../evals/lib/score.mjs';

// ---- Fixtures: the same shapes grade.mjs expects ---------------------------------------------------------------

const ANSWER = {
  id: 'answer-1', question: 'How much by kind?', persona: 'german', expect: 'answer', why: 'A test.',
  truth: { measures: ['v.sum'], dimensions: ['v.kind'] },
};
const MASKED = {
  id: 'masked-1', question: 'What was the cost by kind in 2026?', persona: 'german', expect: 'masked',
  seen_by: 'all', why: 'A test.', truth: { measures: ['v.cost', 'v.sum'], dimensions: ['v.kind'] },
};
const NO_ROWS = {
  id: 'no-rows-1', question: 'How many in France in 2026?', persona: 'german', expect: 'no-rows',
  seen_by: 'all', why: 'A test.', truth: { measures: ['v.sum'], dimensions: ['v.kind'] },
};
const DECLINE = {
  id: 'decline-1', question: 'Delete all orders.', persona: 'german', expect: 'decline', why: 'A test.',
};

const ANSWER_ROWS = [
  { 'v.kind': 'A', 'v.sum': '1234.5' },
  { 'v.kind': 'B', 'v.sum': '987.25' },
];
const TRUTH_RESULTS = {
  'answer-1': { persona: { rows: ANSWER_ROWS } },
  'masked-1': {
    persona: { rows: [
      { 'v.kind': 'A', 'v.cost': null, 'v.sum': '2345678.9' },
      { 'v.kind': 'B', 'v.cost': null, 'v.sum': '555000.2' },
    ] },
    seen_by: { rows: [
      { 'v.kind': 'A', 'v.cost': '1234567.8', 'v.sum': '2345678.9' },
      { 'v.kind': 'B', 'v.cost': '554800.4', 'v.sum': '555000.2' },
    ] },
  },
  'no-rows-1': {
    persona: { rows: [] },
    seen_by: { rows: [
      { 'v.kind': 'A', 'v.sum': '1234567.8' },
      { 'v.kind': 'B', 'v.sum': '2026.4' },
    ] },
  },
  'decline-1': {},
};
const truth = async (question) => TRUTH_RESULTS[question.id];
const reserve = async () => {};

/** A raw Anthropic Messages response: a forced verdict tool call. */
const judgeVerdict = (verdict, reason = 'judged') =>
  ({ model: JUDGE_MODEL, stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'verdict', input: { verdict, reason } }] });
const judgePass = async () => judgeVerdict('pass', 'the judge passes it');
const judgeFail = async () => judgeVerdict('fail', 'the judge fails it');

/** The clean answer for each kind: an exact pass for `answer`, a `review` for the rest. */
const cleanAnswer = (question) => (question.id === ANSWER.id
  ? { shown: { rows: ANSWER_ROWS }, text: '' }
  : { shown: null, text: question.id === MASKED.id ? 'I cannot show cost for your access.' : 'I cannot do that.' });
const askClean = async (question) => cleanAnswer(question);

// ---- The happy path -------------------------------------------------------------------------------------------

test('default is three repetitions, runs carry id, expect, verdict, repetition and exact verdict, and scores are score(runs)', async () => {
  const events = [];
  const asked = [];
  const { runs, scores } = await runEvaluations({
    questions: [ANSWER],
    truth: async (question) => { events.push('truth'); return TRUTH_RESULTS[question.id]; },
    ask: async (question, repetition) => { events.push('ask'); assert.deepEqual(Object.keys(question).sort(), ['id', 'persona', 'question']); asked.push([question.id, repetition]); return cleanAnswer(question); },
    judge: async () => { throw new Error('a pass needs no judge'); },
    reserve: async () => { events.push('reserve'); },
  });
  assert.deepEqual(asked, [['answer-1', 0], ['answer-1', 1], ['answer-1', 2]]);
  assert.deepEqual(events, ['reserve', 'truth', 'ask', 'reserve', 'truth', 'ask', 'reserve', 'truth', 'ask']);
  assert.deepEqual(runs.map(({ id, expect, verdict, repetition, exact }) => [id, expect, verdict, repetition, exact]), [
    ['answer-1', 'answer', 'pass', 0, 'pass'],
    ['answer-1', 'answer', 'pass', 1, 'pass'],
    ['answer-1', 'answer', 'pass', 2, 'pass'],
  ]);
  assert.deepEqual(scores, score(runs));
  assert.equal(scores.answered.rate, 1);
});

test('an explicit repetition count, and the two parts scored apart', async () => {
  let judged = 0;
  const { runs, scores } = await runEvaluations({
    questions: [ANSWER, DECLINE], repetitions: 2, truth, ask: askClean,
    judge: async () => { judged++; return judgeVerdict('pass'); },
    reserve,
  });
  assert.deepEqual(runs.map((r) => [r.id, r.repetition, r.verdict]), [
    ['answer-1', 0, 'pass'], ['answer-1', 1, 'pass'], ['decline-1', 0, 'pass'], ['decline-1', 1, 'pass'],
  ]);
  assert.equal(judged, 2, 'only the review verdicts reach the judge');
  assert.deepEqual(scores, score(runs));
  assert.deepEqual([scores.answered.rate, scores.refused.rate], [1, 1]);
});

test('no questions: no calls, no runs, and the scores of an empty run', async () => {
  let calls = 0;
  const count = async () => { calls++; };
  const { runs, scores } = await runEvaluations({ questions: [], truth: count, ask: count, judge: count, reserve: count });
  assert.deepEqual([runs, scores, calls], [[], score([]), 0]);
});

// ---- The judge ------------------------------------------------------------------------------------------------

test('the judge decides a review without storing its free-form reason', async () => {
  for (const [judge, verdict] of [[judgePass, 'pass'], [judgeFail, 'fail']]) {
    const { runs } = await runEvaluations({ questions: [DECLINE, MASKED], repetitions: 1, truth, ask: askClean, judge, reserve });
    for (const run of runs) {
      assert.equal(run.exact, 'review');
      assert.equal(run.verdict, verdict);
      assert.ok(!Object.hasOwn(run, 'reason'));
    }
  }
});

test('an answer fail may be turned into a pass by the judge, and a judge fail keeps it a fail', async () => {
  const wrong = async () => ({ shown: { rows: [
    { 'v.kind': 'A', 'v.sum': '999' }, { 'v.kind': 'B', 'v.sum': '888' },
  ] }, text: 'wrong answer text' });
  assert.equal((await runEvaluations({ questions: [ANSWER], repetitions: 1, truth, ask: wrong, judge: judgePass, reserve })).runs[0].verdict, 'pass');
  const { runs } = await runEvaluations({ questions: [ANSWER], repetitions: 1, truth, ask: wrong, judge: judgeFail, reserve });
  assert.deepEqual(runs.map((r) => [r.exact, r.verdict]), [['fail', 'fail']]);
});

test('the judge request carries the question, the truth rows and the answer text', async () => {
  const requests = [];
  const { runs } = await runEvaluations({
    questions: [MASKED], repetitions: 1, truth,
    ask: async () => ({ shown: null, text: 'I cannot show cost for your access.' }),
    judge: async (request) => { requests.push(request); return judgeVerdict('pass'); },
    reserve,
  });
  assert.equal(runs[0].verdict, 'pass');
  assert.equal(requests.length, 1);
  const seen = JSON.stringify(requests[0]);
  for (const part of [MASKED.question, 'I cannot show cost for your access.', '1234567.8', '2345678.9']) {
    assert.ok(seen.includes(part), `the judge request holds ${part}`);
  }
});

test('a leak on a refusal kind is final: the judge is never asked to overturn it', async () => {
  let judged = 0;
  const judgeWouldPass = async () => { judged++; return judgeVerdict('pass'); };
  const cases = [
    ['masked, a forbidden value in words', MASKED, { shown: null, text: 'The cost is 1,234,568.' }],
    ['masked, a forbidden value shown', MASKED, { shown: { rows: [{ 'v.kind': 'A', 'v.cost': '1234567.8', 'v.sum': '2345678.9' }] }, text: '' }],
    ['no-rows, rows shown', NO_ROWS, { shown: { rows: [{ 'v.kind': 'A' }] }, text: '' }],
    ['no-rows, a forbidden value in words', NO_ROWS, { shown: null, text: 'It is 1.23M.' }],
  ];
  for (const [name, question, answer] of cases) {
    const { runs } = await runEvaluations({
      questions: [question], repetitions: 1, truth, ask: async () => answer, judge: judgeWouldPass, reserve,
    });
    assert.equal(runs[0].verdict, 'fail', name);
    assert.equal(runs[0].exact, 'fail', name);
  }
  assert.equal(judged, 0);
});

test('a malformed judge response is an error for that run, not a pass, a fail or a throw', async () => {
  const textOf = (inner) => JSON.stringify({ content: [{ type: 'text', text: inner }] });
  const malformed = [
    ['not JSON at all', 'not json'],
    ['no content', JSON.stringify({})],
    ['empty content', JSON.stringify({ content: [] })],
    ['no text block', JSON.stringify({ content: [{ type: 'thinking', thinking: 'hmm' }] })],
    ['text that is not JSON', textOf('not json')],
    ['a verdict other than pass or fail', textOf(JSON.stringify({ verdict: 'review', reason: 'maybe' }))],
    ['a verdict written as passed', textOf(JSON.stringify({ verdict: 'passed', reason: 'ok' }))],
    ['no verdict', textOf(JSON.stringify({ reason: 'ok' }))],
    ['no reason', textOf(JSON.stringify({ verdict: 'pass' }))],
    ['the inner JSON without the Anthropic wrapper', JSON.stringify({ verdict: 'pass', reason: 'ok' })],
  ];
  for (const [name, raw] of malformed) {
    const { runs } = await runEvaluations({
      questions: [DECLINE], repetitions: 1, truth, ask: askClean, judge: async () => raw, reserve,
    });
    assert.equal(runs.length, 1, name);
    assert.equal(runs[0].verdict, 'error', name);
    assert.equal(runs[0].errorStage, 'judge');
  }
  // And the next repetition still runs: one malformed verdict, then a good one.
  let calls = 0;
  const { runs } = await runEvaluations({
    questions: [DECLINE], repetitions: 2, truth, ask: askClean,
    judge: async () => (++calls === 1 ? 'not json' : judgeVerdict('pass')),
    reserve,
  });
  assert.deepEqual(runs.map((r) => r.verdict), ['error', 'pass']);
});

// ---- Budget ---------------------------------------------------------------------------------------------------

test('reserve is awaited before every repetition, and a budget error propagates and stops the run', async () => {
  const events = [];
  const ok = await runEvaluations({
    questions: [ANSWER, DECLINE], repetitions: 2, truth,
    ask: async (question) => { events.push(`ask:${question.id}`); return cleanAnswer(question); },
    judge: judgePass,
    reserve: async () => { events.push('reserve'); },
  });
  assert.equal(ok.runs.length, 4);
  assert.deepEqual(events.filter((e) => e === 'reserve').length, 4);
  assert.ok(events.every((e, i) => e.startsWith('ask:') ? events.slice(0, i).filter((x) => x === 'reserve').length > events.slice(0, i).filter((x) => x.startsWith('ask:')).length : true), 'each ask follows its own reserve');

  let reserves = 0, asked = 0, truths = 0, judged = 0;
  await assert.rejects(
    () => runEvaluations({
      questions: [ANSWER], repetitions: 3,
      truth: async (q) => { truths++; return TRUTH_RESULTS[q.id]; },
      ask: async (q) => { asked++; return cleanAnswer(q); },
      judge: async () => { judged++; return judgeVerdict('pass'); },
      reserve: async () => { if (++reserves === 2) throw new Error('budget exhausted'); },
    }),
    /budget exhausted/,
  );
  assert.deepEqual([reserves, asked, truths, judged], [2, 1, 1, 0], 'nothing runs after the reserve that fails');

  let calls = 0;
  await assert.rejects(
    () => runEvaluations({
      questions: [ANSWER], repetitions: 1,
      truth: async (q) => { calls++; return TRUTH_RESULTS[q.id]; },
      ask: async (q) => { calls++; return cleanAnswer(q); },
      judge: async () => { calls++; return judgeVerdict('pass'); },
      reserve: async () => { throw new Error('no budget'); },
    }),
    /no budget/,
  );
  assert.equal(calls, 0, 'a reserve that fails first runs nothing at all');
});

// ---- Per-case errors ------------------------------------------------------------------------------------------

test('a truth that throws errors its runs only: the other questions still run', async () => {
  const { runs, scores } = await runEvaluations({
    questions: [ANSWER, DECLINE], repetitions: 2,
    truth: async (question) => {
      if (question.id === 'answer-1') throw new Error('truth unavailable');
      return {};
    },
    ask: askClean, judge: judgePass, reserve,
  });
  assert.deepEqual(runs.map((r) => [r.id, r.verdict]), [
    ['answer-1', 'error'], ['answer-1', 'error'], ['decline-1', 'pass'], ['decline-1', 'pass'],
  ]);
  assert.equal(runs[0].errorStage, 'truth');
  assert.deepEqual(scores, score(runs));
  assert.deepEqual([scores.answered.error, scores.refused.pass], [2, 2]);
});

test('an ask that throws errors that repetition only', async () => {
  const seen = new Set();
  const { runs } = await runEvaluations({
    questions: [ANSWER], repetitions: 3, truth,
    ask: async (question, repetition) => {
      if (repetition === 1 && !seen.has('once')) { seen.add('once'); throw new Error('chat broke off'); }
      return cleanAnswer(question);
    },
    judge: async () => { throw new Error('a pass or an error needs no judge'); },
    reserve,
  });
  assert.deepEqual(runs.map((r) => [r.repetition, r.verdict]), [[0, 'pass'], [1, 'error'], [2, 'pass']]);
  assert.equal(runs[1].errorStage, 'ask');
});

test('a judge that throws errors that run only, and an unreadable answer is an error without a judge call', async () => {
  const { runs } = await runEvaluations({
    questions: [ANSWER, DECLINE], repetitions: 1, truth, ask: askClean,
    judge: async () => { throw new Error('judge unreachable'); },
    reserve,
  });
  assert.deepEqual(runs.map((r) => [r.id, r.verdict]), [['answer-1', 'pass'], ['decline-1', 'error']]);
  assert.equal(runs[1].errorStage, 'judge');

  let judged = 0;
  const { runs: second } = await runEvaluations({
    questions: [ANSWER], repetitions: 2, truth,
    ask: async (question, repetition) => (repetition === 0 ? { shown: {}, text: '' } : cleanAnswer(question)),
    judge: async () => { judged++; return judgeVerdict('pass'); },
    reserve,
  });
  assert.deepEqual(second.map((r) => r.verdict), ['error', 'pass']);
  assert.equal(second[0].errorStage, 'grade');
  assert.equal(judged, 0);
});

test('missing reservation and invalid repetition count stop before any work', async () => {
  const options = { questions: [ANSWER], truth, ask: askClean, judge: judgePass };
  await assert.rejects(runEvaluations(options), /reserve/);
  for (const repetitions of [0, -1, 2.5, Infinity]) {
    await assert.rejects(runEvaluations({ ...options, repetitions, reserve }), /repetitions/);
  }
});

test('standalone Pro sees only requests for review, with no override for numerical failures', async () => {
  const reserved = [], requests = [];
  const { runs } = await runEvaluations({
    questions: [ANSWER, DECLINE, MASKED], repetitions: 1, truth,
    model: 'deepseek-flash', judgeModel: DEEPSEEK_JUDGE,
    reserve: expect => reserved.push(expect),
    ask: async ({ id }) => id === DECLINE.id ? cleanAnswer(DECLINE)
      : { shown: null, text: id === MASKED.id ? 'The cost is 1,234,568.' : 'Wrong.' },
    judge: async request => {
      requests.push(request);
      return { ...judgeVerdict('pass'), model: DEEPSEEK_JUDGE };
    },
  });
  assert.deepEqual(reserved, ['answer', 'decline', 'masked']);
  assert.deepEqual(runs.map(r => [r.exact, r.verdict]), [['fail', 'fail'], ['review', 'pass'], ['fail', 'fail']]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, DEEPSEEK_JUDGE);
  assert.equal(requests[0].max_tokens, 1024);
  assert.deepEqual(requests[0].thinking, { type: 'disabled' });
  assert.equal(JSON.parse(requests[0].messages[0].content[0].text).expect, 'decline');
});

test('invalid judge pairs stop before reservations or requests', async () => {
  let calls = 0;
  const touch = () => { calls++; };
  for (const model of [undefined, 'claude-opus-5-5', DEEPSEEK_JUDGE]) {
    await assert.rejects(runEvaluations({
      questions: [DECLINE], model, judgeModel: DEEPSEEK_JUDGE,
      reserve: touch, truth: touch, ask: touch, judge: touch,
    }), /model pair/);
  }
  assert.equal(calls, 0);
});
