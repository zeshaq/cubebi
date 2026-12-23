import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tableRows, tableValue } from '../../web/client/src/components/result/tableRows.js';
import { sqlResultSet } from '../../web/client/src/components/reportQuery.js';
import { toCsv } from '../../web/client/src/components/result/csv.js';
import { formatNumber } from '../../web/client/src/format.js';

test('Cube nulls stay distinct from real zero and empty text on screen and in CSV', () => {
  const rows = tableRows({
    tablePivot: ({ fillWithValue }) => [null, '0', 0, ''].map(v => ({ sales: v ?? fillWithValue ?? 0 })),
  });
  const columns = [{ key: 'sales', title: 'Sales' }];
  assert.deepEqual(rows.map(r => formatNumber(tableValue(r, 'sales'), { format: 'currency' })), ['–', '$0.00', '$0.00', '–']);
  assert.equal(toCsv({ columns, rows }, (r, c) => tableValue(r, c.key)), '\uFEFF"Sales"\r\n\r\n0\r\n0\r\n""\r\n');
  assert.equal(tableValue({}, 'constructor'), undefined);
});

test('SQL columns with the same title keep separate values and their original order', () => {
  const column = { name: 'Value', column_type: 'decimal' };
  const rs = sqlResultSet({ schema: [column, column], data: [[null, 0], ['42', null]] });
  const columns = rs.tableColumns();
  assert.deepEqual(tableRows(rs).map(r => columns.map(c => tableValue(r, c.dataIndex))), [[null, 0], ['42', null]]);
});

test('SQL booleans become text and a short row fills missing cells as null', () => {
  const rs = sqlResultSet({ schema: [{ name: 'Active', column_type: 'boolean' }, { name: 'At', column_type: 'timestamp' }], data: [[true, '2026-12-23T14:05:00Z'], [false]] });
  const columns = rs.tableColumns();
  assert.equal(columns[1].key, '1.minute');
  assert.deepEqual(tableRows(rs).map(r => columns.map(c => tableValue(r, c.dataIndex))), [['true', '2026-12-23T14:05:00Z'], ['false', null]]);
});
