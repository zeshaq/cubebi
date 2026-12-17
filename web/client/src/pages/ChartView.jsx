import { useEffect, useState } from 'react';
import { api, viewOf } from '../api.js';
import Chart, { DataTable, VIZ_TYPES } from '../components/Chart.jsx';
import useCubeQuery from '../components/useCubeQuery.js';
import Button from '../ui/Button.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

// The read-only chart view (plan 1.5 package 1, #/chart/<id>): a saved chart rendered with its saved query and
// visualisation, with no editing control. The Charts page and the dashboard tiles link here for a role without
// content.write, and to Explore for the others.
const CRUMBS = [{ label: 'Charts', href: '#/charts' }];
export default function ChartView({ id }) {
  const [chart, setChart] = useState(null);
  const [error, setError] = useState(null);
  const [showTable, setShowTable] = useState(false);
  const load = () => {
    setError(null);
    api.get(`/api/charts/${id}`).then(setChart).catch((e) => setError(e.message));
  };
  useEffect(load, [id]);
  const { loading, error: queryError, reference, retry, resultSet, query } = useCubeQuery(chart?.query);

  if (error) {
    return (
      <div className="page">
        {isRoleRefusal(error) ? <NoAccess /> : <ErrorState what="The chart could not be loaded" message={error} onRetry={load} />}
      </div>
    );
  }
  if (!chart) return <div className="page"><Skeleton lines={4} block /></div>;
  const type = chart.viz?.type || 'table';
  return (
    <div className="page">
      <PageHeader
        crumbs={CRUMBS}
        title={chart.name}
        controls={!['table', 'kpi'].includes(type) && (
          <Button onClick={() => setShowTable((s) => !s)}>{showTable ? 'Show chart' : 'Show table'}</Button>
        )}
      />
      {chart.description && <p className="muted">{chart.description}</p>}
      <p className="muted small">
        {VIZ_TYPES.find((v) => v.id === type)?.label || 'Table'} · {viewOf(chart.query)} · updated {new Date(chart.updated_at).toLocaleString()}
      </p>
      <div className="card result">
        {loading && <div className="loading-bar" aria-label="Loading" />}
        {loading && !resultSet && <Skeleton lines={3} block />}
        {queryError && (isRoleRefusal(queryError)
          ? <NoAccess compact />
          : <ErrorState what="The chart's data could not be loaded" message={queryError} reference={reference} onRetry={retry} />)}
        {resultSet && query && (showTable
          ? <DataTable resultSet={resultSet} query={query} maxRows={1000} />
          : <Chart resultSet={resultSet} query={query} type={type} height={400} />)}
      </div>
    </div>
  );
}
