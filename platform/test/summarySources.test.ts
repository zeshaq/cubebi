import assert from 'node:assert/strict';
import { test } from 'vitest';
import { HttpError } from '../src/errors.js';
import { matchingSummarySources, parseSummaryInput } from '../src/jobs/summarySources.js';

const dashboard = {
  title: 'Orders',
  tiles: ['By region', 'All orders'],
  controls: [{ label: 'Period', value: 'This month' }],
  fields: [['Orders.region', 'Orders.count'], ['Orders.count']],
};
const first = { itemId: 2, reportId: 41, version: 3 };
const second = { itemId: 10, reportId: 41, version: 3 };
const input = { dashboard, sources: [second, first] };

function invalid(value: unknown) {
  assert.throws(() => parseSummaryInput(value), HttpError);
}

test('summary keeps chart metadata in display order and sorts only the separate source checks', () => {
  const parsed = parseSummaryInput(input);
  assert.deepEqual(parsed, { dashboard, sources: [first, second] });
  assert.deepEqual(input.sources, [second, first]);
  assert.deepEqual(parseSummaryInput(JSON.parse(JSON.stringify(parsed))), parsed);
});

test('summary accepts only the chat metadata and source keys', () => {
  for (const value of [null, [], {}, { dashboard }, { sources: input.sources }, { ...input, sql: 'text' }])
    invalid(value);
  for (const extra of [
    { query: {} },
    { rows: [] },
    { dashboardId: 1 },
    { tiles: [{ title: 'Chart', reportId: 41 }, 'Total'] },
    { controls: [{ ...dashboard.controls[0], sql: 'text' }] },
    { fields: [['Orders.count'], ['count(*)']] },
    { title: ' ' },
  ])
    invalid({ ...input, dashboard: { ...dashboard, ...extra } });
});

test('summary requires one nonempty field list and one source per chart, up to 40 charts', () => {
  for (const fields of [undefined, [], [['Orders.count']], [['Orders.count'], []]])
    invalid({ ...input, dashboard: { ...dashboard, fields } });
  for (const sources of [null, {}, [], [first], [first, second, { ...first, itemId: 3 }]])
    invalid({ dashboard, sources });
  function charts(count: number) {
    return {
      dashboard: {
        ...dashboard,
        tiles: Array(count).fill('Orders'),
        fields: Array(count).fill(['Orders.count']),
      },
      sources: Array.from({ length: count }, (_, index) => ({ ...first, itemId: index + 1 })),
    };
  }
  invalid(charts(0));
  assert.equal(parseSummaryInput(charts(1)).sources.length, 1);
  assert.equal(parseSummaryInput(charts(40)).sources.length, 40);
  invalid(charts(41));
});

test('summary rejects duplicate items, unknown source fields and invalid database integers', () => {
  for (const source of [null, [], {}, { ...first, reportId: 42 }, { ...second, query: {} }])
    invalid({ dashboard, sources: [first, source] });
  for (const key of ['itemId', 'reportId', 'version']) {
    for (const value of [undefined, null, true, '2', 0, -1, 1.2, NaN, Infinity, 2147483648])
      invalid({ dashboard, sources: [first, { ...second, [key]: value }] });
  }
});

test('summary bounds the entire UTF-8 payload even when individual fields meet their limits', () => {
  const label = '📈'.repeat(120);
  const value = {
    dashboard: {
      title: label,
      tiles: Array(40).fill(label),
      controls: Array(20).fill({ label, value: label }),
      fields: Array(40).fill(Array(8).fill('Orders.' + 'a'.repeat(100))),
    },
    sources: Array.from({ length: 40 }, (_, index) => ({ ...first, itemId: index + 1 })),
  };
  assert.ok(JSON.stringify(value).length < 64 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(value)) > 64 * 1024);
  invalid(value);
});

function tile(dashboardId: number, source: typeof first) {
  return {
    dashboard_id: dashboardId,
    item_id: source.itemId,
    id: source.reportId,
    version: source.version,
    query_kind: 'json',
    folder_id: null,
    owner_sub: 'alex',
  };
}

test('only exact item, report and revision matches survive a batch', () => {
  const saved = parseSummaryInput(input);
  const checks = new Map([1, 2, 3, 4, 5, 6, 7].map((id) => [id, saved] as const));
  const rows = [
    tile(1, first),
    tile(1, second),
    tile(2, first), // removed tile
    tile(3, first),
    tile(3, second),
    tile(3, { ...second, itemId: 11 }), // added tile
    tile(4, first),
    tile(4, { ...second, itemId: 11 }),
    tile(5, first),
    tile(5, { ...second, reportId: 42 }),
    tile(6, { ...first, version: 4 }),
    tile(6, { ...second, version: 4 }),
    // Dashboard 7 has no remaining items.
  ];
  assert.deepEqual(
    matchingSummarySources(checks, rows, () => true),
    new Set([1]),
  );
});

test('a single hidden, missing or non-JSON report disqualifies the entire dashboard', () => {
  const other = { ...second, reportId: 42 };
  const saved = parseSummaryInput({ dashboard, sources: [first, other] });
  const checks = new Map([1, 2, 3, 4].map((id) => [id, saved] as const));
  const rows = [
    tile(1, first),
    { ...tile(1, other), owner_sub: 'someone-else' },
    tile(2, first),
    { ...tile(2, other), query_kind: 'sql' },
    tile(3, first),
    { ...tile(3, other), version: null, query_kind: null, owner_sub: null },
    tile(4, first),
    tile(4, other),
  ];
  assert.deepEqual(
    matchingSummarySources(checks, rows, (row) => row.owner_sub === 'alex'),
    new Set([4]),
  );
});
