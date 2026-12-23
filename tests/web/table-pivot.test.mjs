import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pivotRows, encodeValues } from '../../web/client/src/components/table/pivot.js';

test('groups and headings keep first-seen order and cells keep the original rows', () => {
  const rows = [
    { region: 'Zebra', channel: 'Web', sales: 1 },
    { region: 'Apple', channel: 'Web', sales: 2 },
    { region: 'Zebra', channel: 'Phone', sales: 3 },
    { region: 'Zebra', channel: 'Web', sales: 4, extra: true },
  ];
  const result = pivotRows(rows.slice(0, 3), ['region'], ['channel'], 1);
  assert.deepEqual(result.headings, [['Web'], ['Phone']]);
  assert.deepEqual(result.groups.map((g) => g.values), [['Zebra'], ['Apple']]);
  assert.equal(result.groups[0].cells.get(encodeValues(['Web'])), rows[0]);
  assert.equal(result.groups[0].cells.get(encodeValues(['Phone'])), rows[2]);
  assert.equal(result.groups[1].cells.has(encodeValues(['Phone'])), false);
  assert.equal(pivotRows(rows, ['region'], ['channel'], 1).error, 'Duplicate pivot cell. Select another field.');
});

test('null and missing stay distinct, also in a magic row key', () => {
  const rows = [
    { region: 'North', channel: null, sales: 1 },
    { region: 'North', sales: 2 },
    { region: 'South', channel: 'Web', sales: 3 },
  ];
  const result = pivotRows(rows, ['region', 'channel'], [], 1);
  assert.deepEqual(result.groups.map((g) => g.values), [['North', null], ['North', undefined], ['South', 'Web']]);
  assert.deepEqual(result.headings, [[]]);
  assert.equal(result.groups[0].cells.get('[]'), rows[0]);
  assert.equal(result.groups[1].cells.get('[]'), rows[1]);

  const magic = JSON.parse('{"__proto__":"polluted","channel":"Web","sales":1}');
  const pivoted = pivotRows([magic], ['__proto__'], ['channel'], 1);
  assert.deepEqual(pivoted.groups[0].values, ['polluted']);
  assert.equal({}.polluted, undefined);
});

test('commas, types and magic strings are not joined or coerced', () => {
  const rows = [
    { g: 'one', x: 'a,b', y: 'c', v: 1 },
    { g: 'one', x: 'a', y: 'b,c', v: 2 },
    { g: 'one', x: 'a', y: 'b', v: 3 },
    { g: 'one', x: '__proto__', y: 'constructor', v: 4 },
    { g: 'one', x: 1, y: true, v: 5 },
    { g: 'one', x: '1', y: 'true', v: 6 },
  ];
  const result = pivotRows(rows, ['g'], ['x', 'y'], 1);
  assert.deepEqual(result.headings, [
    ['a,b', 'c'], ['a', 'b,c'], ['a', 'b'],
    ['__proto__', 'constructor'], [1, true], ['1', 'true'],
  ]);
  assert.equal(result.groups[0].cells.size, 6);
  assert.equal(result.groups[0].cells.get(encodeValues(['__proto__', 'constructor'])), rows[3]);
});

test('missing and null pivot values produce distinct cells', () => {
  const result = pivotRows([{ g: 'one', v: 1 }, { g: 'one', p: null, v: 2 }], ['g'], ['p'], 1);
  assert.deepEqual(result.headings, [[undefined], [null]]);
  assert.equal(result.groups[0].cells.get(encodeValues([undefined])).v, 1);
  assert.equal(result.groups[0].cells.get(encodeValues([null])).v, 2);
});

test('empty input gives no groups or headings', () => {
  assert.deepEqual(pivotRows([], ['region'], ['channel'], 1), { groups: [], headings: [] });
});

test('more than 200 result columns is refused, exactly 200 is not', () => {
  const make = (count, measures) => pivotRows(
    Array.from({ length: count }, (_, i) => ({ g: 'one', p: `p${i}`, v: i })),
    ['g'], ['p'], measures,
  );
  assert.match(make(201, 1).error, /200/);
  assert.match(make(101, 2).error, /200/);
  assert.equal(make(100, 2).headings.length, 100);
  assert.equal(make(200, 1).headings.length, 200);
});

test('more than 1,000,000 grid cells is refused', () => {
  const rows = Array.from({ length: 5001 }, (_, i) => ({ g: `g${i}`, p: `p${i % 200}`, v: i }));
  assert.match(pivotRows(rows, ['g'], ['p'], 1).error, /1,000,000|1000000/);
});
