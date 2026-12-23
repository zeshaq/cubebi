import { tableRows, tableValue } from './result/tableRows.js';
import { formatNumber, formatTime } from '../format.js';
import { describe } from './charts/shape.js';
import { markOfCell } from './interaction/marks.js';

export default function DataTable({ resultSet, query, maxRows = 1000, onMark }) {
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
          {rows.slice(0, maxRows).map((r, i) => {
            const normalized = onMark
              ? Object.fromEntries(cols.map((c) => [c.key, tableValue(r, c.dataIndex)]))
              : null;
            return (
              <tr key={i}>{cols.map((c) => {
                const value = tableValue(r, c.dataIndex);
                const mark = onMark && value !== null && value !== undefined && !Number.isNaN(value)
                  && query?.measures?.includes(c.key)
                  ? markOfCell(query, c.key, normalized)
                  : null;
                if (!mark || mark.copyOnly || !mark.measure) {
                  return <td key={c.key} className={c.type === 'number' ? 'num' : ''}>{cell(c, value)}</td>;
                }
                return (
                  <td key={c.key} className={[c.type === 'number' ? 'num' : '', 'drill-cell'].filter(Boolean).join(' ')}>
                    <button type="button" onClick={() => onMark(mark)}>{cell(c, value)}</button>
                  </td>
                );
              })}</tr>
            );
          })}
        </tbody>
      </table>
      {rows.length > maxRows && <p className="muted small">Showing {maxRows} of {maxRows === 500 ? 'at least ' : ''}{rows.length} rows.</p>}
    </div>
  );
}
