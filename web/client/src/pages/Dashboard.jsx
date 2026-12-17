import { useEffect, useMemo, useState } from 'react';
import { api, can } from '../api.js';
import Chart, { DataTable } from '../components/Chart.jsx';
import useCubeQuery from '../components/useCubeQuery.js';
import { DATE_RANGES } from '../format.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import IconButton from '../ui/IconButton.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

// The labels of the icon-only buttons (fixed strings: requireLabel may throw only on a missing one; rule R4 of plan 2.0).
const strings = {
  moveEarlier: 'Move earlier',
  moveLater: 'Move later',
};
const CRUMBS = [{ label: 'Dashboards', href: '#/dashboards' }];

function Tile({ item, dateRange, onWidth, onMove, onRemove, first, last, editing, writes }) {
  const [showTable, setShowTable] = useState(false);
  const query = useMemo(() => {
    const q = item.chart.query;
    if (!dateRange || !q.timeDimensions?.length) return q;
    return { ...q, timeDimensions: q.timeDimensions.map((t) => ({ ...t, dateRange })) };
  }, [item.chart.query, dateRange]);
  const { loading, error, reference, retry, resultSet, query: loaded } = useCubeQuery(query);
  const type = item.chart.viz?.type || 'table';
  return (
    <div className={`card tile ${item.width === 2 ? 'wide' : ''}`}>
      <div className="tile-head">
        {writes
          ? <a href={`#/explore/${item.chart.id}`} className="tile-title" title="Open in Explore">{item.chart.name}</a>
          : <a href={`#/chart/${item.chart.id}`} className="tile-title" title="Open the chart">{item.chart.name}</a>}
        <div className="tile-actions">
          {!['table', 'kpi'].includes(type) && (
            <Button variant="link" onClick={() => setShowTable((s) => !s)}>{showTable ? 'Chart' : 'Table'}</Button>
          )}
          {editing && (
            <>
              <Button variant="link" onClick={onWidth}>{item.width === 2 ? 'Half width' : 'Full width'}</Button>
              <IconButton variant="link" icon="arrowUp" label={strings.moveEarlier} disabled={first} onClick={() => onMove(-1)} />
              <IconButton variant="link" icon="arrowDown" label={strings.moveLater} disabled={last} onClick={() => onMove(1)} />
              <Button variant="link-danger" onClick={onRemove}>Remove</Button>
            </>
          )}
        </div>
      </div>
      {loading && <div className="loading-bar" aria-label="Loading" />}
      {loading && !resultSet && <Skeleton lines={3} />}
      {error && (isRoleRefusal(error)
        ? <NoAccess compact />
        : <ErrorState what="This chart's data could not be loaded" message={error} reference={reference} onRetry={retry} />)}
      {resultSet && loaded && (showTable
        ? <DataTable resultSet={resultSet} query={loaded} maxRows={100} />
        : <Chart resultSet={resultSet} query={loaded} type={type} height={280} />)}
    </div>
  );
}

// Without content.write (a Viewer): no Edit, and the date-range select is applied to this view only, without saving; the
// saved range stays the editor's (plan 1.5 package 1).
export default function Dashboard({ id, navigate }) {
  const writes = can('content.write');
  const [d, setD] = useState(null);
  const [viewRange, setViewRange] = useState(undefined);
  const [charts, setCharts] = useState([]);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const load = () => api.get(`/api/dashboards/${id}`).then(setD).catch((e) => setError(e.message));
  const reload = () => {
    setError(null);
    load();
  };
  useEffect(() => {
    load();
    if (writes) api.get('/api/charts').then(setCharts).catch(() => {});
  }, [id]);

  if (error) {
    return (
      <div className="page">
        {isRoleRefusal(error) ? <NoAccess /> : <ErrorState what="The dashboard could not be loaded or changed" message={error} onRetry={reload} />}
      </div>
    );
  }
  if (!d) return <div className="page wide"><Skeleton lines={4} block /></div>;

  const saveMeta = (patch) => api.put(`/api/dashboards/${id}`, { ...d, ...patch }).then((x) => setD({ ...d, ...x })).catch((e) => setError(e.message));
  const dateRange = viewRange !== undefined ? viewRange : d.date_range;
  const chooseRange = (value) => (writes ? saveMeta({ date_range: value || null }) : setViewRange(value || null));
  const move = async (idx, dir) => {
    const items = [...d.items];
    [items[idx], items[idx + dir]] = [items[idx + dir], items[idx]];
    setD({ ...d, items });
    await api.put(`/api/dashboards/${id}/order`, { itemIds: items.map((i) => i.id) });
  };
  const remove = async () => {
    if (!window.confirm(`Delete dashboard “${d.name}”? Saved charts are kept.`)) return;
    await api.del(`/api/dashboards/${id}`);
    navigate('#/dashboards');
  };

  return (
    <div className="page wide">
      <PageHeader
        crumbs={CRUMBS}
        title={d.name}
        heading={editing && <input className="title-input" defaultValue={d.name} onBlur={(e) => e.target.value.trim() && saveMeta({ name: e.target.value.trim() })} />}
        controls={(
          <Field label="Date range" inline>
            <select value={dateRange || ''} onChange={(e) => chooseRange(e.target.value)}>
              <option value="">As saved per chart</option>
              {DATE_RANGES.map((r) => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
            </select>
          </Field>
        )}
        primary={writes && <Button onClick={() => setEditing((x) => !x)}>{editing ? 'Done' : 'Edit'}</Button>}
      />
      {writes && editing && (
        <div className="toolbar">
          <input className="grow" placeholder="Description" defaultValue={d.description} onBlur={(e) => saveMeta({ description: e.target.value })} />
          <select value="" onChange={async (e) => {
            if (!e.target.value) return;
            const c = charts.find((x) => String(x.id) === e.target.value);
            await api.post(`/api/dashboards/${id}/items`, { chart_id: c.id, width: ['kpi', 'table'].includes(c.viz?.type) ? 2 : 1 });
            load();
          }}>
            <option value="">Add saved chart…</option>
            {charts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <Button href="#/explore">New chart</Button>
          <Button variant="danger" onClick={remove}>Delete dashboard</Button>
        </div>
      )}
      {!editing && d.description && <p className="muted">{d.description}</p>}
      {d.items.length === 0 && <EmptyState message={writes ? 'This dashboard is empty. Choose Edit to add saved charts.' : 'This dashboard is empty.'} />}
      <div className="dash-grid">
        {d.items.map((item, i) => (
          <Tile
            key={item.id}
            item={item}
            dateRange={dateRange}
            editing={writes && editing}
            writes={writes}
            first={i === 0}
            last={i === d.items.length - 1}
            onMove={(dir) => move(i, dir)}
            onWidth={async () => { await api.put(`/api/dashboards/${id}/items/${item.id}`, { width: item.width === 2 ? 1 : 2 }); load(); }}
            onRemove={async () => { await api.del(`/api/dashboards/${id}/items/${item.id}`); load(); }}
          />
        ))}
      </div>
    </div>
  );
}
