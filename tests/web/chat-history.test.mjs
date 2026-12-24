import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyCards } from '../../web/client/src/components/chatHistory.js';

const turn = { kind: 'user', payload: { text: 'Sales by region?' } };
const call = (name, result) => [
  { kind: 'tool_call', payload: { name, callId: name } },
  { kind: 'tool_result', payload: { callId: name, result } },
];
const rows = [{ region: 'North', revenue: '42' }];
const query = call('query', { rows, truncated: true });
const chart = call('to_chart', { query: {}, chartType: 'bar' });

test('replays private thread messages without running tools', () => {
  const messages = [turn, ...query, ...chart];
  const cards = historyCards(messages);
  assert.deepEqual(cards[2], { kind: 'result', rows, truncated: true, chartType: 'bar' });
  assert.deepEqual(cards[0], { kind: 'user', text: turn.payload.text });
  assert.deepEqual(cards[1], { kind: 'tool', name: 'query' });
});

test('a new prompt or failed query prevents reusing stale results for a chart', () => {
  for (const boundary of [[turn], call('query', { error: 'rejected' })]) {
    const cards = historyCards([...query, ...boundary, ...chart]);
    assert.equal(cards[1].chartType, null);
  }
});
