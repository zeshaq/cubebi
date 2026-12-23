import { tableRows, tableValue } from './result/tableRows.js';
import { formatNumber, formatTime } from '../format.js';
import { describe } from './charts/shape.js';

export default function DataTable({ resultSet, query, maxRows = 1000 }) {
  const d = describe(resultSet, query);
  const cols = resultSet.tableColumns();
  const rows = tableRows(resultSet);
  const cell = (c, v) => {
    if (c.type === 'time') return formatTime(v, c.key.split('.').pop());
    if (c.type === 'number') return formatNumber(v, d.ann.measures[c.key] || d.ann.dimensions[c.key] || {});
    return v ?? '∅';
  };
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>{cols.map((c) => <th key={c.key} className={c.type === 'number' ? 'num' : ''}>{c.shortTitle || c.title}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, maxRows).map((r, i) => (
            <tr key={i}>{cols.map((c) => <td key={c.key} className={c.type === 'number' ? 'num' : ''}>{cell(c, tableValue(r, c.dataIndex))}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > maxRows && <p className="muted small">Showing {maxRows} of {rows.length} rows.</p>}
    </div>
  );
}
