import { useEffect, useState } from 'react';
import { api } from '../api.js';
import QueryTrend from '../components/QueryTrend.jsx';
import Badge from '../ui/Badge.jsx';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import Skeleton from '../ui/Skeleton.jsx';

const strings = {
  title: 'Performance',
  intro: 'Query volume, duration and errors, and the share served from pre-aggregations.',
  range: 'Time range',
  refresh: 'Refresh',
  failed: 'Query performance could not be loaded',
  noTrend: 'No query activity in the available period.',
  noSlowest: 'No measured queries in the available period.',
  asOf: (at) => `As of ${at} UTC`,
  coverage: (effective, requested, start) =>
    `Showing the last ${effective} of ${requested} hours. Data before ${start} UTC is unavailable due to query log retention.`,
  trend: 'Query volume and errors',
  slowest: 'Slowest queries',
  columns: ['Time (UTC)', 'ID', 'API type', 'Duration', 'Status', 'Pre-aggregated'],
  unknown: '—',
  preaggregated: 'Pre-aggregated',
  notPreaggregated: 'Not pre-aggregated',
  noDurations: 'No measured durations',
};

const RANGES = [
  { id: '1', label: 'Last hour' },
  { id: '24', label: 'Last 24 hours' },
  { id: '168', label: 'Last 7 days' },
];
const counts = new Intl.NumberFormat('en-US');
const durations = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const utc = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium' });

const count = (value) => (Number.isFinite(Number(value)) ? counts.format(Number(value)) : '0');
const duration = (value) => (value == null || !Number.isFinite(Number(value)) ? strings.unknown : `${durations.format(Number(value))} ms`);
const at = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? strings.unknown : utc.format(date);
};
const share = (part, whole) => (whole > 0 ? `${((Number(part) / Number(whole)) * 100).toFixed(1).replace(/\.0$/, '')}%` : null);
const numeric = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

function Metric({ label, value, detail }) {
  return (
    <div className="card performance-metric">
      <dt className="muted small">{label}</dt>
      <dd className="performance-metric-value">{value}</dd>
      {detail && <dd className="muted small">{detail}</dd>}
    </div>
  );
}

export default function Performance() {
  const [hours, setHours] = useState(24);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api.get(`/api/query-performance?hours=${hours}`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(e.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [hours, attempt]);

  const retry = () => setAttempt((n) => n + 1);
  const series = Array.isArray(data?.series) ? data.series.filter((bucket) => bucket.available !== false) : [];
  const slowest = Array.isArray(data?.slowest) ? data.slowest.slice(0, 10) : [];
  const total = numeric(data?.total);
  const errors = numeric(data?.errors);
  const successes = numeric(data?.successes);
  const accelerated = numeric(data?.accelerated);
  const errorShare = share(errors, total);
  const acceleratedShare = share(accelerated, successes);

  return (
    <div className="page wide performance-page">
      <PageHeader
        title={strings.title}
        controls={(
          <>
            <SegmentedControl label={strings.range} options={RANGES} value={String(hours)} onChange={(id) => setHours(Number(id))} />
            <Button disabled={loading} onClick={retry}>{strings.refresh}</Button>
          </>
        )}
      />
      <p className="muted">{strings.intro}</p>
      {error && (isRoleRefusal(error)
        ? <NoAccess compact />
        : <ErrorState what={strings.failed} message={error} onRetry={retry} />)}
      {loading && <Skeleton lines={6} block />}
      {data && !loading && (
        <div aria-busy={loading || undefined}>
          {data.asOf && <p className="muted small" role="status">{strings.asOf(at(data.asOf))}</p>}
          {data.effectiveHours < data.hours && (
            <p role="status">{strings.coverage(data.effectiveHours, data.hours, at(data.availableFrom))}</p>
          )}
          <dl className="performance-metrics">
            <Metric label="Total queries" value={count(total)} detail={`${count(successes)} successful`} />
            <Metric label="Errors" value={count(errors)} detail={errorShare ? `${errorShare} of queries` : undefined} />
            <Metric label="p50 duration" value={duration(data.p50Ms)} detail={data.p50Ms == null ? strings.noDurations : undefined} />
            <Metric label="p95 duration" value={duration(data.p95Ms)} detail={data.p95Ms == null ? strings.noDurations : undefined} />
            <Metric
              label="Pre-aggregation rate"
              value={acceleratedShare ?? strings.unknown}
              detail={acceleratedShare ? `${count(accelerated)} accelerated` : undefined}
            />
          </dl>
          <section className="card" aria-labelledby="performance-trend-heading">
            <h2 id="performance-trend-heading">{strings.trend}</h2>
            {total > 0 && series.length
              ? <QueryTrend series={series} hours={data.hours ?? hours} />
              : <EmptyState message={strings.noTrend} />}
          </section>
          <section className="card" aria-labelledby="performance-slowest-heading">
            <h2 id="performance-slowest-heading">{strings.slowest}</h2>
            {slowest.length === 0
              ? <EmptyState message={strings.noSlowest} />
              : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead><tr>{strings.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
                    <tbody>
                      {slowest.map((row) => (
                        <tr key={String(row.id)}>
                          <td><time dateTime={row.at}>{at(row.at)}</time></td>
                          <td><a href={`#/queries/${row.id}`}>{row.id}</a></td>
                          <td>{row.apiType || strings.unknown}</td>
                          <td>{duration(row.durationMs)}</td>
                          <td>{row.status || strings.unknown}</td>
                          <td>{row.accelerated ? <Badge>{strings.preaggregated}</Badge> : strings.notPreaggregated}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
          </section>
        </div>
      )}
    </div>
  );
}
