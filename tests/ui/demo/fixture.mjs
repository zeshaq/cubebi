// Use the actual seed definitions and order. Only the answers are synthetic,
// so a new date, different country or refreshed warehouse cannot move a pixel.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const seed = readFileSync('/seed-demo.sh', 'utf8');
const reports = new Map();
for (const [, name, query, viz, key] of seed.matchAll(/VALUES \('([^']+)', '',\s+\$j\$(.+?)\$j\$::jsonb,\s+\$j\$(.+?)\$j\$::jsonb, ts, ts\) RETURNING id INTO (\w+);/g)) {
  reports.set(key, { id: reports.size + 1, updated_at: '2025-12-31T12:00:00Z', name, query: JSON.parse(query), viz: JSON.parse(viz), query_kind: 'json', access: 'view' });
}
const items = [...seed.matchAll(/VALUES \(d, (\w+), (\d), (\d)\);/g)].map(([, key, width, pos]) =>
  ({ id: Number(pos) + 1, report: reports.get(key), width: Number(width) }));
assert.equal(items.length, 7);
assert.ok(items.every(({ report }) => report));
assert.match(seed, /jsonb_set\(document, '\{settings,crossFilter\}', 'true'\)/);
// Match append_dashboard_tile in 0010_dashboard_documents.sql.
let x = 0;
let y = 0;
const widgets = items.map(({ id, width }) => {
  const w = width * 6;
  if (x + w > 12) {
    x = 0;
    y += 4;
  }
  const widget = { type: 'chart', id: 'tile-' + id, position: { x, y, w, h: 4 } };
  x += w;
  return widget;
});
export const dashboard = {
  id: 1, name: 'Sales overview', access: 'view', description: 'Demo dashboard on the seeded retail data.',
  layout: { widgets, crossFilter: true }, items, item_count: items.length,
};

const values = {
  channel: ['Web', 'Store', 'Partner'], category: ['Accessories', 'Computers', 'Audio'],
  product: ['Travel case', 'Laptop', 'Headphones'], segment: ['Home', 'Office', 'Education'],
  country: ['France', 'Germany', 'Spain'], order_id: ['ORD-1001', 'ORD-1002'],
};
// Match products.category's model link. Cube resolves the URL for one category.
const link = 'sales.category___link_detail_url';
const names = name => name.endsWith('.order_id') ? 'Order number' : name.split('.')[1].replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
const field = (name, type) => ({ name, type, shortTitle: names(name), title: names(name), isVisible: true, public: true });
export const cubes = ['sales', 'orders_overview'].map(name => ({
  name, title: name, segments: [],
  dimensions: [...Object.keys(values).map(k => field(name + '.' + k, 'string')),
    field(name + (name === 'sales' ? '.ordered_at' : '.created_at'), 'time')],
  measures: ['count', 'revenue', 'units', 'gross_margin', 'return_rate'].map(k => ({
    ...field(name + '.' + k, 'number'), aggType: 'sum', drillMembersGrouped: { dimensions: [name + '.order_id'] },
  })),
}));

const sales = cubes.find(c => c.name === 'sales');
sales.dimensions.find(d => d.name === 'sales.category').links = [{ name: 'detail', dashboard: 'category-detail' }];
sales.dimensions.push({ ...field(link, 'string'), synthetic: true });

export function result(q, categories = values.category) {
  if (q.dimensions?.[0] === link) {
    const category = q.filters.find(f => f.member === 'sales.category').values[0];
    return { queryType: 'regularQuery', results: [{ query: q, annotation: { dimensions: { [link]: field(link, 'string') } },
      data: [{ [link]: '/dashboard/category-detail?sales.category=' + encodeURIComponent(category) }] }], pivotQuery: q };
  }
  const valuesFor = d => d === 'sales.category' ? categories :
    /\.(ordered_at|created_at)$/.test(d) ? ['2025-01-01T00:00:00.000'] : values[d.split('.')[1]];
  const dimensions = q.dimensions || [];
  const measures = q.measures || [];
  const periods = (q.timeDimensions || []).map(t => ({
    ...t, dateRange: ['2025-01-01T00:00:00.000', '2025-12-31T23:59:59.999'],
  }));
  const query = { ...q, timeDimensions: periods, timezone: 'UTC' };
  const annotation = { measures: {}, dimensions: {}, timeDimensions: {}, segments: {} };
  for (const key of measures) annotation.measures[key] = field(key, 'number');
  for (const key of dimensions) annotation.dimensions[key] = field(key, 'string');
  const time = periods.find(t => t.granularity);
  const key = time && time.dimension + '.' + time.granularity;
  if (time) annotation.timeDimensions[key] = field(time.dimension, 'time');
  const data = [];
  const count = time ? time.granularity === 'quarter' ? 4 : 12 : 1;
  for (let month = 0; month < count; month++) {
    for (let i = 0; i < (dimensions.length ? valuesFor(dimensions[0]).length : 1); i++) {
      const row = {};
      for (const d of dimensions) row[d] = valuesFor(d)[i % valuesFor(d).length];
      if (time) row[key] = row[time.dimension] = '2025-' + String(1 + month * (12 / count)).padStart(2, '0') + '-01T00:00:00.000';
      for (const m of measures) row[m] = String(120 + 17 * month + 26 * i + (month + 4 * i) % 5 * 13);
      if (!q.filters?.some(f => f.operator === 'equals' && f.member in row && !f.values.includes(row[f.member]))) data.push(row);
    }
  }
  return { queryType: 'regularQuery', results: [{ query, annotation, data, lastRefreshTime: '2025-12-31T12:00:00Z' }], pivotQuery: { ...query, queryType: 'regularQuery' } };
}

// A second dashboard leaves the seeded overview and its visual baseline untouched.
export const regional = {
  id: 2, name: 'Regional overview', access: 'view', item_count: 2,
  items: [{ id: 8, width: 2, report: reports.get('k') }, { id: 9, width: 2, report: reports.get('t') }],
  layout: { crossFilter: true, widgets: [
    { id: 'country', type: 'filter', label: 'Country', member: 'sales.country', operator: 'equals', values: [],
      defaultFrom: 'country', position: { x: 0, y: 0, w: 6, h: 4 } },
    { id: 'grain', type: 'time-grain', label: 'Group by', grains: ['week', 'month', 'quarter'], default: 'month',
      exclude: ['tile-9'], position: { x: 6, y: 0, w: 6, h: 4 } },
    { id: 'tile-8', type: 'chart', position: { x: 0, y: 4, w: 12, h: 4 } },
    { id: 'tile-9', type: 'chart', position: { x: 0, y: 8, w: 12, h: 4 } },
  ] },
};

// The visible tab is also the scope of a dashboard or tile download.
function tab(id, title, item) {
  return { id, title, widgets: [{ id: 'tile-' + item, type: 'chart', position: { x: 0, y: 0, w: 12, h: 5 } }] };
}
// A compact tile on paper must still identify all eight bars without hover.
export const printCategories = [...values.category, 'Home', 'Toys', 'Garden', 'Books', 'Apparel'];
export const tabbed = {
  id: 3, name: 'Tabbed sales', access: 'view', published_version: 1,
  items: [items[1], items[2]], item_count: 2,
  layout: { widgets: [{
    id: 'breakdown', type: 'tabs', position: { x: 0, y: 0, w: 12, h: 6 },
    tabs: [tab('channel', 'Channel', 2), tab('category', 'Category', 3)],
  }] },
};
