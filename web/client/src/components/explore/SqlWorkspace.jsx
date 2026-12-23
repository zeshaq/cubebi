import { useState, useRef, useEffect } from 'react';
import { api } from '../../api.js';
import { createBody, mayEdit } from '../sharing/contentAccess.js';
import PageHeader from '../../ui/PageHeader.jsx';
import Button from '../../ui/Button.jsx';
import ErrorState from '../../ui/ErrorState.jsx';
import DataTable from '../DataTable.jsx';
import useCubeQuery from '../useCubeQuery.js';
import ResultTools from '../result/ResultTools.jsx';
import { normalize, toCubeQuery } from '../exploreQuery.js';
import { queryReady } from '../dashboardChanges.js';
import SqlEditor from './SqlEditor.jsx';
import SqlParams from './SqlParams.jsx';
import { bindParams } from './sqlParams.js';
import { equivalent } from './semanticSql.js';

export async function asFields(sql) {
  const result = await api.post('/cubejs-api/v1/convert-query', { input: 'sql', output: 'rest', query: sql });
  if (result.status !== 'ok' || !queryReady(result.query)) throw new Error('Cube cannot convert this statement to fields.');
  const { segments, ...rest } = result.query;
  return Array.isArray(segments) && segments.length === 0 ? rest : result.query;
}

// Conversions create a new report. Neither source report changes kind.
export default function SqlWorkspace({ report, initialSql, onBack, onFields, navigate, tellUnsaved }) {
  const [saved, setSaved] = useState(report);
  const [name, setName] = useState(report?.name || '');
  const [sql, setSql] = useState(report?.query.sql || initialSql || '');
  const [params, setParams] = useState(report?.query.params || []);
  const [values, setValues] = useState({});
  const [run, setRun] = useState(null);
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const key = useRef(null);
  const dirty = sql !== (saved?.query.sql || '') || name !== (saved?.name || '') ||
    JSON.stringify(params) !== JSON.stringify(saved?.query.params || []);
  useEffect(() => {
    tellUnsaved(key, dirty || busy);
    return () => tellUnsaved(key, false);
  }, [dirty, busy, tellUnsaved]);

  const result = useCubeQuery(run, { kind: 'sql', slowAfter: 30000 });
  const converted = useCubeQuery(preview);
  const valid = !!run && result.query === run && result.resultSet && !result.error && !result.loading && !result.stopped;
  const reset = () => { setRun(null); setPreview(null); setError(''); setMessage(''); };
  async function perform(action) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try { await action(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  function execute() {
    if (busy || result.loading) return;
    if (!sql.trim()) { setError('Enter a SQL statement.'); return; }
    if (sql.length > 8192) { setError('SQL must be at most 8192 characters.'); return; }
    const bound = bindParams(params, values);
    setError(bound.error || '');
    setPreview(null);
    setMessage('');
    if (bound.error) return;
    const next = params.length ? { sql, params: bound.params } : { sql };
    if (JSON.stringify(run) === JSON.stringify(next)) result.retry();
    else setRun(next);
  }
  function detect() {
    return perform(async () => {
      reset();
      const found = await api.post('/cubejs-api/v1/cubesql/params', { query: sql });
      if (found.params.length > 20) throw new Error('Use at most 20 parameters.');
      setParams(found.params.map(({ name, type }) => params.find(p => p.name === name) ||
        { name, type: type === 'unknown' ? 'string' : type }));
      setMessage(found.params.length + ' parameters found. Check the types before running.');
    });
  }
  function convert() {
    return perform(async () => {
      if (params.length) throw new Error('Only statements without parameters can be converted.');
      const query = await asFields(sql);
      // The builder supplies a limit for new reports. Show and test what it will actually run.
      const next = toCubeQuery(normalize(query));
      if (!equivalent({ limit: next.limit, ...query }, next)) throw new Error('This query uses features the field editor cannot preserve.');
      setPreview(next);
    });
  }
  function save(copy) {
    return perform(async () => {
      const body = { name: name.trim(), description: saved?.description || '', query_kind: 'sql',
        query: params.length ? { sql, params } : { sql }, viz: saved?.viz || { type: 'table' } };
      if (!saved || copy) {
        const created = await api.post('/api/reports', createBody(body));
        if (!mounted.current) return;
        tellUnsaved(key, false);
        navigate('#/explore/' + created.id);
      } else {
        const updated = await api.put('/api/reports/' + saved.id, body);
        setSaved({ ...saved, ...updated, ...body });
        setName(body.name);
        setMessage('Saved.');
      }
    });
  }
  const ready = valid && name.trim() && !busy;
  return <div className="page wide" data-opening="sql">
    <PageHeader crumbs={[{ label: 'Reports', href: '#/reports' }]} title="Semantic SQL"
      controls={<>
        {onBack && <Button disabled={busy} onClick={() => { if (!dirty || window.confirm('Discard the SQL draft?')) onBack(); }}>Back to fields</Button>}
        {saved && <Button disabled={!ready} onClick={() => save(true)}>Save as new</Button>}
      </>}
      primary={(!saved || mayEdit(saved)) && <Button variant="primary" disabled={!ready} onClick={() => save(false)}>
        {saved ? 'Save' : 'Save private report'}</Button>} />
    <div className="card" inert={busy} aria-busy={busy}>
      <label className="field"><span>Report name</span>
        <input value={name} onChange={e => setName(e.target.value)} />
      </label>
      <SqlEditor sql={sql} onChange={value => { reset(); setSql(value); }}
        onRun={execute} onConvert={convert} onDetect={detect} loading={busy || result.loading} />
      <SqlParams params={params} values={values} onParams={p => { reset(); setParams(p); }}
        onChange={v => { reset(); setValues(v); }} />
      <p className="muted small">Run successfully before saving. Only defaults are stored with the report.</p>
    </div>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <div className="card">
      <h2>Preview as fields</h2>
      <pre className="code">{JSON.stringify(preview, null, 2)}</pre>
      {converted.error && <ErrorState what="Could not run converted query" message={converted.error} reference={converted.reference} />}
      {converted.query === preview && converted.resultSet && <Button onClick={() => onFields(preview)}>
        Use fields in a new report</Button>}
      <Button onClick={() => setPreview(null)}>Cancel conversion</Button>
    </div>}
    {run && <div className="card result">
      {result.loading && <p role="status">Running… <Button onClick={result.stop}>Stop waiting</Button></p>}
      {result.stopped && <p role="status">Stopped waiting. The database may finish work it already started. <Button onClick={result.retry}>Retry</Button></p>}
      {result.error && <ErrorState what="Could not run SQL" message={result.error} reference={result.reference} onRetry={result.retry} />}
      {valid && <>
        <ResultTools resultSet={result.resultSet} loadedAt={result.loadedAt} name={name || 'SQL'} />
        <DataTable resultSet={result.resultSet} query={run} maxRows={1000} />
      </>}
    </div>}
  </div>;
}
