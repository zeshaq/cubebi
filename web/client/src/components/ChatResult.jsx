import { can } from '../api.js';
import { SQL_PERMISSION } from './reportQuery.js';
import ChatActions from './ChatActions.jsx';

const MAX_ROWS = 100;
const CHART_TYPES = new Set(['line', 'bar', 'kpi']);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function formatValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function isNumber(value) {
  return (typeof value === 'number' || (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value))) && Number.isFinite(Number(value));
}

function columnsOf(rows) {
  const columns = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!columns.includes(key)) columns.push(key);
    }
  }
  return columns;
}

function numericColumns(rows, columns) {
  return columns.filter(column => rows.some(row => isNumber(row[column])) &&
    rows.every(row => row[column] == null || isNumber(row[column])));
}

function ChartPreview({ chartType, rows, columns }) {
  const numeric = numericColumns(rows, columns);
  if (!numeric.length) return null;
  const firstIsLabel = numeric.length > 1 && columns[0] === numeric[0];
  const valueColumn = numeric[firstIsLabel ? 1 : 0];

  if (chartType === 'kpi') {
    const tiles = numeric.map(column => ({
      column,
      value: rows.find(row => isNumber(row[column]))?.[column],
    })).filter(tile => tile.value !== undefined);
    if (!tiles.length) return null;
    return (
      <section className="chat-result-chart" aria-label="Key figures">
        <h3 className="chat-result-chart-title">Key figures</h3>
        <div className="chat-result-kpis">
          {tiles.map(tile => (
            <div key={tile.column} className="chat-result-kpi">
              <span className="chat-result-kpi-label">{tile.column}</span>
              <span className="chat-result-kpi-value">{formatValue(tile.value)}</span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  const labelColumn = firstIsLabel ? columns[0] : columns.find(column =>
    column !== valueColumn && rows.some(row => row[column] !== null && row[column] !== undefined && !isNumber(row[column])),
  );
  const points = rows.flatMap((row, index) => isNumber(row[valueColumn]) ? [{
    label: (labelColumn ? formatValue(row[labelColumn]) : '') || `Row ${index + 1}`,
    value: Number(row[valueColumn]),
  }] : []);
  if (!points.length) return null;
  const summary = points.map(point => `${point.label}: ${formatValue(point.value)}`).join(', ');
  const heading = `${chartType === 'line' ? 'Line' : 'Bar'} chart: ${valueColumn}${labelColumn ? ` by ${labelColumn}` : ''}`;

  if (chartType === 'bar') {
    const min = Math.min(...points.map(p => p.value), 0);
    const max = Math.max(...points.map(p => p.value), 0);
    const scale = 100 / (max - min || 1);
    return (
      <section className="chat-result-chart" aria-label={heading}>
        <h3 className="chat-result-chart-title">{heading}</h3>
        <div className="chat-result-bars" role="list" aria-label={heading}>
          {points.map((point, index) => (
            <div key={index} className="chat-result-bar-item" role="listitem" aria-label={`${point.label}: ${formatValue(point.value)}`}>
              <span className="chat-result-bar-value">{formatValue(point.value)}</span>
              <div
                className="chat-result-bar"
                style={{ height: Math.abs(point.value) * scale,
                  marginTop: (max - Math.max(point.value, 0)) * scale,
                  marginBottom: (Math.min(point.value, 0) - min) * scale }}
              />
              <span className="chat-result-bar-label">{point.label}</span>
            </div>
          ))}
        </div>
      </section>
    );
  }

  const width = Math.max(320, points.length * 72);
  const height = 140;
  const padX = 28;
  const padTop = 18;
  const padBottom = 28;
  const min = Math.min(...points.map(point => point.value));
  const max = Math.max(...points.map(point => point.value));
  const span = max - min || 1;
  const xy = points.map((point, index) => ({
    ...point,
    x: padX + (points.length === 1 ? (width - padX * 2) / 2 : (index / (points.length - 1)) * (width - padX * 2)),
    y: padTop + (1 - (point.value - min) / span) * (height - padTop - padBottom),
  }));
  return (
    <section className="chat-result-chart" aria-label={heading}>
      <h3 className="chat-result-chart-title">{heading}</h3>
      <svg className="chat-result-line" style={{ minWidth: width }} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${heading}. ${summary}`}>
        <title>{heading}</title>
        <desc>{summary}</desc>
        {xy.length > 1 && <polyline className="chat-result-line-path" fill="none" points={xy.map(point => `${point.x},${point.y}`).join(' ')} />}
        {xy.map((point, index) => (
          <g key={index}>
            <circle className="chat-result-line-point" cx={point.x} cy={point.y} r="3" />
            <text className="chat-result-line-value" x={point.x} y={Math.max(10, point.y - 6)} textAnchor="middle">{formatValue(point.value)}</text>
            <text className="chat-result-line-label" x={point.x} y={height - 8} textAnchor="middle">{point.label.length > 11 ? point.label.slice(0, 10) + '…' : point.label}</text>
          </g>
        ))}
      </svg>
    </section>
  );
}

export default function ChatResult({ rows, truncated, chartType, sql, query }) {
  const allRows = Array.isArray(rows) ? rows : [];
  const shown = allRows.slice(0, MAX_ROWS).map(row => (isRecord(row) ? row : { value: row }));
  const columns = columnsOf(shown);
  const capped = allRows.length > MAX_ROWS;
  const chart = CHART_TYPES.has(chartType) && shown.length && columns.length ? chartType : null;

  return (
    <aside className="chat-result-panel" aria-label="Chat result">
      {(truncated || capped) && (
        <p className="chat-result-note" role="status">
          {capped ? `Showing first ${MAX_ROWS} of ${allRows.length} rows.` : 'Results truncated.'}
          {capped && truncated ? ' Results truncated.' : ''}
        </p>
      )}
      {!shown.length ? (
        <p className="chat-result-empty" role="status">No rows returned.</p>
      ) : (
        <>
          {chart && <ChartPreview chartType={chart} rows={shown} columns={columns} />}
          <div className="chat-result-table-wrap">
            <table className="chat-result-table" aria-rowcount={shown.length + 1}>
              <caption className="chat-result-caption">Query results: {shown.length} {shown.length === 1 ? 'row' : 'rows'}</caption>
              <thead>
                <tr>
                  {columns.map(column => <th key={column} scope="col">{column}</th>)}
                </tr>
              </thead>
              <tbody>
                {shown.map((row, index) => (
                  <tr key={index}>
                    {columns.map(column => (
                      <td key={column} className={isNumber(row[column]) ? 'chat-result-num' : undefined}>{formatValue(row[column])}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {sql && can(SQL_PERMISSION) && <ChatActions key={JSON.stringify([sql, query, chartType])}
        sql={sql} query={query} chartType={chartType} />}
    </aside>
  );
}
