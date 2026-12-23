import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { jobKind, jobReason, jobStatus } from '../components/jobReasons.js';
import { scheduleWords } from '../components/schedule.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import Tabs from '../ui/Tabs.jsx';

const views = [{ id: 'runs', label: 'Runs' }, { id: 'schedules', label: 'Schedules' }];

function Time({ value }) {
  return value ? <time dateTime={value}>{new Date(value).toLocaleString()}</time> : '—';
}

function Job({ row, schedule, open }) {
  const held = (row.status ?? row.lastStatus) === 'held' && row.heldSince;
  return (
    <div className="list-row">
      <div className="list-main" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
        <strong>{jobKind(row.kind)} {schedule ? 'schedule' : 'run'} #{row.id} · {row.owner || 'Owner unavailable'}</strong>
        <span>{jobStatus(row.state ?? row.status)} {row.reason && jobReason(row.reason)}</span>
        {schedule ? <>
          <span>{row.form ? scheduleWords(row.form) : 'Schedule unavailable'}</span>
          <span className="muted small">Next run <Time value={row.nextRunAt} /> · Last result {row.lastStatus ? jobStatus(row.lastStatus) : '—'}</span>
          <div><Button variant="link" onClick={() => open({ schedule: row.id })}>View runs</Button></div>
        </> : <>
          <span className="muted small">
            {row.scheduleId && <>Schedule #{row.scheduleId} · </>}Planned for <Time value={row.plannedFor} />
            {row.missedCount > 0 && <> · {row.missedCount} missed</>}
          </span>
          {row.startedAt && <span className="muted small">
            Attempt {row.attempt} · Started <Time value={row.startedAt} />
            {row.endedAt && <> · Ended <Time value={row.endedAt} /> · {row.durationMs} ms</>}
          </span>}
          {row.retryAt && <span>Retry at <Time value={row.retryAt} /></span>}
          {row.childCount > 0 && <div>
            <Button variant="link" onClick={() => open({ parent: row.id })}>Child runs ({row.childCount})</Button>
          </div>}
        </>}
        {held && <span>Held since <Time value={held} />.
          {Date.now() - Date.parse(row.plannedFor) > 6 * 3600000 && ' The six-hour window has passed. Wait for the next scheduled time.'}
        </span>}
      </div>
    </div>
  );
}

function History({ query, open }) {
  const [cursor, setCursor] = useState({});
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(true);
  const schedule = query.view === 'schedules';
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setBusy(true);
    setError(null);
    api.get('/api/admin/jobs?' + new URLSearchParams({ ...query, ...cursor }), { signal })
      .then(({ items, next }) => {
        if (!signal.aborted) setPage((last) => ({ items: cursor.before ? [...last.items, ...items] : items, next }));
      })
      .catch((e) => { if (!signal.aborted) setError(e.message); })
      .finally(() => { if (!signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [query, cursor]);

  if (isRoleRefusal(error)) return <NoAccess compact />;
  return (
    <>
      {(query.parent || query.schedule) && <div className="row">
        <h2>{query.parent ? 'Child runs of #' + query.parent : 'Runs for schedule #' + query.schedule}</h2>
        <Button onClick={() => open({})}>All runs</Button>
      </div>}
      {busy && <Skeleton lines={3} />}
      {error && <ErrorState what="Jobs could not be loaded" message={error} onRetry={() => setCursor({ ...cursor })} />}
      {page && !page.items.length && <EmptyState message={schedule ? 'No schedules yet.' : 'No runs yet.'} />}
      {page && page.items.length > 0 && <div className="list">
        {page.items.map((row) => <Job key={row.id} row={row} schedule={schedule} open={open} />)}
      </div>}
      {page?.next && !error && <Button disabled={busy} onClick={() => setCursor({ before: page.next })}>
        {schedule ? 'Show older schedules' : 'Show older runs'}
      </Button>}
    </>
  );
}

export default function Jobs() {
  const [query, setQuery] = useState({ view: 'runs' });
  return (
    <div className="page">
      <PageHeader title="Jobs" />
      <Tabs label="Jobs" tabs={views} value={query.view} onChange={(view) => { if (view !== query.view) setQuery({ view }); }}>
        <History key={JSON.stringify(query)} query={query} open={(filter) => setQuery({ view: 'runs', ...filter })} />
      </Tabs>
    </div>
  );
}
