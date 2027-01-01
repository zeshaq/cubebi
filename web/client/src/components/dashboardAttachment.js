import { selectedTab } from './dashboard/layoutChanges.js';

export const fileFormat = value => ['pdf', 'png', 'csv'].includes(value);

// Resolve only active tabs, as on paper. Names stay in the dialog. The stored
// list uses the same IDs that the renderer must find on its fresh page.
export function visibleCharts(dashboard, activeTabs) {
  const items = new Map(dashboard.items.map(item => ['tile-' + item.id, item]));
  const charts = [];
  function visit(widgets) {
    for (const widget of widgets) {
      if (widget.type === 'chart') {
        const item = items.get(widget.id);
        if (item?.report) charts.push({ id: item.id, name: widget.title || item.report.name });
      } else {
        const tab = selectedTab(widget, activeTabs?.get(widget.id));
        visit(tab?.widgets || widget.widgets || []);
      }
    }
  }
  if (dashboard.layout) visit(dashboard.layout.widgets);
  else for (const item of dashboard.items) charts.push({ id: item.id, name: item.report?.name });
  return charts.sort((a, b) => a.id - b.id);
}

export function fileForm(data) {
  const { fileId = null, fileFormat = null } = data.delivery ?? {};
  return { fileId, savedFormat: fileFormat, format: fileFormat ?? (fileId == null ? null : '') };
}

export function fileState(data, draft, projection, email, charts = []) {
  const saved = fileForm(data);
  const { fileId, format } = draft;
  // Refresh can change availability, but cannot grant a new approval to this draft.
  const stale = saved.fileId !== fileId || saved.savedFormat !== draft.savedFormat;
  const approved = Number.isSafeInteger(fileId) && fileId > 0;
  const invalid = fileId == null ? saved.format != null : !approved;
  const available = data.filesEnabled === true && data.emailEnabled === true &&
    Array.isArray(projection?.sources) && projection.sources.length > 0;
  const tiles = charts.map(({ id }) => id);
  const csv = format === 'csv';
  const csvAvailable = available && tiles.length > 0;
  const differentTiles = csv && saved.format === 'csv' && JSON.stringify(tiles) !== JSON.stringify(data.delivery?.fileTiles);
  const changed = format !== saved.format || differentTiles;
  const valid = !stale && !invalid && (format == null ||
    (email && available && fileFormat(format) && (!csv || csvAvailable)));
  const revision = approved ? { fileId } : {};
  return {
    stale, invalid, available, changed, charts, csvAvailable, differentTiles,
    put: !valid ? null : format != null ? { ...revision, file: { format, sources: projection.sources, ...(csv && { tiles }) } }
      : approved ? { ...revision, file: null } : {},
    now: valid && !changed && (!approved || data.delivery?.email === true) ? revision : null,
  };
}
