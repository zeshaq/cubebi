// The dashboard's changes as data (plan 2.0 package 3, task 2.0.3). Plain JavaScript, so that Node's test
// runner loads it as it is (tests/web/dashboard-changes.test.mjs).
//
// A change is what the person asked for, never a request body kept from before:
//   { kind: 'meta', field: 'name' | 'description' | 'date_range', value }
//   { kind: 'width', itemId, width }      the width asked for (1 half, 2 full)
//   { kind: 'move', itemId, dir }         -1 one place earlier, +1 one place later
//   { kind: 'remove', itemId }
//   { kind: 'add', reportId, width }
// requestFor builds the one request a change makes from the dashboard as it is at that moment, so a change sent after
// another (the save queue) or again ("Try again" after a failure, once the dashboard has been read again) applies that one
// field or that one move to the current dashboard. It never resends an old body, which would undo a newer name,
// description, date range or order. A change that would change nothing builds no request (null), and nothing is sent.
//
// Since fix round 1 of the package the page's own rules are here too, so that they are tested in CI: one error per thing
// and where it is shown (errorKey, errorPlace, errorWhat), a retry queued once per error (startRetry) and dropped when its
// error is gone or newer by its turn (retryWanted, fix round 2), when a text field sends (fieldLeft), what a control
// shows while its change is pending (pendingKey, pendingValue), whether a query can be loaded at all (queryReady, also
// used by useCubeQuery), and what Cancel does in the delete dialog (deleteCancel).

import { layoutAfter, walk } from './dashboard/layoutChanges.js';

export const META_FIELDS = ['name', 'description', 'date_range'];
const KINDS = ['meta', 'width', 'move', 'remove', 'add', 'layout'];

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

// Keep the original update as the queue/error identity, even when the user
// chooses to save a copy. A lost response can then be checked by the copy's id.
export function noteEdit(dashboard, change, copyId) {
  if (change.kind !== 'layout' || change.op !== 'update' ||
      typeof change.patch?.markdown !== 'string' || Object.keys(change.patch).length !== 1) return null;
  const { markdown } = change.patch;
  const widgets = dashboard.layout?.widgets;
  const entries = widgets ? [...walk(widgets)] : [];
  const original = entries.find(({ widget }) => widget.id === change.widgetId)?.widget;
  const copy = copyId && entries.find(({ widget }) => widget.id === copyId)?.widget;
  const matches = widget => widget?.type === 'text' && widget.markdown === markdown;
  return {
    markdown,
    missing: original?.type !== 'text',
    saved: matches(original) || matches(copy),
    canCreate: Boolean(widgets && !original && !copy),
  };
}

/** A missing note is an unresolved edit, even though layoutAfter would do nothing. */
export function queuedRequest(dashboard, change, copyId, createCopy = false) {
  const note = noteEdit(dashboard, change, copyId);
  if (!note) return { request: requestFor(dashboard, change) };
  if (note.saved) return { request: null };
  if (createCopy && (!copyId || !note.canCreate)) {
    return { conflict: 'The draft changed. Review it before saving a new note.' };
  }
  if (!createCopy && note.missing) {
    return { conflict: 'The original note is no longer available. Your Markdown is still here.' };
  }
  const intent = createCopy ? {
    kind: 'layout', op: 'insert',
    widget: { id: copyId, type: 'text', markdown: note.markdown, position: { x: 0, y: 0, w: 6, h: 3 } },
  } : change;
  const request = requestFor(dashboard, intent);
  return request ? { request } : { conflict: 'The draft could not accept this note. Your Markdown is still here.' };
}

/** The width a new tile of this report gets: full for a table or a number, half otherwise (as before). */
export function addWidth(report) {
  return ['kpi', 'table'].includes(report?.viz?.type) ? 2 : 1;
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
  if (change.kind === 'layout') {
    if (!dashboard.layout) return null;
    const layout = layoutAfter(dashboard.layout, change);
    if (JSON.stringify(layout) === JSON.stringify(dashboard.layout)) return null;
    return { method: 'PUT', path: base, body: { layout } };
  }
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
    return { method: 'POST', path: `${base}/items`, body: { report_id: change.reportId, width: change.width === 2 ? 2 : 1 } };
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

/** How many tiles of the dashboard show this report. */
export function tilesOfReport(dashboard, reportId) {
  return (dashboard?.items || []).filter((i) => i.report?.id === reportId).length;
}

/**
 * Whether a failed add was stored all the same (its answer was lost): the dashboard, read again, holds more tiles of
 * that report than before the add was sent.
 */
export function addLanded(before, after, reportId) {
  return tilesOfReport(after, reportId) > tilesOfReport(before, reportId);
}

/**
 * Where focus goes after a tile is removed: the next tile's id, else the previous one's, else null (the caller then
 * focuses "Add saved report…"). `ids` is the order before the removal.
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
 * view follows the saved range; an empty choice and a missing saved range are the same ("As saved per report").
 */
export function viewChanged(viewRange, savedRange) {
  if (viewRange === undefined) return false;
  return (viewRange || null) !== (savedRange || null);
}

/**
 * The empty state's sentence for a tile whose answer has no rows: the date range is named only when the query sent
 * carried one (a report with no time dimension ignores the dashboard's range, and an access policy can also leave no rows).
 */
export function emptyMessage(query, strings) {
  const ranged = (query?.timeDimensions || []).some((t) => t && t.dateRange !== undefined && t.dateRange !== null && t.dateRange !== '');
  return ranged ? strings.emptyRange : strings.empty;
}

/**
 * Whether a change that just succeeded is "the same thing" as one that failed earlier, so that the earlier error clears
 * (plan 2.0 package 3, step 2): the same field of the dashboard; the same report added; the same tile's width or removal;
 * the same tile moved the same way. A move the other way, or another tile's change, leaves the error and its "Try again".
 */
export function sameThing(failed, done) {
  if (!failed || !done || failed.kind !== done.kind) return false;
  if (failed.kind === 'layout') return errorKey(failed) === errorKey(done);
  if (failed.kind === 'meta') return failed.field === done.field;
  if (failed.kind === 'add') return failed.reportId === done.reportId;
  if (failed.kind === 'move') return failed.itemId === done.itemId && failed.dir === done.dir;
  return failed.itemId === done.itemId;
}

// ---- Errors of failed changes (fix round 1 of plan 2.0 package 3) ---------------------------------------------------------
//
// The page keeps one error per thing that failed, under errorKey(change): two failures of different things (a tile's width
// and its move, two tiles, the name and the date range) are two errors and both stay. An error stays until "Try again"
// succeeds, the person dismisses it, or a later successful change of the same thing clears it (clearDone). It never clears
// because the panel was closed, moved to another tile, or edit mode was left: it is then shown under the header instead,
// naming its tile (errorPlace, errorWhat).

/** The key of the thing a change changes: two changes have the same key exactly when sameThing holds for them. */
export function errorKey(change) {
  if (!change || !KINDS.includes(change.kind)) throw new TypeError(`Unknown change: ${change?.kind}`);
  if (change.kind === 'layout') {
    const target = change.widgetId ?? change.widget?.id ?? '';
    return ['layout', change.op, target, change.tabId ?? Object.keys(change.patch ?? {}).sort().join(',')].join(':');
  }
  if (change.kind === 'meta') return `meta:${change.field}`;
  if (change.kind === 'add') return `add:${change.reportId}`;
  if (change.kind === 'move') return `move:${change.itemId}:${change.dir}`;
  return `${change.kind}:${change.itemId}`;
}

/** The errors with this one stored under its change's key (a newer failure of the same thing replaces the older one). */
export function withError(errors, error) {
  return { ...errors, [errorKey(error.change)]: error };
}

/** The errors without the one under `key` (dismissed); the same object when there is none. */
export function withoutError(errors, key) {
  if (!errors[key]) return errors;
  const { [key]: gone, ...rest } = errors;
  return rest;
}

/** The errors after `change` came into effect: the error of the same thing clears, every other one stays. */
export function clearDone(errors, change) {
  return withoutError(errors, errorKey(change));
}

/** The errors after a successful read of the dashboard: every "saved, but not reloaded" error clears (the page is current). */
export function clearReloads(errors) {
  const kept = Object.entries(errors).filter(([, e]) => !e.reloadOnly);
  return kept.length === Object.keys(errors).length ? errors : Object.fromEntries(kept);
}

/**
 * "Try again" on the error under `key`: the errors with it marked as retrying, or null when there is nothing to start (no
 * such error, or its retry is already queued). A retry is queued at most once per error, so a double click adds a report
 * once and moves a tile one place. The retry's own outcome ends the mark: success clears the error, a failure replaces it.
 */
export function startRetry(errors, key) {
  const error = errors[key];
  if (!error || error.retrying) return null;
  return { ...errors, [key]: { ...error, retrying: true } };
}

/**
 * After a retry's turn ended: if the error it marked (`marked`, the very object) is still there, its mark is taken off
 * (the retry ended without clearing or replacing it, for example on an unexpected exception), so "Try again" works again.
 */
export function retryEnded(errors, key, marked) {
  if (errors[key] !== marked) return errors;
  return { ...errors, [key]: { ...marked, retrying: false } };
}

/**
 * Whether a queued "Try again" may go ahead when its turn comes (fix round 2 of plan 2.0 package 3, G1 pass 2's S6): only
 * while the error it was started from (`marked`, the very object startRetry stored) is still the one under its key. A
 * later success of the same thing (the error cleared, clearDone), a newer failure of it (the error replaced, withError),
 * a successful read for a reload-only error (clearReloads) or Dismiss (withoutError) cancels it: nothing is sent, no toast
 * is shown, and a newer change's error is left as it is. The page asks again after every read inside the retry, right
 * before the retry's request is sent. No marked error (fails closed): it never goes ahead.
 */
export function retryWanted(errors, key, marked) {
  return Boolean(marked) && Boolean(errors) && errors[key] === marked;
}

/** Where a change's error belongs: the header (name, description, date range), the toolbar (an add), the panel (a tile). */
export function errorHome(change) {
  if (change.kind === 'meta' || change.kind === 'layout') return 'header';
  if (change.kind === 'add') return 'toolbar';
  return 'panel';
}

/**
 * Where an error is shown now: at its home while that is on screen (the panel on its own tile, the toolbar in edit mode);
 * otherwise under the header (the panel closed or on another tile, edit mode left), naming its report. Below 768 px the
 * open panel takes the whole width and covers the page: an error placed under the header while it is open is behind the
 * panel then, stays there, and is seen once the panel is closed.
 */
export function errorPlace(error, { editing, panelItemId }) {
  const home = errorHome(error.change);
  if (home === 'toolbar') return editing ? 'toolbar' : 'header';
  if (home === 'panel') return editing && panelItemId === error.change.itemId ? 'panel' : 'header';
  return 'header';
}

/**
 * The sentence for what failed. Shown away from its home (`outside`), an error of a tile or an add names the report
 * (error.label, the report's name when the change was made), since the place no longer says which one it was.
 */
export function errorWhat(error, strings, outside) {
  const kind = error.change.kind === 'meta' ? error.change.field : error.change.kind;
  const named = outside && error.change.kind !== 'meta' && error.label;
  if (error.reloadOnly) return named ? strings.reloadFailedFor(error.label) : strings.reloadFailed;
  return named ? strings.failedFor[kind](error.label) : strings.failed[kind];
}

/** The key under which a control shows its change until it is settled (the date range, a name, a description, a width). */
export function pendingKey(change) {
  if (change.kind === 'meta') return `meta:${change.field}`;
  if (change.kind === 'width') return `width:${change.itemId}`;
  return null;
}

/** The value a control shows while its change is pending: the width asked for, the field's text, the range (null for none). */
export function pendingValue(change) {
  if (change.kind === 'width') return change.width;
  if (change.field === 'date_range') return change.value || null;
  return String(change.value ?? '');
}

/**
 * Whether leaving a name or description field queues a change. It compares the text with what the field held when it got
 * focus, not with the stored value: a field the person did not change sends nothing, also when the stored value changed
 * under it (another person's rename, read again by a reload). A text changed back to an earlier value while that value's
 * save runs is queued all the same, and requestFor decides at its turn (null when nothing would change). An emptied name
 * is never sent: a dashboard always has a name, and the field shows the stored one again.
 */
export function fieldLeft(field, text, focusValue) {
  if (!META_FIELDS.includes(field) || field === 'date_range') throw new TypeError(`Not a text field: ${field}`);
  const now = String(text ?? '');
  if (now === String(focusValue ?? '')) return false;
  if (field === 'name' && !now.trim()) return false;
  return true;
}

/**
 * Whether a query can be loaded at all: it names a measure, a dimension or a time dimension with a granularity. A report
 * saved with none of them gets an empty state on its tile, never a Skeleton that waits for a load that is never made.
 * useCubeQuery uses the same test to decide whether to load.
 */
export function queryReady(query) {
  if (!query || typeof query !== 'object') return false;
  const count = (list) => (Array.isArray(list) ? list.length : 0);
  const timed = Array.isArray(query.timeDimensions) ? query.timeDimensions.filter((t) => t && t.granularity).length : 0;
  return count(query.measures) + count(query.dimensions) + timed > 0;
}

/**
 * What Cancel (or Escape) does in the delete dialog, by the delete's phase: 'idle' (not yet confirmed, or failed),
 * 'queued' (waiting for the saves before it), 'sending', 'reread' (reading the dashboard again after a failure). Only a
 * request being sent, and not waiting for the sign-in service, keeps the dialog open ('ignore': the server may act on it,
 * and its outcome follows). Every other phase closes it ('close'), dropping what has not been sent ('abort' first).
 */
export function deleteCancel(phase, waiting) {
  if (phase === 'sending' && !waiting) return 'ignore';
  if (phase === 'idle') return 'close';
  return 'abort';
}
