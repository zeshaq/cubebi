import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatExplore } from '../../web/client/src/components/chatExplore.js';

const sql = 'SELECT channel, MEASURE(revenue) FROM sales GROUP BY channel';
const query = { measures: ['sales.revenue'], dimensions: ['sales.channel'], limit: 500 };

test('opens supported chart types with editable fields', () => {
  for (const type of ['line', 'bar', 'kpi', 'table']) {
    const draft = chatExplore(sql, query, type);
    assert.equal(draft.type, type);
    assert.deepEqual(draft.q.measures, query.measures);
    assert.deepEqual(draft.q.dimensions, query.dimensions);
    assert.equal(draft.q.limit, query.limit);
  }
});

test('use the SQL editor when the conversion or type is unavailable', () => {
  for (const [fields, type] of [[null, 'line'], [{ ...query, offset: 9 }, 'bar'], [query, 'custom']]) {
    assert.deepEqual(chatExplore(sql, fields, type), { sql });
  }
  for (const invalid of ['', '   ', null, 'x'.repeat(8193)]) assert.equal(chatExplore(invalid, query, 'bar'), null);
});
