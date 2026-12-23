import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sqlResultSet } from '../../web/client/src/components/reportQuery.js';
import { formatNumber } from '../../web/client/src/format.js';
import { canonical, keyOf, tableModel, pageRows } from '../../web/client/src/components/table/model.js';
import { requests, indexTotals, totalAt } from '../../web/client/src/components/table/aggregate.js';

const query = {
  dimensions: ['v.city', 'v.team', 'v.store', 'v.year'],
  measures: ['v.rate', 'v.cost'],
  filters: [{ member: 'v.team', operator: 'notEquals', values: ['X'] }],
  limit: 3,
};
const meta = [{ dimensions: query.dimensions.map(name => ({ name })), measures: query.measures.map(name => ({ name })) }];
const row = (city, team, store, year, rate) => ({
  'v.city': city, 'v.team': team, 'v.store': store, 'v.year': year, 'v.rate': rate, 'v.cost': null,
});
const data = [row('Paris', 'A', 1, 2024, 10), row('Rome', 'B', 2, 2024, 20), row('Paris', 'A', 3, 2025, 30)];
const resultSet = {
  annotation: () => ({ measures: { 'v.rate': { type: 'number' } }, dimensions: { 'v.year': { type: 'number' } } }),
  rawData: () => data,
};
const options = { v: 1, pivot: ['v.year'], totals: { subtotals: 2, row: true, column: true } };

test('reordering, width, pivot rows and subtotal placement across page boundaries', () => {
  const simple = tableModel(resultSet, query, { v: 1, columns: [{ member: 'v.rate', width: 110 }] });
  assert.equal(simple.columns[0].key, 'v.rate');
  assert.equal(simple.columns[0].width, 110);
  assert.equal(simple.rows[0].source['v.cost'], null);
  const model = tableModel(resultSet, query, options);
  assert.equal(model.columns.length, 9);
  assert.equal(model.freeze, 3);
  assert.equal(model.rows[0].cells.get(model.columns[3].heading.key), data[0]);
  assert.equal(model.rows[0].cells.has(model.columns[5].heading.key), false);
  assert.equal(model.rows[1].source, data[2]);
  assert.deepEqual(pageRows(model, 0, 1).map(r => r.level), [undefined]);
  assert.deepEqual(pageRows(model, 1, 1).map(r => r.level), [undefined, 2, 1]);
});

test('all seven grains use Cube queries and retain only sent filters, visible measures and matching rows', () => {
  const model = tableModel(resultSet, query, options);
  const { plans } = requests(model, query, { filters: [{ member: 'v.policy' }] }, meta);
  assert.equal(plans.length, 7);
  assert.equal(new Set(plans.map(p => p.fields.map(f => f.key).join(','))).size, 7);
  for (const plan of plans) {
    assert.deepEqual(plan.query.filters, query.filters);
    assert.deepEqual(plan.query.measures, ['v.rate']);
  }
  const grand = plans.find(p => p.level === 0 && p.column);
  const byYear = plans.find(p => p.level === 0 && !p.column);
  const answers = [
    indexTotals(grand, [{ 'v.rate': 22 }]),
    indexTotals(byYear, [{ 'v.year': '2024.0', 'v.rate': 15 }]),
  ];
  const rate = model.columns[3];
  assert.equal(totalAt(answers, 0, null, rate), 15);
  assert.equal(totalAt(answers, 0, null, model.columns[4]), null);
  assert.equal(totalAt(answers, 0, null, model.columns[7]), 22);
  assert.throws(() => indexTotals(grand, []));
  assert.throws(() => indexTotals(byYear, [{ 'v.year': 2024 }, { 'v.year': '2024' }]));
});

test('unknown and measure filters, masked and cumulative values leave no unsafe totals request', () => {
  const model = tableModel(resultSet, query, options);
  for (const member of ['v.hidden', 'v.rate']) {
    const filters = [{ or: [{ member, operator: 'gt', values: ['2'] }] }];
    assert.ok(requests(model, { ...query, filters }, {}, meta).error);
  }
  assert.ok(requests(model, query, { maskedMembers: ['v.rate'] }, meta).error);
  const cumulative = [{ ...meta[0], measures: [{ name: 'v.rate', cumulative: true }] }];
  assert.ok(requests(model, query, {}, cumulative).error);
});

test('warehouse and rollup keys agree without rounding large identifiers', () => {
  assert.equal(canonical('000123.000', 'number'), '123');
  assert.equal(canonical('-0.00', 'number'), '0');
  assert.equal(canonical('t', 'boolean'), 'true');
  assert.equal(canonical('2026-11-18T00:00:00.000', 'time'), '2026-11-18');
  const key = v => keyOf([{ key: 'v', type: 'number' }], { v });
  assert.notEqual(key('9007199254740993'), key('9007199254740992'));
  assert.notEqual(key(0), key(null));
});

test('SQL preserves ordinal keys, duplicate labels, types, date grain and currency formatting', () => {
  const answer = sqlResultSet({
    schema: [
      { name: 'channel', column_type: 'text' },
      { name: 'amount', column_type: 'decimal', format: 'currency' },
      { name: 'amount', column_type: 'int' },
      { name: 'when', column_type: 'timestamp' },
    ],
    data: [['Web', '1050', 7, '2026-11-19T08:15:00']],
  });
  const model = tableModel(answer, { sql: 'select ...' }, options);
  assert.deepEqual(model.columns.map(c => [c.key, c.title, c.type, c.grain]), [
    ['0', 'channel', 'string', undefined], ['1', 'amount', 'number', undefined],
    ['2', 'amount', 'number', undefined], ['3', 'when', 'time', 'minute'],
  ]);
  assert.equal(formatNumber(model.rows[0].source['1'], model.columns[1].meta), '$1,050');
  assert.equal(model.totals.length, 0);
});

test('an unselected measure filter blocks all totals, including nested filters', () => {
  const model = tableModel(resultSet, query, options);
  const extra = [{ ...meta[0], measures: [...meta[0].measures, { name: 'v.count' }] }];
  const having = { member: 'v.count', operator: 'gt', values: ['10'] };
  for (const filter of [having, { and: [{ or: [having] }] }]) {
    assert.match(requests(model, { ...query, filters: [filter] }, {}, extra).error, /measure/);
  }
});
