// A report's query with picks applied (plan 2.4). Plain JavaScript with only its neighbour as an import, so that Node's
// test runner loads it as it is (tests/web/report-filter.test.mjs).
//
// `filteredReport(query, picks)`: the picks' filters, as interaction/filters.js makes them, are appended to the query's
// own filters. The query is never changed, and is returned as it is when there are no picks, when the picks make no
// filter, or for an SQL report (`{ sql }`), which takes no Cube filters.

import { filtersOfPicks } from './filters.js';

/** The query with the picks' filters appended, or the query itself when there is nothing to append. */
export function filteredReport(query, picks) {
  if (!query || typeof query !== 'object' || typeof query.sql === 'string') return query;
  const { filters } = filtersOfPicks(picks);
  if (filters.length === 0) return query;
  return { ...query, filters: [...(Array.isArray(query.filters) ? query.filters : []), ...filters] };
}
