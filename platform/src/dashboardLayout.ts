// dashboard_items owns the relationship to reports. The editable canvas only
// refers to tile ids, including when a tile's report is private to somebody else.
import { acceptDashboard, allWidgets, type DashboardDocument, type Widget, type Position } from './dashboardFormat.js';
import { HttpError } from './errors.js';

export const LAYOUT_SQL = {
  save: 'UPDATE dashboards SET document=$2, updated_at=now() WHERE id=$1 RETURNING *',
  project: `UPDATE dashboard_items i SET position=p.ord-1, width=p.width
    FROM unnest($2::int[], $3::int[]) WITH ORDINALITY p(id,width,ord)
    WHERE i.dashboard_id=$1 AND i.id=p.id`,
};

export function shownLayout(document: DashboardDocument) {
  const copy = structuredClone(document);
  for (const { widget } of allWidgets(copy)) {
    if (widget.type === 'chart') Reflect.deleteProperty(widget, 'report');
  }
  return {
    widgets: copy.widgets,
    crossFilter: copy.settings.crossFilter,
    ...(copy.settings.timeZone == null ? {} : { timeZone: copy.settings.timeZone }),
    ...(copy.settings.refresh === undefined ? {} : { refresh: copy.settings.refresh }),
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A previously saved zone may have left the refresh list. Keep unrelated edits
// working without permitting a newly selected zone outside the current list.
export function withStoredZone(document: DashboardDocument, allowed: readonly string[] = ['UTC']) {
  const previous = document.settings.timeZone;
  return { timeZones: previous ? [...allowed, previous] : allowed };
}

export function applyLayout(
  document: DashboardDocument,
  layout: unknown,
  timeZones: readonly string[] = ['UTC'],
): DashboardDocument {
  if (
    !record(layout) ||
    Object.keys(layout).some((k) => k !== 'widgets' && k !== 'crossFilter' && k !== 'refresh' && k !== 'timeZone')
  )
    throw new HttpError(400, 'Expected a dashboard layout');
  const tiles = new Map<string, string>();
  for (const { widget } of allWidgets(document)) {
    if (widget.type === 'chart') tiles.set(widget.id, widget.report);
  }
  // Bound traversal before schema validation. An editor must use the existing
  // checked item routes to add or remove reports, never supply a report here.
  const stale = () => new HttpError(409, 'Dashboard tiles have changed. Reload the dashboard.');
  function restore(widgets: unknown, depth = 0): unknown {
    if (!Array.isArray(widgets) || depth > 2) return widgets;
    return widgets.map((w: unknown): unknown => {
      if (!record(w)) return w;
      if (w.type === 'chart') {
        if ('report' in w) throw new HttpError(400, 'Layout cannot specify a report');
        if (typeof w.id !== 'string' || !tiles.has(w.id)) throw stale();
        const report = tiles.get(w.id);
        tiles.delete(w.id);
        return { ...w, report };
      }
      if (typeof w.id === 'string' && /^tile-\d+$/.test(w.id)) throw new HttpError(400, 'Reserved tile id');
      if (w.type === 'grid' || w.type === 'stack') return { ...w, widgets: restore(w.widgets, depth + 1) };
      if (w.type === 'tabs' && Array.isArray(w.tabs))
        return {
          ...w,
          tabs: w.tabs.map((t: unknown) => (record(t) ? { ...t, widgets: restore(t.widgets, depth + 1) } : t)),
        };
      return w;
    });
  }
  const updated = acceptDashboard(
    {
      ...document,
      settings: {
        ...document.settings,
        crossFilter: layout.crossFilter,
        ...(Object.hasOwn(layout, 'timeZone') ? { timeZone: layout.timeZone } : {}),
        ...(Object.hasOwn(layout, 'refresh') ? { refresh: layout.refresh } : {}),
      },
      widgets: restore(layout.widgets),
    },
    withStoredZone(document, timeZones),
  );
  if (tiles.size) throw stale();
  return updated;
}

export function tileProjection(document: DashboardDocument) {
  const ids: number[] = [];
  const widths: number[] = [];
  for (const { widget } of allWidgets(document)) {
    if (widget.type !== 'chart') continue;
    ids.push(Number(widget.id.slice('tile-'.length)));
    widths.push(widget.position?.w === 12 ? 2 : 1);
  }
  return { ids, widths };
}

// Deleting a report can remove several instances, including from groups.
export function withoutTiles(document: DashboardDocument, ids: number[]): DashboardDocument {
  const copy = structuredClone(document);
  const removed = new Set(ids.map((id) => 'tile-' + id));
  function prune(widgets: (Widget & { position?: Position })[]): number {
    let bottom = 0;
    for (let i = widgets.length - 1; i >= 0; i--) {
      const w = widgets[i]!;
      if (removed.has(w.id)) {
        widgets.splice(i, 1);
        continue;
      }
      if ('exclude' in w && w.exclude) w.exclude = w.exclude.filter((id) => !removed.has(id));
      if (w.type === 'stack') prune(w.widgets);
      if (w.type === 'grid' && w.position) w.position.h = 1 + (prune(w.widgets) || 2);
      if (w.type === 'tabs' && w.position)
        w.position.h = 1 + (Math.max(...w.tabs.map((tab) => prune(tab.widgets))) || 2);
      if (w.position) bottom = Math.max(bottom, w.position.y + w.position.h);
    }
    return bottom;
  }
  prune(copy.widgets);
  return copy;
}

// The legacy width and order controls describe a flat, two-column canvas.
// Repack only the charts. Other widgets retain their positions.
export function repack(document: DashboardDocument, items: { id: number; width: number }[]): DashboardDocument {
  const copy = structuredClone(document);
  const charts = new Map(copy.widgets.filter((w) => w.type === 'chart').map((w) => [w.id, w]));
  const others = copy.widgets.filter((w) => w.type !== 'chart');
  if (charts.size !== items.length) throw new HttpError(400, 'Edit grouped tiles on the dashboard canvas');
  let y = others.reduce((bottom, w) => Math.max(bottom, w.position.y + w.position.h), 0);
  let x = 0;
  const ordered = items.map((item) => {
    const widget = charts.get('tile-' + item.id);
    if (!widget) throw new HttpError(409, 'Reload the dashboard');
    const w = item.width * 6;
    if (x + w > 12) {
      x = 0;
      y += 4;
    }
    widget.position = { x, y, w, h: 4 };
    x += w;
    return widget;
  });
  return acceptDashboard({ ...copy, widgets: [...others, ...ordered] }, withStoredZone(document));
}
