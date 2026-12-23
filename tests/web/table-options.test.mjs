import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tableOptions } from '../../web/client/src/components/table/options.js';

const DEFAULTS = {
  v: 1,
  columns: [],
  rules: [],
  freeze: undefined,
  pageSize: 100,
  pivot: [],
  totals: { row: false, column: false, subtotals: 0 },
};

test('non-objects and unknown versions give the defaults, never a throw', () => {
  for (const value of [null, undefined, 0, 1, 'table', true, Symbol('x'), 1n, [], [{ v: 1 }], () => {}, new Date()]) {
    assert.deepEqual(tableOptions(value), DEFAULTS, String(value));
  }
  for (const v of [undefined, 0, 2, '1', 1.5, null, true, NaN]) {
    assert.deepEqual(
      tableOptions({ v, columns: [{ member: 'sales.revenue' }], freeze: 2, pageSize: 25, pivot: ['sales.channel'], totals: { row: true, column: true, subtotals: 2 } }),
      DEFAULTS,
      `v=${String(v)}`,
    );
  }
  assert.deepEqual(tableOptions({ v: 1 }), DEFAULTS);
});

test('the stored example keeps its fields including show and rules', () => {
  assert.deepEqual(
    tableOptions({
      v: 1,
      columns: [
        { member: 'sales.category', width: 180 },
        { member: 'sales.revenue', show: 'bar' },
      ],
      freeze: 1,
      pageSize: 100,
      pivot: ['sales.channel'],
      totals: { row: true, column: true, subtotals: 1 },
      rules: [{ member: 'sales.revenue', kind: 'scale' }],
      unknown: 'ignored',
    }),
    {
      v: 1,
      columns: [{ member: 'sales.category', width: 180 }, { member: 'sales.revenue', show: 'bar' }],
      rules: [{ member: 'sales.revenue', kind: 'scale' }],
      freeze: 1,
      pageSize: 100,
      pivot: ['sales.channel'],
      totals: { row: true, column: true, subtotals: 1 },
    },
  );
});

test('each call returns fresh objects', () => {
  const first = tableOptions({ v: 1, columns: [{ member: 'sales.revenue' }] });
  first.columns.push({ member: 'sales.cost' });
  first.pivot.push('sales.channel');
  first.totals.row = true;
  assert.deepEqual(tableOptions({ v: 1 }), DEFAULTS);
  assert.notEqual(tableOptions({ v: 1 }).columns, tableOptions({ v: 1 }).columns);
});

test('columns: only well-formed members, duplicates and bad entries dropped, first wins', () => {
  const result = tableOptions({
    v: 1,
    columns: [
      { member: 'sales.revenue', width: 200 },
      { member: 'sales.revenue', width: 300 },
      { member: 'sales' },
      { member: 'sales.' },
      { member: '.revenue' },
      { member: 'sales.ordered_at.month' },
      { member: 'sales.revenue~previous' },
      { member: ' sales.revenue' },
      { member: 'sales.revenue ' },
      { member: 'sales.revenue\n' },
      { member: '1sales.revenue' },
      { member: 'sales.1revenue' },
      { member: 'sales..revenue' },
      { member: 123 },
      { member: null },
      {},
      null,
      'sales.cost',
      ['sales.cost'],
      { member: 'sales.cost' },
    ],
  });
  assert.deepEqual(result.columns, [{ member: 'sales.revenue', width: 200 }, { member: 'sales.cost' }]);
  assert.deepEqual(tableOptions({ v: 1, columns: 'sales.revenue' }).columns, []);
  assert.deepEqual(tableOptions({ v: 1, columns: { member: 'sales.revenue' } }).columns, []);
});

test('columns: a duplicate after a width-less first entry keeps the first entry', () => {
  assert.deepEqual(
    tableOptions({ v: 1, columns: [{ member: 'sales.revenue', width: 10 }, { member: 'sales.revenue', width: 200 }] }).columns,
    [{ member: 'sales.revenue' }],
  );
});

test('columns: member length cap of 255', () => {
  const longest = `a.${'b'.repeat(253)}`;
  const tooLong = `a.${'b'.repeat(254)}`;
  assert.equal(longest.length, 255);
  assert.equal(tooLong.length, 256);
  assert.deepEqual(tableOptions({ v: 1, columns: [{ member: longest }, { member: tooLong }] }).columns, [{ member: longest }]);
});

test('columns: width only as a whole number from 48 to 800', () => {
  const widthOf = (width) => tableOptions({ v: 1, columns: [{ member: 'sales.revenue', width }] }).columns[0];
  assert.deepEqual(widthOf(48), { member: 'sales.revenue', width: 48 });
  assert.deepEqual(widthOf(800), { member: 'sales.revenue', width: 800 });
  for (const width of [47, 801, 100.5, '100', NaN, Infinity, -Infinity, null, undefined, true, {}, []]) {
    assert.deepEqual(widthOf(width), { member: 'sales.revenue' }, `width=${String(width)}`);
  }
});

test('columns: at most 200, in order', () => {
  const columns = Array.from({ length: 205 }, (_, i) => ({ member: `sales.f${i}` }));
  const result = tableOptions({ v: 1, columns });
  assert.equal(result.columns.length, 200);
  assert.deepEqual(result.columns[0], { member: 'sales.f0' });
  assert.deepEqual(result.columns[199], { member: 'sales.f199' });
});

test('freeze: whole number 0 to 10, otherwise undefined but present', () => {
  for (const freeze of [0, 1, 10]) assert.equal(tableOptions({ v: 1, freeze }).freeze, freeze);
  for (const freeze of [-1, 11, 1.5, '1', NaN, Infinity, null, undefined, true, {}, []]) {
    const result = tableOptions({ v: 1, freeze });
    assert.ok('freeze' in result, `freeze=${String(freeze)}`);
    assert.equal(result.freeze, undefined, `freeze=${String(freeze)}`);
  }
});

test('pageSize: only 25, 50, 100, 200, defaulting to 100', () => {
  for (const pageSize of [25, 50, 100, 200]) assert.equal(tableOptions({ v: 1, pageSize }).pageSize, pageSize);
  for (const pageSize of [0, 24, 51, 1000, '50', 50.5, NaN, null, undefined, true, {}]) {
    assert.equal(tableOptions({ v: 1, pageSize }).pageSize, 100, `pageSize=${String(pageSize)}`);
  }
});

test('pivot: valid distinct members only, at most two', () => {
  assert.deepEqual(
    tableOptions({
      v: 1,
      pivot: ['sales.channel', 'sales.channel', 'bad', 42, null, 'sales.region', 'sales.category'],
    }).pivot,
    ['sales.channel', 'sales.region'],
  );
  assert.deepEqual(tableOptions({ v: 1, pivot: 'sales.channel' }).pivot, []);
  assert.deepEqual(tableOptions({ v: 1, pivot: [] }).pivot, []);
});

test('totals: booleans only as true, subtotals only 0, 1, 2', () => {
  assert.deepEqual(tableOptions({ v: 1, totals: { row: true, column: true, subtotals: 2 } }).totals, { row: true, column: true, subtotals: 2 });
  assert.deepEqual(tableOptions({ v: 1, totals: { row: 1, column: 'true', subtotals: '1' } }).totals, { row: false, column: false, subtotals: 0 });
  for (const subtotals of [0, 1, 2]) assert.equal(tableOptions({ v: 1, totals: { subtotals } }).totals.subtotals, subtotals);
  for (const subtotals of [-1, 3, 1.5, '1', null, undefined, NaN, true]) {
    assert.equal(tableOptions({ v: 1, totals: { subtotals } }).totals.subtotals, 0, `subtotals=${String(subtotals)}`);
  }
  for (const totals of [null, undefined, 'x', 1, true, [], [{ row: true }]]) {
    assert.deepEqual(tableOptions({ v: 1, totals }).totals, DEFAULTS.totals, String(totals));
  }
  assert.deepEqual(tableOptions({ v: 1, totals: { row: true, extra: 1 } }).totals, { row: true, column: false, subtotals: 0 });
});

test('hostile keys do not pollute prototypes and do not throw', () => {
  const hostile = JSON.parse('{"v":1,"__proto__":{"polluted":true},"columns":[{"member":"sales.revenue","__proto__":{"polluted":true}}],"totals":{"row":true}}');
  assert.deepEqual(tableOptions(hostile), {
    v: 1,
    columns: [{ member: 'sales.revenue' }],
    rules: [],
    freeze: undefined,
    pageSize: 100,
    pivot: [],
    totals: { row: true, column: false, subtotals: 0 },
  });
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test('throwing getters and proxies never throw', () => {
  const throwing = {};
  Object.defineProperty(throwing, 'v', { get() { throw new Error('boom'); } });
  assert.deepEqual(tableOptions(throwing), DEFAULTS);
  const partial = { v: 1, freeze: 3 };
  Object.defineProperty(partial, 'columns', { get() { throw new Error('boom'); } });
  assert.deepEqual(tableOptions(partial), { ...DEFAULTS, freeze: 3 });
  const proxy = new Proxy({ v: 1 }, { get() { throw new Error('boom'); } });
  assert.deepEqual(tableOptions(proxy), DEFAULTS);
});

test('the input is not mutated', () => {
  const input = { v: 1, columns: [{ member: 'sales.revenue', width: 999, show: 'bar' }], totals: { row: true } };
  tableOptions(input);
  assert.deepEqual(input, { v: 1, columns: [{ member: 'sales.revenue', width: 999, show: 'bar' }], totals: { row: true } });
});
