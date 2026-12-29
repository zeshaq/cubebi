import { useEffect, useRef, useState } from 'react';
import { api, can, currentMe } from '../api.js';
import { createBody } from '../components/sharing/contentAccess.js';
import { creationChoice } from '../components/sharing/sharing.js';
import ImportContent from '../components/dashboard/ImportContent.jsx';
import CreateAccess from '../components/sharing/CreateAccess.jsx';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';

// Without content.write (a Viewer) there is no form to create a dashboard (plan 1.5 package 1).
export default function Dashboards({ navigate }) {
  const [list, setList] = useState(null);
  const creating = useRef(false);
  const [pending, setPending] = useState(false);
  const [name, setName] = useState('');
  const [accessChoice, setAccessChoice] = useState('private');
  const [error, setError] = useState(null);
  const [failed, setFailed] = useState(null);
  const navigation = useRef(null);
  const load = () => {
    navigation.current?.abort();
    navigation.current = new AbortController();
    const { signal } = navigation.current;
    setFailed(null);
    api.get('/api/dashboards', { dashboardNavigation: true, signal })
      .then(list => { if (!signal?.aborted) setList(list); })
      .catch(e => { if (!signal?.aborted) setFailed(e.message); });
  };
  useEffect(() => {
    load();
    return () => navigation.current?.abort();
  }, []);
  const submit = async () => {
    // A second submit can arrive before React disables the form. Keep the
    // lock through navigation after success, but let the user retry a failure.
    if (creating.current || !name.trim()) return;
    creating.current = true;
    setPending(true);
    setError(null);
    try {
      const d = await api.post('/api/dashboards', createBody({ name: name.trim(), draft: true }, creationChoice(currentMe(), accessChoice)));
      navigate(`#/dashboards/${d.id}`);
    } catch (err) {
      creating.current = false;
      setPending(false);
      setError(err.message);
    }
  };
  const create = (e) => {
    e.preventDefault();
    submit();
  };
  return (
    <div className="page">
      <PageHeader
        title="Dashboards"
        primary={can('content.write') && (
          <form className="row" onSubmit={create} aria-busy={pending}>
            <input disabled={pending} placeholder="New dashboard name" value={name} onChange={(e) => setName(e.target.value)} />
            <CreateAccess disabled={pending} me={currentMe()} value={accessChoice} onChange={setAccessChoice} />
            <Button variant="primary" type="submit" disabled={pending}>{pending ? 'Creating…' : 'Create'}</Button>
          </form>
        )}
      />
      {can('content.write') && <ImportContent onImported={id => navigate('#/dashboards/' + id)} />}
      {error && (isRoleRefusal(error) ? <NoAccess compact /> : <ErrorState what="The dashboard could not be created" message={error} onRetry={submit} />)}
      {failed && (isRoleRefusal(failed) ? <NoAccess compact /> : <ErrorState what="The dashboards could not be loaded" message={failed} onRetry={load} />)}
      {!list && !failed && <Skeleton lines={3} block />}
      {list?.length === 0 && <EmptyState message="No dashboards yet." />}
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
