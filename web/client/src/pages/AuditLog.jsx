import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { AUDIT_ACTIONS } from '../components/auditActions.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

// The audit log (#/audit-log, plan 1.7 package 2, ADR 0032): an admin's search of GET /api/audit-log. Who may open it is
// decided in App.jsx and ui/Shell.jsx, and by the server. The page only reads, and keeps nothing but its filters and the
// latest result. The server checks every filter; the form's limits (the lists, maxLength) only spare a refusal.

const strings = {
  title: 'Audit log',
  intro: 'Sign-ins, changes to reports, folders and dashboards, refusals and “view as”, newest first. Records are kept forever and cannot be changed.',
  filters: 'Filters',
  subject: 'Subject',
  name: 'Name',
  action: 'Action',
  outcome: 'Outcome',
  from: 'From',
  to: 'To',
  limit: 'Show',
  any: 'Any',
  search: 'Search',
  columns: ['Time', 'Person', 'Action', 'Outcome', 'Object', 'Detail'],
  none: '—',
  noName: '(no name)',
  empty: 'No records match these filters.',
  failed: 'The audit log could not be searched',
  order: '“From” must not be after “To”.',
  truncated: (n) => `Only the newest ${n} ${n === 1 ? 'record is' : 'records are'} shown, and there are more. Narrow the time or the other filters to see the rest.`,
};
const OUTCOMES = ['ok', 'refused', 'failed'];
const LIMITS = ['25', '50', '100', '200'];
const LATEST = '9999-12-31T23:59'; // the server reads years of four digits
const START = { actor_sub: '', actor_name: '', action: '', outcome: '', from: '', to: '', limit: '100' };

/** The address of a search: only the filters that are filled; a time of the form is the browser's, sent as an instant. */
function address(filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, key === 'from' || key === 'to' ? new Date(value).toISOString() : value);
  }
  return `/api/audit-log?${params}`;
}

function Row({ row }) {
  return (
    <tr>
      <td><time dateTime={row.at}>{new Date(row.at).toLocaleString()}</time></td>
      <td>{row.actor_name || strings.noName} <code className="muted small audit-subject">{row.actor_sub}</code></td>
      <td>{row.action}</td>
      <td>{row.outcome}</td>
      <td>{row.object_type ? `${row.object_type} ${row.object_id ?? ''}`.trim() : strings.none}</td>
      <td>{Object.keys(row.detail).length ? <code>{JSON.stringify(row.detail)}</code> : strings.none}</td>
    </tr>
  );
}

export default function AuditLog() {
  const [filters, setFilters] = useState(START);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null); // { message, filters } of the search that failed
  const [loading, setLoading] = useState(false);
  const latest = useRef(0); // only the newest search's answer is shown

  const search = useCallback(async (wanted) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError(null);
    try {
      const answer = await api.get(address(wanted));
      if (mine === latest.current) setResult(answer);
    } catch (e) {
      if (mine !== latest.current) return;
      setResult(null); // an older result under newer filters would mislead
      const order = e.status === 400 && wanted.from && wanted.to && wanted.from > wanted.to;
      setError({ message: order ? strings.order : e.message, filters: wanted });
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    search(START);
    return () => { latest.current += 1; };
  }, [search]);

  const bind = (key) => ({ value: filters[key], onChange: (e) => setFilters({ ...filters, [key]: e.target.value }) });
  const options = (list) => [<option key="" value="">{strings.any}</option>, ...list.map((v) => <option key={v} value={v}>{v}</option>)];

  return (
    <div className="page wide">
      <PageHeader title={strings.title} />
      <p className="muted">{strings.intro}</p>
      <form
        className="card audit-filters"
        aria-label={strings.filters}
        onSubmit={(e) => {
          e.preventDefault();
          search(filters);
        }}
      >
        <Field label={strings.name}><input type="text" maxLength={255} {...bind('actor_name')} /></Field>
        <Field label={strings.subject}><input type="text" maxLength={255} {...bind('actor_sub')} /></Field>
        <Field label={strings.action}><select {...bind('action')}>{options(AUDIT_ACTIONS)}</select></Field>
        <Field label={strings.outcome}><select {...bind('outcome')}>{options(OUTCOMES)}</select></Field>
        <Field label={strings.from}><input type="datetime-local" max={LATEST} {...bind('from')} /></Field>
        <Field label={strings.to}><input type="datetime-local" max={LATEST} {...bind('to')} /></Field>
        <Field label={strings.limit}><select {...bind('limit')}>{LIMITS.map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        <Button type="submit" variant="primary">{strings.search}</Button>
      </form>
      {error && (isRoleRefusal(error.message)
        ? <NoAccess compact />
        : <ErrorState what={strings.failed} message={error.message} onRetry={() => search(error.filters)} />)}
      {loading && !result && <Skeleton lines={6} block />}
      {result && (
        <div className="card audit-result" aria-busy={loading || undefined}>
          {loading && <div className="loading-bar" aria-label="Loading" />}
          <div role="status">{result.truncated && <p className="audit-truncated">{strings.truncated(result.rows.length)}</p>}</div>
          {result.rows.length === 0
            ? <EmptyState message={strings.empty} />
            : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr>{strings.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                  <tbody>{result.rows.map((row) => <Row key={row.id} row={row} />)}</tbody>
                </table>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
