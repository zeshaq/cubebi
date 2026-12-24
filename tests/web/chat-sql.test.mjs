import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyCards } from '../../web/client/src/components/chatHistory.js';

const rows = [{ region: 'North', revenue: '42' }];
const user = text => ({ kind: 'user', payload: { text } });
const toolCall = (callId, name, input) => input === undefined
  ? { kind: 'tool_call', payload: { callId, name } }
  : { kind: 'tool_call', payload: { callId, name, input } };
const toolResult = (callId, result) => ({ kind: 'tool_result', payload: { callId, result } });
const queryExchange = (callId, sql, result = { rows }) => [
  toolCall(callId, 'query', sql === undefined ? undefined : { sql }),
  toolResult(callId, result),
];
const resultCards = messages => historyCards(messages).filter(card => card.kind === 'result');

test('maps query input.sql to the resulting card by callId', () => {
  const sql = 'SELECT region, SUM(revenue) FROM sales GROUP BY region';
  assert.deepEqual(resultCards(queryExchange('call-1', sql)), [
    { kind: 'result', rows, truncated: false, chartType: null, sql },
  ]);
});

test('matches sql by callId when results arrive out of order', () => {
  const messages = [
    toolCall('call-1', 'query', { sql: 'SELECT 1' }),
    toolCall('call-2', 'query', { sql: 'SELECT 2' }),
    toolResult('call-2', { rows }),
    toolResult('call-1', { rows }),
  ];
  assert.deepEqual(resultCards(messages).map(card => card.sql), ['SELECT 2', 'SELECT 1']);
});

test('keeps sql separate across turns', () => {
  const messages = [
    user('First?'),
    ...queryExchange('call-1', 'SELECT 1'),
    user('Second?'),
    ...queryExchange('call-2', 'SELECT 2'),
  ];
  assert.deepEqual(resultCards(messages).map(card => card.sql), ['SELECT 1', 'SELECT 2']);
});

test('does not reuse a previous turn sql for a later query without input', () => {
  const messages = [
    user('First?'),
    ...queryExchange('call-1', 'SELECT 1'),
    user('Second?'),
    ...queryExchange('call-2', undefined),
  ];
  const cards = resultCards(messages);
  assert.equal(cards[0].sql, 'SELECT 1');
  assert.deepEqual(cards[1], { kind: 'result', rows, truncated: false, chartType: null });
});

test('omits sql when input is missing or sql is not a string', () => {
  const calls = [
    { callId: 'call-1', name: 'query' },
    { callId: 'call-1', name: 'query', input: {} },
    { callId: 'call-1', name: 'query', input: { sql: 42 } },
    { callId: 'call-1', name: 'query', input: { sql: null } },
    { callId: 'call-1', name: 'query', input: 'SELECT 1' },
  ];
  for (const payload of calls) {
    assert.deepEqual(
      resultCards([{ kind: 'tool_call', payload }, toolResult('call-1', { rows })]),
      [{ kind: 'result', rows, truncated: false, chartType: null }],
    );
  }
});

test('omits sql for a result with no matching query call', () => {
  assert.deepEqual(resultCards([toolResult('unknown', { rows })]), [
    { kind: 'result', rows, truncated: false, chartType: null },
  ]);
});

test('preserves sql when a chart is applied to the result', () => {
  const messages = [
    ...queryExchange('call-1', 'SELECT 1'),
    toolCall('chart-1', 'to_chart', { sql: 'SELECT 1' }),
    toolResult('chart-1', { query: {}, chartType: 'bar' }),
  ];
  assert.deepEqual(resultCards(messages), [
    { kind: 'result', rows, truncated: false, chartType: 'bar', sql: 'SELECT 1', query: {} },
  ]);
});

test('ties converted fields to the same SQL in the same turn even with two queries', () => {
  const chart = [toolCall('chart', 'to_chart', { sql: 'SELECT 1' }),
    toolResult('chart', { query: { measures: ['sales.revenue'] }, chartType: 'kpi' })];
  const calls = [...queryExchange('a', 'SELECT 1'), ...queryExchange('b', 'SELECT 2')];
  const [first, second] = resultCards([...calls, ...chart]);
  assert.equal(first.chartType, 'kpi');
  assert.equal(second.chartType, null);
  assert.equal(resultCards([...calls, user('new'), ...chart])[0].chartType, null);
});

test('unnamed live results pair by SQL and a later invalid conversion clears stale fields', () => {
  const result = data => ({ kind: 'tool_result', payload: { input: {sql: 'SELECT 1'}, result: data } });
  const live = [result({rows}), result({chartType:'bar', query:{measures:['sales.revenue']}})];
  assert.equal(resultCards(live)[0].chartType, 'bar');
  assert.equal(resultCards([...live, result({chartType:'table', query:null})])[0].query, undefined);
});
