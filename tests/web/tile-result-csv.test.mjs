import assert from 'node:assert/strict';
import test from 'node:test';
import { toCsv } from '../../web/client/src/components/result/csv.js';
import { resultCsv } from '../../web/client/src/components/result/resultCsv.js';

test('resultCsv delegates all pivot rows to the CSV formatter in table column order', () => {
  const rows = [
    { total: '-12.50', date: '2026-08-01T00:00:00.000Z', active: false },
    { total: '2e+3', date: '2026-08-02T00:00:00.000Z', active: true },
  ];
  const resultSet = {
    tableColumns: () => [
      { key: 'Orders.created.day', dataIndex: 'date', type: 'time', shortTitle: 'Day', title: 'Created' },
      { key: 'Orders.total', dataIndex: 'total', type: 'number', title: 'Total' },
      { key: 'active' },
    ],
    tablePivot: () => rows,
  };
  const columns = [
    { key: 'date', title: 'Day', kind: 'time', granularity: 'day' },
    { key: 'total', title: 'Total', kind: 'number' },
    { key: 'active', title: 'active' },
  ];
  const csv = resultCsv(resultSet);
  assert.equal(csv, toCsv({ columns, rows }));
  assert.equal(csv, '\uFEFF"Day","Total","active"\r\n"2026-08-01",-12.50,false\r\n"2026-08-02",2e+3,true\r\n');
});

test('masked measures, nulls and missing fields stay blank while a real zero survives', () => {
  const csv = resultCsv({
    tableColumns: () => ['masked', 'null', 'absent', 'inherited', 'zero'].map(key => ({ key })),
    tablePivot({ fillWithValue }) {
      assert.equal(typeof fillWithValue, 'symbol');
      const row = Object.create({ inherited: 'hidden' });
      return [Object.assign(row, { masked: fillWithValue, null: null, zero: 0 })];
    },
  });
  assert.equal(csv, '\uFEFF"masked","null","absent","inherited","zero"\r\n,,,,0\r\n');
});

test('an empty answer keeps the named header and no data rows', () => {
  const csv = resultCsv({
    tableColumns: () => [{ key: 'city', title: 'City' }, { key: 'count', shortTitle: 'Orders' }],
    tablePivot: () => [],
  });
  assert.equal(csv, '\uFEFF"City","Orders"\r\n');
});

test('formula guards and quoting apply to headers and multiline text cells', () => {
  const csv = resultCsv({
    tableColumns: () => [{ key: 'text', title: '=label' }, { key: 'note' }],
    tablePivot: () => [{ text: ' +SUM(1,2)', note: 'a "quote"\n@next' }],
  });
  assert.equal(csv, '\uFEFF"\'=label","note"\r\n" \'+SUM(1,2)","a ""quote""\n\'@next"\r\n');
});
