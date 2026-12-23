import { pivotRows, encodeValues } from './pivot.js';
import { tableOptions } from './options.js';

// Quantity and date representations can differ between a rollup and the warehouse.
// Preserve precision when matching large database integers.
export function canonical(value, type) {
  if (value == null) return null;
  const text = String(value);
  if (type === 'boolean') {
    if (['true', 't', '1'].includes(text)) return 'true';
    if (['false', 'f', '0'].includes(text)) return 'false';
  }
  if (type === 'number' && /^-?\d+(\.\d+)?$/.test(text)) {
    const number = text.replace(/^(-?)0+(?=\d)/, '$1').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    return number === '-0' ? '0' : number;
  }
  if (type === 'time') return text.replace(/^(\d{4}-\d\d-\d\d)T00:00:00(?:\.000)?$/, '$1');
  return text;
}

export function keyOf(fields, row) {
  return encodeValues(fields.map(({ key, type }) => row[key] === undefined ? undefined : canonical(row[key], type)));
}

function clusters(rows, fields) {
  if (!fields.length) return rows;
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf([fields[0]], row.source);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return Array.from(groups.values()).flatMap(group => clusters(group, fields.slice(1)));
}

// Reuse the raw answer so Cube's display pivot cannot replace nulls or inject calendar periods.
// SQL columns use their unique ordinal index as the data key.
export function tableModel(resultSet, query, saved) {
  const sql = typeof query.sql === 'string';
  const options = tableOptions(sql ? null : saved);
  const ann = resultSet.annotation();
  const raw = resultSet.rawData();
  const grouped = (query.timeDimensions || []).filter(t => t.granularity);
  const measurements = new Set(query.measures || []);
  const order = new Map(options.columns.map(({ member, width }, index) => [member, { index, width }]));
  const fields = sql ? resultSet.tableColumns().map(c => ({ ...c, key: c.dataIndex, member: c.key,
    grain: c.type === 'time' ? c.key.endsWith('.minute') ? 'minute' : 'day' : undefined,
    meta: ann.measures?.[c.key] ?? { format: c.format } })) : [
    ...grouped.map(t => ({ key: t.dimension + '.' + t.granularity, member: t.dimension, grain: t.granularity })),
    ...[...(query.dimensions || []), ...measurements].map(key => ({ key, member: key })),
  ].map(field => {
    const { key, member, grain } = field;
    const measure = measurements.has(key);
    const meta = (measure ? ann.measures?.[key]
      : ann.timeDimensions?.[key] ?? ann.dimensions?.[key] ?? ann.dimensions?.[member]) ?? {};
    return { ...field, measure, meta, type: grain ? 'time' : meta.type || (measure ? 'number' : 'string'),
      title: meta.shortTitle || meta.title || key, ...order.get(member) };
  }).sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity));

  const measures = fields.filter(f => f.measure);
  const dimensions = fields.filter(f => !f.measure);
  let pivot = options.pivot.map(m => dimensions.find(f => f.member === m)).filter(Boolean);
  let groupedRows;
  if (pivot.length) {
    groupedRows = measures.length
      ? pivotRows(raw, dimensions.filter(d => !pivot.includes(d)).map(d => d.key), pivot.map(d => d.key), measures.length)
      : { error: 'A pivot needs a measure.' };
    if (groupedRows.error) pivot = [];
  }
  const rowFields = dimensions.filter(d => !pivot.includes(d));
  const columnTotal = pivot.length > 0 && options.totals.column;
  const headingValues = pivot.length ? groupedRows.headings : [];
  const headings = headingValues.map(values => ({
    values, key: encodeValues(values), match: Object.fromEntries(pivot.map((field, index) => [field.key, values[index]])),
  }));
  if (columnTotal) headings.push({ total: true });

  const columns = pivot.length
    ? [...rowFields, ...headings.flatMap(heading => measures.map(m => ({ ...m, heading })))]
    : fields;
  const lines = pivot.length
    ? groupedRows.groups.map(({ cells }) => ({ source: cells.values().next().value, cells }))
    : raw.map(source => ({ source }));
  const depth = Math.max(0, Math.min(options.totals.subtotals, rowFields.length - 1));
  const rows = clusters(lines, rowFields.slice(0, depth));
  const totalRow = options.totals.row && rowFields.length > 0;
  const totals = [];
  // Each requested grain has one query, including the corner where totals meet.
  for (let level = 0; level <= depth; level++) {
    if (!level && !totalRow) continue;
    const keys = rowFields.slice(0, level);
    totals.push({ level, fields: [...keys, ...pivot] });
    if (columnTotal) totals.push({ level, fields: keys, column: true });
  }
  if (columnTotal) totals.push({ level: rowFields.length, fields: rowFields, column: true });

  return { options, raw, columns, rows, rowFields, measures, pivot, depth, totalRow, totals,
    freeze: options.freeze ?? (pivot.length ? rowFields.length : 0),
    error: groupedRows?.error };
}

export function pageRows({ rows, rowFields, depth }, start, count) {
  return rows.slice(start, start + count).flatMap((row, offset) => {
    const next = rows[start + offset + 1];
    const lines = [row];
    for (let level = depth; level; level--) {
      const fields = rowFields.slice(0, level);
      if (!next || keyOf(fields, row.source) !== keyOf(fields, next.source)) {
        lines.push({ source: row.source, level });
      }
    }
    return lines;
  });
}
