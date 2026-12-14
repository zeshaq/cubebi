import { useEffect, useState } from 'react';
import { api, viewOf } from '../api.js';
import Chart, { DataTable, VIZ_TYPES } from '../components/Chart.jsx';
import useCubeQuery from '../components/useCubeQuery.js';

// The read-only chart view (plan 1.5 package 1, #/chart/<id>): a saved chart rendered with its saved query and
// visualisation, with no editing control. The Charts page and the dashboard tiles link here for a role without
// content.write, and to Explore for the others.
export default function ChartView({ id }) {
  const [chart, setChart] = useState(null);
  const [error, setError] = useState(null);
  const [showTable, setShowTable] = useState(false);
  useEffect(() => {
    api.get(`/api/charts/${id}`).then(setChart).catch((e) => setError(e.message));
  }, [id]);
  const { loading, error: queryError, resultSet, query } = useCubeQuery(chart?.query);

  if (error) return <div className="page"><p className="error">{error}</p></div>;
  if (!chart) return <div className="page"><p className="muted">Loading…</p></div>;
  const type = chart.viz?.type || 'table';
  return (
    <div className="page">
      <div className="page-head">
        <h1>{chart.name}</h1>
        {!['table', 'kpi'].includes(type) && (
          <button onClick={() => setShowTable((s) => !s)}>{showTable ? 'Show chart' : 'Show table'}</button>
        )}
      </div>
      {chart.description && <p className="muted">{chart.description}</p>}
      <p className="muted small">
        {VIZ_TYPES.find((v) => v.id === type)?.label || 'Table'} · {viewOf(chart.query)} · updated {new Date(chart.updated_at).toLocaleString()}
      </p>
      <div className="card result">
        {loading && <div className="loading-bar" aria-label="Loading" />}
        {queryError && <p className="error">{queryError}</p>}
        {resultSet && query && (showTable
          ? <DataTable resultSet={resultSet} query={query} maxRows={1000} />
          : <Chart resultSet={resultSet} query={query} type={type} height={400} />)}
      </div>
    </div>
  );
}
