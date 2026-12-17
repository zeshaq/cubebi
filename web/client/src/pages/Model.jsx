import { useEffect, useState } from 'react';
import { loadMeta } from '../api.js';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

function Members({ title, list }) {
  return (
    <>
      <h3>{title}</h3>
      <table className="data-table">
        <thead><tr><th>Name</th><th>Member</th><th>Type</th><th>Description</th></tr></thead>
        <tbody>
          {list.map((m) => (
            <tr key={m.name}>
              <td>{m.shortTitle}</td>
              <td><code>{m.name}</code></td>
              <td>{m.aggType || m.type}{m.format ? ` · ${m.format}` : ''}</td>
              <td className="muted">{m.description || ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function Model() {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);
  const load = () => {
    setError(null);
    loadMeta(true).then(setMeta).catch((e) => setError(e.message));
  };
  useEffect(load, []);
  return (
    <div className="page">
      <PageHeader title="Data model" />
      <p className="muted">Views published by Cube. Edit the YAML in <code>cube/model/</code>, then run <code>docker compose up -d --build</code>: the model is built into the Cube image, and Cube does not reload model files on its own.</p>
      {error && (isRoleRefusal(error) ? <NoAccess compact /> : <ErrorState what="The data model could not be loaded" message={error} onRetry={load} />)}
      {!meta && !error && <Skeleton lines={6} block />}
      {meta?.map((v) => (
        <section key={v.name} className="card model-view">
          <h2>{v.title} <code className="muted small">{v.name}</code></h2>
          {v.description && <p className="muted">{v.description}</p>}
          <Members title="Measures" list={v.measures} />
          <Members title="Dimensions" list={v.dimensions} />
        </section>
      ))}
    </div>
  );
}
