import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import { acceptDashboard, type DashboardDocument } from '../src/dashboardFormat.js';
import { applyLayout, LAYOUT_SQL, repack, shownLayout, withoutTiles } from '../src/dashboardLayout.js';
import { REPORT_SQL } from '../src/routes/reports.js';
import { TestApp } from './helpers/app.js';

const uid = '78715d81-0997-4090-a405-4b26ebfb1782';
const chart = { id: 'tile-41', type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 } };
const group = { id: 'group', type: 'grid', position: { x: 0, y: 0, w: 12, h: 5 }, widgets: [chart] };
const filter = {
  id: 'country',
  type: 'filter',
  member: 'sales.country',
  operator: 'equals',
  values: [],
  position: { x: 0, y: 5, w: 6, h: 1 },
  exclude: ['tile-41'],
};
const text = { id: 'note', type: 'text', markdown: '**Hello**', position: { x: 6, y: 5, w: 6, h: 2 } };
const edited = { crossFilter: true, widgets: [group, filter, text] };
const document = acceptDashboard({
  formatVersion: 1,
  title: 'Sample',
  description: '',
  settings: { crossFilter: false, dateRange: null, timeZone: null },
  widgets: [{ ...chart, report: uid }],
});

it('round trips nested chart references without disclosing a UUID and repairs groups and excludes on deletion', () => {
  const saved = applyLayout(document, edited);
  expect(shownLayout(saved)).toEqual(edited);
  expect(applyLayout(saved, shownLayout(saved))).toEqual(saved);
  expect(acceptDashboard(withoutTiles(saved, [41])).widgets).toMatchObject([
    { widgets: [], position: { h: 3 } },
    { exclude: [] },
    text,
  ]);
  expect(saved.widgets[0]).toMatchObject({ widgets: [{ report: uid }] });
});

it('round trips a chart nested in a tab without exposing its report', () => {
  const tabs = {
    id: 'pages',
    type: 'tabs',
    position: group.position,
    tabs: [
      { id: 'first', title: 'Overview', widgets: [chart] },
      { id: 'second', title: 'Details', widgets: [] },
    ],
  };
  const layout = { crossFilter: true, widgets: [tabs] };
  const saved = applyLayout(document, layout);
  expect(shownLayout(saved)).toEqual(layout);
  expect(acceptDashboard(withoutTiles(saved, [41])).widgets[0]).toMatchObject({ position: { h: 3 } });
});

it('keeps repeated reports separate through width and order changes', () => {
  const two = acceptDashboard({
    ...document,
    widgets: [...document.widgets, { ...chart, id: 'tile-42', report: uid, position: { x: 6, y: 0, w: 6, h: 4 } }],
  });
  const changed = repack(two, [
    { id: 42, width: 2 },
    { id: 41, width: 1 },
  ]);
  expect(changed.widgets).toMatchObject([
    { id: 'tile-42', position: { w: 12, y: 0 } },
    { id: 'tile-41', position: { w: 6, y: 4 } },
  ]);
  expect(withoutTiles(changed, [41, 42]).widgets).toEqual([]);
});

describe('dashboard layout through the authenticated API', () => {
  const app = new TestApp();
  const path = '/api/dashboards/41';
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => {
    app.reset();
    const row = Object.assign(app.world.dashboards[0]!, { document });
    app.world.grants = app.world.grants.filter((g) => g.report_id === null);
    app.answer = (sql, values) => {
      if (sql === LAYOUT_SQL.project) return { rowCount: 1 };
      if (sql === LAYOUT_SQL.save) {
        row.document = values?.[1] as DashboardDocument;
        return { rows: [row] };
      }
      if (sql === REPORT_SQL.lockDashboards) return { rows: [row] };
      if (sql === REPORT_SQL.deleteItems) return { rows: [{ id: 41, dashboard_id: 41 }] };
      return app.world.answer(sql, values) ?? { rows: [] };
    };
  });
  it('allows an editor to move a private tile with no report data in GET, list or PUT', async () => {
    const s = await app.session('explorer');
    const save = await app.send(s, 'PUT', path, { layout: edited });
    expect(save.status).toBe(200);
    expect(app.values(LAYOUT_SQL.project)).toEqual([41, [41], [1]]);
    expect(app.records().map((r) => r[0])).toEqual(['dashboard.update']);
    const detail = await app.send(s, 'GET', path);
    expect(detail.body).toMatchObject({ layout: edited, items: [{ id: 41, report: null }] });
    for (const answer of [detail, save, await app.send(s, 'GET', '/api/dashboards')]) {
      expect(JSON.stringify(answer.body)).not.toContain(uid);
      expect(JSON.stringify(answer.body)).not.toContain('"document"');
    }
  });
  it('keeps the interval across layout edits, allows turning it off and rejects unsupported values', async () => {
    const s = await app.session('explorer');
    const change = (refresh?: number | null) =>
      app.send(s, 'PUT', path, { layout: { ...edited, ...(refresh === undefined ? {} : { refresh }) } });
    expect((await change(60)).status).toBe(200);
    expect((await change()).status).toBe(200);
    expect((await change(1)).status).toBe(400);
    expect((await app.send(s, 'GET', path)).body).toMatchObject({ layout: { refresh: 60 } });
    expect((await change(null)).status).toBe(200);
    expect((await app.send(s, 'GET', path)).body).toMatchObject({ layout: { refresh: null } });
  });
  it.each([
    [400, [{ ...chart, report: uid }]],
    [409, []],
    [409, [{ ...chart, id: 'tile-42' }]],
    [400, [chart, { ...text, position: chart.position }]],
    [400, [chart, { ...text, id: 'tile-500' }]],
  ] as const)('rejects malformed, stale or forged tile layouts (%#)', async (status, widgets) => {
    const a = await app.send(await app.session('explorer'), 'PUT', path, { layout: { crossFilter: false, widgets } });
    expect(a.status).toBe(status);
    expect(app.texts()).not.toContain(LAYOUT_SQL.save);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
    expect(app.records()).toEqual([]);
  });
  it('requires dashboard edit permission before processing widget references', async () => {
    app.world.grants = app.world.grants.filter((g) => g.dashboard_id === null);
    app.world.grant('dashboard', 41, 'everyone', 'view');
    const a = await app.send(await app.session('explorer'), 'PUT', path, { layout: { ...edited, refresh: 300 } });
    expect(a.status).toBe(403);
    expect(app.texts()).not.toContain(LAYOUT_SQL.project);
  });
  it.each([path + '/items/41', '/api/reports/41'])(
    'removes chart references atomically when deleting %s',
    async (url) => {
      app.world.grant('report', 41, 'everyone', 'full');
      const a = await app.send(await app.session('explorer'), 'DELETE', url);
      expect(a.status).toBe(204);
      expect(app.values(LAYOUT_SQL.save)).toEqual([41, { ...document, widgets: [] }]);
      expect(app.texts().at(-1)).toBe('COMMIT');
    },
  );
});

it('restricts new time zones but preserves an existing one when the list shrinks', () => {
  const custom = { ...edited, timeZone: 'Asia/Dhaka' };
  expect(() => applyLayout(document, custom)).toThrow();
  expect(() => applyLayout(document, { ...edited, timeZone: 'UTC+02' })).toThrow();
  const regional = applyLayout(document, custom, ['UTC', 'Asia/Dhaka']);
  expect(shownLayout(regional)).toEqual(custom);
  expect(applyLayout(regional, edited)).toEqual(regional);
  expect(applyLayout(regional, custom)).toEqual(regional);
  const cleared = applyLayout(regional, { ...edited, timeZone: null });
  expect(cleared.settings.timeZone).toBeNull();
  expect(() => applyLayout(cleared, custom)).toThrow();
  expect(shownLayout(applyLayout(cleared, { ...edited, timeZone: 'UTC' })).timeZone).toBe('UTC');
});
