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

// People (#/people and #/people/:id): a read-only view of GET /api/admin/people and GET /api/admin/people/:id. Who may open it
// is decided in App.jsx and ui/Shell.jsx, and by the server; this page only reads. Nothing here changes anything: changes are
// made in Keycloak, and the page only links there. The list makes no per-person calls, so roles and groups appear only on a
// person's page. Built like AuditLog.jsx from the existing parts, with stale answers ignored.

const PROVIDER_MESSAGE = 'People are managed in your identity provider';
const LIMITS = ['25', '50', '100'];
const START = { q: '', first: 0, limit: '50' };

const strings = {
  title: 'People',
  intro: 'People in the identity provider. This list is read-only: changes are made in Keycloak.',
  search: 'Search',
  searchLabel: 'Search people',
  show: 'Show',
  previous: 'Previous',
  next: 'Next',
  columns: ['Name', 'Username', 'Email', 'Enabled', 'Country set on the person'],
  none: '—',
  noName: '(no name)',
  empty: 'No people match this search.',
  emptyAll: 'No people.',
  failed: 'The people could not be loaded',
  truncated: 'More people than shown. Use Next to see the rest.',
  personFailed: 'The person could not be loaded',
  changeNote: 'A change takes about a minute to reach a signed-in person.',
  changeInKeycloak: 'Change in Keycloak',
  adminNeeded: "Keycloak's administrator account is needed to change this person.",
  whatTheyGet: 'What this person gets',
  whatTheyGetIntro: 'What a session for this person would get.',
  effectiveUnknown: 'This install takes roles, groups or country from other claims, so what this person gets cannot be told here.',
  role: 'Role',
  country: 'Country',
  countryPerson: 'set on the person',
  countryGroup: 'from a group',
  rows: 'Rows',
  rowsOfCountry: (country) => `Rows of the country ${country} only`,
  everyCountry: 'Every country (through all-countries)',
  noRows: 'no rows',
  finance: 'True cost and margin',
  financeYes: 'True cost and margin (through finance)',
  financeNo: 'No true cost and margin',
  cannotTell: 'cannot be told here',
  groups: 'Groups',
  groupsTruncated: 'Only the first 100 groups are shown.',
  groupsEmpty: 'This person is in no groups.',
  groupColumns: ['Name', 'Path'],
  roles: 'Roles',
  rolesEmpty: 'No roles.',
  details: 'Person',
  username: 'Username',
  email: 'Email',
  enabled: 'Enabled',
  countryOnPerson: 'Country set on the person',
};

const isProviderError = (e) => e?.status === 501 || e?.message === PROVIDER_MESSAGE;

function address({ q, first, limit }) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  params.set('first', String(first));
  params.set('limit', String(limit));
  return `/api/admin/people?${params}`;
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

function PersonRow({ row }) {
  return (
    <tr>
      <td><a href={`#/people/${row.id}`}>{row.name || row.username || strings.noName}</a></td>
      <td>{row.username || strings.none}</td>
      <td>{row.email || strings.none}</td>
      <td>{row.enabled ? 'Enabled' : 'Disabled'}</td>
      <td>{row.country || strings.none}</td>
    </tr>
  );
}

function PeopleList() {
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
  const submit = (e) => {
    e.preventDefault();
    const wanted = { ...filters, first: 0 };
    setFilters(wanted);
    load(wanted);
  };

  return (
    <div className="page wide">
      <PageHeader title={strings.title} />
      <p className="muted">{strings.intro}</p>
      <form className="card directory-filters" aria-label={strings.searchLabel} onSubmit={submit}>
        <Field label={strings.search}>
          <input
            type="text"
            maxLength={100}
            value={filters.q}
            onChange={(e) => setFilters({ ...filters, q: e.target.value })}
          />
        </Field>
        <Field label={strings.show}>
          <select value={filters.limit} onChange={(e) => setFilters({ ...filters, limit: e.target.value })}>
            {LIMITS.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
        <Button type="submit" variant="primary">{strings.search}</Button>
      </form>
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
            ? <EmptyState message={filters.q ? strings.empty : strings.emptyAll} />
            : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr>{strings.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                  <tbody>{result.rows.map((row) => <PersonRow key={row.id} row={row} />)}</tbody>
                </table>
              </div>
            )}
          <Pager first={filters.first} limit={filters.limit} truncated={result.truncated} onGo={go} />
        </div>
      )}
    </div>
  );
}

function Effective({ effective }) {
  if (!effective) {
    return (
      <section className="card">
        <h2>{strings.whatTheyGet}</h2>
        <p>{strings.effectiveUnknown}</p>
      </section>
    );
  }
  const countryText = effective.countryFrom === 'uncertain'
    ? strings.cannotTell
    : effective.country
      ? `${effective.country} (${effective.countryFrom === 'person' ? strings.countryPerson : effective.countryFrom === 'group' ? strings.countryGroup : strings.none})`
      : strings.none;
  let rowsText;
  if (effective.countryFrom === 'uncertain' || effective.allCountries === null || effective.allCountries === undefined) {
    rowsText = strings.cannotTell;
  } else if (effective.allCountries === true) {
    rowsText = strings.everyCountry;
  } else if (effective.countryFrom === null && !effective.country) {
    rowsText = strings.noRows;
  } else if (effective.country) {
    rowsText = strings.rowsOfCountry(effective.country);
  } else {
    rowsText = strings.cannotTell;
  }
  const financeText = effective.finance === true
    ? strings.financeYes
    : effective.finance === false
      ? strings.financeNo
      : strings.cannotTell;
  return (
    <section className="card">
      <h2>{strings.whatTheyGet}</h2>
      <p className="muted">{strings.whatTheyGetIntro}</p>
      <dl className="directory-details">
        <div><dt>{strings.role}</dt><dd>{effective.role || strings.cannotTell}</dd></div>
        <div><dt>{strings.country}</dt><dd>{countryText}</dd></div>
        <div><dt>{strings.rows}</dt><dd>{rowsText}</dd></div>
        <div><dt>{strings.finance}</dt><dd>{financeText}</dd></div>
      </dl>
    </section>
  );
}

function PersonDetail({ id }) {
  const [person, setPerson] = useState(null);
  const [error, setError] = useState(null); // { message, status }
  const [loading, setLoading] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async (personId) => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError(null);
    try {
      const answer = await api.get(`/api/admin/people/${personId}`);
      if (mine === latest.current) setPerson(answer);
    } catch (e) {
      if (mine !== latest.current) return;
      setPerson(null);
      setError({ message: e.message, status: e.status });
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    load(id);
    return () => { latest.current += 1; };
  }, [id, load]);

  if (error && isProviderError(error)) {
    return (
      <div className="page wide">
        <PageHeader crumbs={[{ label: strings.title, href: '#/people' }]} title={strings.title} />
        <ProviderNotice />
      </div>
    );
  }
  if (error) {
    return (
      <div className="page wide">
        <PageHeader crumbs={[{ label: strings.title, href: '#/people' }]} title={strings.title} />
        {isRoleRefusal(error.message)
          ? <NoAccess />
          : <ErrorState what={strings.personFailed} message={error.message} onRetry={() => load(id)} />}
      </div>
    );
  }
  if (!person) {
    return (
      <div className="page wide">
        <PageHeader crumbs={[{ label: strings.title, href: '#/people' }]} title={strings.title} />
        {loading && <Skeleton lines={6} block />}
      </div>
    );
  }
  const groups = Array.isArray(person.groups) ? person.groups : [];
  const roles = Array.isArray(person.roles) ? person.roles : [];
  return (
    <div className="page wide">
      <PageHeader
        crumbs={[{ label: strings.title, href: '#/people' }]}
        title={person.name || person.username || strings.noName}
      />
      <p className="muted">{strings.changeNote}</p>
      {person.consoleUrl && (
        <p className="directory-change">
          <a href={person.consoleUrl} target="_blank" rel="noopener noreferrer">{strings.changeInKeycloak}</a>
          {' '}<span className="muted">{strings.adminNeeded}</span>
        </p>
      )}
      <section className="card" aria-label={strings.details}>
        <h2>{strings.details}</h2>
        <dl className="directory-details">
          <div><dt>{strings.username}</dt><dd>{person.username || strings.none}</dd></div>
          <div><dt>{strings.email}</dt><dd>{person.email || strings.none}</dd></div>
          <div><dt>{strings.enabled}</dt><dd>{person.enabled ? 'Enabled' : 'Disabled'}</dd></div>
          <div><dt>{strings.countryOnPerson}</dt><dd>{person.country || strings.none}</dd></div>
        </dl>
      </section>
      <Effective effective={person.effective ?? null} />
      <section className="card">
        <h2>{strings.groups}</h2>
        {person.groupsTruncated && <p className="directory-truncated">{strings.groupsTruncated}</p>}
        {groups.length === 0
          ? <EmptyState message={strings.groupsEmpty} />
          : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr>{strings.groupColumns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
                <tbody>
                  {groups.map((group) => (
                    <tr key={group.id}>
                      <td><a href={`#/groups/${group.id}`}>{group.name || strings.noName}</a></td>
                      <td>{group.path || strings.none}</td>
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
    </div>
  );
}

export default function People({ id }) {
  return id ? <PersonDetail id={id} /> : <PeopleList />;
}
