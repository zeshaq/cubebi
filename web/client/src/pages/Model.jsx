import AiCheck from '../components/AiCheck.jsx';
import { useEffect, useState } from 'react';
import { api, can, currentMe, loadMeta } from '../api.js';
import { kinds, searchModel } from '../components/modelSearch.js';
import { usageIndex } from '../components/modelUsage.js';
import { catalogueUrl } from '../components/catalogue.js';
import ModelUses from '../components/ModelUses.jsx';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import './model.css';

const catalogue = catalogueUrl(import.meta.env.VITE_DATAMESH_CATALOGUE_URL);

function Match({ text, needle }) {
  if (!text || !needle) return text;
  const start = text.toLowerCase().indexOf(needle);
  if (start < 0) return text;
  const end = start + needle.length;
  return <>{text.slice(0, start)}<mark>{text.slice(start, end)}</mark>{text.slice(end)}</>;
}

function Members({ title, list, uses, needle }) {
  return (
    <>
      <h3>{title}</h3>
      <table className="data-table" aria-label={title}>
        <thead><tr>{['Name', 'Member', 'Type', 'Description', 'Where used'].map(label =>
          <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {list.map(m => (
            <tr key={m.name}>
              <td><Match text={m.shortTitle || m.title || m.name} needle={needle} /></td>
              <td><code><Match text={m.name} needle={needle} /></code></td>
              <td>{m.aggType || m.type}{m.format ? ` · ${m.format}` : ''}</td>
              <td className="muted"><Match text={m.description} needle={needle} /></td>
              <td>{uses ? <ModelUses member={m.name} {...uses.get(m.name)} /> : 'Unavailable'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function Model({ admin }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('');
  const [usedOnly, setUsedOnly] = useState(false);
  const refresh = () => setAttempt(n => n + 1);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError(null);
    setData(null);
    Promise.all([loadMeta(true), api.get('/api/reports?usage=1', { signal }).catch(() => null)])
      .then(([views, rows]) => { if (!signal.aborted) setData({ views, uses: rows && usageIndex(rows) }); })
      .catch(e => { if (!signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [attempt]);

  const { results, count, needle } = searchModel(data?.views || [], { search, kind, usedOnly, uses: data?.uses });

  return (
    <div className="page wide">
      {can('admin') && !currentMe()?.governed && !currentMe()?.viewAs && !catalogue && <Button href="#/model-editor">Edit view YAML</Button>}
      <PageHeader title="Data model" controls={catalogue &&
        <Button href={catalogue} target="_blank" rel="noopener noreferrer">DataMesh catalogue</Button>}
        primary={<Button onClick={refresh} disabled={!data && !error}>Refresh</Button>} />
      <p className="muted">Browse published views. Usage includes saved Cube queries and published dashboards you can open.
        Semantic SQL and dashboard-only filters are excluded.</p>
      {admin && <AiCheck />}
      {error && (isRoleRefusal(error) ? <NoAccess compact /> :
        <ErrorState what="The data model could not be loaded" message={error} onRetry={refresh} />)}
      {!data && !error && <Skeleton lines={6} block />}
      {data && <>
        {!data.uses && <p role="status">Report usage is unavailable. Refresh to try again.</p>}
        <div className="card model-filters">
          <Field label="Search views and members">
            <input type="search" placeholder="Title, name or description" value={search} onChange={e => setSearch(e.target.value)} />
          </Field>
          <Field label="Member type">
            <select value={kind} onChange={e => setKind(e.target.value)}>
              <option value="">All types</option>
              {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          <Field label="Used in reports" inline>
            <input type="checkbox" disabled={!data.uses} checked={Boolean(data.uses && usedOnly)} onChange={e => setUsedOnly(e.target.checked)} />
          </Field>
        </div>
        <div role="status" className="muted small">{count} {needle && 'matching '}{count === 1 ? 'member' : 'members'} · {results.length} {results.length === 1 ? 'view' : 'views'}</div>
        {!results.length && <EmptyState message={data.views.length ? 'No members match the current search and filters.' : 'No published views.'} action={(kind || search || usedOnly) &&
          <Button onClick={() => { setSearch(''); setKind(''); setUsedOnly(false); }}>Clear filters</Button>} />}
        {results.map(({ view, groups, related, extra }) => (
          <section key={view.name} className="card model-view">
            <h2><Match text={view.title} needle={needle} /> <code className="muted small"><Match text={view.name} needle={needle} /></code></h2>
            {view.description && <p className="muted"><Match text={view.description} needle={needle} /></p>}
            {groups.map(g => <Members key={g.title} {...g} uses={data.uses} needle={needle} />)}
            {extra > 0 && <details className="model-related" key={JSON.stringify([needle, kind, usedOnly])}>
              <summary>View matches · Show {extra} {groups.length ? 'other ' : ''}{extra === 1 ? 'member' : 'members'}</summary>
              {related.map(g => <Members key={g.title} {...g} uses={data.uses} />)}
            </details>}
          </section>
        ))}
      </>}
    </div>
  );
}
