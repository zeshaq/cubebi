import DownloadButtons from '../components/DownloadButtons.jsx';
import { resultCsv } from '../components/result/resultCsv.js';
import TileCsv from '../components/result/TileCsv.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, can, currentMe } from '../api.js';
import ExportContent from '../components/dashboard/ExportContent.jsx';
import DraftBar from '../components/dashboard/DraftBar.jsx';
import HistoryPanel from '../components/dashboard/HistoryPanel.jsx';
import { draftRequest, publishRequest, restoreRequest } from '../components/dashboard/draftRequests.js';
import '../components/dashboard/history.css';
import DashboardControl from '../components/DashboardControl.jsx';
import AddDashboardFilter from '../components/AddDashboardFilter.jsx';
import { withDashboardZone, zoneOptions } from '../components/dashboard/timeZone.js';
import LayoutFile from '../components/dashboard/LayoutFile.jsx';
import { filterQuery } from '../components/dashboardQuery.js';
import DashboardCanvas from '../components/dashboard/DashboardCanvas.jsx';
import { tileControls } from '../components/dashboard/tileControls.js';
import useFilteredSql from '../components/dashboard/useFilteredSql.js';
import FilterReach from '../components/dashboard/FilterReach.jsx';
import SlugEditor from '../components/interaction/SlugEditor.jsx';
import { dashboardBindings } from '../components/dashboard/sqlBindings.js';
import { applySwitchers } from '../components/dashboard/switchQuery.js';
import { switchOptions } from '../components/dashboard/switchOptions.js';
import SwitcherControl from '../components/dashboard/SwitcherControl.jsx';
import SwitcherForm from '../components/dashboard/SwitcherForm.jsx';
import WidgetSettings, { WidgetTools } from '../components/dashboard/WidgetSettings.jsx';
import { refreshOptions, scheduleRefresh } from '../components/dashboard/refresh.js';
import usePresentation from '../components/dashboard/usePresentation.js';
import useDraftNavigation, { useUnloadWarning } from '../components/dashboard/useDraftNavigation.js';
import useDashboardView from '../components/dashboard/useDashboardView.js';
import ViewChips from '../components/dashboard/ViewChips.jsx';
import { walk } from '../components/dashboard/layoutChanges.js';
import '../components/dashboard/canvas.css';
import Chart, { DataTable } from '../components/Chart.jsx';
import { isSqlReport, mayRun, reportHref } from '../components/reportQuery.js';
import {
  REPORT_NOT_SHARED, hasReport, isContentRefusal, mayEdit, mayManage, mayShare,
} from '../components/sharing/contentAccess.js';
import ContentRefused from '../components/sharing/ContentRefused.jsx';
import SharePanel from '../components/sharing/SharePanel.jsx';
import PresetsMenu from '../components/dashboard/PresetsMenu.jsx';
import ReportDelivery from '../components/ReportDelivery.jsx';
import { canHighlight, completeAnswer } from '../components/interaction/highlightRules.js';
import ValueMenu from '../components/interaction/ValueMenu.jsx';
import DrillPanel from '../components/interaction/DrillPanel.jsx';
import useCubeQuery, { lastRefreshTime } from '../components/useCubeQuery.js';
import {
  addLanded, addWidth, clearDone, clearReloads, deleteCancel, emptyMessage, errorHome, errorKey, errorPlace, errorWhat,
  fieldLeft, focusAfterRemove, noteEdit, pendingKey, pendingValue, queryReady, queuedRequest, retryEnded, retryWanted, startRetry,
  viewChanged, withError, withoutError,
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
import Chat from './Chat.jsx';
import { chatChange } from '../components/chatChange.js';
import { chatDashboard } from '../components/chatDashboard.js';
import SidePanel from '../ui/SidePanel.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import Toast from '../ui/Toast.jsx';

// The dashboard page (plan 2.0 package 3, task 2.0.3): a view mode and an edit mode (pattern 3), the same chrome on every
// tile (pattern 4), the four states on every tile (pattern 5), and a Viewer's changed date range marked (pattern 7).
//
// Each edit goes through the versioned draft route. A successful write returns the new draft and revision.
// - A change that changes nothing sends nothing (a name or description left as it was).
// - Changes never cross and none is dropped: each goes into one queue and is sent after the one before it, built from the
//   dashboard as it then is (components/dashboardChanges.js, requestFor). Nothing is disabled while a save runs: a name or
//   description saves on blur, and the click that caused the blur must still count.
// - A failed change is shown where it was made (under the header for the name, description and date range, under the
//   toolbar for an add, in the panel for a tile's width, move and removal, in the dialog for the delete), and when that
//   place is not on screen as the failure arrives (the panel closed or on another tile, edit mode left), under the header,
//   naming its report. The page keeps one error per thing (dashboardChanges.js, errorKey), so two failures of different
//   things both stay. The dashboard is read again first, so the page shows the saved state, and only then is "Try again"
//   offered: it applies that one change again to the dashboard as it now is (never an old body, which would undo a newer
//   change), and is queued at most once per error (startRetry). When its turn comes it does nothing unless its error is
//   still the one it was started from (retryWanted): a later success of the same thing, a newer failure of it or Dismiss
//   cancels it. When the save worked but the reload after it failed, "Try again" repeats only the reload. An error stays
//   until its retry succeeds, it is dismissed, or a later successful change of the same thing clears it; a failed reload
//   clears on any later successful read of the dashboard. Below 768 px the open panel covers the whole page: an error
//   placed under the header while it is open is behind it, and is seen once the panel is closed. Role refusals shown in
//   one place are one line (NoAccess, announced) with one Dismiss. When "Dismiss" or a successful "Try again" removes the
//   focused button, focus goes to the next error there, else into the panel (its close button) or to the control before
//   the errors, never to the page body (holdFocus).
// - The name and the description show the stored value, or their own change still to be saved, whenever they are not
//   being typed in; text being typed is never replaced. Leaving one sends a change only when its text differs from what it
//   held when it got focus (fieldLeft).
// - Deleting the dashboard is confirmed in a Dialog, and the delete goes into the same queue, so no save crosses it; until
//   its turn comes Cancel drops it. Its request takes a signal and onWait (api.js), so while it waits for the sign-in
//   service the dialog offers "Try again" (its confirm button) and Cancel, which drops the request: the modal dialog makes
//   the banner's own "Try again" unreachable, and must not lock the page. A failed delete is shown at once, before the
//   dashboard is read again (with the same signal), so Cancel works during that read too. A delete that ends after the
//   page was left never moves the person to the list.
//
// Without content.write (a Viewer): no Edit, no Settings, no panel, no "More actions"; the date-range choice applies to
// this view only, without saving (plan 1.5 package 1), and is marked with "Reset to saved".

const strings = {
  crumbs: 'Dashboards',
  dashboard: 'Dashboard',
  edit: 'Edit',
  done: 'Done',
  name: 'Dashboard name',
  dateRange: 'Date range',
  timeZone: 'Time zone',
  asSaved: 'As saved per report',
  viewChanged: 'Changed for this view',
  viewChangedTitle: 'This view uses another date range than the saved one. Nothing is saved.',
  resetView: 'Reset to saved',
  refresh: 'Auto-refresh',
  refreshOff: 'Off',
  refreshFailed: 'Could not refresh this dashboard. Showing the last result until the next attempt.',
  present: 'Present',
  exitPresentation: 'Exit presentation',
  description: 'Description',
  addReport: 'Add saved report…',
  addReportLabel: 'Add saved report',
  newReport: 'New report',
  deleteDashboard: 'Delete dashboard',
  deleteText: (name) => `Delete “${name}”? Saved reports are kept.`,
  deleting: 'Deleting…',
  cancel: 'Cancel',
  retry: 'Try again',
  dismiss: 'Dismiss',
  deleteFailed: 'The dashboard could not be deleted',
  deleteWaitingAutomatic: 'The sign-in service is not answering, so the dashboard has not been deleted yet. CubeBI will try again by itself in a few seconds, which deletes it if the service answers. Try again now, or cancel to keep it.',
  deleteWaiting: 'The sign-in service is not answering, so the dashboard has not been deleted yet. Try again, or cancel to keep it.',
  emptyWrites: 'This dashboard is empty. Choose Edit to add saved reports.',
  emptyEditing: 'This dashboard is empty. Add a saved report, or build a new one.',
  emptyRead: 'This dashboard is empty.',
  loadFailed: 'The dashboard could not be loaded',
  failed: {
    layout: 'The layout could not be saved',
    name: 'The name could not be saved',
    description: 'The description could not be saved',
    date_range: 'The date range could not be saved',
    add: 'The report could not be added',
    width: 'The width could not be saved',
    move: 'The tile could not be moved',
    remove: 'The tile could not be removed',
  },
  // The same, shown away from its place (under the header): named by its report.
  failedFor: {
    layout: (name) => `The layout of “${name}” could not be saved`,
    add: (name) => `The report “${name}” could not be added`,
    width: (name) => `The width of “${name}” could not be saved`,
    move: (name) => `The tile “${name}” could not be moved`,
    remove: (name) => `The tile “${name}” could not be removed`,
  },
  reloadFailed: 'The change was saved, but the dashboard could not be reloaded',
  reloadFailedFor: (name) => `The change to “${name}” was saved, but the dashboard could not be reloaded`,
  rereadFailed: 'The dashboard could not be read again either, so the page may not show the saved state.',
  addLanded: 'The dashboard, read again, holds one more tile of this report than before: the report may have been added after all. Check the tiles before trying again.',
  saved: {
    layout: 'Layout saved',
    name: 'Name saved',
    description: 'Description saved',
    date_range: 'Date range saved',
    add: 'Report added',
    width: 'Width saved',
    move: 'Moved',
    remove: 'Tile removed. The saved report is kept.',
  },
  settings: 'Settings',
  settingsFor: (name) => `Settings: ${name}`,
  unnamed: 'a report not shared with you', // stands for the name of a tile's report that the person may not view
  width: 'Width',
  half: 'Half',
  full: 'Full',
  moveEarlier: 'Move earlier',
  moveLater: 'Move later',
  remove: 'Remove',
  removeNote: 'Remove takes the tile off this dashboard. The saved report is kept.',
  // A tile
  showTable: 'Show table',
  showChart: 'Show chart',
  openExplore: 'Open in Explore',
  openReport: 'Open the report',
  tileFailed: "This report's data could not be loaded",
  noFields: 'This report has no fields yet.',
  noFieldsWrites: 'This report has no fields yet. Open it in Explore to choose some.',
  empty: 'No data',
  emptyRange: 'No data for this date range',
  slow: 'Still working…',
  stopWaiting: 'Stop waiting',
  stopped: 'Stopped waiting for this report. The database may finish work it already started.',
  refreshed: 'Data refreshed',
  loaded: 'Loaded',
  loading: 'Loading',
};
const CRUMBS = [{ label: strings.crumbs, href: '#/dashboards' }];
// A tile with no answer after this long shows "Still working…" with Stop waiting (every wait has a limit and a way out).
const SLOW_AFTER = 30_000;
const WIDTHS = [{ id: 1, label: strings.half }, { id: 2, label: strings.full }];
const META = ['name', 'description', 'date_range'];

/** The name of a tile's report; the server sends none for a report that the person may not view. */
const nameOf = (item) => (hasReport(item) ? item.report.name : strings.unnamed);

function SettingsButton({ item, onSettings, settingsOpen }) {
  return (
    <Button
      className="tile-settings"
      data-settings-for={item.id}
      aria-label={strings.settingsFor(nameOf(item))}
      aria-expanded={settingsOpen}
      onClick={() => onSettings(item.id)}
    >
      {strings.settings}
    </Button>
  );
}

/** The place of a report that the person may not view (ADR 0041): it says so, names nothing and asks nothing of Cube. */
function UnsharedTile({ item, editing, onSettings, settingsOpen }) {
  return (
    <section className={`card tile${item.width === 2 ? ' wide' : ''}`} data-tile={item.id} data-unshared>
      {editing && (
        <div className="tile-head end">
          <SettingsButton item={item} onSettings={onSettings} settingsOpen={settingsOpen} />
        </div>
      )}
      <EmptyState message={REPORT_NOT_SHARED} />
    </section>
  );
}

function Tile({ dashboardId, dashboardUpdatedAt, item, cycle, view, widget, onPick, onDrill, highlight, paper, height = 280, title, dateRange, editing, writes, onSettings, settingsOpen }) {
  const [showTable, setShowTable] = useState(false);
  const sql = isSqlReport(item.report);
  const allowed = mayRun(item.report, can);
  const type = sql ? 'table' : item.report.viz?.type || 'table';
  const tileId = widget?.id || 'tile-' + item.id;
  const switched = useMemo(() => applySwitchers(item.report.query, tileId, allowed ? view.switchers : [], view.choices, view.cubes, view.visible, item.report.viz),
    [item.report.query, item.report.viz, tileId, allowed, view.switchers, view.choices, view.cubes, view.visible]);
  const viz = useMemo(() => switchOptions(item.report.viz, switched.renamed), [item.report.viz, switched.renamed]);
  const options = viz?.options;
  const bindings = sql && allowed ? dashboardBindings(item.report.query, widget, view) : {};
  const mapping = allowed ? tileControls(bindings.remaining || view, tileId, switched.query, sql) : { controls: [], filters: [], warnings: [] };
  const rewritten = useFilteredSql({ sql: allowed && sql && !bindings.error ? item.report.query.sql : null, filters: mapping.filters });
  const makeQuery = (cross) => {
    if (sql) return rewritten.sql ? { sql: rewritten.sql, params: bindings.params } : null;
    const q = !widget && !view.passed?.size ? switched.query
      : filterQuery(switched.query, tileId, mapping.controls, view.values, widget?.crossFilter === false ? null : cross, view.passed, view.timeZone);
    // An sql report keeps its own range: a dashboard's date range applies to json reports only.
    if (sql || !dateRange || !q.timeDimensions?.length) return q;
    return { ...q, timeDimensions: q.timeDimensions.map((t) => ({ ...t, dateRange })) };
  };
  const query = withDashboardZone(makeQuery(view.cross), view.timeZone);
  const base = highlight && !viz?.result && options?.stack !== 'percent' && widget && allowed && !sql && view.cross.size && canHighlight(type, query, view.aggregates)
    ? withDashboardZone(makeQuery(null), view.timeZone) : null;
  const compare = base && JSON.stringify(base) !== JSON.stringify(query);
  const full = useCubeQuery(compare ? base : null, { slowAfter: SLOW_AFTER });
  const {
    loading: pending, slow, stopped, error, reference, retry, stop, resultSet: answer, query: loaded, loadedAt,
  } = useCubeQuery(allowed ? query : null, { slowAfter: SLOW_AFTER, kind: sql ? 'sql' : 'json', viz });
  // A previous answer can outlive a choice change, including a reset to saved fields.
  const stale = Boolean(allowed && !sql && view.switchers.length && answer && JSON.stringify(loaded) !== JSON.stringify(query));
  const resultSet = stale ? null : answer;
  const loading = pending || (stale && !error && !stopped);
  // A newly mounted tile already loads its query. Never interrupt a slow query or restart a stopped one.
  const lastCycle = useRef(cycle);
  useEffect(() => {
    const changed = lastCycle.current !== cycle;
    lastCycle.current = cycle;
    if (changed && allowed && !loading && !stopped && !isRoleRefusal(error)) {
      retry();
      if (compare && !full.loading && !full.stopped && !isRoleRefusal(full.error)) full.retry();
    }
  }, [cycle, allowed, loading, stopped, error, retry]);
  const paired = compare && !full.error && !full.stopped && !full.loading && !loading &&
    JSON.stringify(loaded) === JSON.stringify(query) && JSON.stringify(full.query) === JSON.stringify(base) &&
    completeAnswer(query, resultSet) && completeAnswer(base, full.resultSet);
  // The freshness belongs to the result shown: none once the tile has stopped waiting or failed.
  const fresh = resultSet && !stopped && !error ? freshness(lastRefreshTime(resultSet), loadedAt, strings) : null;
  const busy = loading || rewritten.loading || Boolean(compare && full.loading);
  const csvNode = useRef(null);
  const user = paper && currentMe();
  const readable = user?.scheduledCsv === true && can('content.download') && !user.viewAs &&
    dashboardId && allowed && !sql && !busy && !stopped && !error && !bindings.error && !rewritten.error &&
    query && queryReady(item.report.query) && queryReady(query) && loaded && resultSet &&
    JSON.stringify(loaded) === JSON.stringify(query);
  // React detaches the previous callback ref before attaching a reader for a new answer.
  const csvRef = readable ? (node) => {
    if (csvNode.current) delete csvNode.current.cubebiReadCsv;
    csvNode.current = node;
    if (node) node.cubebiReadCsv = () => resultCsv(resultSet);
  } : null;
  const toggles = !paper && type !== 'table' && (type !== 'kpi' || onDrill);
  const onMark = onDrill && !sql && !loading && resultSet
    ? (mark, whole) => onDrill({ query: whole ? base : loaded, mark, answered: (whole || resultSet).query().timeDimensions }) : undefined;

  let body;
  if (!allowed) {
    // Semantic SQL for a role without cube.semantic-sql: nothing is asked of Cube, and this is no error.
    body = <NoAccess compact />;
  } else if (bindings.error) {
    body = <p role="status">{bindings.error}</p>;
  } else if (sql && rewritten.error) {
    body = <ErrorState what="Filters could not be applied to this SQL report"
      message="Check the filter targets or clear the selection. No unfiltered results are shown." onRetry={rewritten.retry} />;
  } else if (sql && rewritten.loading) {
    body = <Skeleton lines={3} />;
  } else if (!sql && !queryReady(item.report.query)) {
    // A report saved with no measure, dimension or granularity: nothing is ever loaded, so no Skeleton.
    body = <EmptyState message={writes ? strings.noFieldsWrites : strings.noFields} />;
  } else if (error) {
    body = isRoleRefusal(error)
      ? <NoAccess compact />
      : <ErrorState what={strings.tileFailed} message={error} reference={reference} onRetry={retry} />;
  } else if (stopped) {
    body = <EmptyState message={strings.stopped} action={<Button onClick={retry}>{strings.retry}</Button>} />;
  } else if (resultSet && loaded) {
    if (!paired && resultSet.rawData().length === 0) body = <EmptyState message={emptyMessage(loaded, strings)} />;
    else if (showTable) body = <>
      {paired && <strong>Selected</strong>}
      <DataTable options={options} paper={paper} onMark={onMark} resultSet={resultSet} query={loaded} />
      {paired && <><strong>All</strong><DataTable options={options} resultSet={full.resultSet} query={full.query} /></>}
    </>;
    else body = <Chart paper={paper} baseline={paired ? full.resultSet : null} onMark={onMark} onPick={loading ? undefined : onPick} options={options} resultSet={resultSet} query={loaded} type={type} height={height} />;
  } else {
    body = <Skeleton lines={3} />;
  }
  return (
    <section ref={csvRef} className={`card tile${item.width === 2 ? ' wide' : ''}`} data-tile={item.id} aria-busy={busy || undefined}>
      <div className="tile-head">
        <a href={reportHref(item.report, writes)} className="tile-title" title={writes && !sql ? strings.openExplore : strings.openReport}>
          {title || item.report.name}
        </a>
        {editing && <SettingsButton item={item} onSettings={onSettings} settingsOpen={settingsOpen} />}
      </div>
      {!!switched.labels.length && <div className="muted small">{switched.labels.join(' · ')}</div>}
      {/* The action row (pattern 4): shown on hover and on focus within the tile, always where there is no hover. It is
          hidden by opacity only, so it keeps its place and its controls stay in the Tab order. */}
      <div className="tile-row">
        {!paper && !editing && allowed && dashboardId && resultSet && !stopped && !loading &&
          <DownloadButtons kind="dashboard" id={dashboardId} tile={item.id} />}
        {!paper && !editing && allowed && !!dashboardId && !busy && !stopped && !error &&
          !bindings.error && !rewritten.error && query && (sql ? !!query.sql : queryReady(item.report.query) && queryReady(query)) &&
          loaded && resultSet && JSON.stringify(loaded) === JSON.stringify(query) && resultSet.rawData().length > 0 &&
          <TileCsv dashboardId={dashboardId} dashboardUpdatedAt={dashboardUpdatedAt} item={item}
            resultSet={resultSet} loaded={loaded} cycle={cycle} />}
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
      {busy && <div className="loading-bar" aria-hidden="true" />}
      {busy && resultSet && <span className="visually-hidden" role="status">{strings.loading}</span>}
      {slow && (
        <div className="tile-slow" role="status">
          <span>{strings.slow}</span>
          <Button onClick={stop}>{strings.stopWaiting}</Button>
        </div>
      )}
      {compare && full.slow && <div role="status">Loading totals… <Button onClick={full.stop}>{strings.stopWaiting}</Button></div>}
      {compare && (full.error || full.stopped) && <div role="status">Showing filtered results only. <Button onClick={full.retry}>Retry totals</Button></div>}
      {!stopped && resultSet?.analysis?.label && <p className="muted small">{resultSet.analysis.label}</p>}
      <FilterReach warnings={[...mapping.warnings, ...switched.warnings]} />
      {body}
    </section>
  );
}

// A name or description field (fix round 1 of plan 2.0 package 3). Not being typed in, it shows `value`: the field's own
// change still to be saved, else the stored value, so a value read again (someone else's rename) shows at once. While it
// has focus it holds what the person types, and nothing replaces that text (no re-read, no failure of a change). On
// leaving, onLeave gets the text and what the field held when it got focus (dashboardChanges.js, fieldLeft).
function MetaInput({ value, onLeave, ...rest }) {
  const [draft, setDraft] = useState(null);
  const focusValue = useRef('');
  const dirty = draft !== null && draft !== focusValue.current;
  useUnloadWarning(dirty);
  return (
    <input
      {...rest}
      data-draft-field=""
      data-draft-dirty={dirty ? '' : undefined}
      value={draft ?? value}
      onFocus={() => {
        focusValue.current = value;
        setDraft(value);
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={(e) => {
        const text = e.target.value;
        setDraft(null);
        onLeave(text, focusValue.current);
      }}
    />
  );
}

const closedDelete = { open: false, busy: false, queued: false, error: '', waiting: null };

// A confirmed refusal discards the whole editor, including its draft, panels,
// queued intents and rejected edits. A later read always starts in view mode.
export default function Dashboard(props) {
  const [refused, setRefused] = useState(null);
  if (!refused) return <DashboardPage {...props} onRefused={setRefused} />;
  return (
    <div className="page">
      {isContentRefusal(refused.message) ? <ContentRefused title="dashboard" />
        : isRoleRefusal(refused.message) ? <NoAccess />
          : <ErrorState what={strings.loadFailed} message={refused.message} />}
      {refused.status !== 401 && <Button onClick={() => setRefused(null)}>Open dashboard again</Button>}
    </div>
  );
}

function DashboardPage({ id, navigate, tellUnsaved, chat, paper = false, draftGuard, onRefused }) {
  const [chatOpen, setChatOpen] = useState(false);
  const [highlight, setHighlight] = useState(false);
  const [drill, setDrill] = useState(null);
  const roleWrites = can('content.write');
  const path = `/api/dashboards/${id}`;
  const [d, setD] = useState(null);
  const writes = !paper && roleWrites && mayEdit(d);
  const current = useRef(null); // the dashboard as it is now, read by the queue when a change's turn comes
  const [selectedReport, selectReport] = useState('');
  const [reports, setReports] = useState(null);
  const [reportError, setReportError] = useState(null);
  const [reportAttempt, setReportAttempt] = useState(0);
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [transition, setTransition] = useState(false);
  const transitioning = useRef(false);
  const focusDraft = useRef(false);
  useEffect(() => {
    if (!transition && focusDraft.current) {
      focusDraft.current = false;
      document.querySelector('.dashboard-page .draft-state')?.focus();
    }
  }, [transition]);
  const generation = useRef(0);
  const [draftError, setDraftError] = useState('');
  const [history, setHistory] = useState(null);
  const historyRead = useRef(0);
  const closeHistory = () => { historyRead.current++; setHistory(null); };
  const [addingSwitch, setAddingSwitch] = useState('');
  const [addingFilter, setAddingFilter] = useState(false);
  const isEditing = writes && editing;
  const address = useDashboardView(id, d, isEditing, paper);
  useEffect(() => { setDrill(null); }, [address.view, isEditing]);
  const { view, change } = address;
  const { values, range: viewRange } = view;
  const [panelId, setPanelId] = useState(null);
  const [widgetId, setWidgetId] = useState(null);
  const [errors, setErrors] = useState({});
  // The errors as they are now, updated at once (not at the next render), so that a second click on "Try again" finds
  // the first one's mark (startRetry) and a change's end never works on an older copy.
  const errorsNow = useRef({});
  const [arrived, setArrived] = useState({ n: 0, key: null }); // the latest failure stored, to bring it into view
  const [pending, setPending] = useState({});
  const [toast, setToast] = useState({ id: 0, message: '' });
  const [del, setDel] = useState(closedDelete);
  const [shareOpen, setShareOpen] = useState(false);
  const [access] = useState(() => new AbortController());
  const queue = useRef(Promise.resolve());
  const focusedNote = useRef(null);
  const [queued, setQueued] = useState(0); // the tasks of the queue that have not ended
  const addRef = useRef(null);
  const shownIds = useRef([]);
  const alive = useRef(true); // false once the page is left: a request that ends later moves nobody anywhere
  const delAbort = useRef(null);
  const delPhase = useRef('idle'); // 'idle' | 'queued' | 'sending' | 'reread' (dashboardChanges.js, deleteCancel)
  const delWaitingNow = useRef(false);
  const focusAfter = useRef(null); // { button, places }: where focus goes when that button goes with its error (holdFocus)

  // A draft read can confirm a missing dashboard. Other requests can also
  // return 404 for a missing tile or version, or 403 for an invalid CSRF token.
  const refused = (e, reading = false) => {
    if (access.signal.aborted) return true;
    if (!(e.status === 401 || isContentRefusal(e.message) || isRoleRefusal(e.message)
      || (reading && [403, 404].includes(e.status)) || (e.status === 404 && e.message === 'Not found'))) return false;
    access.abort();
    delAbort.current?.abort();
    historyRead.current++;
    if (alive.current) onRefused(e);
    return true;
  };
  const show = (next) => {
    current.current = next;
    setD(next);
  };
  const updateErrors = (change) => {
    const next = change(errorsNow.current);
    if (next === errorsNow.current) return;
    errorsNow.current = next;
    setErrors(next);
  };
  // A conflict reread can unmount a focused textarea without a blur event.
  // Preserve the latest keystrokes, including edits newer than a queued save.
  useEffect(() => {
    const change = focusedNote.current;
    if (!d || !change || !noteEdit(d, change)?.missing) return;
    focusedNote.current = null;
    updateErrors(all => withError(all, {
      change, reread: true, message: 'The original note was removed while you were editing it.',
    }));
    setArrived(a => ({ n: a.n + 1, key: errorKey(change) }));
  }, [d]);
  // Every read of the dashboard: shown, and as it succeeded the page is current, so every "saved, but not reloaded" error
  // clears (clearReloads), whichever change's read it was.
  const readAgain = async (options) => {
    try {
      const next = await api.get(editing ? path + '/draft' : path, options || { signal: access.signal });
      options?.signal?.throwIfAborted();
      show(next);
      updateErrors(clearReloads);
      return next;
    } catch (e) {
      if (!options?.signal?.aborted) refused(e, true);
      throw e;
    }
  };
  const navigation = useRef(null);
  const load = () => {
    navigation.current?.abort();
    navigation.current = new AbortController();
    const signal = AbortSignal.any([navigation.current.signal, access.signal]);
    readAgain({ signal, dashboardNavigation: !editing })
      .catch(e => { if (!signal.aborted) setLoadError(e.message); });
  };
  useEffect(() => {
    alive.current = true;
    load();
    // A delete not yet sent (queued, or waiting for the sign-in service) when the page goes is dropped: nothing would
    // show it any more. One being sent runs to its end, and moves nobody (alive).
    return () => {
      alive.current = false;
      navigation.current?.abort();
      delAbort.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    selectReport('');
    setReports(null);
    setReportError(null);
    if (!isEditing) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, access.signal]);
    api.get('/api/reports', { signal }).then(list => {
      if (!signal.aborted) setReports(list);
    }).catch(error => {
      if (!signal.aborted) setReportError(error.message);
    });
    return () => controller.abort();
  }, [id, isEditing, reportAttempt, access]);

  // For the app around the page: a change in the queue, or one that failed and was not settled, is not loaded away (a change
  // that was saved and only not read again is). Left with changes still in the queue, it says so until they have ended.
  const unsaved = transition || queued > 0 || Object.values(errors).some((e) => !e.reloadOnly);
  const blocked = useDraftNavigation(draftGuard, isEditing, queue, errorsNow, unsaved);
  useEffect(() => { tellUnsaved(queue, unsaved); }, [unsaved, tellUnsaved]);
  useEffect(() => () => {
    const settle = () => {
      const last = queue.current;
      last.then(() => { if (queue.current === last) tellUnsaved(queue, false); else settle(); });
    };
    settle();
  }, [tellUnsaved]);

  // The panel's tile vanished (removed, here or by a reload): the panel closes and focus goes to the next tile's
  // Settings, else the previous one's, else "Add saved report…". The closing panel's own effects run first, so this wins.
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

  // A failure that arrives is brought into view where it is shown (under the header, under the toolbar or in the panel),
  // wherever the person has scrolled to; nothing moves when it is already in view. Below 768 px an open panel covers the
  // page, so one shown under the header is then behind the panel, and is seen once the panel is closed.
  useEffect(() => {
    if (!arrived.key) return;
    document.querySelector(`[data-error~="${CSS.escape(arrived.key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [arrived]);

  // The focused "Dismiss" or "Try again" was removed with its error (holdFocus): focus goes to the first place noted then
  // that is still on the page, unless it has already gone somewhere else (then nothing moves).
  useEffect(() => {
    const held = focusAfter.current;
    if (!held || held.button.isConnected) return;
    focusAfter.current = null;
    const now = document.activeElement;
    if (now && now !== document.body) return;
    held.places.find((el) => el?.isConnected && !el.disabled)?.focus({ preventScroll: true });
  }, [errors]);

  // Below 1200 px the open panel lies over the right side of the page: its tile is scrolled into view.
  useEffect(() => {
    if (panelId === null || window.matchMedia('(min-width: 1200px)').matches) return;
    document.querySelector(`[data-tile="${panelId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [panelId]);

  const presentation = usePresentation(Boolean(d));
  const { presenting } = presentation;
  const [cycle, setCycle] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const refresh = d?.layout?.refresh;
  useEffect(() => {
    if (!chat || isEditing || presenting || shareOpen || history || drill) setChatOpen(false);
  }, [chat, isEditing, presenting, shareOpen, history, drill]);
  const pause = paper || transition || isEditing || unsaved || shareOpen;
  useEffect(() => {
    if (pause || !refresh) return;
    return scheduleRefresh(refresh, async (signal) => {
      // Re-check sharing before refreshing. Only tiles still present and readable get a new query.
      try {
        const next = await api.get(path, { signal });
        if (signal.aborted) return;
        current.current = next;
        setD(next);
        setCycle(n => n + 1);
        setRefreshFailed(false);
      } catch (e) {
        if (signal.aborted) return;
        if (!refused(e, true)) setRefreshFailed(true);
      }
    });
  }, [path, refresh, pause]);

  if (loadError && !d) {
    return (
      <div className="page">
        <ErrorState what={strings.loadFailed} message={loadError} onRetry={() => { setLoadError(null); load(); }} />
      </div>
    );
  }
  if (!d) return <div className="page wide"><Skeleton lines={4} block /></div>;

  // ---- The save queue ------------------------------------------------------------------------------------------------
  const enqueue = (task) => {
    setQueued((n) => n + 1);
    const next = queue.current.then(() => {
      if (!access.signal.aborted) return task();
    }).catch(() => {}).finally(() => setQueued((n) => n - 1));
    queue.current = next;
    return next;
  };
  const say = (message) => setToast((t) => ({ id: t.id + 1, message }));
  const send = (request) => {
    if (request.method === 'PUT') return api.put(request.path, request.body, { signal: access.signal });
    if (request.method === 'POST') return api.post(request.path, request.body, { signal: access.signal });
    if (request.method === 'DELETE') return api.del(request.path);
    throw new TypeError(`Unknown method ${request.method}`);
  };
  // The report a change is about, by name, for an error shown away from its place: the tile's report, or the report added.
  const labelOf = (change) => {
    if (change.kind === 'meta') return '';
    if (change.kind === 'layout') {
      const tile = current.current.items.find((item) => 'tile-' + item.id === change.widgetId);
      return tile ? nameOf(tile) : '';
    }
    if (change.kind === 'add') return reports?.find((c) => c.id === change.reportId)?.name || '';
    const item = current.current?.items.find((i) => i.id === change.itemId);
    return item ? nameOf(item) : '';
  };
  // A failure is stored under its thing's key (replacing an older failure of the same thing) and brought into view.
  const failed = (error) => {
    updateErrors((all) => withError(all, error));
    setArrived((a) => ({ n: a.n + 1, key: errorKey(error.change) }));
  };
  // Read the dashboard after a saved change. A failure is shown where the change was made, and its "Try again" repeats only
  // this read; any later successful read clears every such error (the page is up to date again).
  const reload = async (change, label) => {
    try {
      await readAgain();
    } catch (e) {
      failed({ change, label, reloadOnly: true, message: e.message });
    }
  };

  /** Queue one change: sent after the changes before it, built from the dashboard as it is when its turn comes. */
  const save = (change, { rereadFirst = false, retryOf = null, label = labelOf(change), createCopy = false } = {}) => {
    if (transitioning.current || !isEditing) return;
    const atGeneration = generation.current;
    const key = pendingKey(change);
    // What the control shows until the change is settled (saved, failed or found unneeded). A later change of the same
    // control replaces it, and only the latest one's end clears it. A retry shows its value only once it goes ahead, so a
    // newer change's value stays shown while the retry waits for its turn.
    const token = {};
    const mark = () => key && setPending((p) =>
      retryOf && p[key] ? p : { ...p, [key]: { value: pendingValue(change), token } });
    if (!retryOf) mark();
    const done = () => key && setPending((p) => {
      if (p[key]?.token !== token) return p;
      const { [key]: gone, ...rest } = p;
      return rest;
    });
    const copyId = retryOf?.copyId ?? (createCopy ? crypto.randomUUID() : undefined);
    const fail = (error) => failed({ change, label, copyId, ...error });
    // A retry goes ahead only while the error it was started from is still the one under its key (retryWanted): asked when
    // its turn comes and again after its read, right before its request is sent. Cancelled, it sends nothing, shows no
    // toast and leaves the errors as they are.
    const wanted = () => !retryOf || retryWanted(errorsNow.current, errorKey(change), retryOf);
    return enqueue(async () => {
      try {
        if (!wanted()) return;
        if (atGeneration !== generation.current) {
          done();
          fail({ reread: true, message: 'The draft changed in another session. Review this edit before trying again.' });
          return;
        }
        if (rereadFirst) {
          try {
            await readAgain();
          } catch (e) {
            if (!wanted()) return;
            done();
            fail({ reread: false, message: e.message });
            return;
          }
          if (!wanted()) return;
        }
        if (retryOf) mark();
        const before = current.current;
        const { request, conflict } = queuedRequest(before, change, copyId, createCopy);
        if (conflict) {
          done();
          fail({ reread: true, message: conflict });
          return;
        }
        if (!request) {
          // Already in effect (a "Try again" after the dashboard was read again, a tile already gone): nothing to send.
          done();
          updateErrors((all) => clearDone(all, change));
          return;
        }
        let answer;
        try {
          answer = await send(draftRequest(Number(id), before.revision, request));
        } catch (e) {
          // Adding a report can be refused on the report itself. Ask for the
          // draft in that case before deciding whether the editor lost access.
          if (change.kind !== 'add' && refused(e)) return;
          if (e.status === 409) generation.current++;
          // Read the dashboard again before "Try again" is offered, so the page shows the saved state.
          let again = null;
          try {
            again = await readAgain();
          } catch { /* Said in the error below. */ }
          done();
          fail({
            reread: Boolean(again),
            landed: Boolean(again) && change.kind === 'add' && addLanded(before, again, change.reportId),
            message: e.message,
          });
          return;
        }
        done();
        updateErrors((all) => clearDone(all, change));
        say(change.kind === 'meta' ? strings.saved[change.field] : strings.saved[change.kind]);
        show(answer);
        setDraftError('');
      } finally {
        // A retry that ended without clearing or replacing its error (an unexpected exception) can be started again.
        if (retryOf) updateErrors((all) => retryEnded(all, errorKey(change), retryOf));
      }
    });
  };
  // Before "Dismiss" or "Try again" can remove the focused button with its error: note where focus goes then (the effect
  // on `errors`). The next error of that place, else the one before it; then, in the panel, its close button (focus stays
  // in the panel, so Escape still closes it); elsewhere the controls before the errors, nearest first. Only when the
  // button has focus; nothing is noted otherwise.
  const holdFocus = (key) => {
    const block = document.querySelector(`[data-error~="${CSS.escape(key)}"]`);
    const button = document.activeElement;
    if (!block || !button || !block.contains(button)) return;
    const reachable = (root) => [...root.querySelectorAll('button, a[href], input, select, textarea')]
      .filter((el) => !el.disabled && el.getClientRects().length > 0);
    const list = block.parentElement;
    const others = [...list.children].filter((el) => el !== block);
    const later = others.filter((el) => block.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const earlier = others.filter((el) => !later.includes(el)).reverse();
    const places = [...later, ...earlier].map((el) => reachable(el)[0]);
    const panel = block.closest('aside');
    if (panel) {
      places.push(panel.querySelector('.side-panel-head button'));
    } else {
      const page = block.closest('.dashboard-page') || document.body;
      places.push(...reachable(page)
        .filter((el) => !el.closest('aside') && (el.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING))
        .reverse());
    }
    focusAfter.current = { button, places };
  };
  // "Try again": queued at most once per error (startRetry); the error stays, marked, until the retry's own outcome.
  const retryError = (key, createCopy = false) => {
    const next = startRetry(errorsNow.current, key);
    if (!next) return;
    holdFocus(key);
    updateErrors(() => next);
    const marked = next[key];
    if (marked.reloadOnly) {
      enqueue(async () => {
        try {
          // Cancelled as a save's retry is (retryWanted): a successful read meanwhile, or Dismiss, already settled it.
          if (!retryWanted(errorsNow.current, key, marked)) return;
          await reload(marked.change, marked.label);
        } finally {
          updateErrors((all) => retryEnded(all, key, marked));
        }
      });
    } else {
      save(marked.change, { rereadFirst: !marked.reread, retryOf: marked, label: marked.label, createCopy });
    }
  };
  const dismissError = (keys) => {
    holdFocus(keys[0]);
    updateErrors((all) => keys.reduce((rest, key) => withoutError(rest, key), all));
  };

  // ---- The fields ----------------------------------------------------------------------------------------------------
  const fieldValue = (field) => {
    const p = pending[pendingKey({ kind: 'meta', field })];
    return p ? p.value : (d[field] ?? '');
  };
  const leaveField = (field) => (text, focusValue) => {
    if (fieldLeft(field, text, focusValue)) save({ kind: 'meta', field, value: text });
  };
  const savedRange = d.date_range || null;
  let shownRange = savedRange;
  const rangePending = pending[pendingKey({ kind: 'meta', field: 'date_range' })];
  if (isEditing && rangePending) shownRange = rangePending.value;
  else if (!isEditing && viewRange !== undefined) shownRange = viewRange;
  const chooseRange = (value) => {
    if (isEditing) {
      save({ kind: 'meta', field: 'date_range', value: value || null });
      return;
    }
    // Choosing the saved value again removes the mark.
    change({ range: (value || null) === savedRange ? undefined : value || null });
  };
  const marked = !isEditing && viewChanged(viewRange, savedRange);

  // ---- The delete dialog ---------------------------------------------------------------------------------------------
  const confirmDelete = () => {
    if (del.waiting) {
      del.waiting.run();
      return;
    }
    if (delPhase.current === 'queued' || delPhase.current === 'sending') return;
    // A read after an earlier failure that still waits for the sign-in service is dropped: this attempt reads again itself.
    delAbort.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    delAbort.current = controller;
    delPhase.current = 'queued';
    setDel((s) => ({ ...s, busy: true, queued: true, error: '' }));
    // Called by api.js synchronously when the request starts waiting (run, { automatic }) and stops (null).
    const onWait = (run, info) => {
      delWaitingNow.current = Boolean(run);
      setDel((s) => ({ ...s, waiting: run ? { run, automatic: Boolean(info?.automatic) } : null }));
    };
    // In the save queue: no save crosses the delete. Until its turn comes, Cancel drops it (the dialog stays cancelable).
    enqueue(async () => {
      if (signal.aborted) return; // cancelled, or the page left, before its turn: never sent
      delPhase.current = 'sending';
      setDel((s) => ({ ...s, queued: false }));
      try {
        await api.del(path, { signal, onWait });
      } catch (e) {
        delWaitingNow.current = false;
        if (e?.name === 'AbortError') {
          // Cancelled while it waited: nothing was sent that the platform acted on. The dialog closes; the page works on.
          delPhase.current = 'idle';
          setDel(closedDelete);
          return;
        }
        // The failure is shown at once, and the dialog is no longer busy, so Cancel works while the dashboard is read
        // again (that read takes the same signal: Cancel drops it while it waits for the sign-in service).
        delPhase.current = 'reread';
        setDel((s) => ({ ...s, busy: false, queued: false, waiting: null, error: e.message }));
        try {
          await readAgain({ signal });
        } catch (again) {
          // A dashboard that is gone was deleted after all.
          if (again?.status === 404 && alive.current) navigate('#/dashboards');
        } finally {
          if (delAbort.current === controller && delPhase.current === 'reread') delPhase.current = 'idle';
        }
        return;
      }
      delPhase.current = 'idle';
      delWaitingNow.current = false;
      if (alive.current) navigate('#/dashboards');
    });
  };
  const cancelDelete = () => {
    const action = deleteCancel(delPhase.current, delWaitingNow.current);
    if (action === 'ignore') return; // Being sent: the dialog shows it busy, and the outcome follows.
    if (action === 'abort') {
      delAbort.current?.abort();
      if (delPhase.current !== 'sending') delPhase.current = 'idle';
    }
    setDel(closedDelete);
  };
  let deleteNotice = del.error ? `${strings.deleteFailed}: ${del.error}` : '';
  if (del.waiting) deleteNotice = del.waiting.automatic ? strings.deleteWaitingAutomatic : strings.deleteWaiting;

  // ---- Edit mode -----------------------------------------------------------------------------------------------------
  const panelItem = isEditing && panelId !== null ? d.items.find((i) => i.id === panelId) : null;
  const panelIndex = panelItem ? d.items.indexOf(panelItem) : -1;
  const layout = d.layout;
  // The older width/order endpoints repack the entire dashboard into two columns.
  const simpleLayout = !layout || layout.widgets.every(w => w.type === 'chart'
    && [6, 12].includes(w.position.w) && w.position.h === 4);
  const selectedId = panelItem ? 'tile-' + panelItem.id : widgetId;
  const entry = isEditing && selectedId && layout ? [...walk(layout.widgets)].find(({ widget }) => widget.id === selectedId) : null;
  const panelOpen = Boolean(panelItem || entry);
  const closeSettings = () => { setPanelId(null); setWidgetId(null); };
  const openSettings = (itemId) => { closeHistory(); setShareOpen(false); setWidgetId(null); setPanelId(itemId); };
  const openWidget = (id) => { closeHistory(); setShareOpen(false); setPanelId(null); setWidgetId(id); };
  const renderChart = (widget, item, height) => {
    const shared = { item, editing: isEditing, settingsOpen: Boolean(panelItem) && panelItem.id === item.id, onSettings: openSettings };
    return hasReport(item)
      ? <Tile dashboardId={address.temporary || d.published_version === 0 ? null : id} dashboardUpdatedAt={d.updated_at}
          paper={paper} highlight={highlight && !isEditing} onDrill={!paper && !isEditing && !shareOpen
          ? source => setDrill({ ...source, tile: widget?.id }) : undefined} cycle={cycle} view={view} widget={widget}
          onPick={!paper && !isEditing && layout?.crossFilter && widget?.crossFilter !== false
            ? pick => change({ cross: new Map(view.cross).set(widget.id, [pick]) }) : undefined}
          key={item.id} {...shared} dateRange={shownRange} writes={roleWrites} title={widget?.title} height={height} />
      : <UnsharedTile key={item.id} {...shared} />;
  };
  const openHistory = async () => {
    const ticket = ++historyRead.current;
    closeSettings();
    setShareOpen(false);
    setHistory({ versions: null });
    try {
      const versions = await api.get(path + '/versions', { signal: access.signal });
      if (ticket === historyRead.current) setHistory({ versions });
    } catch (e) {
      if (!refused(e, true) && ticket === historyRead.current) setHistory({ versions: null, error: e.message });
    }
  };

  // Save-on-blur may have queued an update in this same event. Wait for its
  // revision before switching views. Never publish after a failed save.
  const changeVersion = (action, number) => {
    if (transitioning.current) return;
    focusDraft.current = action !== 'view';
    transitioning.current = true;
    setTransition(true);
    setDraftError('');
    const revision = current.current.revision;
    return enqueue(async () => {
      try {
        if (!alive.current) return;
        if (Object.keys(errorsNow.current).length) {
          setDraftError('Resolve or dismiss the failed changes before continuing.');
          return;
        }
        const switching = action === 'edit' || action === 'view';
        if (!switching && revision !== current.current.revision) {
          setDraftError('The draft changed. Review it and confirm again.');
          return;
        }
        const next = switching
          ? await api.get(action === 'edit' ? path + '/draft' : path, { signal: access.signal })
          : await send(action === 'publish' ? publishRequest(Number(id), revision) : restoreRequest(Number(id), revision, number));
        if (!alive.current) return;
        closeHistory();
        closeSettings();
        setAddingFilter(false);
        setAddingSwitch('');
        setShareOpen(false);
        show(next);
        if (switching) setEditing(action === 'edit');
        else say(action === 'publish' ? 'Published version ' + next.published_version + '.'
          : number === next.published_version ? 'Draft reset to the published version.' : 'Version ' + number + ' restored to draft.');
      } catch (e) {
        if (refused(e, action === 'edit' || action === 'view')) return;
        if (e.status === 409) {
          closeHistory();
          try { await readAgain(); setDraftError('Another editor changed the draft. Review the latest revision before continuing.'); }
          catch { setDraftError('The draft changed. Reload this page before continuing.'); }
        } else {
          const message = e.message || 'Could not load the dashboard version.';
          setDraftError(message);
          setHistory(previous => previous ? { ...previous, error: message } : null);
        }
      } finally {
        transitioning.current = false;
        setTransition(false);
      }
    });
  };
  const toggleEditing = () => changeVersion(editing ? 'view' : 'edit');
  // Where each error is shown now (errorPlace): its own place while that is on screen, otherwise under the header.
  const where = { editing: isEditing, panelItemId: panelItem ? panelItem.id : null };
  const placed = (place) => Object.entries(errors).filter(([, e]) => errorPlace(e, where) === place);
  const headerErrors = [
    ...META.map((f) => [`meta:${f}`, errors[`meta:${f}`]]).filter(([, e]) => e),
    ...placed('header').filter(([, e]) => e.change.kind !== 'meta'),
  ];
  const errorBlock = ([key, error]) => {
    const outside = errorPlace(error, where) !== errorHome(error.change);
    const what = errorWhat(error, strings, outside);
    const note = !error.reloadOnly && noteEdit(d, error.change, error.copyId);
    const extra = [error.landed && strings.addLanded, !error.reloadOnly && !error.reread && strings.rereadFailed].filter(Boolean);
    return (
      <div key={key} data-error={key} onFocus={() => holdFocus(key)}>
        <ErrorState
          what={what}
          message={[error.message, ...extra].join(' ')}
          retrying={Boolean(error.retrying)}
          onRetry={() => retryError(key)}
          onDismiss={() => dismissError([key])}
          dismissLabel={error.reloadOnly ? undefined : 'Discard edit'}
        />
        {!error.reloadOnly && error.change.kind === 'meta' &&
          <p className="small">Your unsaved value <strong>{error.change.value || '(empty)'}</strong></p>}
        {note && <div className="field">
          <label>Unsaved Markdown
            <textarea readOnly rows={4} value={note.markdown} />
          </label>
          {note.canCreate && isEditing && <div className="row">
            <span>The original note was removed.</span>
            <Button disabled={Boolean(error.retrying)} onClick={() => retryError(key, true)}>Save as new note</Button>
          </div>}
        </div>}
      </div>
    );
  };
  // The errors of one place. Role refusals there are one line (R5's NoAccess, announced as an alert like an ErrorState)
  // with one Dismiss for all of them, where the first of them would be: the role applies to every change alike.
  const errorBlocks = (list) => {
    const refused = list.filter(([, e]) => isRoleRefusal(e.message)).map(([key]) => key);
    return list.map((entry) => {
      if (!isRoleRefusal(entry[1].message)) return errorBlock(entry);
      if (entry[0] !== refused[0]) return null;
      return (
        <div key="role-refusals" data-error={refused.join(' ')} onFocus={() => holdFocus(refused[0])} className="row" role="alert">
          <NoAccess compact />
          <Button variant="link" onClick={() => dismissError(refused)}>{strings.dismiss}</Button>
        </div>
      );
    });
  };
  const toolbarErrors = placed('toolbar');
  const panelErrors = placed('panel');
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

  const canChat = chat && !address.loading && !paper && !presenting && !isEditing && !panelOpen && !shareOpen && !history && !drill;
  const showChat = Boolean(canChat && chatOpen);
  return (
    <div aria-busy={transition} inert={transition} className={`page wide dashboard-page${presenting ? ' dashboard-presenting' : ''}${panelOpen || shareOpen || history || drill || showChat ? ' with-panel' : ''}`}>
      <PageHeader
        crumbs={paper || presenting ? [] : CRUMBS}
        title={d.name}
        heading={isEditing && (
          <MetaInput
            className="title-input"
            aria-label={strings.name}
            value={fieldValue('name')}
            onLeave={leaveField('name')}
          />
        )}
        controls={paper ? <span>{shownRange || strings.asSaved}</span> : (
          <>
            {!isEditing && !presenting && !address.temporary && d.published_version !== 0 && <DownloadButtons kind="dashboard" id={id} />}
            {canChat && <Button aria-expanded={showChat} onClick={() => setChatOpen(!chatOpen)}>Ask AI</Button>}
            {!isEditing && !presenting && !address.temporary && <Button href={location.hash.replace('#/dashboards/', '#/print/dashboards/')}>Print view</Button>}
            {!isEditing && !presenting && d.published_version !== 0 && <ExportContent id={id} />}
            <Field label={strings.dateRange} inline>
              <select value={shownRange || ''} onChange={(e) => chooseRange(e.target.value)}>
                <option value="">{strings.asSaved}</option>
                {DATE_RANGES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
              </select>
            </Field>
            {!isEditing && !shareOpen && (
              <Button ref={presentation.button} onClick={presentation.toggle} aria-pressed={presenting}>
                {presenting ? strings.exitPresentation : strings.present}
              </Button>
            )}
            {marked && (
              <span className="view-changed">
                <Badge title={strings.viewChangedTitle}>{strings.viewChanged}</Badge>
                <Button variant="link" onClick={() => change({ range: undefined })}>{strings.resetView}</Button>
              </span>
            )}
          </>
        )}
        primary={!presenting && writes && <Button disabled={transition} onClick={toggleEditing}>{editing ? strings.done : strings.edit}</Button>}
        share={!paper && !drill && !presenting && mayShare(d, roleWrites) && <Button onClick={() => { closeHistory(); closeSettings(); setShareOpen(true); }}>Share</Button>}
        more={isEditing && mayManage(d) ? [{
          id: 'delete',
          label: strings.deleteDashboard,
          danger: true,
          onSelect: () => setDel({ ...closedDelete, open: true }),
        }] : []}
      />
      <SidePanel open={showChat} title="Chat" onClose={() => setChatOpen(false)}>
        {showChat && <Chat compact aiProvider={chat.aiProvider} rowLimit={chat.rowLimit} retentionDays={chat.retentionDays} dashboard={chatDashboard(d, view)}
          revision={view} onApply={proposal => address.previewChange(chatChange(d, view, proposal))} />}
      </SidePanel>
      {draftError && <p role="alert" className="draft-notice">{draftError}</p>}
      {!isEditing && writes && (d.unpublished || d.published_version === 0) && (
        <p className="draft-notice">{d.published_version
          ? 'You are viewing the published dashboard. Choose Edit to continue the saved draft.'
          : 'Draft preview. Readers can open this dashboard after you publish it.'}</p>
      )}
      {!isEditing && layout?.timeZone && <p className="muted small">{strings.timeZone} · {layout.timeZone}</p>}
      {refresh && !pause && refreshFailed && <p role="status">{strings.refreshFailed}</p>}
      {blocked && <p role="alert" className="draft-notice">
        Still editing. Retry or discard the unsaved changes before leaving.
      </p>}
      {headerErrors.length > 0 && <div className="save-errors">{errorBlocks(headerErrors)}</div>}
      {isEditing && (
        <div className="toolbar">
          <MetaInput
            className="grow"
            aria-label={strings.description}
            placeholder={strings.description}
            value={fieldValue('description')}
            onLeave={leaveField('description')}
          />
          {reportError && (isRoleRefusal(reportError) ? <NoAccess compact /> :
            <ErrorState what="Saved reports could not be loaded" message={reportError}
              onRetry={() => setReportAttempt(n => n + 1)} />)}
          <select
            ref={addRef}
            disabled={!reports}
            aria-busy={!reports && !reportError}
            aria-label={strings.addReportLabel}
            value={selectedReport}
            onChange={e => selectReport(e.target.value)}
          >
            <option value="">{!reports && !reportError ? 'Loading saved reports…' : strings.addReport}</option>
            {reports?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <Button disabled={!reports || !selectedReport} onClick={() => {
            const report = reports?.find(x => String(x.id) === selectedReport);
            if (report) save({ kind: 'add', reportId: report.id, width: addWidth(report) });
            selectReport('');
            addRef.current?.focus();
          }}>Add report</Button>
          <Button href="#/explore">{strings.newReport}</Button>
          {layout && <>
            <WidgetTools save={save} />
            <Button onClick={() => { setAddingSwitch(''); setAddingFilter(!addingFilter); }}>Add filter</Button>
            <select aria-label="Add switcher" value="" onChange={event => {
              setAddingFilter(false);
              setAddingSwitch(event.target.value);
            }}>
              <option disabled value="">Add switcher…</option>
              <option value="time-grain">Time grain</option>
              <option value="field-switcher">Field switcher</option>
            </select>
            <label><input type="checkbox" checked={layout.crossFilter}
              onChange={e => { save({ kind: 'layout', op: 'crossFilter', value: e.target.checked }); }} />
              Cross-filter charts</label>
            <Field label={strings.refresh} inline>
              <select aria-label={strings.refresh} value={refresh ?? ''}
                onChange={e => save({ kind: 'layout', op: 'refresh', value: Number(e.target.value) || null })}>
                <option value="">{strings.refreshOff}</option>
                {refreshOptions.map(([seconds, label]) => <option key={seconds} value={seconds}>{label}</option>)}
              </select>
            </Field>
            <Field label={strings.timeZone} inline>
              <select aria-label={strings.timeZone} value={layout.timeZone ?? ''}
                onChange={e => save({ kind: 'layout', op: 'timeZone', value: e.target.value || null })}>
                <option value="">{strings.asSaved}</option>
                {zoneOptions(currentMe()?.timeZones ?? ['UTC'], layout.timeZone).map(zone =>
                  <option key={zone} value={zone}>{zone}</option>)}
              </select>
            </Field>
            <LayoutFile dashboard={d} disabled={unsaved} onImport={next => {
              save({ kind: 'layout', op: 'replace', layout: next });
            }} />
          </>}
        </div>
      )}
      {isEditing && <DraftBar key={"draft-" + d.revision} dashboard={d} busy={unsaved}
        onPublish={() => changeVersion('publish')} onDiscard={() => changeVersion('restore', d.published_version)}
        onHistory={openHistory} />}
      {isEditing && history && <HistoryPanel key={"history-" + d.revision} versions={history.versions} current={d.published_version}
        error={history.error} retry={openHistory} busy={unsaved} onClose={closeHistory}
        onRestore={number => changeVersion('restore', number)} />}
      {isEditing && writes && <SlugEditor id={id} slug={d.slug} onSaved={slug => show({ ...current.current, slug })} />}
      {isEditing && addingSwitch && <SwitcherForm key={addingSwitch} type={addingSwitch} cubes={view.cubes}
        onCancel={() => setAddingSwitch('')} onSave={config => {
          save({ kind: 'layout', op: 'insert', widget: {
            ...config, id: crypto.randomUUID(), position: { x: 0, y: 0, w: 6, h: 3 },
          } });
          setAddingSwitch('');
        }} />}
      {isEditing && addingFilter && <AddDashboardFilter items={d.items} onCancel={() => setAddingFilter(false)}
        onAdd={filter => {
          save({ kind: 'layout', op: 'insert', widget: {
            ...filter, type: 'filter', id: crypto.randomUUID(), position: { x: 0, y: 0, w: 6, h: 3 },
          } });
          setAddingFilter(false);
        }} />}
      {!paper && !isEditing && layout?.crossFilter && <p className="muted small">
        Select a chart point to filter other reports from the same cube. {!address.temporary && 'Selections appear in the address.'}
      </p>}
      {address.notice && (
        <div className="row" role="status" data-view-notice>
          {address.notice}
          <Button variant="link" onClick={address.dismiss}>Dismiss</Button>
        </div>
      )}
      {!isEditing && !paper && !presenting && !address.loading && (
        <div className="row view-tools">
          {address.temporary ? <>
            <span role="status">Temporary chat view · Changes stay in this tab until reset or reload. Reset to print or download the original view.</span>
            <Button onClick={address.resetPreview}>Reset chat view</Button>
          </> : <PresetsMenu key={id} id={id} view={address.encoded} apply={address.applyPreset} canWrite={roleWrites}
            canEdit={writes && !currentMe()?.viewAs} privateAllowed={!currentMe()?.viewAs} />}
          {!address.temporary && d.published_version !== 0 && typeof d.updated_at === 'string' &&
            !currentMe()?.viewAs && !currentMe()?.governed &&
            <ReportDelivery dashboard={d} view={address.encoded} dashboardView={view} />}
          {layout?.crossFilter && <label><input type="checkbox" checked={highlight}
            onChange={e => setHighlight(e.target.checked)} /> Highlight matches</label>}
        </div>
      )}
      <ViewChips view={view} change={change} paper={paper} />
      {toolbarErrors.length > 0 && <div className="save-errors">{errorBlocks(toolbarErrors)}</div>}
      {!isEditing && d.description && <p className="muted">{d.description}</p>}
      {(layout?.widgets.length ?? d.items.length) === 0 && (
        <EmptyState message={writes ? (isEditing ? strings.emptyEditing : strings.emptyWrites) : strings.emptyRead} />
      )}
      {address.loading ? (
        address.error
          ? <ErrorState what="Dashboard fields could not be loaded" message={address.error} onRetry={address.retry} />
          : <Skeleton lines={4} block />
      ) : layout ? (
        <DashboardCanvas
          focusedNote={focusedNote}
          layout={layout}
          items={d.items}
          paper={paper}
          activeTabs={isEditing ? undefined : view.activeTabs}
          onTabChange={(group, tab) => change({ activeTabs: new Map(view.activeTabs).set(group, tab) })}
          editing={isEditing}
          save={save}
          onSettings={openWidget}
          renderControl={widget => widget.type !== 'filter' ? (
            <fieldset disabled={paper || isEditing} className="switch-control">
              <SwitcherControl widget={widget} visible={view.visible}
                value={view.choices.has(widget.id) ? view.choices.get(widget.id) : widget.default}
                onChange={value => {
                  const choices = new Map(view.choices);
                  if (value === undefined) choices.delete(widget.id);
                  else choices.set(widget.id, value);
                  change({ choices, cross: new Map() });
                }} />
            </fieldset>
          ) : (
            <fieldset disabled={paper || isEditing} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              {widget.defaultFrom && !values.has(widget.id) &&
                <small>{currentMe()?.country ? 'From your profile' : 'Your profile has no country'}</small>}
              <DashboardControl widget={view.controls.find(c => c.id === widget.id) ?? widget} type={view.fields.get(widget.member)}
                values={values.get(widget.id) ?? view.controls.find(c => c.id === widget.id)?.values ?? widget.values}
                onReset={() => { const next = new Map(values); next.delete(widget.id); change({ values: next }); }}
                onChange={next => {
                  if (widget.defaultFrom && !values.has(widget.id) && next.length === 1 && next[0] === currentMe()?.country) return;
                  change({ values: new Map(values).set(widget.id, next) });
                }} />
            </fieldset>
          )}
          renderChart={renderChart}
        />
      ) : (
        <div className="dash-grid">{d.items.map((item) => renderChart(null, item))}</div>
      )}
      {drill && !drill.open && !isEditing && <ValueMenu source={drill} onClose={() => setDrill(null)}
        onFilter={view.sources.has(drill.tile) ? pick => {
          change({ cross: new Map(view.cross).set(drill.tile, [pick]) });
          setDrill(null);
        } : undefined}
        onDrill={() => setDrill({ ...drill, open: true })} />}
      {drill?.open && !isEditing && <DrillPanel source={drill} onClose={() => setDrill(null)} />}
      <SidePanel
        open={panelOpen}
        focusKey={selectedId}
        title={panelItem ? strings.settingsFor(nameOf(panelItem)) : strings.settingsFor(entry?.widget.type || '')}
        onClose={closeSettings}
      >
        {panelItem && (
          <>
            {simpleLayout && <>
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
            </>}
            <div className="panel-remove">
              <Button variant="danger" onClick={() => save({ kind: 'remove', itemId: panelItem.id })}>{strings.remove}</Button>
              <p className="muted small">{strings.removeNote}</p>
            </div>
            {panelErrors.length > 0 && <div className="save-errors">{errorBlocks(panelErrors)}</div>}
          </>
        )}
        {entry && <WidgetSettings key={entry.widget.id} entry={entry} widgets={layout.widgets} save={save} items={d.items} cubes={view.cubes || []} />}
      </SidePanel>
      <Dialog
        open={del.open}
        title={strings.deleteDashboard}
        danger
        busy={del.busy && !del.waiting}
        cancelable={del.queued && !del.waiting}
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
      <SharePanel unpublished={d.published_version === 0} kind="dashboard" id={id} open={shareOpen} onClose={() => setShareOpen(false)} />
    </div>
  );
}
