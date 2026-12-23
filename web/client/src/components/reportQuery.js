// A report's query by its kind (plan 1.6 package 1, task 1.6.1, ADR 0039): 'json', a Cube query, or 'sql', Semantic SQL
// stored as { sql }. Plain JavaScript with no imports, so that Node's test runner loads it as it is
// (tests/web/report-query.test.mjs).

/** The permission that running (and saving) an sql report needs, as platform/src/permissions.ts names it. */
export const SQL_PERMISSION = 'cube.semantic-sql';

/** Whether the report's query is Semantic SQL. */
export function isSqlReport(report) {
  return report?.query_kind === 'sql';
}

/** Whether this person may run the report: every role runs a json one, an sql one needs SQL_PERMISSION. */
export function mayRun(report, can) {
  return !isSqlReport(report) || can(SQL_PERMISSION);
}

/**
 * Where a report opens: in Explore for a person who may write, else on its own page. An sql report always opens on its own
 * page: Explore edits json queries only, and a save there would replace its SQL.
 */
export function reportHref(report, writes) {
  return writes && !isSqlReport(report) ? `#/explore/${report.id}` : `#/reports/${report.id}`;
}

/** Whether an sql report's query can be run at all: it holds a text. */
export function sqlReady(query) {
  return typeof query?.sql === 'string' && query.sql.trim() !== '';
}

const NUMBER = /^(u?int|float|double|decimal|numeric)/i;
const TIME = /^(timestamp|date|time)/i;
const MIDNIGHT = /^\d{4}-\d{2}-\d{2}(?:[T ]00:00(?::00(?:\.0+)?)?(?:Z|\+00:00)?)?$/;

function columnType(name) {
  const type = String(name ?? '');
  if (NUMBER.test(type)) return 'number';
  if (TIME.test(type)) return 'time';
  return 'string';
}

/**
 * The answer of the Cube client's cubeSql ({ schema: [{ name, column_type, format? }], data: [[…], …], lastRefreshTime }) with the
 * few methods of the client's ResultSet that the table view and a tile read, so that both show it like any other result.
 * Columns are told apart by their place, since two may have one name. A time column's key ends in the grouping its values
 * are shown with, as the ResultSet's keys do: the day, or the minute when a value holds a time of day. The annotation holds
 * no currency code for Semantic SQL, so amounts use the default currency. It carries
 * each column's format (currency, percent), which Cube names when the column is a measure as the model defines it.
 */
export function sqlResultSet(answer) {
  const schema = Array.isArray(answer?.schema) ? answer.schema : [];
  const data = Array.isArray(answer?.data) ? answer.data : [];
  const columns = schema.map((c, i) => {
    const type = columnType(c.column_type);
    const timed = type === 'time' && data.some((r) => r[i] !== null && r[i] !== undefined && !MIDNIGHT.test(String(r[i])));
    return { key: `${i}.${type === 'time' && timed ? 'minute' : 'day'}`, dataIndex: String(i), title: c.name, shortTitle: c.name, type, format: c.format };
  });
  // A boolean would be drawn as nothing.
  const cell = (v) => (typeof v === 'boolean' ? String(v) : v ?? null);
  const rows = data.map((r) => Object.fromEntries(columns.map((c, i) => [c.dataIndex, cell(r[i])])));
  return {
    loadResponse: { lastRefreshTime: answer?.lastRefreshTime, usedPreAggregations: answer?.usedPreAggregations },
    annotation: () => ({ measures: Object.fromEntries(columns.map((c) => [c.key, { format: c.format }])), dimensions: {} }),
    tableColumns: () => columns,
    tablePivot: () => rows,
    rawData: () => rows,
  };
}
