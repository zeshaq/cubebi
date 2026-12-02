import { useEffect, useState } from 'react';
import { api, viewOf } from '../api.js';
import { VIZ_TYPES } from '../components/Chart.jsx';

export default function Charts() {
  const [charts, setCharts] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api.get('/api/charts').then(setCharts).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const remove = async (c) => {
    if (!window.confirm(`Delete “${c.name}”? It will also be removed from dashboards.`)) return;
    await api.del(`/api/charts/${c.id}`);
    load();
  };
  return (
    <div className="page">
      <div className="page-head">
        <h1>Saved charts</h1>
        <a className="button primary" href="#/explore">New chart</a>
      </div>
      {error && <p className="error">{error}</p>}
      {charts?.length === 0 && <p className="empty">No saved charts yet. Build one in Explore.</p>}
      <div className="list">
        {charts?.map((c) => (
          <div key={c.id} className="list-row">
            <a href={`#/explore/${c.id}`} className="list-main">
              <strong>{c.name}</strong>
              <span className="muted small">{VIZ_TYPES.find((v) => v.id === c.viz?.type)?.label || 'Table'} · {viewOf(c.query)} · updated {new Date(c.updated_at).toLocaleString()}</span>
            </a>
            <button className="link danger" onClick={() => remove(c)}>Delete</button>
          </div>
        ))}
      </div>
    </div>
  );
}
