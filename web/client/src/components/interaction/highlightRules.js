// A selected share only makes sense for an additive, untruncated result.
export function canHighlight(type, query, aggregates) {
  if (!['bar', 'hbar', 'stacked', 'pie'].includes(type) || !query?.measures?.length ||
      query.offset || query.timeDimensions?.some(t => t.compareDateRange)) return false;
  const measureFilter = filter => aggregates.has(filter.member || filter.dimension) ||
    (filter.and || filter.or || []).some(measureFilter);
  return query.measures.every(m => ['sum', 'count'].includes(aggregates.get(m))) &&
    !(query.filters || []).some(measureFilter);
}

export function completeAnswer(query, result) {
  if (!result) return false;
  const rows = result.rawData();
  const limit = result.query()?.limit || query.limit || 10000;
  return rows.length < limit && rows.every(row => query.measures.every(m =>
    row[m] != null && row[m] !== '' && Number.isFinite(Number(row[m])) && Number(row[m]) >= 0));
}
