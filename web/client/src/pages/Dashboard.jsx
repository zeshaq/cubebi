import { useEffect, useMemo, useRef, useState } from 'react';
import { api, can } from '../api.js';
import Chart, { DataTable } from '../components/Chart.jsx';
import useCubeQuery, { lastRefreshTime } from '../components/useCubeQuery.js';
import {
  addLanded, addWidth, emptyMessage, focusAfterRemove, metaUnchanged, requestFor, sameThing, viewChanged,
} from '../components/dashboardChanges.js';
import { DATE_RANGES, freshness } from '../format.js';
import Badge from '../ui/Badge.jsx';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import SidePanel from '../ui/SidePanel.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import Toast from '../ui/Toast.jsx';

// The dashboard page (plan 2.0 package 3, task 2.0.3): a view mode and an edit mode (pattern 3), the same chrome on every
// tile (pattern 4), the four states on every tile (pattern 5), and a Viewer's changed date range marked (pattern 7).
//
// Saving is as before: one request per change, through the same routes, sent at once. What changed:
// - A change that changes nothing sends nothing (a name or description left as it was).
// - Changes never cross and none is dropped: each goes into one queue and is sent after the one before it, built from the
//   dashboard as it then is (components/dashboardChanges.js, requestFor). Nothing is disabled while a save runs: a name or
//   description saves on blur, and the click that caused the blur must still count.
// - A failed change is shown where it was made (under the header for the name, description and date range, under the
//   toolbar for an add, in the panel for a tile's width, move and removal, in the dialog for the delete). The dashboard is
//   read again first, so the page shows the saved state, and only then is "Try again" offered: it applies that one change
//   again to the dashboard as it now is (never an old body, which would undo a newer change). When the save worked but
//   the reload after it failed, "Try again" repeats only the reload. An error clears on a later successful change of the
//   same thing (sameThing: the same field, the same tile's width or removal, the same tile moved the same way), a failed
//   reload on any later successful reload, and the panel's error when the panel changes tile.
// - Deleting the dashboard is confirmed in a Dialog. Its request takes a signal and onWait (api.js), so while it waits
//   for the sign-in service the dialog offers "Try again" (its confirm button) and Cancel, which drops the request: the
//   modal dialog makes the banner's own "Try again" unreachable, and must not lock the page.
//
// Without content.write (a Viewer): no Edit, no Settings, no panel, no "More actions"; the date-range choice applies to
// this view only, without saving (plan 1.5 package 1), and is marked with "Reset to saved".

const strings = {
  crumbs: 'Dashboards',
  edit: 'Edit',
  done: 'Done',
  name: 'Dashboard name',
  dateRange: 'Date range',
  asSaved: 'As saved per chart',
  viewChanged: 'Changed for this view',
  viewChangedTitle: 'This view uses another date range than the saved one. Nothing is saved.',
  resetView: 'Reset to saved',
  description: 'Description',
  addChart: 'Add saved chart…',
  addChartLabel: 'Add saved chart',
  newChart: 'New chart',
  deleteDashboard: 'Delete dashboard',
  deleteText: (name) => `Delete “${name}”? Saved charts are kept.`,
  deleting: 'Deleting…',
  cancel: 'Cancel',
  retry: 'Try again',
  deleteFailed: 'The dashboard could not be deleted',
  deleteWaitingAutomatic: 'The sign-in service is not answering, so the dashboard has not been deleted yet. CubeBI will try again by itself in a few seconds, which deletes it if the service answers. Try again now, or cancel to keep it.',
  deleteWaiting: 'The sign-in service is not answering, so the dashboard has not been deleted yet. Try again, or cancel to keep it.',
  emptyWrites: 'This dashboard is empty. Choose Edit to add saved charts.',
  emptyEditing: 'This dashboard is empty. Add a saved chart, or build a new one.',
  emptyRead: 'This dashboard is empty.',
  loadFailed: 'The dashboard could not be loaded',
  failed: {
    name: 'The name could not be saved',
    description: 'The description could not be saved',
    date_range: 'The date range could not be saved',
    add: 'The chart could not be added',
    width: 'The width could not be saved',
    move: 'The tile could not be moved',
    remove: 'The tile could not be removed',
  },
  reloadFailed: 'The change was saved, but the dashboard could not be reloaded',
  rereadFailed: 'The dashboard could not be read again either, so the page may not show the saved state.',
  addLanded: 'The dashboard, read again, holds one more tile of this chart than before: the chart may have been added after all. Check the tiles before trying again.',
  saved: {
    name: 'Name saved',
    description: 'Description saved',
    date_range: 'Date range saved',
    add: 'Chart added',
    width: 'Width saved',
    move: 'Moved',
    remove: 'Tile removed. The saved chart is kept.',
  },
  settings: 'Settings',
  settingsFor: (name) => `Settings: ${name}`,
  width: 'Width',
  half: 'Half',
  full: 'Full',
  moveEarlier: 'Move earlier',
  moveLater: 'Move later',
  remove: 'Remove',
  removeNote: 'Remove takes the tile off this dashboard. The saved chart is kept.',
  // A tile
  showTable: 'Show table',
  showChart: 'Show chart',
  openExplore: 'Open in Explore',
  openChart: 'Open the chart',
  tileFailed: "This chart's data could not be loaded",
  empty: 'No data',
  emptyRange: 'No data for this date range',
  slow: 'Still working…',
  stopWaiting: 'Stop waiting',
  stopped: 'Stopped waiting for this chart. The query may still be running on the server.',
  refreshed: 'Data refreshed',
  loaded: 'Loaded',
  loading: 'Loading',
};
const CRUMBS = [{ label: strings.crumbs, href: '#/dashboards' }];
// A tile with no answer after this long shows "Still working…" with Stop waiting (every wait has a limit and a way out).
const SLOW_AFTER = 30_000;
const WIDTHS = [{ id: 1, label: strings.half }, { id: 2, label: strings.full }];
const META = ['name', 'description', 'date_range'];

function Tile({ item, dateRange, editing, writes, onSettings, settingsOpen }) {
  const [showTable, setShowTable] = useState(false);
  const query = useMemo(() => {
    const q = item.chart.query;
    if (!dateRange || !q.timeDimensions?.length) return q;
    return { ...q, timeDimensions: q.timeDimensions.map((t) => ({ ...t, dateRange })) };
  }, [item.chart.query, dateRange]);
  const {
    loading, slow, stopped, error, reference, retry, stop, resultSet, query: loaded, loadedAt,
  } = useCubeQuery(query, { slowAfter: SLOW_AFTER });
  const type = item.chart.viz?.type || 'table';
  const fresh = resultSet ? freshness(lastRefreshTime(resultSet), loadedAt, strings) : null;
  const toggles = !['table', 'kpi'].includes(type);

  let body;
  if (error) {
    body = isRoleRefusal(error)
      ? <NoAccess compact />
      : <ErrorState what={strings.tileFailed} message={error} reference={reference} onRetry={retry} />;
  } else if (stopped) {
    body = <EmptyState message={strings.stopped} action={<Button onClick={retry}>{strings.retry}</Button>} />;
  } else if (resultSet && loaded) {
    if (resultSet.rawData().length === 0) body = <EmptyState message={emptyMessage(loaded, strings)} />;
    else if (showTable) body = <DataTable resultSet={resultSet} query={loaded} maxRows={100} />;
    else body = <Chart resultSet={resultSet} query={loaded} type={type} height={280} />;
  } else {
    body = <Skeleton lines={3} />;
  }
  return (
    <section className={`card tile${item.width === 2 ? ' wide' : ''}`} data-tile={item.id}>
      <div className="tile-head">
        {writes
          ? <a href={`#/explore/${item.chart.id}`} className="tile-title" title={strings.openExplore}>{item.chart.name}</a>
          : <a href={`#/chart/${item.chart.id}`} className="tile-title" title={strings.openChart}>{item.chart.name}</a>}
        {editing && (
          <Button
            className="tile-settings"
            data-settings-for={item.id}
            aria-label={strings.settingsFor(item.chart.name)}
            aria-expanded={settingsOpen}
            onClick={() => onSettings(item.id)}
          >
            {strings.settings}
          </Button>
        )}
      </div>
      {/* The action row (pattern 4): shown on hover and on focus within the tile, always where there is no hover. It is
          hidden by opacity only, so it keeps its place and its controls stay in the Tab order. */}
      <div className="tile-row">
        {fresh && (
          <span className="tile-fresh muted small">
            <time dateTime={fresh.iso} title={new Date(fresh.iso).toLocaleString()}>{fresh.text}</time>
          </span>
        )}
        {toggles && resultSet && !error && !stopped && (
          <Button variant="link" className="tile-toggle" onClick={() => setShowTable((s) => !s)}>
            {showTable ? strings.showChart : strings.showTable}
          </Button>
        )}
      </div>
      {loading && <div className="loading-bar" aria-label={strings.loading} />}
      {slow && (
        <div className="tile-slow" role="status">
          <span>{strings.slow}</span>
          <Button onClick={stop}>{strings.stopWaiting}</Button>
        </div>
      )}
      {body}
    </section>
  );
}

const closedDelete = { open: false, busy: false, error: '', waiting: null };

export default function Dashboard({ id, navigate }) {
  const writes = can('content.write');
  const path = `/api/dashboards/${id}`;
  const [d, setD] = useState(null);
  const current = useRef(null); // the dashboard as it is now, read by the queue when a change's turn comes
  const [viewRange, setViewRange] = useState(undefined);
  const [charts, setCharts] = useState([]);
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [panelId, setPanelId] = useState(null);
  const [errors, setErrors] = useState({});
  const [pending, setPending] = useState({});
  const [toast, setToast] = useState({ id: 0, message: '' });
  const [revs, setRevs] = useState({ name: 0, description: 0 });
  const [del, setDel] = useState(closedDelete);
  const queue = useRef(Promise.resolve());
  const addRef = useRef(null);
  const shownIds = useRef([]);
  const delAbort = useRef(null);
  const delWaitingNow = useRef(false);
  const delSending = useRef(false);

  const show = (next) => {
    current.current = next;
    setD(next);
  };
  const load = () => api.get(path).then(show).catch((e) => setLoadError(e.message));
  useEffect(() => {
    load();
    if (writes) api.get('/api/charts').then(setCharts).catch(() => {});
    // A delete still waiting for the sign-in service when the page goes is dropped: nothing would show it any more.
    return () => delAbort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // The panel's tile vanished (removed, here or by a reload): the panel closes and focus goes to the next tile's
  // Settings, else the previous one's, else "Add saved chart…". The closing panel's own effects run first, so this wins.
  useEffect(() => {
    if (!d) return;
    const ids = d.items.map((i) => i.id);
    if (panelId !== null && !ids.includes(panelId)) {
      const target = focusAfterRemove(shownIds.current, panelId);
      setPanelId(null);
      const el = target === null ? addRef.current : document.querySelector(`[data-settings-for="${target}"]`);
      el?.focus();
    }
    shownIds.current = ids;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d]);

  // Below 1200 px the open panel lies over the right side of the page: its tile is scrolled into view.
  useEffect(() => {
    if (panelId === null || window.matchMedia('(min-width: 1200px)').matches) return;
    document.querySelector(`[data-tile="${panelId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [panelId]);

  if (loadError && !d) {
    return (
      <div className="page">
        {isRoleRefusal(loadError)
          ? <NoAccess />
          : <ErrorState what={strings.loadFailed} message={loadError} onRetry={() => { setLoadError(null); load(); }} />}
      </div>
    );
  }
  if (!d) return <div className="page wide"><Skeleton lines={4} block /></div>;

  // ---- The save queue ------------------------------------------------------------------------------------------------
  const enqueue = (task) => {
    const next = queue.current.then(task).catch(() => {});
    queue.current = next;
    return next;
  };
  const placeOf = (change) => {
    if (change.kind === 'meta') return change.field;
    if (change.kind === 'add') return 'add';
    return 'panel';
  };
  const pendingKey = (change) => {
    if (change.kind === 'meta' && change.field === 'date_range') return 'date_range';
    if (change.kind === 'width') return `width:${change.itemId}`;
    return null;
  };
  const setError = (place, error) => setErrors((all) => ({ ...all, [place]: error }));
  const clearError = (place) => setErrors((all) => {
    if (!all[place]) return all;
    const { [place]: gone, ...rest } = all;
    return rest;
  });
  // A change that is now in effect clears the error of the same thing (and of nothing else).
  const clearDone = (place, change) => setErrors((all) => {
    if (!all[place] || !sameThing(all[place].change, change)) return all;
    const { [place]: gone, ...rest } = all;
    return rest;
  });
  const say = (message) => setToast((t) => ({ id: t.id + 1, message }));
  const send = (request) => {
    if (request.method === 'PUT') return api.put(request.path, request.body);
    if (request.method === 'POST') return api.post(request.path, request.body);
    if (request.method === 'DELETE') return api.del(request.path);
    throw new TypeError(`Unknown method ${request.method}`);
  };
  // Read the dashboard after a saved change. A failure is shown where the change was made, and its "Try again" repeats only
  // this read; any later successful read clears every such error (the page is up to date again).
  const reload = async (place, change) => {
    try {
      show(await api.get(path));
      setErrors((all) => Object.fromEntries(Object.entries(all).filter(([, e]) => !e.reloadOnly)));
    } catch (e) {
      setError(place, { change, itemId: change.itemId, reloadOnly: true, message: e.message });
    }
  };

  /** Queue one change: sent after the changes before it, built from the dashboard as it is when its turn comes. */
  const save = (change, { rereadFirst = false, retry = false } = {}) => {
    const place = placeOf(change);
    const key = pendingKey(change);
    // What the select or the width control shows until the change is settled (saved, failed or found unneeded). A later
    // change of the same control replaces it, and only the latest one's end clears it.
    const token = {};
    if (key) setPending((p) => ({ ...p, [key]: { value: change.kind === 'width' ? change.width : (change.value || null), token } }));
    const done = () => key && setPending((p) => {
      if (p[key]?.token !== token) return p;
      const { [key]: gone, ...rest } = p;
      return rest;
    });
    return enqueue(async () => {
      if (rereadFirst) {
        try {
          show(await api.get(path));
        } catch (e) {
          done();
          setError(place, { change, itemId: change.itemId, reread: false, message: e.message });
          return;
        }
      }
      const before = current.current;
      const request = requestFor(before, change);
      if (!request) {
        // Already in effect (a "Try again" after the dashboard was read again, a tile already gone): nothing to send.
        done();
        clearDone(place, change);
        return;
      }
      let answer;
      try {
        answer = await send(request);
      } catch (e) {
        // Read the dashboard again before "Try again" is offered, so the page shows the saved state.
        let again = null;
        try {
          again = await api.get(path);
          show(again);
        } catch { /* Said in the error below. */ }
        done();
        if (change.kind === 'meta') setRevs((r) => ({ ...r, [change.field]: (r[change.field] ?? 0) + 1 }));
        setError(place, {
          change,
          itemId: change.itemId,
          reread: Boolean(again),
          landed: Boolean(again) && change.kind === 'add' && addLanded(before, again, change.chartId),
          message: e.message,
        });
        return;
      }
      done();
      clearDone(place, change);
      say(change.kind === 'meta' ? strings.saved[change.field] : strings.saved[change.kind]);
      if (change.kind === 'meta') {
        show({ ...current.current, ...answer, items: current.current.items });
        // The field was set back to the saved value when the change failed: after its "Try again" it shows the new one.
        if (retry) setRevs((r) => ({ ...r, [change.field]: (r[change.field] ?? 0) + 1 }));
        return;
      }
      await reload(place, change);
    });
  };
  const retryError = (place) => {
    const error = errors[place];
    if (!error) return;
    if (error.reloadOnly) enqueue(() => reload(place, error.change));
    else save(error.change, { rereadFirst: !error.reread, retry: true });
  };

  // ---- The fields ----------------------------------------------------------------------------------------------------
  const leaveField = (field) => (event) => {
    const { value } = event.target;
    if (metaUnchanged(current.current, field, value)) {
      // Nothing changed, nothing is sent. An emptied name goes back to the saved one (a dashboard always has a name).
      if (field === 'name' && !value.trim()) setRevs((r) => ({ ...r, name: r.name + 1 }));
      return;
    }
    save({ kind: 'meta', field, value });
  };
  const savedRange = d.date_range || null;
  let shownRange = savedRange;
  if (writes && pending.date_range) shownRange = pending.date_range.value;
  else if (!writes && viewRange !== undefined) shownRange = viewRange;
  const chooseRange = (value) => {
    if (writes) {
      save({ kind: 'meta', field: 'date_range', value: value || null });
      return;
    }
    // Choosing the saved value again removes the mark.
    setViewRange((value || null) === savedRange ? undefined : value || null);
  };
  const marked = !writes && viewChanged(viewRange, savedRange);

  // ---- The delete dialog ---------------------------------------------------------------------------------------------
  const confirmDelete = async () => {
    if (del.waiting) {
      del.waiting.run();
      return;
    }
    setDel((s) => ({ ...s, busy: true, error: '' }));
    const controller = new AbortController();
    delAbort.current = controller;
    delSending.current = true;
    // Called by api.js synchronously when the request starts waiting (run, { automatic }) and stops (null).
    const onWait = (run, info) => {
      delWaitingNow.current = Boolean(run);
      setDel((s) => ({ ...s, waiting: run ? { run, automatic: Boolean(info?.automatic) } : null }));
    };
    try {
      await api.del(path, { signal: controller.signal, onWait });
      navigate('#/dashboards');
    } catch (e) {
      if (e?.name === 'AbortError') {
        // Cancelled while it waited: nothing was sent that the platform acted on. The dialog closes; the page works on.
        setDel(closedDelete);
        return;
      }
      // Read again: a dashboard that is gone was deleted after all.
      let gone = false;
      try {
        show(await api.get(path));
      } catch (again) {
        gone = again?.status === 404;
      }
      if (gone) {
        navigate('#/dashboards');
        return;
      }
      setDel((s) => ({ ...s, busy: false, error: e.message }));
    } finally {
      if (delAbort.current === controller) delAbort.current = null;
      delSending.current = false;
      delWaitingNow.current = false;
      setDel((s) => ({ ...s, waiting: null }));
    }
  };
  const cancelDelete = () => {
    if (delWaitingNow.current) {
      delAbort.current?.abort();
      return;
    }
    if (delSending.current) return; // Being sent: the dialog shows it busy, and the outcome follows.
    setDel(closedDelete);
  };
  let deleteNotice = del.error ? `${strings.deleteFailed}: ${del.error}` : '';
  if (del.waiting) deleteNotice = del.waiting.automatic ? strings.deleteWaitingAutomatic : strings.deleteWaiting;

  // ---- Edit mode -----------------------------------------------------------------------------------------------------
  const isEditing = writes && editing;
  const panelItem = isEditing && panelId !== null ? d.items.find((i) => i.id === panelId) : null;
  const panelIndex = panelItem ? d.items.indexOf(panelItem) : -1;
  const openSettings = (itemId) => {
    if (itemId !== panelId) clearError('panel');
    setPanelId(itemId);
  };
  const toggleEditing = () => {
    if (editing) setPanelId(null);
    setEditing((x) => !x);
  };
  const errorBlock = (place) => {
    const error = errors[place];
    if (!error) return null;
    if (isRoleRefusal(error.message)) return <NoAccess key={place} compact />;
    const kind = error.change?.kind === 'meta' ? error.change.field : error.change?.kind;
    const what = error.reloadOnly ? strings.reloadFailed : strings.failed[kind];
    const extra = [error.landed && strings.addLanded, !error.reloadOnly && !error.reread && strings.rereadFailed].filter(Boolean);
    return <ErrorState key={place} what={what} message={[error.message, ...extra].join(' ')} onRetry={() => retryError(place)} />;
  };
  const moveButton = (dir, label) => {
    const blocked = dir < 0 ? panelIndex <= 0 : panelIndex >= d.items.length - 1;
    return (
      <Button
        aria-disabled={blocked || undefined}
        onClick={() => { if (!blocked) save({ kind: 'move', itemId: panelItem.id, dir }); }}
      >
        {label}
      </Button>
    );
  };

  return (
    <div className={`page wide dashboard-page${panelItem ? ' with-panel' : ''}`}>
      <PageHeader
        crumbs={CRUMBS}
        title={d.name}
        heading={isEditing && (
          <input
            key={`name-${revs.name}`}
            className="title-input"
            aria-label={strings.name}
            defaultValue={d.name}
            onBlur={leaveField('name')}
          />
        )}
        controls={(
          <>
            <Field label={strings.dateRange} inline>
              <select value={shownRange || ''} onChange={(e) => chooseRange(e.target.value)}>
                <option value="">{strings.asSaved}</option>
                {DATE_RANGES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
              </select>
            </Field>
            {marked && (
              <span className="view-changed">
                <Badge title={strings.viewChangedTitle}>{strings.viewChanged}</Badge>
                <Button variant="link" onClick={() => setViewRange(undefined)}>{strings.resetView}</Button>
              </span>
            )}
          </>
        )}
        primary={writes && <Button onClick={toggleEditing}>{editing ? strings.done : strings.edit}</Button>}
        more={isEditing ? [{
          id: 'delete',
          label: strings.deleteDashboard,
          danger: true,
          onSelect: () => setDel({ ...closedDelete, open: true }),
        }] : []}
      />
      {META.some((f) => errors[f]) && <div className="save-errors">{META.map(errorBlock)}</div>}
      {isEditing && (
        <div className="toolbar">
          <input
            key={`description-${revs.description}`}
            className="grow"
            aria-label={strings.description}
            placeholder={strings.description}
            defaultValue={d.description}
            onBlur={leaveField('description')}
          />
          <select
            ref={addRef}
            aria-label={strings.addChartLabel}
            value=""
            onChange={(e) => {
              const chart = charts.find((x) => String(x.id) === e.target.value);
              if (chart) save({ kind: 'add', chartId: chart.id, width: addWidth(chart) });
            }}
          >
            <option value="">{strings.addChart}</option>
            {charts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <Button href="#/explore">{strings.newChart}</Button>
        </div>
      )}
      {isEditing && errors.add && <div className="save-errors">{errorBlock('add')}</div>}
      {!isEditing && d.description && <p className="muted">{d.description}</p>}
      {d.items.length === 0 && (
        <EmptyState message={writes ? (isEditing ? strings.emptyEditing : strings.emptyWrites) : strings.emptyRead} />
      )}
      <div className="dash-grid">
        {d.items.map((item) => (
          <Tile
            key={item.id}
            item={item}
            dateRange={shownRange}
            editing={isEditing}
            writes={writes}
            settingsOpen={Boolean(panelItem) && panelItem.id === item.id}
            onSettings={openSettings}
          />
        ))}
      </div>
      <SidePanel
        open={Boolean(panelItem)}
        focusKey={panelItem ? panelItem.id : null}
        title={panelItem ? strings.settingsFor(panelItem.chart.name) : ''}
        onClose={() => setPanelId(null)}
      >
        {panelItem && (
          <>
            <div className="field">
              <span>{strings.width}</span>
              <SegmentedControl
                label={strings.width}
                options={WIDTHS}
                value={pending[`width:${panelItem.id}`]?.value ?? panelItem.width}
                onChange={(width) => save({ kind: 'width', itemId: panelItem.id, width })}
              />
            </div>
            <div className="row">
              {moveButton(-1, strings.moveEarlier)}
              {moveButton(1, strings.moveLater)}
            </div>
            <div className="panel-remove">
              <Button variant="danger" onClick={() => save({ kind: 'remove', itemId: panelItem.id })}>{strings.remove}</Button>
              <p className="muted small">{strings.removeNote}</p>
            </div>
            {errors.panel && errors.panel.itemId === panelItem.id && errorBlock('panel')}
          </>
        )}
      </SidePanel>
      <Dialog
        open={del.open}
        title={strings.deleteDashboard}
        danger
        busy={del.busy && !del.waiting}
        error={deleteNotice}
        confirmLabel={del.waiting || del.error ? strings.retry : strings.deleteDashboard}
        busyLabel={strings.deleting}
        cancelLabel={strings.cancel}
        onConfirm={confirmDelete}
        onCancel={cancelDelete}
      >
        <p>{strings.deleteText(d.name)}</p>
      </Dialog>
      <Toast
        id={toast.id}
        message={toast.message}
        tone="success"
        onDismiss={() => setToast((t) => ({ ...t, message: '' }))}
      />
    </div>
  );
}
