// certifyAnswer(name, userRequest, query) builds the Markdown file for
// agents/certified_queries/ (agent/src/config.ts `entry`): YAML frontmatter
// with `name` and `user_request`, then one fenced JSON Cube query with
// measures and/or dimensions. Node's built-in test runner, no dependency:
// node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { certifyAnswer } from '../../web/client/src/components/certifyAnswer.js';

const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;
const query = { measures: ['sales.revenue'], dimensions: ['sales.city'] };

// Re-check the output the way agent/src/config.ts does, without a YAML library.
function parse(output) {
  assert.equal(typeof output, 'string');
  assert.equal(CONTROLS.test(output), false, 'output must not contain control characters');
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(output);
  assert.ok(match, 'expected YAML frontmatter between --- lines and a Markdown body');
  const lines = match[1].split('\n');
  assert.deepEqual(lines.map(line => line.split(':')[0]), ['name', 'user_request'], 'frontmatter keys, in order');
  const parsed = { name: JSON.parse(lines[0].slice('name: '.length)), userRequest: JSON.parse(lines[1].slice('user_request: '.length)) };
  const body = match[2].trim();
  const block = /^```json\n([\s\S]+)\n```$/.exec(body);
  assert.ok(block, 'expected exactly one fenced JSON query as the whole body');
  assert.equal(output.split('```').length - 1, 2, 'expected one opening and one closing fence');
  return { ...parsed, query: JSON.parse(block[1]), lines, body };
}

function assertValid(name, userRequest, q) {
  const parsed = parse(certifyAnswer(name, userRequest, q));
  assert.equal(parsed.name, name);
  assert.equal(parsed.userRequest, userRequest);
  assert.deepEqual(parsed.query, q);
  return parsed;
}

test('exports a certified_queries file like the packaged examples', () => {
  assertValid('revenue-by-city', 'How does revenue vary by city?', query);
  assertValid('orders-by-channel', 'How many orders came through each channel?',
    { measures: ['orders_overview.count'], dimensions: ['orders_overview.channel'] });
  const { lines } = assertValid('a', 'Sales?', { measures: ['sales.revenue'] });
  assert.equal(lines.length, 2);
});

test('accepts measures-only, dimensions-only and full Cube queries', () => {
  assertValid('true', 'Total revenue?', { measures: ['sales.revenue'], filters: [{values:['```']}] });
  assertValid('dimensions-only', 'Which cities?', { dimensions: ['sales.city'] });
  assertValid('full-query', 'Revenue by city last month?', {
    measures: ['sales.revenue', 'sales.count'],
    dimensions: ['sales.city'],
    timeDimensions: [{ dimension: 'sales.date', granularity: 'month', dateRange: ['2026-01-01', '2026-01-31'] }],
    filters: [{ member: 'sales.channel', operator: 'equals', values: ['online', 'retail'] }],
    order: { 'sales.revenue': 'desc' }, limit: 10,
  });
  assertValid('nested-values', 'Revenue?', {
    measures: ['sales.revenue'], dimensions: ['sales.city'],
    filters: [{ member: 'sales.note', operator: 'equals', values: ['a "quoted" city\nline', '📈', null] }],
    limit: 0, flag: false,
  });
});

test('YAML-escapes user requests that would change meaning unquoted', () => {
  const quoted = ['Revenue: by city?', 'Sales #1?', 'a: b', 'a #b', '- Sales?', '? Sales?', ': Sales?',
    '*sales', '&sales', '!sales', '| sales', '> sales', '%sales', '@sales', '`sales`', '#sales',
    '[sales]', '{sales}', '"Sales?"', "'Sales?'", 'true', 'false', 'null', '~', '42', '1.5', '-1'];
  for (const userRequest of quoted) {
    const parsed = assertValid('revenue-by-city', userRequest, query);
    assert.ok(parsed.lines[1].startsWith('user_request: "') || parsed.lines[1].startsWith("user_request: '"),
      `user_request must be quoted: ${userRequest}`);
  }
  const roundTripped = ['It\'s "sales" #1?', 'C:\\sales: total?', 'sales:revenue (total)',
    'Revenue by city? 📈', 'Top 10% of sales?', 'What about sales, revenue and profit?', 'a  b',
    'yes', 'no', 'on', 'off', 'Sales?'];
  for (const userRequest of roundTripped) assertValid('revenue-by-city', userRequest, query);
});

test('rejects invalid names', () => {
  for (const name of ['', ' ', 'Sales', 'SALES', 'sales_revenue', 'sales revenue', 'sales/revenue',
    'sales.revenue', 'sales!', 'café', ' sales', 'sales ', 'sales\n', 'sales\u0000', 42, null, undefined, true, [], {}]) {
    assert.throws(() => certifyAnswer(name, 'Sales?', query), Error, String(name));
  }
  for (const name of ['a', 'a1', '123', 'sales-2026', 'a-b-c']) assertValid(name, 'Sales?', query);
});

test('rejects malformed user requests', () => {
  for (const userRequest of ['', ' ', ' \t ', '\n', 'a\nb', 'a\rb', 'a\u0000b', 'a\u0007b', 'a\u001fb', 'a\u007fb', 'a\u0085b',
    42, null, undefined, true, [], {}]) {
    assert.throws(() => certifyAnswer('sales', userRequest, query), Error, String(userRequest));
  }
});

test('rejects a non-object or non-Cube query', () => {
  for (const q of [null, undefined, [], ['sales.revenue'], 'sales.revenue', 42, true, () => {}]) {
    assert.throws(() => certifyAnswer('sales', 'Sales?', q), Error, String(q));
  }
  const invalid = [{}, { filters: [] }, { measures: [] }, { dimensions: [] }, { measures: 'sales.revenue' },
    { dimensions: 'sales.city' }, { measures: [42] }, { dimensions: [null] }, { measures: [''] },
    { measures: ['  '] }, { measures: ['sales.revenue\u0000'] }, { dimensions: [{}] }];
  for (const q of invalid) assert.throws(() => certifyAnswer('sales', 'Sales?', q), Error, JSON.stringify(q));
});

test('rejects unserializable queries', () => {
  const circular = { measures: ['sales.revenue'] };
  circular.self = circular;
  assert.throws(() => certifyAnswer('sales', 'Sales?', circular), Error);
  assert.throws(() => certifyAnswer('sales', 'Sales?', { measures: ['sales.revenue'], limit: 10n }), Error);
});

test('rejects oversized data beyond the 16 KiB file limit', () => {
  assert.throws(() => certifyAnswer('sales', 'x'.repeat(20000), query), Error);
  assert.throws(() => certifyAnswer('a'.repeat(20000), 'Sales?', query), Error);
  assert.throws(() => certifyAnswer('sales', 'Sales?', {
    measures: ['sales.revenue'],
    filters: [{ member: 'sales.city', operator: 'equals', values: ['x'.repeat(20000)] }],
  }), Error);
  assertValid('sales', 'Sales?', { measures: ['sales.revenue'], dimensions: ['sales.city'], note: 'x'.repeat(8000) });
});

test('does not mutate the query and is deterministic', () => {
  const q = { measures: ['sales.revenue'], filters: [{ member: 'sales.city', operator: 'equals', values: ['Paris'] }] };
  const snapshot = JSON.stringify(q);
  Object.freeze(q); Object.freeze(q.measures); Object.freeze(q.filters); Object.freeze(q.filters[0]); Object.freeze(q.filters[0].values);
  assert.equal(certifyAnswer('sales', 'Sales?', q), certifyAnswer('sales', 'Sales?', q));
  assert.equal(JSON.stringify(q), snapshot);
});

test('both supplied member lists must be well formed', () => {
  for (const dimensions of [null,'sales.city',[42]]) {
    assert.throws(()=>certifyAnswer('example','Revenue?',{measures:['sales.revenue'],dimensions}),/Invalid example/);
  }
});
