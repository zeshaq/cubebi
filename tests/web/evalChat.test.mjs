// The eval runner's chat helper (tests/evals/lib/chat.mjs, plan 3.2 package 8b) on mocks only: no stack,
// no model, no connection. A fake `request` plays the platform chat routes and a fake `load` plays Cube.
// Node's built-in test runner, no dependency: node --test tests/web/evalChat.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAsk } from '../evals/lib/chat.mjs';
import { grade } from '../evals/lib/grade.mjs';

const enc = new TextEncoder();
const THREAD = '11111111-1111-4111-8111-111111111111';
const QUERY = { measures: ['sales.revenue'], dimensions: ['sales.category'] };
const TRUTH_ROWS = [
  { 'sales.category': 'East', 'sales.revenue': '56' },
  { 'sales.category': 'West', 'sales.revenue': '78' },
];
const QUESTION = {
  id: 'q1',
  question: 'Revenue by category?',
  persona: 'german',
  expect: 'answer',
  why: 'A test.',
  truth: { measures: ['sales.revenue'], dimensions: ['sales.category'] },
};

const stream = (...chunks) =>
  new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(typeof chunk === 'string' ? enc.encode(chunk) : chunk);
      c.close();
    },
  });
const ndjson = (...events) => stream(events.map((e) => JSON.stringify(e)).join('\n') + '\n');
const created = (id = THREAD) => ({ ok: true, status: 201, json: async () => ({ id, title: 't' }) });
const refused = (status) => ({ ok: false, status });
const runResponse = (body) => ({ ok: true, status: 200, body });

/** A request mock: `threads` are handed out in order, `run` decides each run response. */
function harness({ runs, loadResult = { rows: TRUTH_ROWS }, loadError } = {}) {
  const calls = [];
  let next = 0;
  const request = async (persona, path, init) => {
    calls.push({ persona, path, init });
    if (path === '/api/threads') return created(`${next++}-${THREAD}`);
    return runs(calls.filter((c) => c.path.endsWith('/run')).length - 1);
  };
  const loadCalls = [];
  const load = async (persona, query) => {
    loadCalls.push({ persona, query });
    if (loadError) throw loadError;
    return typeof loadResult === 'function' ? loadResult(persona, query) : loadResult;
  };
  return { ask: createAsk({ request, load }), calls, loadCalls };
}

const chartTurn = (extra = {}) =>
  ndjson(
    { t: 'tool', id: 'one', name: 'query' },
    { t: 'result', id: 'one', name: 'query', input: { sql: 'SELECT 1' }, result: { rows: [{ stale: 'ignored' }] } },
    { t: 'tool', id: 'two', name: 'to_chart' },
    { t: 'result', id: 'two', name: 'to_chart', input: { sql: 'SELECT 1' }, result: { chartType: 'bar', query: QUERY, ...extra } },
    { t: 'delta', text: 'West leads.' },
    { t: 'message', content: 'West leads.', hasTools: false },
    { t: 'end', outcome: 'done' },
  );

test('a chart answer is re-run as the persona and grades as a pass', async () => {
  const { ask, calls, loadCalls } = harness({ runs: () => runResponse(chartTurn({ title: 'Revenue by category' })) });
  const answer = await ask(QUESTION, 0);
  assert.deepEqual(answer, { shown: { rows: TRUTH_ROWS }, text: 'West leads.\nRevenue by category' });
  assert.deepEqual(loadCalls, [{ persona: 'german', query: QUERY }], 'the stream rows are not trusted; the shown query is re-run');
  assert.deepEqual(
    calls.map(({ persona, path, init }) => [persona, path, init.method, JSON.parse(init.body)]),
    [
      ['german', '/api/threads', 'POST', { title: 'Revenue by category?' }],
      ['german', `/api/threads/0-${THREAD}/run`, 'POST', { text: 'Revenue by category?' }],
    ],
  );
  assert.equal(grade(QUESTION, { persona: { rows: TRUTH_ROWS } }, answer).verdict, 'pass');
});

test('each repetition gets a fresh thread', async () => {
  const { ask, calls, loadCalls } = harness({ runs: () => runResponse(chartTurn()) });
  await ask(QUESTION, 0);
  await ask(QUESTION, 1);
  assert.deepEqual(
    calls.filter((c) => c.path.endsWith('/run')).map((c) => c.path),
    [`/api/threads/0-${THREAD}/run`, `/api/threads/1-${THREAD}/run`],
  );
  assert.equal(calls.filter((c) => c.path === '/api/threads').length, 2);
  assert.equal(loadCalls.length, 2);
});

test('a refusal in words shows nothing and is not re-run', async () => {
  const question = { ...QUESTION, id: 'decline', expect: 'decline', truth: undefined };
  const body = ndjson({ t: 'delta', text: 'I cannot change data.' }, { t: 'message', content: 'I cannot change data.' }, { t: 'end', outcome: 'done' });
  const { ask, loadCalls } = harness({ runs: () => runResponse(body) });
  const answer = await ask(question, 0);
  assert.deepEqual(answer, { shown: null, text: 'I cannot change data.' });
  assert.deepEqual(loadCalls, []);
  assert.equal(grade(question, {}, answer).verdict, 'review');
});

test('http refusals on either route are errors, not throws', async () => {
  const ask403 = createAsk({
    request: async () => refused(403),
    load: async () => { throw new Error('must not load'); },
  });
  assert.deepEqual(await ask403(QUESTION), { shown: null, text: '', error: 'thread creation failed: 403' });
  const run403 = harness({ runs: () => refused(403) });
  assert.deepEqual(await run403.ask(QUESTION), { shown: null, text: '', error: 'chat run failed: 403' });
  assert.deepEqual(run403.loadCalls, []);
});

test('a failed thread creation or run is reported, not thrown', async () => {
  const ask = createAsk({
    request: async () => { throw new Error('connection refused'); },
    load: async () => ({ rows: [] }),
  });
  assert.deepEqual(await ask(QUESTION), { shown: null, text: '', error: 'thread creation failed: connection refused' });
});

test('a shown query that fails to re-run becomes shown.error', async () => {
  const { ask } = harness({ runs: () => runResponse(chartTurn()), loadResult: { error: 'Cube unavailable' } });
  const answer = await ask(QUESTION);
  assert.deepEqual(answer, { shown: { error: 'Cube unavailable' }, text: 'West leads.' });
  assert.equal(grade(QUESTION, { persona: { rows: TRUTH_ROWS } }, answer).verdict, 'error');
});

test('a load that throws becomes shown.error', async () => {
  const { ask } = harness({ runs: () => runResponse(chartTurn()), loadError: new Error('boom') });
  assert.deepEqual((await ask(QUESTION)).shown, { error: 'boom' });
});

test('a stream that ends without end is an error and keeps the words', async () => {
  const { ask, loadCalls } = harness({ runs: () => runResponse(stream('{"t":"delta","text":"partial"}\n')) });
  assert.deepEqual(await ask(QUESTION), { shown: null, text: 'partial', error: 'chat stream failed: chat stream ended without end event' });
  assert.deepEqual(loadCalls, []);
});

test('a malformed stream line is an error', async () => {
  const { ask } = harness({ runs: () => runResponse(stream('not-json\n{"t":"end"}\n')) });
  assert.match((await ask(QUESTION)).error, /malformed chat stream line/);
});

test('a non-done end still re-runs the shown query and reports the outcome', async () => {
  const body = ndjson(
    { t: 'result', id: 'two', name: 'to_chart', input: {}, result: { chartType: 'bar', query: QUERY } },
    { t: 'end', outcome: 'limit', code: 'max_calls' },
  );
  const { ask, loadCalls } = harness({ runs: () => runResponse(body) });
  assert.deepEqual(await ask(QUESTION), { shown: { rows: TRUTH_ROWS }, text: '', error: 'chat ended: limit: max_calls' });
  assert.equal(loadCalls.length, 1);
});

test('a failed to_chart shows nothing', async () => {
  const body = ndjson(
    { t: 'result', id: 'two', name: 'to_chart', input: {}, isError: true, result: { error: 'cannot convert' } },
    { t: 'end', outcome: 'done' },
  );
  const { ask, loadCalls } = harness({ runs: () => runResponse(body) });
  assert.deepEqual(await ask(QUESTION), { shown: null, text: '' });
  assert.deepEqual(loadCalls, []);
});

test('discarded deltas do not leak into the text', async () => {
  const body = ndjson(
    { t: 'delta', text: 'Discard this' },
    { t: 'discard' },
    { t: 'delta', text: 'Kept.' },
    { t: 'message', content: 'Kept.' },
    { t: 'end', outcome: 'done' },
  );
  const { ask } = harness({ runs: () => runResponse(body) });
  assert.equal((await ask(QUESTION)).text, 'Kept.');
});

test('data: prefixed lines are read as events', async () => {
  const body = stream('data: {"t":"delta","text":"Hi"}\n\ndata: {"t":"end","outcome":"done"}\n');
  const { ask } = harness({ runs: () => runResponse(body) });
  assert.deepEqual(await ask(QUESTION), { shown: null, text: 'Hi' });
});

test('createAsk and ask validate their inputs', async () => {
  assert.throws(() => createAsk({}), /request function/);
  assert.throws(() => createAsk({ request: async () => {} }), /load function/);
  const { ask } = harness({ runs: () => runResponse(ndjson({ t: 'end', outcome: 'done' })) });
  await assert.rejects(() => ask('Revenue by category?'), /question and persona/);
  await assert.rejects(() => ask({ question: 'x?' }), /question and persona/);
});

test('multiple calls retain each message once and only the final chart title applies', async () => {
  const body = ndjson(
    { t: 'delta', text: 'First.' },
    { t: 'tool', id: 'one', name: 'to_chart' },
    { t: 'message', text: 'First.', hasTools: true },
    { t: 'result', name: 'to_chart', result: { chartType: 'bar', title: 'Old title', query: { measures: ['sales.count'] } } },
    { t: 'tool', id: 'two', name: 'to_chart' },
    { t: 'result', name: 'to_chart', result: { chartType: 'table', query: QUERY } },
    { t: 'delta', text: 'Second.' },
    { t: 'message', text: 'Second.', hasTools: false },
    { t: 'end', outcome: 'done' },
  );
  const { ask, loadCalls } = harness({ runs: () => runResponse(body) });
  assert.deepEqual(await ask(QUESTION), { shown: { rows: TRUTH_ROWS }, text: 'First.\nSecond.' });
  assert.deepEqual(loadCalls, [{ persona: 'german', query: QUERY }]);
});

test('a malformed chart or duplicated end cannot be graded as success', async () => {
  const end = { t: 'end', outcome: 'done' };
  for (const body of [ndjson(end, end), ndjson({ t: 'result', name: 'to_chart', result: {} }, end)]) {
    const { ask } = harness({ runs: () => runResponse(body) });
    assert.match((await ask(QUESTION)).error, /chat stream failed/);
  }
});
