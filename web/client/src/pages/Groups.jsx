import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Badge from '../ui/Badge.jsx';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

// Groups (#/groups and #/groups/:id): a read-only view of GET /api/admin/groups and GET /api/admin/groups/:id. Who may open it
// is decided in App.jsx and ui/Shell.jsx, and by the server; this page only reads. Nothing here changes anything: changes are
// made in Keycloak, and the page only links there. Groups have paging but no search. Built like AuditLog.jsx from the existing
// parts, with stale answers ignored.

const PROVIDER_MESSAGE = 'People are managed in your identity provider';
const LIMITS = ['25', '50', '100'];
const START = { first: 0, limit: '50' };

const strings = {
  title: 'Groups',
  intro: 'Top-level groups in the identity provider. This list is read-only: changes are made in Keycloak.',
  show: 'Show',
  previous: 'Previous',
  next: 'Next',
  columns: ['Name', 'Path'],
  none: '—',
  noName: '(no name)',
  empty: 'No groups.',
  failed: 'The groups could not be loaded',
  truncated: 'More groups than shown. Use Next to see the rest.',
  groupFailed: 'The group could not be loaded',
  changeNote: 'A change takes about a minute to reach a signed-in person.',
  changeInKeycloak: 'Change in Keycloak',
  adminNeeded: "Keycloak's administrator account is needed to change this group.",
  details: 'Group',
  path: 'Path',
  country: 'Country',
  subgroups: 'Subgroups',
  subgroupsTruncated: 'Only the first 100 subgroups are shown.',
  subgroupsEmpty: 'This group has no subgroups.',
  roles: 'Roles',
  rolesEmpty: 'No roles.',
  members: 'Members',
  membersEmpty: 'This group has no members.',
  memberColumns: ['Name', 'Username', 'Email', 'Enabled'],
};

const isProviderError = (e) => e?.status === 501 || e?.message === PROVIDER_MESSAGE;

function address({ first, limit }) {
  const params = new URLSearchParams();
  params.set('first', String(first));
  params.set('limit', String(limit));
  return `/api/admin/groups?${params}`;
}

function detailAddress(id, { first, limit }) {
  const params = new URLSearchParams();
  params.set('first', String(first));
  params.set('limit', String(limit));
  return `/api/admin/groups/${id}?${params}`;
}

function ProviderNotice() {
  return (
    <section className="card directory-provider">
      <p>{PROVIDER_MESSAGE}</p>
    </section>
  );
}

function Pager({ first, limit, truncated, onGo }) {
  return (
    <nav className="directory-pager" aria-label="Pagination">
      <Button disabled={first === 0} onClick={() => onGo(first - Number(limit))}>{strings.previous}</Button>
      <Button disabled={!truncated} onClick={() => onGo(first + Number(limit))}>{strings.next}</Button>
    </nav>
  );
}

/** Members arrive as a page of rows, either as an array or as { rows, truncated }; accept both. */
function memberPage(group) {
  if (Array.isArray(group.members)) {
    return { rows: group.members, truncated: Boolean(group.membersTruncated ?? group.truncated) };
  }
  if (group.members && Array.isArray(group.members.rows)) {
    return { rows: group.members.rows, truncated: Boolean(group.members.truncated ?? group.membersTruncated) };
  }
  return { rows: [], truncated: false };
}

function GroupsList() {
  const [filters, setFilters] = useState(START);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null); // { message, status, filters } of the search that failed
  const [loading, setLoading] = useState(false);
  const latest = useRef(0); // only the newest search's answer is shown

  const load = useCallback(async (wanted) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError(null);
    try {
      const answer = await api.get(address(wanted));
      if (mine === latest.current) setResult(answer);
    } catch (e) {
      if (mine !== latest.current) return;
      setResult(null);
      setError({ message: e.message, status: e.status, filters: wanted });
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    load(START);
    return () => { latest.current += 1; };
  }, [load]);

  const go = (first) => {
    const wanted = { ...filters, first: Math.max(0, first) };
    setFilters(wanted);
    load(wanted);
  };
  const changeLimit = (e) => {
    const wanted = { ...filters, first: 0, limit: e.target.value };
    setFilters(wanted);
    load(wanted);
  };

  return (
    <div className="page wide">
      <PageHeader title={strings.title} />
      <p className="muted">{strings.intro}</p>
      <div className="card directory-filters">
        <Field label={strings.show}>
          <select value={filters.limit} onChange={changeLimit}>
            {LIMITS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      </div>
      {error && isProviderError(error)
        ? <ProviderNotice />
        : error && (isRoleRefusal(error.message)
          ? <NoAccess compact />
          : <ErrorState what={strings.failed} message={error.message} onRetry={() => load(error.filters)} />)}
      {loading && !result && <Skeleton lines={6} block />}
      {result && (
        <div className="card directory-result" aria-busy={loading || undefined}>
          {loading && <div className="loading-bar" aria-label="Loading" />}
          <div role="status">{result.truncated && <p className="directory-truncated">{strings.truncated}</p>}</div>
          {result.rows.length === 0
            ? <EmptyState message={strings.empty} />
            : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr>{strings.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                  <tbody>
                    {result.rows.map((row) => (
                      <tr key={row.id}>
                        <td><a href={`#/groups/${row.id}`}>{row.name || strings.noName}</a></td>
                        <td>{row.path || strings.none}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          <Pager first={filters.first} limit={filters.limit} truncated={result.truncated} onGo={go} />
        </div>
      )}
    </div>
  );
}

function GroupDetail({ id }) {
  const [group, setGroup] = useState(null);
  const [page, setPage] = useState(START); // the members page asked for
  const [error, setError] = useState(null); // { message, status }
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (groupId, wanted) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError(null);
    try {
      const answer = await api.get(detailAddress(groupId, wanted));
      if (mine === latest.current) setGroup(answer);
    } catch (e) {
      if (mine !== latest.current) return;
      setGroup(null);
      setError({ message: e.message, status: e.status });
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    setPage(START);
    load(id, START);
    return () => { latest.current += 1; };
  }, [id, load]);

  const go = (first) => {
    const wanted = { ...page, first: Math.max(0, first) };
    setPage(wanted);
    load(id, wanted);
  };
  const changeLimit = (e) => {
    const wanted = { ...page, first: 0, limit: e.target.value };
    setPage(wanted);
    load(id, wanted);
  };

  if (error && isProviderError(error)) {
    return (
      <div className="page wide">
        <PageHeader crumbs={[{ label: strings.title, href: '#/groups' }]} title={strings.title} />
        <ProviderNotice />
      </div>
    );
  }
  if (error) {
    return (
      <div className="page wide">
        <PageHeader crumbs={[{ label: strings.title, href: '#/groups' }]} title={strings.title} />
        {isRoleRefusal(error.message)
          ? <NoAccess />
          : <ErrorState what={strings.groupFailed} message={error.message} onRetry={() => load(id, page)} />}
      </div>
    );
  }
  if (!group) {
    return (
      <div className="page wide">
        <PageHeader crumbs={[{ label: strings.title, href: '#/groups' }]} title={strings.title} />
        {loading && <Skeleton lines={6} block />}
      </div>
    );
  }
  const subgroups = Array.isArray(group.subgroups) ? group.subgroups : [];
  const roles = Array.isArray(group.roles) ? group.roles : [];
  const members = memberPage(group);
  const hasCountry = group.country !== undefined && group.country !== null && group.country !== '';
  return (
    <div className="page wide">
      <PageHeader crumbs={[{ label: strings.title, href: '#/groups' }]} title={group.name || strings.noName} />
      <p className="muted">{strings.changeNote}</p>
      {group.consoleUrl && (
        <p className="directory-change">
          <a href={group.consoleUrl} target="_blank" rel="noopener noreferrer">{strings.changeInKeycloak}</a>
          {' '}<span className="muted">{strings.adminNeeded}</span>
        </p>
      )}
      <section className="card" aria-label={strings.details}>
        <h2>{strings.details}</h2>
        <dl className="directory-details">
          <div><dt>{strings.path}</dt><dd>{group.path || strings.none}</dd></div>
          {hasCountry && <div><dt>{strings.country}</dt><dd>{group.country}</dd></div>}
        </dl>
      </section>
      <section className="card">
        <h2>{strings.subgroups}</h2>
        {group.subgroupsTruncated && <p className="directory-truncated">{strings.subgroupsTruncated}</p>}
        {subgroups.length === 0
          ? <EmptyState message={strings.subgroupsEmpty} />
          : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr>{strings.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>
                  {subgroups.map((subgroup) => (
                    <tr key={subgroup.id}>
                      <td><a href={`#/groups/${subgroup.id}`}>{subgroup.name || strings.noName}</a></td>
                      <td>{subgroup.path || strings.none}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>
      <section className="card">
        <h2>{strings.roles}</h2>
        {roles.length === 0
          ? <p>{strings.rolesEmpty}</p>
          : <p className="row">{roles.map((role) => <Badge key={role}>{role}</Badge>)}</p>}
      </section>
      <section className="card directory-result" aria-busy={loading || undefined}>
        {loading && <div className="loading-bar" aria-label="Loading" />}
        <h2>{strings.members}</h2>
        <div className="card directory-filters">
          <Field label={strings.show}>
            <select value={page.limit} onChange={changeLimit}>
              {LIMITS.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
        </div>
        {members.rows.length === 0
          ? <EmptyState message={strings.membersEmpty} />
          : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr>{strings.memberColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>
                  {members.rows.map((member) => (
                    <tr key={member.id || member.username}>
                      <td>{member.id
                        ? <a href={`#/people/${member.id}`}>{member.name || member.username || strings.noName}</a>
                        : member.name || member.username || strings.noName}</td>
                      <td>{member.username || strings.none}</td>
                      <td>{member.email || strings.none}</td>
                      <td>{member.enabled ? 'Enabled' : 'Disabled'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        <Pager first={page.first} limit={page.limit} truncated={members.truncated} onGo={go} />
      </section>
    </div>
  );
}

export default function Groups({ id }) {
  return id ? <GroupDetail id={id} /> : <GroupsList />;
}
