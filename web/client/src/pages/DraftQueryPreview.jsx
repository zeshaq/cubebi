import { useEffect, useState } from 'react';
import { loadMeta } from '../api.js';
import useCubeQuery from '../components/useCubeQuery.js';
import Button from '../ui/Button.jsx';
import Field from '../ui/Field.jsx';
import { isRoleRefusal } from '../ui/NoAccess.jsx';
import { previewChoices, previewLimit, previewSelection } from './draftQuery.js';

function Failure({ error, retry }) {
  const refused = error.status === 401 || error.status === 403 ||
    isRoleRefusal(typeof error === 'string' ? error : error.message || '');
  return <div role="alert">
    {refused ? 'You do not have access to this preview.' : 'Could not load the preview.'}{' '}
    <Button onClick={retry}>Retry</Button>
  </div>;
}

function option({ draft, live }) {
  return <option key={draft} value={draft}>{draft === live ? draft : `${draft} (live: ${live})`}</option>;
}

function cell(value) {
  if (value == null) return '(null)';
  return value === '' ? '(empty)' : String(value);
}

function Results({ selection }) {
  const { resultSet, loading, error, retry } = useCubeQuery(selection.query);
  if (error) return <Failure error={error} retry={retry} />;
  if (loading || !resultSet) return <p role="status">Running preview…</p>;
  const rows = resultSet.rawData().slice(0, previewLimit);
  if (!rows.length) return <p role="status">No rows returned.</p>;
  return (
    <table>
      <caption>Query preview · up to {previewLimit} rows</caption>
      <thead><tr>{selection.columns.map(({ draft }) =>
        <th scope="col" key={draft}>{draft}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>
        {selection.columns.map(({ live }) => <td key={live}>{cell(row[live])}</td>)}
      </tr>)}</tbody>
    </table>
  );
}

function Controls({ choices }) {
  const [measure, setMeasure] = useState(choices.measures[0]?.draft);
  const [group, setGroup] = useState('');
  const [run, setRun] = useState(0);
  const selection = previewSelection(choices, measure, group);
  if (!selection) return <p role="status">No measures in this draft are available to query.</p>;
  return <>
    <div className="model-editor-row">
      <Field label="Measure">
        <select value={measure} onChange={e => { setRun(0); setMeasure(e.target.value); }}>
          {choices.measures.map(option)}
        </select>
      </Field>
      <Field label="Group by">
        <select value={group} disabled={!choices.dimensions.length}
          onChange={e => { setRun(0); setGroup(e.target.value); }}>
          <option value="">No grouping</option>
          {choices.dimensions.map(option)}
        </select>
      </Field>
      <Button onClick={() => setRun(n => n + 1)}>Run preview</Button>
    </div>
    {!choices.dimensions.length && <p className="muted">No non-time dimensions are available for grouping.</p>}
    {run > 0 && <Results key={run} selection={selection} />}
  </>;
}

export default function DraftQueryPreview({ view, members }) {
  const [attempt, setAttempt] = useState(0);
  const [cubes, setCubes] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!attempt) return;
    let current = true;
    loadMeta(true).then(data => {
      if (current) setCubes(data);
    }).catch(e => {
      if (current) setError(e);
    });
    return () => { current = false; };
  }, [attempt]);

  return (
    <section className="card model-editor-preview" aria-labelledby="preview-heading">
      <h2 id="preview-heading">Query preview</h2>
      <p>Query the running view with your current access. Results use draft column names
        and show up to {previewLimit} rows. This does not compile or deploy the draft.</p>
      {!attempt ? <Button onClick={() => setAttempt(1)}>Try a query</Button>
        : error ? <Failure error={error} retry={() => { setError(null); setAttempt(n => n + 1); }} />
        : cubes ? <Controls choices={previewChoices(view, members, cubes)} />
        : <p role="status">Loading available members…</p>}
    </section>
  );
}
