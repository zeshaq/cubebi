// The dashboard's changes as data (plan 2.0 package 3, task 2.0.3). Plain JavaScript with no imports, so that Node's test
// runner loads it as it is (tests/web/dashboard-changes.test.mjs).
//
// A change is what the person asked for, never a request body kept from before:
//   { kind: 'meta', field: 'name' | 'description' | 'date_range', value }
//   { kind: 'width', itemId, width }      the width asked for (1 half, 2 full)
//   { kind: 'move', itemId, dir }         -1 one place earlier, +1 one place later
//   { kind: 'remove', itemId }
//   { kind: 'add', chartId, width }
// requestFor builds the one request a change makes from the dashboard as it is at that moment, so a change sent after
// another (the save queue) or again ("Try again" after a failure, once the dashboard has been read again) applies that one
// field or that one move to the current dashboard. It never resends an old body, which would undo a newer name,
// description, date range or order. A change that would change nothing builds no request (null), and nothing is sent.

export const META_FIELDS = ['name', 'description', 'date_range'];
const KINDS = ['meta', 'width', 'move', 'remove', 'add'];

/** The value of a dashboard field as it would be saved: the name trimmed, the date range null when empty. */
export function metaValue(field, value) {
  if (field === 'name') return String(value ?? '').trim();
  if (field === 'description') return String(value ?? '');
  if (field === 'date_range') return value ? String(value) : null;
  throw new TypeError(`Unknown dashboard field: ${field}`);
}

/** The field's value in the dashboard, read the way metaValue writes it (a missing date range is null). */
function stored(dashboard, field) {
  if (field === 'date_range') return dashboard.date_range || null;
  return dashboard[field] ?? '';
}

/**
 * Whether leaving a field with this value changes nothing: the value as typed equals the stored one, or the value as it
 * would be saved does. A name left empty changes nothing either: a dashboard always has a name, so it is not sent.
 */
export function metaUnchanged(dashboard, field, value) {
  const now = stored(dashboard, field);
  if (field !== 'date_range' && String(value ?? '') === now) return true;
  const next = metaValue(field, value);
  if (field === 'name' && next === '') return true;
  return next === now;
}

const itemIndex = (dashboard, itemId) => dashboard.items.findIndex((i) => i.id === itemId);

/** The width a new tile of this chart gets: full for a table or a number, half otherwise (as before). */
export function addWidth(chart) {
  return ['kpi', 'table'].includes(chart?.viz?.type) ? 2 : 1;
}

/**
 * The request { method, path, body } that applies one change to the dashboard as it is now, or null when it would
 * change nothing: the field already holds that value, the tile already has that width, the tile is already at that
 * end, or the tile is gone. An unknown kind or field throws (fails closed: nothing unknown is ever sent).
 */
export function requestFor(dashboard, change) {
  if (!dashboard || !Array.isArray(dashboard.items)) throw new TypeError('requestFor needs a dashboard with its items');
  if (!change || !KINDS.includes(change.kind)) throw new TypeError(`Unknown change: ${change?.kind}`);
  const base = `/api/dashboards/${dashboard.id}`;
  if (change.kind === 'meta') {
    if (!META_FIELDS.includes(change.field)) throw new TypeError(`Unknown dashboard field: ${change.field}`);
    if (metaUnchanged(dashboard, change.field, change.value)) return null;
    // The route stores name, description and date range together, so the other two are sent as they are now.
    const body = {
      name: dashboard.name,
      description: stored(dashboard, 'description'),
      date_range: stored(dashboard, 'date_range'),
      [change.field]: metaValue(change.field, change.value),
    };
    return { method: 'PUT', path: base, body };
  }
  if (change.kind === 'add') {
    return { method: 'POST', path: `${base}/items`, body: { chart_id: change.chartId, width: change.width === 2 ? 2 : 1 } };
  }
  const at = itemIndex(dashboard, change.itemId);
  if (at < 0) return null;
  const item = dashboard.items[at];
  if (change.kind === 'width') {
    const width = change.width === 2 ? 2 : 1;
    if (item.width === width) return null;
    return { method: 'PUT', path: `${base}/items/${item.id}`, body: { width } };
  }
  if (change.kind === 'remove') return { method: 'DELETE', path: `${base}/items/${item.id}` };
  // move
  if (change.dir !== -1 && change.dir !== 1) throw new TypeError(`A move is -1 or 1, not ${change.dir}`);
  const to = at + change.dir;
  if (to < 0 || to >= dashboard.items.length) return null;
  const ids = dashboard.items.map((i) => i.id);
  [ids[at], ids[to]] = [ids[to], ids[at]];
  return { method: 'PUT', path: `${base}/order`, body: { itemIds: ids } };
}

/** How many tiles of the dashboard show this chart. */
export function tilesOfChart(dashboard, chartId) {
  return (dashboard?.items || []).filter((i) => i.chart?.id === chartId).length;
}

/**
 * Whether a failed add was stored all the same (its answer was lost): the dashboard, read again, holds more tiles of
 * that chart than before the add was sent.
 */
export function addLanded(before, after, chartId) {
  return tilesOfChart(after, chartId) > tilesOfChart(before, chartId);
}

/**
 * Where focus goes after a tile is removed: the next tile's id, else the previous one's, else null (the caller then
 * focuses "Add saved chart…"). `ids` is the order before the removal.
 */
export function focusAfterRemove(ids, removedId) {
  const at = ids.indexOf(removedId);
  if (at < 0) return ids.length ? ids[0] : null;
  if (at + 1 < ids.length) return ids[at + 1];
  if (at > 0) return ids[at - 1];
  return null;
}

/**
 * Whether a view's date range differs from the saved one (pattern 7: a changed view is marked). undefined means the
 * view follows the saved range; an empty choice and a missing saved range are the same ("As saved per chart").
 */
export function viewChanged(viewRange, savedRange) {
  if (viewRange === undefined) return false;
  return (viewRange || null) !== (savedRange || null);
}

/**
 * The empty state's sentence for a tile whose answer has no rows: the date range is named only when the query sent
 * carried one (a chart with no time dimension ignores the dashboard's range, and an access policy can also leave no rows).
 */
export function emptyMessage(query, strings) {
  const ranged = (query?.timeDimensions || []).some((t) => t && t.dateRange !== undefined && t.dateRange !== null && t.dateRange !== '');
  return ranged ? strings.emptyRange : strings.empty;
}

/**
 * Whether a change that just succeeded is "the same thing" as one that failed earlier, so that the earlier error clears
 * (plan 2.0 package 3, step 2): the same field of the dashboard; the same chart added; the same tile's width or removal;
 * the same tile moved the same way. A move the other way, or another tile's change, leaves the error and its "Try again".
 */
export function sameThing(failed, done) {
  if (!failed || !done || failed.kind !== done.kind) return false;
  if (failed.kind === 'meta') return failed.field === done.field;
  if (failed.kind === 'add') return failed.chartId === done.chartId;
  if (failed.kind === 'move') return failed.itemId === done.itemId && failed.dir === done.dir;
  return failed.itemId === done.itemId;
}
