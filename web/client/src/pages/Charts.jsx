import { useEffect, useState } from 'react';
import { api, can, viewOf } from '../api.js';
import { VIZ_TYPES } from '../components/Chart.jsx';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

// Without content.write (a Viewer) the page lists the charts read-only: each opens the read-only chart view, and there is no
// New chart or Delete (plan 1.5 package 1).
export default function Charts() {
  const writes = can('content.write');
  const [charts, setCharts] = useState(null);
  const [error, setError] = useState(null);
  const [failed, setFailed] = useState(null);
  const load = () => {
    setFailed(null);
    return api.get('/api/charts').then(setCharts).catch((e) => setFailed(e.message));
  };
  useEffect(() => { load(); }, []);
  const remove = async (c) => {
    if (!window.confirm(`Delete “${c.name}”? It will also be removed from dashboards.`)) return;
    setError(null);
    try {
      await api.del(`/api/charts/${c.id}`);
    } catch (e) {
      setError({ message: e.message, chart: c });
    }
    load();
  };
  return (
    <div className="page">
      <PageHeader title="Saved charts" primary={writes && <Button variant="primary" href="#/explore">New chart</Button>} />
      {error && (isRoleRefusal(error.message)
        ? <NoAccess compact />
        : <ErrorState what="The chart could not be deleted" message={error.message} onRetry={() => remove(error.chart)} />)}
      {failed && (isRoleRefusal(failed) ? <NoAccess compact /> : <ErrorState what="The saved charts could not be loaded" message={failed} onRetry={load} />)}
      {!charts && !failed && <Skeleton lines={4} />}
      {charts?.length === 0 && <EmptyState message={writes ? 'No saved charts yet. Build one in Explore.' : 'No saved charts yet.'} />}
      <div className="list">
        {charts?.map((c) => (
          <div key={c.id} className="list-row">
            <a href={writes ? `#/explore/${c.id}` : `#/chart/${c.id}`} className="list-main">
              <strong>{c.name}</strong>
              <span className="muted small">{VIZ_TYPES.find((v) => v.id === c.viz?.type)?.label || 'Table'} · {viewOf(c.query)} · updated {new Date(c.updated_at).toLocaleString()}</span>
            </a>
            {writes && <Button variant="link-danger" onClick={() => remove(c)}>Delete</Button>}
          </div>
        ))}
      </div>
    </div>
  );
}
