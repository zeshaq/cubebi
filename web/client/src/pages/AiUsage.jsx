import Button from '../ui/Button.jsx';
import { useEffect, useState } from 'react';
import { aiProviderName } from '../components/aiProvider.js';
import { api } from '../api.js';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

const strings = {
  title: 'AI usage',
  intro: 'Last 30 days in UTC. Cost estimates use list prices for OpenAI and Anthropic and peak rates for DeepSeek Flash. Unknown calls retain their reservation. The final columns count requests blocked by each limit.',
  failed: 'AI usage could not be loaded',
  empty: 'No AI usage recorded.',
  limitsHeading: 'Limits and retention',
  retention: 'Retention',
  rowLimit: 'Rows per AI query',
  retentionDays: (days) => `${days} ${days === 1 ? 'day' : 'days'}`,
  userDaily: 'Daily limit per user',
  globalMonthly: 'Monthly limit, all users',
  tableCaption: 'AI usage by day and user',
  columns: ['Date', 'User', 'Calls', 'Input', 'Output', 'Cache read', 'Cache write', 'Cache read rate', 'Cost (USD)', 'Unknown', 'Reserved', 'Daily', 'Monthly', 'Invalid settings'],

  unknown: '—',
};

const counts = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 9 });
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

const numeric = (value) => (value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : 0);
const count = (value) => counts.format(numeric(value));
const money = (value) => (value != null && value !== '' && Number.isFinite(Number(value)) ? usd.format(Number(value)) : strings.unknown);

const retention = (value) => (value != null ? strings.retentionDays(Number(value)) : strings.unknown);
const cacheReadRate = (row) => {
  const total = numeric(row.input) + numeric(row.read) + numeric(row.write);
  return total > 0 ? percent.format(numeric(row.read) / total) : strings.unknown;
};

function Row({ row }) {
  return (
    <tr>
      <td>{row.day ? <time dateTime={row.day}>{row.day}</time> : strings.unknown}</td>
      <td>{row.user || strings.unknown}</td>
      <td className="num">{count(row.calls)}</td>
      <td className="num">{count(row.input)}</td>
      <td className="num">{count(row.output)}</td>
      <td className="num">{count(row.read)}</td>
      <td className="num">{count(row.write)}</td>
      <td className="num">{cacheReadRate(row)}</td>
      <td className="num">{money(row.cost)}</td>
      <td className="num">{count(row.unknown)}</td>
      <td className="num">{money(row.reserved)}</td>
      <td className="num">{count(row.daily)}</td>
      <td className="num">{count(row.monthly)}</td>
      <td className="num">{count(row.invalid)}</td>
    </tr>
  );
}

function AiStatus() {
  const [status, setStatus] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.get('/api/admin/ai', { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setStatus(data ?? {}); })
      .catch(() => { if (!controller.signal.aborted) setStatus({}); });
    return () => controller.abort();
  }, [attempt]);

  return (
    <div role="status" className="card">
      {!status ? 'Checking AI settings…'
        : status.enabled === false ? <><strong>AI is disabled.</strong> Chat is unavailable. You can still review past usage.</>
        : status.enabled === true ? <><strong>AI is enabled.</strong> CubeBI is configured to use {aiProviderName(status.aiProvider)}. Connection not tested.</>
        : <>AI status unavailable. <Button onClick={() => { setStatus(null); setAttempt(n => n + 1); }}>Retry status</Button></>}
    </div>
  );
}

export default function AiUsage() {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api.get('/api/admin/ai/usage?offset=' + offset, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(e.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt, offset]);

  if (isRoleRefusal(error)) return <NoAccess compact />;

  const items = Array.isArray(data?.items) ? data.items : [];
  return (
    <div className="page wide">
      <PageHeader title={strings.title} />
      <AiStatus />
      <p className="muted">{strings.intro}</p>
      {error && <ErrorState what={strings.failed} message={error} onRetry={() => setAttempt((n) => n + 1)} />}
      {loading && <Skeleton lines={6} block />}
      {!loading && data && (
        <>
          <section aria-labelledby="ai-usage-limits-heading">
            <h2 id="ai-usage-limits-heading">{strings.limitsHeading}</h2>
            {data.limits.invalid && <p role="alert">Invalid spending limits. AI calls are blocked.</p>}
            <dl className="performance-metrics">
              {[[strings.rowLimit, data.rowLimit ?? strings.unknown], [strings.retention, retention(data.retentionDays)], [strings.userDaily, money(data.limits.userDailyUsd)],
                [strings.globalMonthly, money(data.limits.globalMonthlyUsd)]].map(([label, value]) =>
                <div key={label} className="card performance-metric">
                  <dt>{label}</dt><dd className="performance-metric-value">{value}</dd>
                </div>)}
            </dl>
          </section>
          {items.length === 0
            ? <EmptyState message={strings.empty} />
            : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption>{strings.tableCaption}</caption>
                  <thead><tr>{strings.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
                  <tbody>{items.map((row, index) => <Row key={`${row.day}::${row.user}::${index}`} row={row} />)}</tbody>
                </table>
              </div>
            )}
          {(offset > 0 || data.more) && (
            <div>
              <Button disabled={!offset} onClick={() => setOffset(offset - 50)}>Previous</Button>
              <Button disabled={!data.more} onClick={() => setOffset(offset + 50)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
