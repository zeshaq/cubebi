import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import SegmentedControl from '../ui/SegmentedControl.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import './Usage.css';

const ranges = [
  { id: '7', label: 'Last 7 days' },
  { id: '30', label: 'Last 30 days' },
];
const counts = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 6,
});
const cost = value => value > 0 && value < 0.000001 ? '<$0.000001' : usd.format(value);
const utc = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium',
});
const columns = [
  ['queries', 'Queries'],
  ['errors', 'Query errors'],
  ['events', 'Audit events'],
  ['denials', 'Refusals'],
  ['calls', 'AI calls'],
  ['tokens', 'Total tokens'],
  ['costUsd', 'Known cost (USD)', cost],
  ['unpriced', 'Calls with unknown cost'],
];

function DailyActivity({ series }) {
  const ticks = [...new Set([0, Math.floor(series.length / 2), series.length - 1])];
  return (
    <section className="card" aria-labelledby="usage-activity">
      <h2 id="usage-activity">Daily activity</h2>
      <p className="muted small">Each row is scaled to its own peak. Exact counts are in the daily table.</p>
      <div className="usage-chart" aria-hidden="true">
        {['queries', 'events', 'calls'].map(key => {
          const peak = Math.max(...series.map(row => row[key]));
          const [, label] = columns.find(([field]) => field === key);
          return (
            <div className="usage-track" key={key}>
              <div className="usage-scale small">
                <strong>{label}</strong>
                <span className="muted">Peak {counts.format(peak)}</span>
              </div>
              <div className="usage-bars">
                {series.map(row => (
                  <span key={row.day} title={`${row.day} UTC · ${label} ${counts.format(row[key])}`}>
                    {row[key] > 0 && <span style={{ height: `${row[key] / peak * 100}%` }} />}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
        <div className="usage-axis small muted">
          {ticks.map(i => <span key={i}>{series[i].day.slice(5)}</span>)}
        </div>
      </div>
    </section>
  );
}

function UsageReport({ data }) {
  const { series, asOf, retentionDays } = data;
  const totals = Object.fromEntries(columns.map(([key]) => [
    key, series.reduce((sum, row) => sum + row[key], 0),
  ]));
  const active = Object.values(totals).some(value => value > 0);
  return (
    <>
      <p className="muted small" role="status">
        As of <time dateTime={asOf}>{utc.format(new Date(asOf))} UTC</time>. Today is partial.
      </p>
      <p className="muted small">
        Query history is retained for {retentionDays} days. Queries and errors outside that window
        appear as zero, so totals may be incomplete. Known cost excludes calls with unknown cost.
      </p>
      <dl className="usage-metrics">
        {columns.map(([key, label, format = counts.format]) => (
          <div className="card" key={key}>
            <dt className="muted small">{label}</dt>
            <dd>{format(totals[key])}</dd>
          </div>
        ))}
      </dl>
      {active ? (
        <>
          <DailyActivity series={series} />
          <section className="card" aria-labelledby="usage-daily">
            <h2 id="usage-daily">Daily breakdown</h2>
            <div className="table-wrap" role="region" aria-labelledby="usage-daily" tabIndex={0}>
              <table className="data-table" aria-labelledby="usage-daily">
                <thead>
                  <tr>
                    <th scope="col">Day (UTC)</th>
                    {columns.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {series.map(row => (
                    <tr key={row.day}>
                      <th scope="row"><time dateTime={row.day}>{row.day}</time></th>
                      {columns.map(([key, , format = counts.format]) => (
                        <td key={key}>{format(row[key])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : <EmptyState message="No usage recorded in this period." />}
    </>
  );
}

export default function Usage() {
  const [days, setDays] = useState('7');
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState(null);
  const loading = response === null;

  useEffect(() => {
    const controller = new AbortController();
    api.get(`/api/admin/usage?days=${days}`, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        if (data?.days !== Number(days) || !Array.isArray(data.series)
          || !Number.isFinite(Date.parse(data.asOf))) {
          throw new Error('Invalid usage report.');
        }
        setResponse({ data });
      })
      .catch(error => {
        if (!controller.signal.aborted) setResponse({ error: error.message || 'Request failed.' });
      });
    return () => controller.abort();
  }, [days, attempt]);

  const retry = () => {
    setResponse(null);
    setAttempt(n => n + 1);
  };
  const changeRange = id => {
    if (id === days) return;
    setResponse(null);
    setDays(id);
  };

  return (
    <div className="page wide usage-page">
      <PageHeader
        title="Usage"
        controls={(
          <>
            <SegmentedControl label="Time range" options={ranges} value={days} onChange={changeRange} />
            <Button disabled={loading} onClick={retry}>Refresh</Button>
          </>
        )}
      />
      <p className="muted">Queries, audit events and AI usage by UTC day, including today.</p>
      {loading && <Skeleton lines={6} block />}
      {response?.error && (isRoleRefusal(response.error)
        ? <NoAccess compact />
        : <ErrorState what="Usage could not be loaded" message={response.error} onRetry={retry} />)}
      {response?.data && <UsageReport data={response.data} />}
    </div>
  );
}
