import useNarrow from '../ui/useNarrow.js';
import { takeChatDraft } from '../components/chatExplore.js';
import { addToDraft } from '../components/workbookActions.js';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, can, cubeApi, currentMe, loadMeta, shown, viewOf } from '../api.js';
import CalculatedFields from '../components/result/CalculatedFields.jsx';
import ResultSettings from '../components/result/ResultSettings.jsx';
import { resultOptions } from '../components/result/options.js';
import ResultTools from '../components/result/ResultTools.jsx';
import Recommendation from '../components/charts/Recommendation.jsx';
import { settingsOf } from '../components/charts/registry.js';
import ChartStyle from '../components/charts/ChartStyle.jsx';
import TableSettings from '../components/table/TableSettings.jsx';
import Chart, { DataTable, VIZ_TYPES, describe } from '../components/Chart.jsx';
import { deleteCancel, queryReady } from '../components/dashboardChanges.js';
import {
  OPERATORS, addFilter, afterSave, commitFilter, copyName, customRange, emptyQuery, filterText, holdsChoices, keptAsStored, limitField,
  matchesSearch, memberKind, newBody, noValue, normalize, queryToStore, removeFilter, resultShown, saveAction, saveBody,
  setLimit, setSortDirection, setSortMember, setTime, sortEntry, sortable, suggestName, toCubeQuery, toggleMember,
  unsavedChanges, updateFilter, withCurrent,
} from '../components/exploreQuery.js';
import SqlWorkspace, { asFields } from '../components/explore/SqlWorkspace.jsx';
import { asSql, equivalent } from '../components/explore/semanticSql.js';
import { SQL_PERMISSION, isSqlReport } from '../components/reportQuery.js';
import { createBody, isContentRefusal, mayEdit, mayShare } from '../components/sharing/contentAccess.js';
import ContentRefused from '../components/sharing/ContentRefused.jsx';
import { creationChoice } from '../components/sharing/sharing.js';
import CreateAccess from '../components/sharing/CreateAccess.jsx';
import SharePanel from '../components/sharing/SharePanel.jsx';
import useCubeQuery, { newRequestId, usedPreAggregations } from '../components/useCubeQuery.js';
import { DATE_RANGES, GRANULARITIES } from '../format.js';
import Badge from '../ui/Badge.jsx';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import Icon from '../ui/icons.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import Tabs from '../ui/Tabs.jsx';
import Toast from '../ui/Toast.jsx';

// Explore in three columns (plan 2.0 package 4, task 2.0.4; pattern 6): the fields (left), the result with its tabs
// (middle), the design panel (right). The presentation choices of D-2.0-d are the plan's, taken for the owner.
//
// - SQL editing is isolated from the fields editor. A conversion starts a new report.
// - What is stored does not change: a report is name, description, query and viz (the type). The query rules are pure
//   functions in components/exploreQuery.js. A saved report's query is stored, run and shown as loaded until the person
//   changes its fields, time settings, filters, sort or row limit (queryToStore); every save carries the description as
//   loaded, and "Save as new" copies it.
// - A new report is named in the save dialog (the one dialog that holds a field; ui/Dialog.jsx). Its POST takes `signal`
//   and `onWait`, so Cancel drops it while it waits for the sign-in service. The page then moves to the report's address.
//   App.jsx mounts a new page there (it keys the page by the id, and does not change): the value `handoff` below, read
//   once by that mount, gives it the saved report, the toast, both tabs and the model, so the report is not read again and
//   no skeleton shows. The search is cleared and the result is loaded again.
// - A saved report: the editable name in the header, "Save" without a dialog, "Unsaved changes" with "Reset to saved"
//   (pattern 7) while the name, the query as it would be stored or the type differs from what was loaded or last saved.
//   "Last saved" is what the PUT sent. A failed save is an ErrorState under the header with "Try again" (it saves what is
//   on screen then) and "Dismiss"; it clears on a later successful save or on dismissal. One save runs at a time.
// - The result waits 30 seconds before "Still working…" with "Stop waiting" (pattern 8, as a dashboard tile); stopping
//   ends the browser's requests and replaces the earlier result, its row count and its badge. The Query tab sends `sql`
//   only while it is shown, with cube.sql, for a query that can be loaded.
//   A retry from the stopped state never shows the earlier result again (`dropped`, resultShown in exploreQuery.js); the
//   hook keeps it for the dashboard's tiles and the report view as before.
// - "Add" sends one request at a time (`addingRef`). A stored query without a row limit shows an empty Row limit field
//   while it is the one that runs (an emptied field otherwise says 500, which applies), and a stored filter the page cannot
//   draw as a member row (a group, `{}`, the old `dimension` key) one plain line that says whether it applies now.
// - A control the person used that goes away hands focus on (focusAfter): to the row that takes its place, the button
//   that follows the state it ended, or the control it belongs to. "Stop waiting" that goes because the answer arrived
//   does not: focus then falls to the page body.

const strings = {
  crumbs: 'Reports',
  newReport: 'New report',
  report: 'Report',
  name: 'Report name',
  namePlaceholder: 'Untitled report',
  save: 'Save',
  saveReport: 'Save report',
  saving: 'Saving…',
  saveAsNew: 'Save as new',
  saved: 'Saved',
  nothingToSave: 'Nothing to save: the report is as saved.',
  nameNeeded: 'Give the report a name to save it.',
  saveFailed: 'The report could not be saved',
  unsaved: 'Unsaved changes',
  unsavedTitle: 'The report on screen differs from the saved one.',
  reset: 'Reset to saved',
  dismiss: 'Dismiss',
  retry: 'Try again',
  retrying: 'Trying again…',
  cancel: 'Cancel',
  // The save dialog
  saveTitle: 'Save report',
  saveCopyTitle: 'Save as new report',
  saveText: 'Name the report. You can rename it later.',
  saveCopyText: 'A new report is saved under this name. The original stays as it is.',
  dialogName: 'Name',
  waitingAutomatic: 'The sign-in service is not answering, so the report has not been saved yet. CubeBI will try again by itself in a few seconds. Try again now, or cancel.',
  waiting: 'The sign-in service is not answering, so the report has not been saved yet. Try again, or cancel.',
  // Opening
  loadingModel: 'Loading data model…',
  modelFailed: 'Could not load the data model',
  openFailed: 'The report could not be opened',
  missing: 'This report does not exist. It may have been deleted.',
  openReports: 'Open Reports',
  openReport: 'Open the report',
  // Fields (left)
  fields: 'Fields',
  hideFields: 'Hide fields',
  showFields: 'Show fields',
  jump: 'Jump to report section',
  preview: 'Preview',
  view: 'View',
  viewUnavailable: (v) => `The view “${v}” is not available to you, so its fields are not listed.`,
  search: 'Search fields',
  noMatch: (t) => `No fields match “${t}”.`,
  clearSearch: 'Clear search',
  groups: { measures: 'Measures', dimensions: 'Dimensions', time: 'Time' },
  kinds: { number: 'number', text: 'text', time: 'time', boolean: 'yes or no' },
  // Result (middle)
  result: 'Result',
  tabs: { results: 'Results', chart: 'Chart', query: 'Query' },
  rows: (n) => `${n} rows`,
  preagg: 'Served from Cube Store pre-aggregation',
  chooseFields: 'Choose measures and dimensions in the field list to start.',
  queryFailed: 'The query could not be run',
  slow: 'Still working…',
  stopWaiting: 'Stop waiting',
  stopped: 'Stopped waiting for this result. The database may finish work it already started.',
  loading: 'Loading',
  queryJson: 'Query',
  sql: 'Generated SQL',
  sqlLoading: 'Loading the generated SQL…',
  sqlFailed: 'The generated SQL could not be loaded',
  // Design (right)
  design: 'Design',
  designTabs: { fields: 'Fields', style: 'Style' },
  chosen: 'Chosen fields',
  noneChosen: 'No field chosen yet. Choose fields in the field list.',
  remove: 'Remove',
  removeMember: (t) => `Remove ${t}`,
  unavailable: 'not available to you',
  groupBy: 'Group by',
  noGrouping: 'No grouping',
  dateRange: 'Date range',
  allTime: 'All time',
  custom: 'Custom…',
  from: 'From',
  to: 'To',
  filters: 'Filters',
  filterLabel: (i) => `Filter ${i}`,
  filterField: (i) => `Filter ${i}: field`,
  filterOperator: (i) => `Filter ${i}: condition`,
  filterValue: (i) => `Filter ${i}: value`,
  removeFilter: (i) => `Remove filter ${i}`,
  addFilter: '+ Add filter',
  valuesPlaceholder: 'Value(s), comma-separated',
  valuePlaceholder: 'Value',
  sortLimit: 'Sort and row limit',
  sortBy: 'Sort by',
  defaultOrder: 'Default order',
  direction: 'Sort direction',
  desc: 'High → low',
  asc: 'Low → high',
  limit: 'Row limit',
  noLimit: "None: Cube's default",
  defaultLimit: '500 (the default)',
  keptFilter: 'This filter is included as stored. You can remove it, but cannot edit it here.',
  removeKept: (i) => `Remove filter ${i} (kept as stored)`,
  chartType: 'Chart type',
  // Switching the view
  switchTitle: 'Switch view',
  switchText: (v) => `Switch to “${v}”? The chosen fields, filters and sort are cleared.`,
  switchConfirm: 'Switch view',
  // Add to dashboard
  addTo: 'Add to dashboard',
  chooseDashboard: 'Add to dashboard…',
  noDashboards: 'No dashboards yet',
  loadingDashboards: 'Loading dashboards…',
  add: 'Add',
  adding: 'Adding…',
  dashboardsFailed: 'The dashboards could not be loaded.',
  added: (d) => `Added to the draft of “${d}”.`,
  addedUnsaved: (d) => `Added the saved report to the draft of “${d}”. Unsaved changes were left out.`,
  addFailed: (d) => `The report could not be added to “${d}”`,
};

const CRUMBS = [{ label: strings.crumbs, href: '#/reports' }];
// A result with no answer after this long shows "Still working…" with Stop waiting (every wait has a limit and a way out).
const SLOW_AFTER = 30_000;
const DESIGN_KEY = 'cubebi-design';
const KIND_ICON = { number: 'kindNumber', text: 'kindText', time: 'kindTime', boolean: 'kindBoolean' };

// What the page that saved a new report (or "Save as new") hands to the page App.jsx mounts at the report's address. Read
// once, by the next mount, and used only when its id matches: no storage, nothing survives a reload.
let handoff = null;
function takeHandoff(reportId) {
  const h = handoff;
  handoff = null;
  return h && reportId && String(h.id) === String(reportId) ? h : null;
}

function readDesignOpen() {
  try {
    return localStorage.getItem(DESIGN_KEY) !== 'collapsed';
  } catch {
    return true; // Storage may be unavailable: the panel is open.
  }
}

/**
 * The generated SQL of `query`, read only while `active` (the Query tab shown, cube.sql, a query that can be loaded). A
 * changed query shows the skeleton, never the SQL of the query before; a failure gives the caller's id as its reference
 * (rule R5); the request is aborted on a change and when the page goes.
 */
function useGeneratedSql(query, active) {
  const key = JSON.stringify(query);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ key: null, sql: '', error: null, reference: null });
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const controller = new AbortController();
    const requestId = newRequestId();
    setState({ key: null, sql: '', error: null, reference: null });
    cubeApi.sql(query, { baseRequestId: requestId, signal: controller.signal })
      .then((s) => { if (live) setState({ key, sql: s.sql(), error: null, reference: null }); })
      .catch((e) => {
        if (!live || e?.name === 'AbortError' || controller.signal.aborted) return;
        setState({ key, sql: '', error: shown(e.response?.error || e.message), reference: requestId });
      });
    return () => {
      live = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, active, attempt]);
  const current = state.key === key;
  return {
    loading: active && !current,
    sql: current ? state.sql : '',
    error: current ? state.error : null,
    reference: current ? state.reference : null,
    retry: () => setAttempt((n) => n + 1),
  };
}

/**
 * A filter's value field. Suggestions (up to 200 values of a text dimension) are a help only: a failed read shows none and
 * the field still takes typed values. The read is aborted when the filter's field changes or the page goes. Each row has
 * its own suggestion list.
 */
function ValueInput({ view, filter, label, draft, onDraft, onCommit }) {
  const listId = useId();
  const composing = useRef(false);
  const [options, setOptions] = useState([]);
  const member = filter.member;
  const isDim = Boolean(member && view?.dimensions.some((d) => d.name === member && d.type === 'string'));
  useEffect(() => {
    setOptions([]);
    if (!isDim) return undefined;
    let live = true;
    const controller = new AbortController();
    cubeApi.load({ dimensions: [member], limit: 200, order: { [member]: 'asc' } }, { signal: controller.signal })
      .then((rs) => { if (live) setOptions(rs.tablePivot().map((r) => r[member]).filter(Boolean)); })
      .catch(() => {});
    return () => {
      live = false;
      controller.abort();
    };
  }, [member, isDim]);
  if (noValue(filter.operator)) return null;
  return (
    <>
      <input
        list={listId}
        aria-label={label}
        placeholder={isDim ? strings.valuesPlaceholder : strings.valuePlaceholder}
        value={filterText(filter, draft)}
        onChange={(e) => onDraft({ filter, text: e.target.value })}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !composing.current && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => {
          composing.current = false;
          onCommit({ filter, text: e.currentTarget.value });
        }}
      />
      <datalist id={listId}>{options.map((o) => <option key={o} value={o} />)}</datalist>
    </>
  );
}

function KindIcon({ kind }) {
  return <span className="kind-icon" title={strings.kinds[kind]}><Icon name={KIND_ICON[kind]} /></span>;
}

/** One group of the field list: a checkbox per member, with its kind as an icon and, for assistive technology, in words. */
function MemberGroup({ title, members, isChosen, onToggle }) {
  if (!members.length) return null;
  return (
    <fieldset className="members">
      <legend>{title}</legend>
      {members.map((m) => {
        const kind = memberKind(m);
        return (
          <label key={m.name} className="member" title={m.description || m.name} data-member={m.name}>
            <input type="checkbox" checked={isChosen(m.name)} onChange={() => onToggle(m.name)} />
            <KindIcon kind={kind} />
            <span className="member-title">{m.shortTitle || m.title}</span>
            <span className="visually-hidden"> ({strings.kinds[kind]})</span>
          </label>
        );
      })}
    </fieldset>
  );
}

// A change to a name or search term must not re-pivot thousands of rows.
const ResultsTable = memo(DataTable);
const ReportChart = memo(Chart);

export default function Explore({ reportId, navigate, tellUnsaved }) {
  const [chat] = useState(() => !reportId && can(SQL_PERMISSION) && takeChatDraft(currentMe(), window.location.hash));
  const [handed] = useState(() => takeHandoff(reportId));
  const [meta, setMeta] = useState(handed?.meta || null);
  const [metaError, setMetaError] = useState(null);
  // The report as last loaded or saved (including its access); null for a new report.
  const [workspace, setWorkspace] = useState(chat?.sql ? { sql: chat.sql } : null);
  const [conversion, setConversion] = useState('');
  const [saved, setSaved] = useState(handed?.saved || null);
  const [opening, setOpening] = useState(reportId && !handed ? { status: 'loading' } : { status: 'ready' });
  const [viewName, setViewName] = useState(handed?.viewName || (chat?.q && viewOf(chat.q)) || null);
  const [q, setQ] = useState(handed?.q || chat?.q || emptyQuery());
  const [filterDraft, setFilterDraft] = useState(null);
  const [result, setResult] = useState(() => resultOptions(handed?.saved?.viz));
  const [options, setOptions] = useState(handed?.saved?.viz?.options);
  const [type, setType] = useState(handed?.type || chat?.type || 'bar');
  const [name, setName] = useState(handed?.saved?.name || '');
  const [tab, setTab] = useState(handed?.tab || (reportId ? 'chart' : 'results'));
  const [designTab, setDesignTab] = useState(handed?.designTab || 'fields');
  const stacked = useNarrow('(max-width: 900px)');
  const [fieldsOpen, setFieldsOpen] = useState(!reportId);
  const [designOpen, setDesignOpen] = useState(readDesignOpen);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState(handed?.toast ? { id: 1, message: handed.toast } : { id: 0, message: '' });
  const [nameError, setNameError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [switchTo, setSwitchTo] = useState(null);
  const [dlg, setDlg] = useState({ open: false, mode: 'new', name: '', nameError: false, busy: false, error: '', waiting: null, accessChoice: 'private' });
  const [shareOpen, setShareOpen] = useState(false);
  const [dashboards, setDashboards] = useState({ status: 'idle', list: [] });
  const [addTarget, setAddTarget] = useState('');
  const [addError, setAddError] = useState(null);
  const [adding, setAdding] = useState(false);
  // The result the person stopped waiting past: never shown again (a retry keeps it in the hook until its own answer).
  const [dropped, setDropped] = useState(null);

  const alive = useRef(true);
  const savingRef = useRef(false);
  const addingRef = useRef(false);
  const dlgPhase = useRef('idle');
  const dlgAbort = useRef(null);
  const root = useRef(null);
  const saveButton = useRef(null);
  const nameInput = useRef(null);
  const dialogName = useRef(null);
  const searchInput = useRef(null);
  const retryButton = useRef(null);
  const addSelect = useRef(null);
  const focusNext = useRef(null);
  const ids = { nameError: useId(), dialogText: useId(), dialogNameError: useId(), design: useId() };
  const resultTab = () => root.current?.querySelector('.explore-result [role=tab][aria-selected="true"]');
  const designTabButton = () => root.current?.querySelector('.design-body [role=tab][aria-selected="true"]');

  // Focus asked for by a handler whose control is about to go: applied after the render that removes it.
  useLayoutEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    const el = typeof target === 'function' ? target() : target.current;
    if (el && el.isConnected) el.focus();
  });
  const focusAfter = (target) => { focusNext.current = target; };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      dlgAbort.current?.abort();
    };
  }, []);

  // A page handed over by a save: focus goes where the person was (Save, or "More actions" after "Save as new").
  useEffect(() => {
    if (!handed) return;
    if (handed.focus === 'more') root.current?.querySelector('.more-menu > button')?.focus();
    else saveButton.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadModel = () => {
    setMetaError(null);
    loadMeta().then((m) => {
      if (!alive.current) return;
      setMeta(m);
      setViewName((v) => v || m[0]?.name || null);
    }).catch((e) => { if (alive.current) setMetaError(e.message); });
  };
  useEffect(loadModel, []);

  const loadReport = (again = false) => {
    setOpening((o) => (again ? { ...o, retrying: true } : { status: 'loading' }));
    api.get(`/api/reports/${reportId}`).then((c) => {
      if (!alive.current) return;
      // A save here would replace the SQL by a json query, so nothing of the editor is shown for it.
      if (isSqlReport(c)) {
        setOpening({ status: 'sql', report: c });
        return;
      }
      setSaved({ ...c, description: c.description ?? '', viz: c.viz || { type: 'table' } });
      setName(c.name);
      setOptions(c.viz?.options);
      setResult(resultOptions(c.viz));
      setType(c.viz?.type || 'table');
      setQ(normalize(c.query));
      setViewName((v) => viewOf(c.query) || v);
      setOpening({ status: 'ready' });
      if (again) focusAfter(nameInput);
    }).catch((e) => {
      if (!alive.current) return;
      if (e.status === 404) setOpening({ status: 'missing' });
      else if (isContentRefusal(e.message)) setOpening({ status: 'unshared' });
      else setOpening({ status: isRoleRefusal(e.message) ? 'refused' : 'error', message: e.message });
    });
  };
  useEffect(() => {
    if (reportId && !handed) loadReport();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDashboards = (again = false) => {
    setDashboards((d) => (again ? { ...d, retrying: true } : { ...d, status: 'loading' }));
    api.get('/api/dashboards').then((list) => {
      if (!alive.current) return;
      setDashboards({ status: 'ready', list: list.filter(mayEdit) });
      if (again) focusAfter(addSelect);
    }).catch((e) => { if (alive.current) setDashboards({ status: 'error', list: [], message: e.message }); });
  };
  const savedId = mayEdit(saved) ? saved.id : null;
  useEffect(() => {
    if (savedId) loadDashboards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedId]);

  const allMembers = useMemo(() => {
    const out = new Map();
    for (const c of meta || []) for (const m of [...c.measures, ...c.dimensions]) out.set(m.name, m);
    return out;
  }, [meta]);
  const titleOf = (n) => allMembers.get(n)?.shortTitle || allMembers.get(n)?.title || n;
  const view = meta?.find((c) => c.name === viewName);
  const unknownView = Boolean(meta && viewName && !view);
  const viewMembers = new Set(view ? [...view.measures, ...view.dimensions].map((m) => m.name) : []);
  const timeDims = view?.dimensions.filter((d) => d.type === 'time') || [];
  const plainDims = view?.dimensions.filter((d) => d.type !== 'time') || [];
  const td = q.timeDimensions[0];

  // The query that is run, shown and saved: a saved report's query as stored until its fields change (exploreQuery.js).
  const runQuery = useMemo(() => (saved ? queryToStore(saved.query, q) : toCubeQuery(q)), [saved, q]);
  const [converting, setConverting] = useState(false);
  const conversionId = useRef(0);
  useLayoutEffect(() => {
    setConverting(false);
    setConversion('');
    return () => { conversionId.current++; };
  }, [runQuery]);
  const ready = queryReady(runQuery);
  const {
    loading, slow, stopped, error, reference, retry, stop, resultSet, loadedAt, query: loadedQuery,
  } = useCubeQuery(workspace ? null : runQuery, { slowAfter: SLOW_AFTER, viz: { type, result } });
  // The row count, read once per result (tablePivot walks every row).
  const rowCount = useMemo(() => (resultSet ? resultSet.rawData().length : 0), [resultSet]);
  const sqlAllowed = can('cube.sql');
  const sqlState = useGeneratedSql(runQuery, !workspace && tab === 'query' && sqlAllowed && ready);
  const changes = saved ? unsavedChanges(saved, { name, q, type, options, result }) : null;
  // The Row limit placeholder reflects whether the stored query runs unchanged.
  const runsStored = Boolean(saved) && runQuery === saved.query;
  const limit = limitField(q, runsStored);
  const dirty = Boolean(changes?.any || (filterDraft && q.filters.includes(filterDraft.filter)
    && filterDraft.text !== filterText(filterDraft.filter)));
  // For the app around the page: a new report with anything chosen, or a saved one that differs, is not loaded away.
  const unsaved = saved ? dirty : holdsChoices(q);
  useEffect(() => {
    const key = root;
    tellUnsaved(key, unsaved);
    return () => tellUnsaved(key, false);
  }, [unsaved, tellUnsaved]);

  const say = (message) => setToast((t) => ({ id: t.id + 1, message }));
  const update = (fn) => setQ((prev) => fn(prev));

  // ---- Fields ------------------------------------------------------------------------------------------------------
  const switchView = (v) => {
    setFilterDraft(null);
    setViewName(v);
    setQ(emptyQuery());
    setResult({});
    setSearch('');
  };
  const onViewChange = (v) => {
    if (v === viewName) return;
    if (holdsChoices(q)) setSwitchTo(v);
    else switchView(v);
  };
  const viewTitle = (v) => meta?.find((c) => c.name === v)?.title || v;
  const toggleTime = (n) => update((p) => setTime(p, { dimension: p.timeDimensions[0]?.dimension === n ? '' : n }, n));
  const shownMembers = (members) => members.filter((m) => matchesSearch(m, search));
  const visible = {
    measures: shownMembers(view?.measures || []),
    dimensions: shownMembers(plainDims),
    time: shownMembers(timeDims),
  };
  const noMatch = Boolean(search.trim()) && Boolean(view) && !visible.measures.length && !visible.dimensions.length && !visible.time.length;
  const onSearchKey = (e) => {
    if (e.key === 'Escape' && search) {
      e.preventDefault();
      e.stopPropagation();
      setSearch('');
    }
  };

  // ---- The design panel's chosen fields ------------------------------------------------------------------------------
  const chosen = [
    ...q.measures.map((n) => ({ key: `m:${n}`, name: n, remove: (p) => toggleMember(p, 'measures', n) })),
    ...q.dimensions.map((n) => ({ key: `d:${n}`, name: n, remove: (p) => toggleMember(p, 'dimensions', n) })),
    ...(td?.dimension ? [{ key: `t:${td.dimension}`, name: td.dimension, remove: (p) => setTime(p, { dimension: '' }) }] : []),
  ];
  const removeChosen = (index) => {
    update(chosen[index].remove);
    // Focus goes to the row that takes its place, else the one before, else the panel's Fields tab.
    focusAfter(() => {
      const buttons = root.current?.querySelectorAll('[data-remove-chosen]') || [];
      return buttons[Math.min(index, buttons.length - 1)] || designTabButton();
    });
  };
  const removeFilterAt = (index) => {
    update((p) => removeFilter(p, index));
    focusAfter(() => {
      const buttons = root.current?.querySelectorAll('[data-remove-filter]') || [];
      return buttons[Math.min(index, buttons.length - 1)] || root.current?.querySelector('[data-add-filter]') || designTabButton();
    });
  };
  const filterMembers = [...plainDims, ...(view?.measures || [])].map((m) => m.name);
  const [sortMember, sortDir] = sortEntry(q);
  const label = (o) => (o.known ? titleOf(o.name) : o.name);

  // ---- Saving a saved report ------------------------------------------------------------------------------------------
  const saveReport = async () => {
    if (savingRef.current) return;
    const screen = { name, q, type, options, result };
    const action = saveAction(saved, screen);
    if (action === 'name') {
      setNameError(true);
      nameInput.current?.focus();
      return;
    }
    if (action === 'nothing') {
      say(strings.nothingToSave);
      return;
    }
    const body = saveBody(saved, screen);
    const id = saved.id;
    savingRef.current = true;
    setSaving(true);
    setNameError(false);
    try {
      const updated = await api.put(`/api/reports/${id}`, body);
      if (!alive.current) return;
      // "Last saved" is what was sent. A field changed meanwhile keeps the mark.
      setSaved({ ...updated, ...body });
      setQ((p) => afterSave(p, body.query));
      if (root.current?.querySelector('[data-save-error]')?.contains(document.activeElement)) focusAfter(saveButton);
      setSaveError(null);
      say(strings.saved);
    } catch (e) {
      if (alive.current) setSaveError(e.message);
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  };
  const dismissSaveError = () => {
    setSaveError(null);
    focusAfter(saveButton);
  };
  const resetToSaved = () => {
    setFilterDraft(null);
    setName(saved.name);
    setQ(normalize(saved.query));
    setOptions(saved.viz?.options);
    setResult(resultOptions(saved.viz));
    setType(saved.viz?.type || 'table');
    setViewName((v) => viewOf(saved.query) || v);
    setNameError(false);
    focusAfter(mayEdit(saved) ? saveButton : resultTab);
  };

  // ---- The save dialog (a new report, and "Save as new") --------------------------------------------------------------
  const openDialog = (mode) => {
    setDlg({
      open: true,
      mode,
      name: mode === 'copy' ? copyName(name || saved?.name) : suggestName(q, titleOf),
      nameError: false,
      busy: false,
      error: '',
      waiting: null,
      accessChoice: 'private',
    });
  };
  const confirmDialog = async () => {
    if (dlgPhase.current === 'sending') {
      dlg.waiting?.run();
      return;
    }
    const chosenName = dlg.name.trim();
    if (!chosenName) {
      setDlg((s) => ({ ...s, nameError: true }));
      dialogName.current?.focus();
      return;
    }
    const body = dlg.mode === 'copy' ? saveBody(saved, { name: chosenName, q, type, options, result }) : newBody(chosenName, q, type, options, result);
    const mode = dlg.mode;
    const controller = new AbortController();
    dlgAbort.current = controller;
    dlgPhase.current = 'sending';
    setDlg((s) => ({ ...s, nameError: false, busy: true, error: '', waiting: null }));
    // Called by api.js synchronously when the request starts waiting for the sign-in service (run, { automatic }) and
    // when it stops (null).
    const onWait = (run, info) => {
      setDlg((s) => ({ ...s, waiting: run ? { run, automatic: Boolean(info?.automatic) } : null }));
    };
    let created;
    try {
      created = await api.post('/api/reports', createBody(body, creationChoice(currentMe(), dlg.accessChoice)), { signal: controller.signal, onWait });
    } catch (e) {
      dlgPhase.current = 'idle';
      if (!alive.current) return;
      if (e?.name === 'AbortError') {
        // Cancelled while it waited: never sent. The dialog closes; the page works on.
        setDlg((s) => ({ ...s, open: false, busy: false, waiting: null }));
        return;
      }
      setDlg((s) => ({ ...s, busy: false, waiting: null, error: e.message }));
      return;
    }
    dlgPhase.current = 'idle';
    if (!alive.current) return;
    handoff = {
      id: created.id,
      meta,
      saved: { ...created, name: body.name, description: body.description, query: body.query, viz: body.viz },
      viewName,
      q: afterSave(q, body.query),
      type,
      tab,
      designTab,
      toast: strings.saved,
      focus: mode === 'copy' ? 'more' : 'save',
    };
    navigate(`#/explore/${created.id}`);
  };
  const cancelDialog = () => {
    const action = deleteCancel(dlgPhase.current, Boolean(dlg.waiting));
    if (action === 'ignore') return; // Being sent: the dialog is busy, and the outcome follows.
    if (action === 'abort') dlgAbort.current?.abort(); // Waiting for the sign-in service: dropped, never sent.
    setDlg((s) => ({ ...s, open: false, busy: false, waiting: null }));
  };
  let dlgNotice = dlg.error ? `${strings.saveFailed}: ${dlg.error}` : '';
  if (dlg.waiting) dlgNotice = dlg.waiting.automatic ? strings.waitingAutomatic : strings.waiting;

  // ---- Add to dashboard: the select only chooses; "Add" adds the stored report ------------------------------------------
  // One add at a time (G2 pass 1, S1): a click while its request runs, or waits for the sign-in service, does nothing.
  const addToDashboard = async () => {
    if (addingRef.current) return;
    const target = dashboards.list.find((d) => String(d.id) === String(addTarget));
    if (!target || !saved) return;
    const withChanges = dirty;
    addingRef.current = true;
    setAdding(true);
    try {
      await addToDraft(api, Number(target.id), saved);
      if (!alive.current) return;
      setAddError(null);
      setAddTarget('');
      say(withChanges ? strings.addedUnsaved(target.name) : strings.added(target.name));
    } catch (e) {
      if (alive.current) setAddError({ message: e.message, dashboard: target.name });
    } finally {
      addingRef.current = false;
      if (alive.current) setAdding(false);
    }
  };
  const dismissAddError = () => {
    setAddError(null);
    focusAfter(addSelect);
  };

  // ---- Waiting -------------------------------------------------------------------------------------------------------
  const stopWaiting = () => {
    setDropped(resultSet);
    stop();
    focusAfter(retryButton);
  };
  const retryResult = () => {
    retry();
    focusAfter(resultTab);
  };
  const retrySql = () => {
    sqlState.retry();
    focusAfter(resultTab);
  };

  const toggleDesign = () => {
    const next = !designOpen;
    setDesignOpen(next);
    try {
      localStorage.setItem(DESIGN_KEY, next ? 'open' : 'collapsed');
    } catch { /* Storage may be unavailable: the choice holds for this page. */ }
  };

  // ---- Opening states -----------------------------------------------------------------------------------------------
  if (metaError) {
    return (
      <div className="page">
        {isRoleRefusal(metaError) ? <NoAccess /> : <ErrorState what={strings.modelFailed} message={metaError} onRetry={loadModel} />}
      </div>
    );
  }
  if (workspace || opening.status === 'sql') {
    if (!can(SQL_PERMISSION)) return <div className="page"><NoAccess /></div>;
    return <SqlWorkspace report={opening.report} initialSql={workspace?.sql}
      tellUnsaved={tellUnsaved} navigate={navigate}
      onBack={workspace ? () => setWorkspace(null) : undefined}
      onFields={query => {
        if (!window.confirm('Replace the current draft with these fields? Saved reports will stay unchanged.')) return;
        setWorkspace(null);
        setOpening({ status: 'ready' });
        setSaved(null);
        setName('');
        setOptions(undefined);
        setResult({});
        setType('table');
        setQ(normalize(query));
        setViewName(viewOf(query));
        setTab('results');
        setSearch('');
      }} />;
  }
  const startSql = async () => {
    if (converting) return;
    const request = ++conversionId.current;
    setConversion('');
    if (!ready) { setWorkspace({ sql: '' }); return; }
    setConverting(true);
    try {
      const sql = asSql(runQuery);
      if (sql && sql.length <= 8192 && equivalent(runQuery, await asFields(sql))) {
        if (request === conversionId.current) setWorkspace({ sql });
        return;
      }
    } catch { /* The existing report and all selections remain in place. */ }
    finally { if (request === conversionId.current) setConverting(false); }
    if (request === conversionId.current) setConversion('These fields cannot be converted exactly. Start with a blank statement instead.');
  };
  if (['missing', 'unshared', 'refused', 'error'].includes(opening.status)) {
    return (
      <div className="page" data-opening={opening.status}>
        {opening.status !== 'unshared' && <PageHeader crumbs={CRUMBS} title={strings.report} />}
        {opening.status === 'missing' && (
          <EmptyState message={strings.missing} action={<Button href="#/reports">{strings.openReports}</Button>} />
        )}
        {opening.status === 'unshared' && <ContentRefused title="report" />}
        {opening.status === 'refused' && <NoAccess />}
        {opening.status === 'error' && (
          <ErrorState
            what={strings.openFailed}
            message={opening.message}
            retrying={Boolean(opening.retrying)}
            onRetry={() => { if (!opening.retrying) loadReport(true); }}
          />
        )}
      </div>
    );
  }
  if (!meta || opening.status === 'loading') {
    return <div className="page explore-opening"><Skeleton lines={6} label={strings.loadingModel} /></div>;
  }

  // ---- The result ------------------------------------------------------------------------------------------------------
  const preaggs = usedPreAggregations(resultSet);
  const showing = resultShown({ ready, resultSet, loadedQuery, error, stopped, dropped });
  const Settings = settingsOf(type);
  const currentResult = showing && !loading && JSON.stringify(loadedQuery) === JSON.stringify(runQuery);
  let resultBody;
  if (!ready) resultBody = <EmptyState message={strings.chooseFields} />;
  else if (error) {
    resultBody = isRoleRefusal(error)
      ? <div role="alert"><NoAccess compact /></div>
      : <ErrorState what={strings.queryFailed} message={error} reference={reference} onRetry={retryResult} />;
  } else if (stopped) {
    resultBody = <EmptyState message={strings.stopped} action={<Button ref={retryButton} onClick={retryResult}>{strings.retry}</Button>} />;
  } else if (showing) {
    resultBody = tab === 'results'
      ? <ResultsTable options={options} resultSet={resultSet} query={loadedQuery} maxRows={200} />
      : <ReportChart resultSet={resultSet} query={loadedQuery} type={type} options={options} height={400} />;
  } else resultBody = <Skeleton lines={3} block />;

  let sqlBody = null;
  if (sqlAllowed && ready) {
    if (sqlState.error) {
      sqlBody = isRoleRefusal(sqlState.error)
        ? <div role="alert"><NoAccess compact /></div>
        : <ErrorState what={strings.sqlFailed} message={sqlState.error} reference={sqlState.reference} onRetry={retrySql} />;
    } else if (sqlState.loading) sqlBody = <Skeleton lines={4} label={strings.sqlLoading} />;
    else sqlBody = <pre className="code" data-sql>{sqlState.sql}</pre>;
  }

  const tabs = [
    { id: 'results', label: strings.tabs.results },
    { id: 'chart', label: strings.tabs.chart },
    { id: 'query', label: strings.tabs.query },
  ];

  const addControl = mayEdit(saved) && (
    <span className="add-to-dashboard">
      {dashboards.status === 'error' ? (
        <>
          <span className="muted small">{strings.dashboardsFailed}</span>
          <Button
            variant="link"
            aria-disabled={dashboards.retrying || undefined}
            onClick={() => { if (!dashboards.retrying) loadDashboards(true); }}
          >
            {dashboards.retrying ? strings.retrying : strings.retry}
          </Button>
        </>
      ) : (
        <>
          <select
            ref={addSelect}
            aria-label={strings.addTo}
            value={addTarget}
            disabled={dashboards.status !== 'ready' || !dashboards.list.length}
            onChange={(e) => setAddTarget(e.target.value)}
          >
            <option value="">
              {dashboards.status !== 'ready' ? strings.loadingDashboards : dashboards.list.length ? strings.chooseDashboard : strings.noDashboards}
            </option>
            {dashboards.list.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <Button aria-disabled={!addTarget || adding || undefined} onClick={() => { if (addTarget) addToDashboard(); }}>
            {adding ? strings.adding : strings.add}
          </Button>
        </>
      )}
    </span>
  );

  const fieldList = (
    <aside key="fields" className="explore-fields" aria-label={strings.fields}>
      {stacked && <button type="button" className="design-toggle" aria-expanded={fieldsOpen}
          onClick={() => setFieldsOpen(!fieldsOpen)}>{fieldsOpen ? strings.hideFields : strings.showFields}</button>}
      {(!stacked || fieldsOpen) && <>
        <Field label={strings.view}>
          <select value={viewName || ''} onChange={(e) => onViewChange(e.target.value)}>
            {meta.map((c) => <option key={c.name} value={c.name}>{c.title}</option>)}
            {unknownView && <option value={viewName}>{viewName}</option>}
          </select>
        </Field>
        {unknownView && <p className="muted small" data-view-unavailable>{strings.viewUnavailable(viewName)}</p>}
        {view?.description && <p className="muted small">{view.description}</p>}
        {view && (
          <input
            ref={searchInput}
            type="search"
            className="field-search"
            aria-label={strings.search}
            placeholder={strings.search}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={onSearchKey}
          />
        )}
        <MemberGroup
          title={strings.groups.measures}
          members={visible.measures}
          isChosen={(n) => q.measures.includes(n)}
          onToggle={(n) => update((p) => toggleMember(p, 'measures', n))}
        />
        <MemberGroup
          title={strings.groups.dimensions}
          members={visible.dimensions}
          isChosen={(n) => q.dimensions.includes(n)}
          onToggle={(n) => update((p) => toggleMember(p, 'dimensions', n))}
        />
        <MemberGroup title={strings.groups.time} members={visible.time} isChosen={(n) => td?.dimension === n} onToggle={toggleTime} />
        {noMatch && (
          <div className="no-match">
            <p className="muted small">{strings.noMatch(search.trim())}</p>
            <Button variant="link" onClick={() => { setSearch(''); searchInput.current?.focus(); }}>{strings.clearSearch}</Button>
          </div>
        )}
      </>}
    </aside>
  );
  const preview = (
      <section key="result" className="explore-result">
        <PageHeader
          crumbs={CRUMBS}
          title={saved ? (mayEdit(saved) ? undefined : saved.name) : strings.newReport}
          heading={mayEdit(saved) && (
            <input
              ref={nameInput}
              className="title-input"
              aria-label={strings.name}
              placeholder={strings.namePlaceholder}
              value={name}
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? ids.nameError : undefined}
              onChange={(e) => { setName(e.target.value); if (e.target.value.trim()) setNameError(false); }}
            />
          )}
          controls={<>
            {can(SQL_PERMISSION) && <Button disabled={converting} onClick={startSql}>{converting ? 'Converting…' : 'Semantic SQL'}</Button>}
            {saved && (
            <>
              {dirty && (
                <span className="view-changed" data-unsaved>
                  <Badge title={strings.unsavedTitle}>{strings.unsaved}</Badge>
                  <Button variant="link" onClick={resetToSaved}>{strings.reset}</Button>
                </span>
              )}
              {addControl}
            </>
          )}</>}
          primary={(!saved || mayEdit(saved)) && (
            <Button
              ref={saveButton}
              variant="primary"
              aria-disabled={saving || undefined}
              onClick={() => (saved ? saveReport() : openDialog('new'))}
            >
              {saved ? (saving ? strings.saving : strings.save) : strings.saveReport}
            </Button>
          )}
          share={saved && mayShare(saved, can('content.write')) && <Button onClick={() => setShareOpen(true)}>Share</Button>}
          more={saved ? [{ id: 'save-as-new', label: strings.saveAsNew, onSelect: () => openDialog('copy') }] : []}
        />
        {nameError && <p className="error small" role="alert" id={ids.nameError}>{strings.nameNeeded}</p>}
        {saveError && (
          <div data-save-error>
            {isContentRefusal(saveError) ? <ContentRefused title="report" /> : isRoleRefusal(saveError) ? (
              <div className="row" role="alert">
                <NoAccess compact />
                <Button variant="link" onClick={dismissSaveError}>{strings.dismiss}</Button>
              </div>
            ) : (
              <ErrorState what={strings.saveFailed} message={saveError} retrying={saving} onRetry={saveReport} onDismiss={dismissSaveError} />
            )}
          </div>
        )}
        {addError && (
          <div data-add-error>
            {isRoleRefusal(addError.message) ? (
              <div className="row" role="alert">
                <NoAccess compact />
                <Button variant="link" onClick={dismissAddError}>{strings.dismiss}</Button>
              </div>
            ) : (
              <ErrorState what={strings.addFailed(addError.dashboard)} message={addError.message} onDismiss={dismissAddError} />
            )}
          </div>
        )}

        {conversion && <div className="row" role="status">{conversion}
          <Button onClick={() => { setConversion(''); setWorkspace({ sql: '' }); }}>Blank SQL</Button>
        </div>}
        <div className="card result">
          <Tabs
            label={strings.result}
            tabs={tabs}
            value={tab}
            onChange={setTab}
            extra={showing && (
              <span className="muted small push" data-result-meta>
                {strings.rows(rowCount)}
                {preaggs.length > 0 && <Badge title={strings.preagg}>⚡ {preaggs.join(', ')}</Badge>}
              </span>
            )}
          >
            {loading && tab !== 'query' && <div className="loading-bar" aria-label={strings.loading} />}
            {slow && tab !== 'query' && (
              <div className="explore-slow" role="status">
                <span>{strings.slow}</span>
                <Button onClick={stopWaiting}>{strings.stopWaiting}</Button>
              </div>
            )}
            {currentResult && resultSet.analysis?.label && tab !== 'query' &&
              <p className="muted small" data-analysis>{resultSet.analysis.label}</p>}
            {currentResult && tab !== 'query' && <ResultTools resultSet={resultSet} loadedAt={loadedAt} name={name} />}
            {tab === 'query' ? (
              <div className="query-tab">
                <h3>{strings.queryJson}</h3>
                <pre className="code" data-query-json>{JSON.stringify(runQuery, null, 2)}</pre>
                {sqlBody && <h3>{strings.sql}</h3>}
                {sqlBody}
              </div>
            ) : resultBody}
          </Tabs>
        </div>
      </section>
  );

  // Keep keyboard order aligned with the single-column layout. Keyed sections
  // retain the active result and the draft while the viewport changes.
  const jump = (area, target) => {
    requestAnimationFrame(() => {
      const control = target();
      root.current?.querySelector(area)?.scrollIntoView({ block: 'start' });
      control?.focus({ preventScroll: true });
    });
  };
  return (
    <div className="explore" data-design={designOpen ? 'open' : 'collapsed'} ref={root}>
      {stacked && (
        <div className="explore-jump" role="group" aria-label={strings.jump}>
          <Button onClick={() => {
            setFieldsOpen(true);
            jump('.explore-fields', () => searchInput.current || root.current?.querySelector('.explore-fields select'));
          }}>{strings.fields}</Button>
          <Button onClick={() => {
            setDesignOpen(true);
            jump('.explore-design', designTabButton);
          }}>{strings.design}</Button>
          <Button onClick={() => jump('.explore-result', resultTab)}>{strings.preview}</Button>
        </div>
      )}
      {stacked ? [preview, fieldList] : [fieldList, preview]}

      {/* ---- Right: the design panel (part of the page, open from the start; not the SidePanel part) ---- */}
      <aside className="explore-design" aria-labelledby={`${ids.design}-head`}>
        <h2 className="design-head" id={`${ids.design}-head`}>
          <button
            type="button"
            className="design-toggle"
            aria-expanded={designOpen}
            aria-controls={designOpen ? `${ids.design}-body` : undefined}
            onClick={toggleDesign}
          >
            <Icon name="panelRight" />
            <span>{strings.design}</span>
          </button>
        </h2>
        {designOpen && (
          <div className="design-body" id={`${ids.design}-body`}>
            <Tabs
              label={strings.design}
              tabs={[{ id: 'fields', label: strings.designTabs.fields }, { id: 'style', label: strings.designTabs.style }]}
              value={designTab}
              onChange={setDesignTab}
            >
              {designTab === 'style' ? (
                <div className="design-fields">
                  <SegmentedControl label={strings.chartType} options={VIZ_TYPES} value={type} onChange={next => { setType(next); if (next === 'kpi') setResult({}); }} />
                  {ready && type !== 'kpi' && <CalculatedFields fields={Array.isArray(result.calculated) ? result.calculated : []}
                    measures={runQuery.measures || []} members={allMembers} onChange={fields => {
                      const next = { ...result };
                      if (fields.length) next.calculated = fields;
                      else delete next.calculated;
                      setResult(next);
                    }} />}
                  {ready && type !== 'kpi' && <ResultSettings query={runQuery} members={allMembers} value={result} onChange={setResult} />}
                  {currentResult && <Recommendation query={loadedQuery} resultSet={resultSet} type={type} onChange={next => { setType(next); if (next === 'kpi') setResult({}); }} />}
                  {currentResult && <ChartStyle type={type} resultSet={resultSet} query={loadedQuery}
                    options={options || {}} onChange={setOptions} />}
                  {currentResult && (tab === 'results' || type === 'table') &&
                    <TableSettings resultSet={resultSet} query={loadedQuery} options={options || {}} onChange={setOptions} />}
                  {currentResult && Settings && <Settings shape={describe(resultSet, loadedQuery)}
                    options={options || {}} onChange={setOptions} />}
                </div>
              ) : (
                <div className="design-fields">
                  <section className="design-section">
                    <h3>{strings.chosen}</h3>
                    {chosen.length ? (
                      <ul className="chosen">
                        {chosen.map((c, i) => {
                          const known = viewMembers.has(c.name);
                          const title = known ? titleOf(c.name) : c.name;
                          return (
                            <li key={c.key} data-chosen={c.name}>
                              {known && <KindIcon kind={memberKind(allMembers.get(c.name))} />}
                              <span className={known ? 'chosen-title' : 'chosen-title unknown'}>
                                {title}
                                {!known && <span className="muted small"> · {strings.unavailable}</span>}
                              </span>
                              <Button variant="link" data-remove-chosen aria-label={strings.removeMember(title)} onClick={() => removeChosen(i)}>
                                {strings.remove}
                              </Button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : <p className="muted small">{strings.noneChosen}</p>}
                  </section>

                  {td?.dimension && (
                    <section className="design-section">
                      <Field label={strings.groupBy}>
                        <select value={td.granularity || ''} onChange={(e) => update((p) => setTime(p, { granularity: e.target.value }))}>
                          <option value="">{strings.noGrouping}</option>
                          {GRANULARITIES.map((g) => <option key={g} value={g}>{g}</option>)}
                          {td.granularity && !GRANULARITIES.includes(td.granularity) && <option value={td.granularity}>{td.granularity}</option>}
                        </select>
                      </Field>
                      <Field label={strings.dateRange}>
                        <select
                          value={typeof td.dateRange === 'string' ? td.dateRange : td.dateRange ? 'custom' : ''}
                          onChange={(e) => update((p) => setTime(p, { dateRange: e.target.value === 'custom' ? customRange(Date.now()) : e.target.value }))}
                        >
                          <option value="">{strings.allTime}</option>
                          {DATE_RANGES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
                          {typeof td.dateRange === 'string' && !DATE_RANGES.includes(td.dateRange) && <option value={td.dateRange}>{td.dateRange}</option>}
                          <option value="custom">{strings.custom}</option>
                        </select>
                      </Field>
                      {Array.isArray(td.dateRange) && (
                        <div className="row custom-range">
                          <Field label={strings.from}>
                            <input type="date" value={td.dateRange[0] || ''} onChange={(e) => update((p) => setTime(p, { dateRange: [e.target.value, p.timeDimensions[0].dateRange[1]] }))} />
                          </Field>
                          <Field label={strings.to}>
                            <input type="date" value={td.dateRange[1] || ''} onChange={(e) => update((p) => setTime(p, { dateRange: [p.timeDimensions[0].dateRange[0], e.target.value] }))} />
                          </Field>
                        </div>
                      )}
                    </section>
                  )}

                  <fieldset className="members design-section">
                    <legend>{strings.filters}</legend>
                    {q.filters.map((f, i) => {
                      const m = allMembers.get(f?.member);
                      const ops = OPERATORS[m?.type === 'number' ? 'number' : 'string'];
                      const n = i + 1;
                      // Keep unsupported filters and nested groups on their own, read-only lines.
                      if (keptAsStored(f)) {
                        return (
                          <div key={i} className="filter filter-group" role="group" aria-label={strings.filterLabel(n)} data-kept-filter>
                            <p className="muted small">{strings.keptFilter}</p>
                            <Button variant="link" data-remove-filter aria-label={strings.removeKept(n)} onClick={() => removeFilterAt(i)}>{strings.remove}</Button>
                          </div>
                        );
                      }
                      return (
                        <div key={i} className="filter" role="group" aria-label={strings.filterLabel(n)}>
                          <select aria-label={strings.filterField(n)} value={f.member || ''} onChange={(e) => update((p) => updateFilter(p, i, { member: e.target.value, values: [] }))}>
                            {withCurrent(filterMembers, f.member).map((o) => <option key={o.name} value={o.name}>{label(o)}</option>)}
                          </select>
                          <select aria-label={strings.filterOperator(n)} value={f.operator} onChange={(e) => update((p) => updateFilter(p, i, { operator: e.target.value }))}>
                            {ops.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                            {!ops.some(([v]) => v === f.operator) && <option value={f.operator}>{f.operator}</option>}
                          </select>
                          <ValueInput view={view} filter={f} label={strings.filterValue(n)}
                            draft={filterDraft} onDraft={setFilterDraft} onCommit={(draft) => {
                              setFilterDraft(null);
                              update((p) => commitFilter(p, i, draft));
                            }} />
                          <Button variant="link" data-remove-filter aria-label={strings.removeFilter(n)} onClick={() => removeFilterAt(i)}>{strings.remove}</Button>
                        </div>
                      );
                    })}
                    {filterMembers.length > 0 && (
                      <Button variant="link" data-add-filter onClick={() => update((p) => addFilter(p, filterMembers[0]))}>{strings.addFilter}</Button>
                    )}
                  </fieldset>

                  <fieldset className="members design-section">
                    <legend>{strings.sortLimit}</legend>
                    <div className="row">
                      <select aria-label={strings.sortBy} value={sortMember} onChange={(e) => update((p) => setSortMember(p, e.target.value))}>
                        <option value="">{strings.defaultOrder}</option>
                        {withCurrent(sortable(q), sortMember).map((o) => <option key={o.name} value={o.name}>{label(o)}</option>)}
                      </select>
                      <select aria-label={strings.direction} value={sortDir} disabled={!sortMember} onChange={(e) => update((p) => setSortDirection(p, e.target.value))}>
                        <option value="desc">{strings.desc}</option>
                        <option value="asc">{strings.asc}</option>
                      </select>
                    </div>
                    <Field label={strings.limit}>
                      <input
                        type="number"
                        min="1"
                        max="50000"
                        placeholder={limit.empty === 'none' ? strings.noLimit : strings.defaultLimit}
                        value={limit.value}
                        onChange={(e) => update((p) => setLimit(p, e.target.valueAsNumber < 1 ? "" : e.target.value))}
                      />
                    </Field>
                  </fieldset>
                </div>
              )}
            </Tabs>
          </div>
        )}
      </aside>

      <Dialog
        open={switchTo !== null}
        title={strings.switchTitle}
        confirmLabel={strings.switchConfirm}
        cancelLabel={strings.cancel}
        onConfirm={() => { switchView(switchTo); setSwitchTo(null); }}
        onCancel={() => setSwitchTo(null)}
      >
        <p>{strings.switchText(viewTitle(switchTo))}</p>
      </Dialog>
      <Dialog
        open={dlg.open}
        title={dlg.mode === 'copy' ? strings.saveCopyTitle : strings.saveTitle}
        initialFocus={dialogName}
        describedBy={ids.dialogText}
        busy={dlg.busy && !dlg.waiting}
        error={dlgNotice}
        confirmLabel={dlg.waiting || dlg.error ? strings.retry : strings.save}
        busyLabel={strings.saving}
        cancelLabel={strings.cancel}
        onConfirm={confirmDialog}
        onCancel={cancelDialog}
      >
        <p id={ids.dialogText}>{dlg.mode === 'copy' ? strings.saveCopyText : strings.saveText}</p>
        <Field label={strings.dialogName} className="dialog-field">
          <input
            ref={dialogName}
            value={dlg.name}
            aria-invalid={dlg.nameError || undefined}
            aria-describedby={dlg.nameError ? ids.dialogNameError : undefined}
            onChange={(e) => { const v = e.target.value; setDlg((s) => ({ ...s, name: v, nameError: s.nameError && !v.trim() })); }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              if (!(dlg.busy && !dlg.waiting)) confirmDialog();
            }}
          />
        </Field>
        {dlg.nameError && <p className="error small" role="alert" id={ids.dialogNameError}>{strings.nameNeeded}</p>}
        <CreateAccess disabled={dlg.busy} me={currentMe()} value={dlg.accessChoice} onChange={(accessChoice) => setDlg((s) => ({ ...s, accessChoice }))} />
      </Dialog>
      <SharePanel kind="report" id={saved?.id} open={shareOpen && Boolean(saved)} onClose={() => setShareOpen(false)} />
      <Toast id={toast.id} message={toast.message} tone="success" onDismiss={() => setToast((t) => ({ ...t, message: '' }))} />
    </div>
  );
}
