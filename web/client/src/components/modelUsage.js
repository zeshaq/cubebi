const list = value => Array.isArray(value) ? value : [];

// Inspect query structure only. A filter value can itself look like a
// member, and a SQL column need not correspond to a published member.
export function reportMembers(report) {
  const result = new Set();
  const q = report?.query;
  if (!q || report.query_kind === 'sql') return result;
  const add = value => { if (typeof value === 'string' && value) result.add(value); };
  for (const fields of [q.measures, q.dimensions, q.segments]) list(fields).forEach(add);
  for (const item of list(q.timeDimensions)) add(item?.dimension);
  // A sort may refer to a time bucket (sales.ordered_at.month).
  const sortKey = name => {
    if (typeof name !== 'string') return;
    const [view, member, grain] = name.split('.');
    add(grain ? `${view}.${member}` : name);
  };
  if (Array.isArray(q.order)) {
    for (const pair of q.order) if (Array.isArray(pair)) sortKey(pair[0]);
  } else if (q.order && typeof q.order === 'object') Object.keys(q.order).forEach(sortKey);
  const pending = [...list(q.filters)];
  while (pending.length) {
    const f = pending.pop();
    add(f?.member ?? f?.dimension);
    for (const group of [f?.and, f?.or]) for (const child of list(group)) pending.push(child);
  }
  return result;
}

// Index published dashboards once per member, even when several reports
// on the same dashboard use that member. Keep only links in the result.
export function usageIndex(rows) {
  const uses = new Map();
  for (const report of rows) {
    for (const member of reportMembers(report)) {
      const entry = uses.get(member) ?? { reports: [], dashboards: new Map() };
      entry.reports.push({ id: report.id, name: report.name });
      for (const board of report.dashboards || []) entry.dashboards.set(board.id, board);
      uses.set(member, entry);
    }
  }
  return new Map([...uses].map(([name, { reports, dashboards }]) => [name, { reports, dashboards: [...dashboards.values()] }]));
}
