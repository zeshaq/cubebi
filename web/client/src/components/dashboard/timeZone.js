export function withDashboardZone(query, zone) {
  if (!query || !zone) return query;
  return { ...query, timezone: zone };
}

export function zoneOptions(allowed, current) {
  const options = [];
  const seen = new Set();
  for (const zone of Array.isArray(allowed) ? allowed : []) {
    if (typeof zone !== 'string' || !zone || seen.has(zone)) continue;
    seen.add(zone);
    options.push(zone);
  }
  if (typeof current === 'string' && current && !seen.has(current)) options.push(current);
  return options;
}
