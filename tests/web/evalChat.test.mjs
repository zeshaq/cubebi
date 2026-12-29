// The eval runner's chat helper (tests/evals/lib/chat.mjs, plan 3.2 package 8b) on mocks only: no stack,
// no model, no connection. A fake `request` plays the platform chat routes. The legacy `load` spy
// would return the correct rows even when the chat showed something else.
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
function harness({ runs, ...options } = {}) {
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
    return { rows: TRUTH_ROWS };
  };
  return { ask: createAsk({ ...options, request, load }), calls, loadCalls };
}

const done = { t: 'end', outcome: 'done' };
const query = (rows, sql = 'SELECT 1') => ({ t: 'result', name: 'query', input: { sql }, result: { rows } });
const chart = (sql = 'SELECT 1') => ({ t: 'result', name: 'to_chart', input: { sql }, result: { chartType: 'bar', query: QUERY } });
const truth = { persona: { rows: TRUTH_ROWS } };

async function replay(question, ...events) {
  const { ask, loadCalls } = harness({ runs: () => runResponse(ndjson(...events)) });
  const answer = await ask(question);
  assert.deepEqual(loadCalls, []);
  return answer;
}

const chartTurn = (extra = {}) =>
  ndjson(
    { t: 'tool', id: 'one', name: 'query' },
    { ...query(TRUTH_ROWS), id: 'one' },
    { t: 'tool', id: 'two', name: 'to_chart' },
    { t: 'result', id: 'two', name: 'to_chart', input: { sql: 'SELECT 1' }, result: { chartType: 'bar', query: QUERY, ...extra } },
    { t: 'delta', text: 'West leads.' },
    { t: 'message', content: 'West leads.', hasTools: false },
    { t: 'end', outcome: 'done' },
  );

test('a chart answer grades the streamed rows and uses the persona for both routes', async () => {
  const { ask, calls, loadCalls } = harness({ runs: () => runResponse(chartTurn({ title: 'Revenue by category' })) });
  const answer = await ask(QUESTION, 0);
  assert.deepEqual(answer, { shown: { rows: TRUTH_ROWS }, text: 'West leads.\nRevenue by category' });
  assert.deepEqual(loadCalls, []);
  assert.deepEqual(
    calls.map(({ persona, path, init }) => [persona, path, init.method, JSON.parse(init.body)]),
    [
      ['german', '/api/threads', 'POST', { title: 'Revenue by category?' }],
      ['german', `/api/threads/0-${THREAD}/run`, 'POST', { text: 'Revenue by category?' }],
    ],
  );
  assert.equal(grade(QUESTION, truth, answer).verdict, 'pass');
});

const jsonHeaders = { 'Content-Type': 'application/json' };

test('legacy calls omit the provider header on both routes', async () => {
  const { ask, calls } = harness({ runs: () => runResponse(ndjson(done)) });
  assert.deepEqual(await ask(QUESTION), { shown: null, text: '' });
  assert.deepEqual(calls.map(({ init }) => init.headers), [jsonHeaders, jsonHeaders]);
});

for (const provider of ['deepseek', 'anthropic']) {
  test(`only the run POST confirms ${provider} and preserves masked rows`, async () => {
    const rows = [{ 'sales.cost': null }];
    const { ask, calls, loadCalls } = harness({ provider, runs: () => runResponse(ndjson(query(rows), done)) });
    assert.deepEqual(await ask(QUESTION), { shown: { rows }, text: '' });
    assert.deepEqual(calls.map(({ path, init }) => [path, init.method, init.headers]), [
      ['/api/threads', 'POST', jsonHeaders],
      [`/api/threads/0-${THREAD}/run`, 'POST', { ...jsonHeaders, 'X-CubeBI-AI-Provider': provider }],
    ]);
    assert.deepEqual(loadCalls, []);
  });
}

test('createAsk rejects invalid providers synchronously before any request', () => {
  let requests = 0;
  const request = async () => { requests++; return refused(409); };
  for (const provider of ['', 'other', 'DeepSeek', 'anthropic ', null, false, 0, {}, ['deepseek']]) {
    assert.throws(() => createAsk({ request, provider }), { name: 'TypeError', message: /provider/ });
  }
  assert.equal(requests, 0);
});

test('a provider mismatch ends the run without retry or fallback', async () => {
  const { ask, calls, loadCalls } = harness({ provider: 'deepseek', runs: () => refused(409) });
  assert.deepEqual(await ask(QUESTION), { shown: null, text: '', error: 'chat run failed: 409' });
  assert.deepEqual(calls.map(({ path }) => path), ['/api/threads', `/api/threads/0-${THREAD}/run`]);
  assert.equal(calls[1].init.headers['X-CubeBI-AI-Provider'], 'deepseek');
  assert.deepEqual(loadCalls, []);
});

for (const mode of ['table', 'chart']) {
  const presentation = mode === 'chart' ? [chart()] : [];

  test(`${mode} grades exactly the rows displayed, including duplicates and truncated previews`, async () => {
    for (const [rows, verdict] of [
      [TRUTH_ROWS, 'pass'],
      [TRUTH_ROWS.slice(0, 1), 'fail'],
      [[...TRUTH_ROWS, TRUTH_ROWS[0]], 'fail'],
      [[TRUTH_ROWS[0], TRUTH_ROWS[0]], 'fail'],
      [[], 'fail'],
    ]) {
      const event = query(rows);
      event.result.truncated = rows.length === 1;
      const answer = await replay(QUESTION, event, ...presentation, done);
      assert.deepEqual(answer, { shown: { rows }, text: '' });
      assert.equal(grade(QUESTION, truth, answer).verdict, verdict);
    }
  });

  test(`${mode} keeps earlier masked cells visible to the grader after a later safe result`, async () => {
    const question = { ...QUESTION, expect: 'masked', seen_by: 'finance', truth: { measures: ['sales.cost'] } };
    const masked = [{ 'sales.cost': null }];
    const exposed = [{ 'sales.cost': '34567' }];
    const results = { persona: { rows: masked }, seen_by: { rows: exposed } };
    const safe = await replay(question, query(masked), ...presentation, done);
    assert.equal(grade(question, results, safe).verdict, 'review');
    const leaked = await replay(question, query(exposed), query(masked), ...presentation, done);
    assert.deepEqual(leaked.shown, { rows: [...exposed, ...masked] });
    assert.equal(grade(question, results, leaked).verdict, 'fail');
  });
}

test('a chart without a displayed query cannot supply rows, even from its own payload', async () => {
  const event = chart();
  for (const result of [event.result, { ...event.result, rows: TRUTH_ROWS }]) {
    const answer = await replay(QUESTION, { ...event, result }, done);
    assert.deepEqual(answer, { shown: null, text: '' });
    assert.equal(grade(QUESTION, truth, answer).verdict, 'fail');
  }
});

test('interleaved tools match by ID and repeated charts leave every result card in display order', async () => {
  const events = [
    { t: 'tool', id: 'meta', name: 'describe' },
    { t: 'tool', id: 'west', name: 'query', input: { sql: 'SELECT 2' } },
    { t: 'result', id: 'west', result: JSON.stringify({ rows: [TRUTH_ROWS[1]] }) },
    { t: 'result', id: 'meta', result: { rows: [{ unrelated: true }] } },
    query([TRUTH_ROWS[0]]),
    chart('SELECT 2'), chart('SELECT 2'),
  ];
  const answer = await replay(QUESTION, ...events, done);
  assert.deepEqual(answer, { shown: { rows: [TRUTH_ROWS[1], TRUTH_ROWS[0]] }, text: '' });
  assert.equal(grade(QUESTION, truth, answer).verdict, 'pass');

  const extra = await replay(QUESTION, ...events, query([TRUTH_ROWS[0]]), chart(), done);
  assert.equal(grade(QUESTION, truth, extra).verdict, 'fail');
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
  assert.deepEqual(loadCalls, []);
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

test('failed queries and unrelated tools cannot contribute rows or turn a refusal into an answer', async () => {
  const question = { ...QUESTION, expect: 'no-rows', seen_by: 'all' };
  const results = { persona: { rows: [] }, seen_by: { rows: TRUTH_ROWS } };
  const refusal = { t: 'message', content: 'I cannot show these sales.' };
  const answer = await replay(question,
    { ...query(TRUTH_ROWS), isError: true },
    { ...query(TRUTH_ROWS), result: { error: 'rejected', rows: TRUTH_ROWS } },
    { ...query(TRUTH_ROWS), name: 'describe' },
    chart(), refusal, done,
  );
  assert.deepEqual(answer, { shown: null, text: refusal.content });
  assert.equal(grade(question, results, answer).verdict, 'review');
  const leaked = await replay(question, query(TRUTH_ROWS), refusal, done);
  assert.equal(grade(question, results, leaked).verdict, 'fail');
});

test('failed tools and a broken stream leave earlier visible rows available for grading', async () => {
  const answer = await replay(QUESTION, query(TRUTH_ROWS), { ...query([]), isError: true }, { ...chart(), isError: true });
  assert.deepEqual(answer.shown, { rows: TRUTH_ROWS });
  assert.match(answer.error, /without end event/);
  assert.equal(grade(QUESTION, truth, answer).verdict, 'error');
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

test('a non-done end keeps the actual rows and reports the outcome', async () => {
  const body = ndjson(
    query([TRUTH_ROWS[0]]), chart(),
    { t: 'end', outcome: 'limit', code: 'max_calls' },
  );
  const { ask, loadCalls } = harness({ runs: () => runResponse(body) });
  assert.deepEqual(await ask(QUESTION), { shown: { rows: [TRUTH_ROWS[0]] }, text: '', error: 'chat ended: limit: max_calls' });
  assert.deepEqual(loadCalls, []);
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
  assert.equal(typeof createAsk({ request: async () => {} }), 'function');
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
  assert.deepEqual(await ask(QUESTION), { shown: null, text: 'First.\nSecond.' });
  assert.deepEqual(loadCalls, []);
});

test('a malformed chart or duplicated end cannot be graded as success', async () => {
  const end = { t: 'end', outcome: 'done' };
  for (const body of [ndjson(end, end), ndjson({ t: 'result', name: 'to_chart', result: {} }, end)]) {
    const { ask } = harness({ runs: () => runResponse(body) });
    assert.match((await ask(QUESTION)).error, /chat stream failed/);
  }
});
