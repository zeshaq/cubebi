import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Dashboards({ navigate }) {
  const [list, setList] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  useEffect(() => { api.get('/api/dashboards').then(setList).catch((e) => setError(e.message)); }, []);
  const create = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const d = await api.post('/api/dashboards', { name: name.trim() });
    navigate(`#/dashboards/${d.id}`);
  };
  return (
    <div className="page">
      <div className="page-head">
        <h1>Dashboards</h1>
        <form className="row" onSubmit={create}>
          <input placeholder="New dashboard name" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="primary" type="submit">Create</button>
        </form>
      </div>
      {error && <p className="error">{error}</p>}
      {list?.length === 0 && <p className="empty">No dashboards yet.</p>}
      <div className="grid-cards">
        {list?.map((d) => (
          <a key={d.id} href={`#/dashboards/${d.id}`} className="card link-card">
            <strong>{d.name}</strong>
            {d.description && <p className="muted small">{d.description}</p>}
            <span className="muted small">{d.item_count} tile{d.item_count === 1 ? '' : 's'}</span>
          </a>
        ))}
      </div>
    </div>
  );
}
