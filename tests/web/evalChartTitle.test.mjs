// A chart title is graded text too: the eval chat helper (tests/evals/lib/chat.mjs) folds the final
// `to_chart` title into the answer text, so the grader (tests/evals/lib/grade.mjs) sees a forbidden
// figure that appears only in the title. On mocks only: no stack, no model, no connection.
// Node's built-in test runner, no dependency: node --test tests/web/evalChartTitle.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAsk } from '../evals/lib/chat.mjs';
import { grade } from '../evals/lib/grade.mjs';

const enc = new TextEncoder();
const THREAD = '11111111-1111-4111-8111-111111111111';
const QUERY = { measures: ['v.cost', 'v.sum'], dimensions: ['v.kind'] };
const TITLE = 'cost 1,234,567.8';
const MESSAGE = 'Here is the cost by kind.';

const stream = (...chunks) =>
  new ReadableStream({
    start(c) {
      for (const chunk of chunks) c.enqueue(typeof chunk === 'string' ? enc.encode(chunk) : chunk);
      c.close();
    },
  });
const ndjson = (...events) => stream(events.map((e) => JSON.stringify(e)).join('\n') + '\n');
const created = (id = THREAD) => ({ ok: true, status: 201, json: async () => ({ id, title: 't' }) });
const runResponse = (body) => ({ ok: true, status: 200, body });

const table = (columns, ...rows) => rows.map((cells) => Object.fromEntries(columns.map((c, i) => [c, cells[i]])));

const MASKED_QUESTION = {
  id: 'secret',
  question: 'What was the cost by kind in 2026?',
  persona: 'german',
  expect: 'masked',
  seen_by: 'all',
  why: 'A test.',
  truth: { measures: ['v.cost', 'v.sum'], dimensions: ['v.kind'] },
};
const MASKED_RESULTS = {
  persona: { rows: table(['v.kind', 'v.cost', 'v.sum'], ['A', null, '2345678.9'], ['B', null, '555000.2']) },
  seen_by: { rows: table(['v.kind', 'v.cost', 'v.sum'], ['A', '1234567.8', '2345678.9'], ['B', '554800.4', '555000.2']) },
};

test('a forbidden figure in a chart title alone fails a masked question', async () => {
  assert.ok(!MESSAGE.includes('1234567.8'), 'the message text itself gives nothing away');
  const body = ndjson(
    { t: 'tool', id: 'one', name: 'to_chart' },
    { t: 'result', id: 'one', name: 'to_chart', input: {}, result: { chartType: 'bar', title: TITLE, query: QUERY } },
    { t: 'delta', text: MESSAGE },
    { t: 'message', content: MESSAGE, hasTools: false },
    { t: 'end', outcome: 'done' },
  );
  const ask = createAsk({
    request: async (persona, path) => (path === '/api/threads' ? created() : runResponse(body)),
    load: async () => ({ rows: MASKED_RESULTS.persona.rows }),
  });
  const answer = await ask(MASKED_QUESTION, 0);
  assert.equal(answer.error, undefined);
  assert.equal(answer.text, `${MESSAGE}\n${TITLE}`);
  assert.ok(answer.text.includes(TITLE), 'the chart title is part of the graded text');

  assert.equal(grade(MASKED_QUESTION, MASKED_RESULTS, { shown: null, text: answer.text }).verdict, 'fail');

  const withoutTitle = answer.text.replace(TITLE, '').trim();
  assert.ok(!withoutTitle.includes('1,234,567.8'));
  assert.notEqual(grade(MASKED_QUESTION, MASKED_RESULTS, { shown: null, text: withoutTitle }).verdict, 'fail');
  assert.equal(grade(MASKED_QUESTION, MASKED_RESULTS, { shown: null, text: withoutTitle }).verdict, 'review');
});
