import { chatDashboard } from './chatDashboard.js';
import { walk } from './dashboard/layoutChanges.js';
import { hasReport } from './sharing/contentAccess.js';

const positive = value => Number.isSafeInteger(value) && value > 0;

export function dashboardSummary(doc, view) {
  if (!view || !doc.items.length || doc.items.length > 40) return null;
  const sources = [];
  const expected = new Set();
  for (const item of doc.items) {
    if (!hasReport(item)) return null;
    const { id, version, query, query_kind } = item.report;
    if (![item.id, id, version].every(positive) || !query || typeof query !== 'object' ||
        Array.isArray(query) || 'sql' in query || query_kind === 'sql') return null;
    if (['measures', 'dimensions', 'timeDimensions'].some(key =>
      query[key] != null && !Array.isArray(query[key]))) return null;
    if (query.timeDimensions?.some(entry => !entry)) return null;
    sources.push({ itemId: item.id, reportId: id, version });
    expected.add('tile-' + item.id);
  }
  if (expected.size !== sources.length) return null;
  // Check identity before chatDashboard drops IDs and caps the tile count.
  if (doc.layout) {
    for (const { widget } of walk(doc.layout.widgets)) {
      if (widget.type === 'chart' && !expected.delete(widget.id)) return null;
    }
    if (expected.size) return null;
  }
  const dashboard = chatDashboard(doc, view, { includeComparisonDates: false });
  if (dashboard.tiles.length !== sources.length || !dashboard.fields?.every(list => list.length)) return null;
  return { dashboard, sources: sources.sort((a, b) => a.itemId - b.itemId) };
}

export function summaryForm(data) {
  const { summaryId, aiProvider } = data.delivery ?? {};
  return { summaryId, savedProvider: aiProvider, checked: summaryId != null, approvedProvider: aiProvider };
}

// Keep the original consent revision through polling and Refresh, even if the
// timing fields are pristine. Only a successful write or reopening resets it.
export function summaryState(data, draft, projection) {
  const saved = summaryForm(data);
  const stale = saved.summaryId !== draft.summaryId ||
    (saved.checked && saved.savedProvider !== draft.savedProvider);
  const available = !!(data.aiEnabled && data.aiProvider && positive(data.rowLimit) && projection);
  const providerChanged = draft.checked && available && draft.approvedProvider !== data.aiProvider;
  const valid = !stale && (!draft.checked || (available && !providerChanged));
  const changed = saved.checked !== draft.checked || (saved.checked && saved.savedProvider !== data.aiProvider);
  const revision = saved.checked ? { summaryId: saved.summaryId } : {};
  return {
    stale, available, providerChanged, changed,
    provider: valid && draft.checked ? data.aiProvider : undefined,
    put: !valid ? null : draft.checked ? { ...revision, summary: projection }
      : saved.checked ? { ...revision, summary: null } : {},
    now: valid && !changed ? revision : null,
  };
}
