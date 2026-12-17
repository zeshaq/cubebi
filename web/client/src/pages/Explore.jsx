import { useEffect, useMemo, useState } from 'react';
import { api, can, cubeApi, loadMeta, viewOf } from '../api.js';
import Chart, { DataTable, VIZ_TYPES } from '../components/Chart.jsx';
import useCubeQuery, { usedPreAggregations } from '../components/useCubeQuery.js';
import { DATE_RANGES, GRANULARITIES } from '../format.js';
import Badge from '../ui/Badge.jsx';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import Tabs from '../ui/Tabs.jsx';

const OPERATORS = {
  string: [['equals', 'is'], ['notEquals', 'is not'], ['contains', 'contains'], ['notContains', 'does not contain'], ['set', 'is set'], ['notSet', 'is not set']],
  number: [['equals', '='], ['notEquals', '≠'], ['gt', '>'], ['gte', '≥'], ['lt', '<'], ['lte', '≤'], ['set', 'is set'], ['notSet', 'is not set']],
};
const NO_VALUE_OPS = new Set(['set', 'notSet']);
const CRUMBS = [{ label: 'Charts', href: '#/charts' }];

const emptyQuery = { measures: [], dimensions: [], timeDimensions: [], filters: [], order: {}, limit: 500 };

function normalize(q) {
  return { ...emptyQuery, ...q, filters: q.filters || [], order: q.order || {} };
}

/** Strip UI-only bits so the saved/run query is a clean Cube query. */
function toCubeQuery(q) {
  const out = { measures: q.measures, dimensions: q.dimensions, timeDimensions: q.timeDimensions, limit: Number(q.limit) || 500 };
  const filters = q.filters.filter((f) => f.member && f.operator && (NO_VALUE_OPS.has(f.operator) || f.values?.length));
  if (filters.length) out.filters = filters;
  if (Object.keys(q.order).length) out.order = q.order;
  return out;
}

function ValueInput({ view, filter, onChange }) {
  const [options, setOptions] = useState([]);
  const member = filter.member;
  const isDim = member && view?.dimensions.some((d) => d.name === member && d.type === 'string');
  useEffect(() => {
    if (!isDim) return setOptions([]);
    let live = true;
    cubeApi.load({ dimensions: [member], limit: 200, order: { [member]: 'asc' } })
      .then((rs) => live && setOptions(rs.tablePivot().map((r) => r[member]).filter(Boolean)))
      .catch(() => {});
    return () => { live = false; };
  }, [member, isDim]);
  if (NO_VALUE_OPS.has(filter.operator)) return null;
  const listId = `vals-${member}`;
  return (
    <>
      <input
        list={listId}
        placeholder={isDim ? 'Value(s), comma-separated' : 'Value'}
        value={(filter.values || []).join(', ')}
        onChange={(e) => onChange(e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
      />
      <datalist id={listId}>{options.map((o) => <option key={o} value={o} />)}</datalist>
    </>
  );
}

function MemberList({ title, members, selected, onToggle }) {
  if (!members.length) return null;
  return (
    <fieldset className="members">
      <legend>{title}</legend>
      {members.map((m) => (
        <label key={m.name} title={m.description || m.name}>
          <input type="checkbox" checked={selected.includes(m.name)} onChange={() => onToggle(m.name)} />
          <span>{m.shortTitle || m.title}</span>
        </label>
      ))}
    </fieldset>
  );
}

export default function Explore({ chartId, navigate }) {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);
  const [viewName, setViewName] = useState(null);
  const [q, setQ] = useState(emptyQuery);
  const [viz, setViz] = useState({ type: 'bar' });
  const [chart, setChart] = useState(null);
  const [name, setName] = useState('');
  const [tab, setTab] = useState('table');
  const [sql, setSql] = useState('');
  const [status, setStatus] = useState('');
  const [dashboards, setDashboards] = useState([]);

  const loadModel = () => {
    setMetaError(null);
    loadMeta().then((m) => { setMeta(m); setViewName((v) => v || m[0]?.name); }).catch((e) => setMetaError(e.message));
  };
  useEffect(() => {
    loadModel();
    api.get('/api/dashboards').then(setDashboards).catch(() => {});
  }, []);

  useEffect(() => {
    if (!chartId) { setChart(null); return; }
    api.get(`/api/charts/${chartId}`).then((c) => {
      setChart(c); setName(c.name); setViz(c.viz || { type: 'table' });
      setQ(normalize(c.query)); setViewName(viewOf(c.query));
    }).catch((e) => setStatus(e.message));
  }, [chartId]);

  const view = meta?.find((c) => c.name === viewName);
  const timeDims = view?.dimensions.filter((d) => d.type === 'time') || [];
  const plainDims = view?.dimensions.filter((d) => d.type !== 'time') || [];
  const cubeQuery = useMemo(() => toCubeQuery(q), [q]);
  const { loading, error, reference, retry, resultSet, query: loadedQuery } = useCubeQuery(cubeQuery);
  const td = q.timeDimensions[0];

  useEffect(() => {
    if (tab !== 'sql' || !resultSet || !can('cube.sql')) return;
    cubeApi.sql(cubeQuery).then((s) => setSql(s.sql())).catch((e) => setSql(`-- ${e.message}`));
  }, [tab, resultSet, cubeQuery]);

  const set = (patch) => setQ((prev) => ({ ...prev, ...patch }));
  const toggle = (key, name) => setQ((prev) => {
    const list = prev[key].includes(name) ? prev[key].filter((x) => x !== name) : [...prev[key], name];
    const order = { ...prev.order };
    if (!list.includes(name)) delete order[name];
    return { ...prev, [key]: list, order };
  });
  const setTd = (patch) => {
    const cur = q.timeDimensions[0] || { dimension: timeDims[0]?.name };
    const next = { ...cur, ...patch };
    if (!next.dimension) return set({ timeDimensions: [] });
    if (!next.granularity) delete next.granularity;
    if (!next.dateRange) delete next.dateRange;
    set({ timeDimensions: [next] });
  };
  const switchView = (v) => { setViewName(v); setQ(emptyQuery); };

  const orderEntry = Object.entries(q.order)[0] || ['', 'desc'];
  const sortable = [...q.measures, ...q.dimensions, ...(td?.granularity ? [td.dimension] : [])];
  const memberTitle = (n) => view && [...view.measures, ...view.dimensions].find((m) => m.name === n)?.shortTitle;

  async function save(asNew) {
    if (!name.trim()) { setStatus('Give the chart a name first.'); return; }
    const body = { name: name.trim(), query: cubeQuery, viz };
    try {
      const saved = chart && !asNew ? await api.put(`/api/charts/${chart.id}`, body) : await api.post('/api/charts', body);
      setChart(saved);
      setStatus('Saved.');
      if (!chart || asNew) navigate(`#/explore/${saved.id}`);
    } catch (e) { setStatus(e.message); }
  }
  async function addToDashboard(did) {
    if (!chart) { setStatus('Save the chart before adding it to a dashboard.'); return; }
    try {
      await api.post(`/api/dashboards/${did}/items`, { chart_id: chart.id, width: ['kpi', 'table'].includes(viz.type) ? 2 : 1 });
      setStatus(`Added to “${dashboards.find((d) => String(d.id) === String(did))?.name}”.`);
    } catch (e) { setStatus(e.message); }
  }

  if (metaError) {
    return (
      <div className="page">
        {isRoleRefusal(metaError) ? <NoAccess /> : <ErrorState what="Could not load the data model" message={metaError} onRetry={loadModel} />}
      </div>
    );
  }
  if (!meta) return <div className="page"><Skeleton lines={6} label="Loading data model…" /></div>;
  const preaggs = usedPreAggregations(resultSet);

  return (
    <div className="explore">
      <aside className="panel">
        <Field label="View">
          <select value={viewName || ''} onChange={(e) => switchView(e.target.value)}>
            {meta.map((c) => <option key={c.name} value={c.name}>{c.title}</option>)}
          </select>
        </Field>
        {view?.description && <p className="muted small">{view.description}</p>}

        <MemberList title="Measures" members={view?.measures || []} selected={q.measures} onToggle={(n) => toggle('measures', n)} />
        <MemberList title="Dimensions" members={plainDims} selected={q.dimensions} onToggle={(n) => toggle('dimensions', n)} />

        {timeDims.length > 0 && (
          <fieldset className="members">
            <legend>Time</legend>
            <Field label="Field">
              <select value={td?.dimension || ''} onChange={(e) => setTd({ dimension: e.target.value })}>
                <option value="">None</option>
                {timeDims.map((d) => <option key={d.name} value={d.name}>{d.shortTitle}</option>)}
              </select>
            </Field>
            {td && (
              <>
                <Field label="Group by">
                  <select value={td.granularity || ''} onChange={(e) => setTd({ granularity: e.target.value })}>
                    <option value="">No grouping</option>
                    {GRANULARITIES.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </Field>
                <Field label="Date range">
                  <select value={typeof td.dateRange === 'string' ? td.dateRange : td.dateRange ? 'custom' : ''}
                    onChange={(e) => setTd({ dateRange: e.target.value === 'custom' ? [new Date(Date.now() - 864e5 * 30).toISOString().slice(0, 10), new Date().toISOString().slice(0, 10)] : e.target.value })}>
                    <option value="">All time</option>
                    {DATE_RANGES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
                    <option value="custom">Custom…</option>
                  </select>
                </Field>
                {Array.isArray(td.dateRange) && (
                  <div className="row">
                    <input type="date" value={td.dateRange[0]} onChange={(e) => setTd({ dateRange: [e.target.value, td.dateRange[1]] })} />
                    <input type="date" value={td.dateRange[1]} onChange={(e) => setTd({ dateRange: [td.dateRange[0], e.target.value] })} />
                  </div>
                )}
              </>
            )}
          </fieldset>
        )}

        <fieldset className="members">
          <legend>Filters</legend>
          {q.filters.map((f, i) => {
            const m = view && [...view.measures, ...view.dimensions].find((x) => x.name === f.member);
            const ops = OPERATORS[m?.type === 'number' ? 'number' : 'string'];
            const update = (patch) => set({ filters: q.filters.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
            return (
              <div key={i} className="filter">
                <select value={f.member} onChange={(e) => update({ member: e.target.value, values: [] })}>
                  {[...(view?.dimensions.filter((d) => d.type !== 'time') || []), ...(view?.measures || [])].map((x) => (
                    <option key={x.name} value={x.name}>{x.shortTitle}</option>
                  ))}
                </select>
                <select value={f.operator} onChange={(e) => update({ operator: e.target.value })}>
                  {ops.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                <ValueInput view={view} filter={f} onChange={(values) => update({ values })} />
                <Button variant="link" onClick={() => set({ filters: q.filters.filter((_, j) => j !== i) })} aria-label="Remove filter">Remove</Button>
              </div>
            );
          })}
          <Button variant="link" onClick={() => set({ filters: [...q.filters, { member: plainDims[0]?.name, operator: 'equals', values: [] }] })}>+ Add filter</Button>
        </fieldset>

        <fieldset className="members">
          <legend>Sort &amp; limit</legend>
          <div className="row">
            <select value={orderEntry[0]} onChange={(e) => set({ order: e.target.value ? { [e.target.value]: orderEntry[1] } : {} })}>
              <option value="">Default order</option>
              {sortable.map((n) => <option key={n} value={n}>{memberTitle(n) || n}</option>)}
            </select>
            <select value={orderEntry[1]} disabled={!orderEntry[0]} onChange={(e) => set({ order: { [orderEntry[0]]: e.target.value } })}>
              <option value="desc">High → low</option>
              <option value="asc">Low → high</option>
            </select>
          </div>
          <Field label="Row limit">
            <input type="number" min="1" max="50000" value={q.limit} onChange={(e) => set({ limit: e.target.value })} />
          </Field>
        </fieldset>
      </aside>

      <section className="workspace">
        <PageHeader
          crumbs={CRUMBS}
          heading={<input className="title-input" placeholder="Untitled chart" value={name} onChange={(e) => setName(e.target.value)} />}
          controls={(
            <select value="" onChange={(e) => e.target.value && addToDashboard(e.target.value)} disabled={!dashboards.length}>
              <option value="">Add to dashboard…</option>
              {dashboards.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
          primary={<Button variant="primary" onClick={() => save(false)}>{chart ? 'Save' : 'Save chart'}</Button>}
          more={chart ? [{ id: 'save-as-new', label: 'Save as new', onSelect: () => save(true) }] : []}
        />
        {status && <p className="muted small status-line" role="status">{status}</p>}

        <SegmentedControl label="Chart type" options={VIZ_TYPES} value={viz.type} onChange={(type) => setViz({ ...viz, type })} />

        <div className="card result">
          {error && (isRoleRefusal(error)
            ? <NoAccess compact />
            : <ErrorState what="The query could not be run" message={error} reference={reference} onRetry={retry} />)}
          {!error && !resultSet && !loading && <EmptyState message="Choose measures and dimensions on the left to start." />}
          {loading && <div className="loading-bar" aria-label="Loading" />}
          {loading && !resultSet && <Skeleton lines={3} block />}
          {resultSet && loadedQuery && <Chart resultSet={resultSet} query={loadedQuery} type={viz.type} height={400} />}
        </div>

        {resultSet && loadedQuery && (
          <div className="card">
            <Tabs
              label="Result"
              tabs={[
                { id: 'table', label: 'Data' },
                ...(can('cube.sql') ? [{ id: 'sql', label: 'Generated SQL' }] : []),
                { id: 'json', label: 'Query JSON' },
              ]}
              value={tab}
              onChange={setTab}
              extra={(
                <span className="muted small push">
                  {resultSet.tablePivot().length} rows
                  {preaggs.length > 0 && <Badge title="Served from Cube Store pre-aggregation">⚡ {preaggs.join(', ')}</Badge>}
                </span>
              )}
            >
              {tab === 'table' && <DataTable resultSet={resultSet} query={loadedQuery} maxRows={200} />}
              {tab === 'sql' && can('cube.sql') && <pre className="code">{sql}</pre>}
              {tab === 'json' && <pre className="code">{JSON.stringify(cubeQuery, null, 2)}</pre>}
            </Tabs>
          </div>
        )}
      </section>
    </div>
  );
}
