import { useEffect, useRef, useState } from 'react';
import useNarrow from '../ui/useNarrow.js';
import './queries.css';
import { api } from '../api.js';
import QueryDetails from '../components/QueryDetails.jsx';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

const strings = {
  title: 'Query history',
  intro: 'Up to 100 matching queries, newest first. Times are local. A dash means the value was not recorded.',
  filters: 'Filters',
  user: 'Username or subject',
  api: 'API',
  status: 'Status',
  minMs: 'Min duration (ms)',
  maxMs: 'Max duration (ms)',
  from: 'From',
  to: 'To (exclusive)',
  any: 'Any',
  apply: 'Apply',
  reset: 'Reset',
  refresh: 'Refresh',
  columns: ['Time', 'User', 'API', 'Status', 'Duration', 'Queue wait', 'Cache hit', 'Details'],
  none: '—',
  details: 'Details',
  empty: 'No queries match these filters.',
  failed: 'The query history could not be searched',
  order: '“From” must be before “To”.',
  time: 'Enter a valid date and time.',
  duration: 'Enter whole durations from 0 to 2147483647 milliseconds.',
  durationOrder: 'The minimum duration must not be above the maximum duration.',
  yes: 'Yes',
  no: 'No',
};
const STATUSES = ['success', 'error'];
const LATEST = '9999-12-31T23:59';
const MAX_MS = 2147483647;
const START = { user: '', api: '', status: '', minMs: '', maxMs: '', from: '', to: '' };

function validMs(value) {
  return value === '' || (/^\d{1,10}$/.test(value) && Number(value) <= MAX_MS);
}

function validate(filters) {
  if (!validMs(filters.minMs) || !validMs(filters.maxMs)) return strings.duration;
  if (filters.minMs !== '' && filters.maxMs !== '' && Number(filters.minMs) > Number(filters.maxMs)) return strings.durationOrder;
  const from = filters.from ? new Date(filters.from) : null;
  const to = filters.to ? new Date(filters.to) : null;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) return strings.time;
  if (from && to && from >= to) return strings.order;
  return null;
}

function address(filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (!value) continue;
    params.set(key, key === 'from' || key === 'to' ? new Date(value).toISOString() : value);
  }
  const query = params.toString();
  return query ? `/api/query-log?${query}` : '/api/query-log';
}

const ms = (value) => (value == null || Number.isNaN(Number(value)) ? strings.none : `${value} ms`);
const cache = (value) => (value === true ? strings.yes : value === false ? strings.no : strings.none);

function QueryTime({ at }) {
  return at && !Number.isNaN(new Date(at).getTime())
    ? <time dateTime={at}>{new Date(at).toLocaleString()}</time>
    : strings.none;
}

function CompactResults({ rows, onSelect }) {
  return (
    <ul className="query-list" aria-label={strings.title}>
      {rows.map(row => (
        <li key={row.id ?? row.request_id ?? row.at}>
          <div>
            <span className="small muted"><QueryTime at={row.at} /></span>
            <div><strong>{row.status || strings.none}</strong> · {ms(row.duration_ms)}</div>
            <span className="small muted">{row.username || row.user_sub || strings.none} · {row.api_type || strings.none}</span>
          </div>
          <Button aria-label={`${strings.details} ${row.id ?? ''}`.trim()} onClick={() => onSelect(row)}>{strings.details}</Button>
        </li>
      ))}
    </ul>
  );
}

function Row({ row, onSelect }) {
  return (
    <tr onClick={() => onSelect(row)}>
      <td><QueryTime at={row.at} /></td>
      <td>{row.username || row.user_sub || strings.none}</td>
      <td>{row.api_type || strings.none}</td>
      <td>{row.status || strings.none}</td>
      <td className="num">{ms(row.duration_ms)}</td>
      <td className="num">{ms(row.queue_wait_ms)}</td>
      <td>{cache(row.cache_hit)}</td>
      <td><Button aria-label={`${strings.details} ${row.id ?? ''}`.trim()}>{strings.details}</Button></td>
    </tr>
  );
}

export default function Queries({ id }) {
  const narrow = useNarrow();
  const toggle = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [filters, setFilters] = useState(START);
  const [inputError, setInputError] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [request, setRequest] = useState({ filters: START });
  const applied = Object.entries(request.filters).filter(([, value]) => value);
  function search(wanted, collapse = false) {
    const problem = validate(wanted);
    setInputError(problem);
    if (problem) return;
    if (collapse && narrow) {
      setExpanded(false);
      toggle.current?.focus();
    }
    setSelected(null);
    setRequest({ filters: wanted });
  }

  useEffect(() => {
    setResult(null);
    const controller = new AbortController();
    const { signal } = controller;
    setError(null);
    setLoading(true);
    api.get(address(id ? { id } : request.filters), { signal }).then((rows) => {
      if (signal.aborted) return;
      setResult(rows);
      if (id && rows.length) setSelected(rows[0]);
    }).catch((e) => {
      if (!signal.aborted) setError(e.message);
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [id, request]);

  const bind = (key) => ({ value: filters[key], onChange: (e) => setFilters({ ...filters, [key]: e.target.value }) });

  return (
    <div className="page wide">
      <PageHeader title={strings.title} controls={id
        ? <Button href="#/queries">All queries</Button>
        : <Button onClick={() => search(request.filters)}>{strings.refresh}</Button>} />
      <p className="muted">{strings.intro}</p>
      {!id && narrow && (
        <div className="query-filter-summary">
          <Button ref={toggle} aria-expanded={expanded} aria-controls="query-filters"
            onClick={() => setExpanded(!expanded)}>{strings.filters}{applied.length ? ` (${applied.length})` : ''}</Button>
          {applied.length > 0 && <span className="small">
            {applied.map(([key, value]) => `${strings[key]} ${value}`).join(' · ')}
          </span>}
        </div>
      )}
      {!id && <form id="query-filters" hidden={narrow && !expanded}
        className="card audit-filters"
        aria-label={strings.filters}
        onSubmit={(e) => { e.preventDefault(); search(filters, true); }}
      >
        <Field label={strings.user}><input type="text" maxLength={255} {...bind('user')} /></Field>
        <Field label={strings.api}><input type="text" list="query-apis" maxLength={64} {...bind('api')} /></Field>
        <datalist id="query-apis">
          {['rest', 'sql', 'graphql', 'missing'].map((v) => <option key={v} value={v} />)}
        </datalist>
        <Field label={strings.status}>
          <select {...bind('status')}>
            <option value="">{strings.any}</option>
            {STATUSES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </Field>
        <Field label={strings.minMs}><input type="number" min="0" max={MAX_MS} step="1" inputMode="numeric" {...bind('minMs')} /></Field>
        <Field label={strings.maxMs}><input type="number" min="0" max={MAX_MS} step="1" inputMode="numeric" {...bind('maxMs')} /></Field>
        <Field label={strings.from}><input type="datetime-local" max={LATEST} {...bind('from')} /></Field>
        <Field label={strings.to}><input type="datetime-local" max={LATEST} {...bind('to')} /></Field>
        <Button type="submit" variant="primary">{strings.apply}</Button>
        <Button type="button" onClick={() => { setFilters(START); search(START, true); }}>{strings.reset}</Button>
        {inputError && <p role="alert" className="error">{inputError}</p>}
      </form>}
      {error && (isRoleRefusal(error)
        ? <NoAccess compact />
        : <ErrorState what={strings.failed} message={error} onRetry={() => search(request.filters)} />)}
      {loading && <Skeleton lines={6} block />}
      {result && (
        <div className="card">
          {result.length === 0
            ? <EmptyState message={id ? 'Query record unavailable.' : strings.empty} />
            : narrow ? <CompactResults rows={result} onSelect={setSelected} /> : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="visually-hidden">{strings.title}</caption>
                  <thead><tr>{strings.columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
                  <tbody>{result.map((row) => <Row key={row.id ?? row.request_id ?? row.at} row={row} onSelect={setSelected} />)}</tbody>
                </table>
              </div>
            )}
        </div>
      )}
      {selected && <QueryDetails row={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
