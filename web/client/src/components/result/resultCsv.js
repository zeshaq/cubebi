import { toCsv } from './csv.js';
import { tableRows, tableValue } from './tableRows.js';

export function resultCsv(resultSet) {
  const columns = resultSet.tableColumns().map(column => ({
    key: column.dataIndex ?? column.key,
    title: column.shortTitle || column.title || column.key,
    kind: column.type,
    granularity: column.type === 'time' ? column.key.split('.').pop() : undefined,
  }));
  return toCsv({ columns, rows: tableRows(resultSet) }, (row, column) => tableValue(row, column.key));
}
