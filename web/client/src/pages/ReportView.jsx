import { useEffect, useState } from 'react';
import { api, can } from '../api.js';
import Chart, { DataTable } from '../components/Chart.jsx';
import { isSqlReport, mayRun } from '../components/reportQuery.js';
import { NOT_SHARED, isContentRefusal } from '../components/sharing/contentAccess.js';
import useCubeQuery from '../components/useCubeQuery.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import { describeReport } from './Reports.jsx';

// One report, run and shown, with no editing control (#/reports/<id>; the read-only chart view of plan 1.5 package 1 until
// plan 1.6 package 1). The Reports page and the dashboard tiles link here for a role without content.write, and for every
// role when the report is Semantic SQL. Such a report is shown as a table; a role without cube.semantic-sql gets the
// no-access state in its place, and nothing is asked of Cube (the server would refuse it).
const CRUMBS = [{ label: 'Reports', href: '#/reports' }];
export default function ReportView({ id }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [showTable, setShowTable] = useState(false);
  const load = () => {
    setError(null);
    api.get(`/api/reports/${id}`).then(setReport).catch((e) => setError(e.message));
  };
  useEffect(load, [id]);
  const sql = isSqlReport(report);
  const allowed = mayRun(report, can);
  const {
    loading, error: queryError, reference, retry, resultSet, query,
  } = useCubeQuery(allowed ? report?.query : null, { kind: sql ? 'sql' : 'json' });

  if (isContentRefusal(error)) {
    return (
      <div className="page">
        <PageHeader crumbs={CRUMBS} title="Report" />
        <EmptyState message={NOT_SHARED} />
      </div>
    );
  }
  if (error) {
    return (
      <div className="page">
        {isRoleRefusal(error) ? <NoAccess /> : <ErrorState what="The report could not be loaded" message={error} onRetry={load} />}
      </div>
    );
  }
  if (!report) return <div className="page"><Skeleton lines={4} block /></div>;
  const type = sql ? 'table' : report.viz?.type || 'table';
  return (
    <div className="page">
      <PageHeader
        crumbs={CRUMBS}
        title={report.name}
        controls={!['table', 'kpi'].includes(type) && (
          <Button onClick={() => setShowTable((s) => !s)}>{showTable ? 'Show chart' : 'Show table'}</Button>
        )}
      />
      {report.description && <p className="muted">{report.description}</p>}
      <p className="muted small">
        {describeReport(report)} · updated {new Date(report.updated_at).toLocaleString()}
      </p>
      <div className="card result">
        {!allowed && <NoAccess compact />}
        {loading && <div className="loading-bar" aria-label="Loading" />}
        {loading && !resultSet && <Skeleton lines={3} block />}
        {queryError && (isRoleRefusal(queryError)
          ? <NoAccess compact />
          : <ErrorState what="The report's data could not be loaded" message={queryError} reference={reference} onRetry={retry} />)}
        {resultSet && query && (showTable
          ? <DataTable resultSet={resultSet} query={query} maxRows={1000} />
          : <Chart resultSet={resultSet} query={query} type={type} height={400} />)}
      </div>
    </div>
  );
}
