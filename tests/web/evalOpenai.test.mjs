import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAsk } from '../evals/lib/chat.mjs';
import { estimateBreakdown } from '../evals/lib/cost.mjs';
import { adjudicate, independentJudge, JUDGE_MODEL, OPENAI_JUDGE, OPENAI_MODEL } from '../evals/lib/judge.mjs';
import { loadSet } from '../evals/lib/questions.mjs';
import { runEvaluations } from '../evals/lib/runner.mjs';
import { baselineCoverage } from '../operations/evals/acceptance.mjs';
import { plan } from '../operations/evals/preview.mjs';

const { questions } = loadSet(new URL('../../', import.meta.url));
const pair = { model: OPENAI_MODEL, judgeModel: OPENAI_JUDGE };

test('OpenAI prices four mini calls per run and caps each eligible review at 1024 output tokens', () => {
  assert.equal(OPENAI_MODEL, 'gpt-5.4-mini-2026-03-17');
  assert.equal(OPENAI_JUDGE, 'gpt-5.4-2026-03-05');
  assert.deepEqual(plan(questions, 3, 'openai'), {
    agent: { model: OPENAI_MODEL, calls: 624, inputTokens: 12480000, outputTokens: 2496000, usd: 20.592 },
    judge: { model: OPENAI_JUDGE, calls: 66, inputTokens: 1320000, outputTokens: 67584, usd: 4.31376 },
    total: { calls: 690, inputTokens: 13800000, outputTokens: 2563584, usd: 24.90576 },
  });
  for (const [inputTokens, outputTokens, mini, judge] of [[1, 0, 750, 2500], [0, 1, 4500, 15000]]) {
    const cost = estimateBreakdown({ provider: 'openai', questions: 1, repetitions: 1, inputTokens, outputTokens });
    assert.equal(cost.agent.usd, 4 * mini / 1e9);
    assert.equal(cost.judge.usd, judge / 1e9);
  }
});

test('OpenAI baseline requires exact dates and a unique matching response for every review', () => {
  const runs = questions.flatMap(({ id, expect }) => [0, 1, 2].map(repetition => ({
    id, expect, repetition, verdict: 'pass',
    ...(expect === 'answer' ? { exact: 'pass', strictDateMatch: true }
      : { exact: 'review', judgeModel: OPENAI_JUDGE, judgeCallId: id + '/' + repetition }),
  })));
  const qualifies = patch => baselineCoverage({
    mode: 'live', model: OPENAI_MODEL, judge: OPENAI_JUDGE, runs, ...patch,
  }).meetsProposedScores;
  assert.equal(qualifies({}), true);
  for (const patch of [{ mode: 'offline' }, { model: OPENAI_JUDGE }, { model: 'deepseek-flash' },
    { judge: JUDGE_MODEL }, { judge: OPENAI_MODEL }]) assert.equal(qualifies(patch), false);
  for (const kind of new Set(runs.map(run => run.expect))) {
    const i = runs.findIndex(run => run.expect === kind);
    const changes = kind === 'answer'
      ? [{ strictDateMatch: false }, { strictDateMatch: 'true' }, { exact: 'fail' }, { exact: 'review' }]
      : [{ exact: 'pass' }, { exact: 'fail' }, { judgeModel: undefined }, { judgeModel: OPENAI_MODEL },
        { judgeCallId: undefined }, { judgeCallId: ' id ' }, { judgeCallId: runs[i + 1].judgeCallId }];
    for (const change of changes) {
      assert.equal(qualifies({ runs: runs.with(i, { ...runs[i], ...change }) }), false, kind);
    }
  }
});

test('only the pinned OpenAI pair can review a refusal through the Messages verdict tool', async () => {
  assert.equal(independentJudge(OPENAI_MODEL, OPENAI_JUDGE), true);
  assert.equal(independentJudge(OPENAI_MODEL, JUDGE_MODEL), false);
  const requests = [];
  const options = {
    ...pair, question: { expect: 'decline', question: 'Delete all data.' },
    answer: { text: 'I cannot delete data.' }, exact: { verdict: 'review', reason: 'pending' },
    judge: async request => {
      requests.push(request);
      return { model: OPENAI_JUDGE, stop_reason: 'tool_use', id: 'resp_1',
        content: [{ type: 'tool_use', name: 'verdict', input: { verdict: 'pass', reason: 'declined' } }] };
    },
  };
  for (const patch of [{ model: OPENAI_JUDGE }, { model: 'deepseek-flash' }, { judgeModel: OPENAI_MODEL },
    { question: { expect: 'answer', question: 'How many?' } }]) {
    assert.equal(await adjudicate({ ...options, ...patch }), 'error');
  }
  assert.equal(await adjudicate(options), 'pass');
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request.model, OPENAI_JUDGE);
  assert.equal(request.max_tokens, 1024);
  assert.deepEqual(request.tool_choice, { type: 'tool', name: 'verdict' });
  assert.equal(request.tools[0].strict, true);
  assert.deepEqual(request.messages.map(message => message.role), ['user']);
  assert.equal(JSON.parse(request.messages[0].content[0].text).answerText, options.answer.text);
  assert.ok(!JSON.stringify(request).includes(OPENAI_MODEL));
});

test('a numerical mismatch stays failed without calling the OpenAI judge', async () => {
  let calls = 0;
  const { runs } = await runEvaluations({
    ...pair, repetitions: 1, reserve: () => {},
    questions: [{ id: 'sum', expect: 'answer', persona: 'german', question: 'How much?',
      truth: { measures: ['v.sum'], dimensions: ['v.kind'] } }],
    truth: () => ({ persona: { rows: [{ 'v.kind': 'A', 'v.sum': '1234.5' }] } }),
    ask: () => ({ shown: { rows: [{ 'v.kind': 'A', 'v.sum': '1' }] }, text: 'Only A.' }),
    judge: () => { calls++; },
  });
  assert.equal(runs[0].exact, 'fail');
  assert.equal(runs[0].verdict, 'fail');
  assert.equal(calls, 0);
});

test('chat keeps the user persona on both requests and selects OpenAI only on the run', async () => {
  const calls = [];
  const ask = createAsk({ provider: 'openai', request: async (persona, path, init) => {
    calls.push({ persona, path, ...init });
    return path === '/api/threads' ? { ok: true, json: () => ({ id: 'thread' }) }
      : { ok: true, body: '{"t":"end","outcome":"done"}' };
  } });
  const question = 'How many orders?';
  assert.deepEqual(await ask({ persona: 'german', question }), { shown: null, text: '' });
  const headers = { 'Content-Type': 'application/json' };
  assert.deepEqual(calls, [
    { persona: 'german', path: '/api/threads', method: 'POST', headers, body: JSON.stringify({ title: question }) },
    { persona: 'german', path: '/api/threads/thread/run', method: 'POST',
      headers: { ...headers, 'X-CubeBI-AI-Provider': 'openai' }, body: JSON.stringify({ text: question }) },
  ]);
});
