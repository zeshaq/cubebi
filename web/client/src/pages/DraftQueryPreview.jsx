import { useEffect, useState } from 'react';
import { loadMeta } from '../api.js';
import useCubeQuery from '../components/useCubeQuery.js';
import { formatTime, GRANULARITIES } from '../format.js';
import Button from '../ui/Button.jsx';
import Field from '../ui/Field.jsx';
import { isRoleRefusal } from '../ui/NoAccess.jsx';
import { defaultInterval, previewChoices, previewLimit, previewSelection } from './draftQuery.js';

function Failure({ error, retry }) {
  const refused = isRoleRefusal(error?.message || error);
  return <div role="alert">
    {refused ? 'You do not have access to this preview.' : 'Could not load the preview.'}{' '}
    <Button onClick={retry}>Retry</Button>
  </div>;
}

function option({ draft, live }) {
  return <option key={draft} value={draft}>{draft === live ? draft : `${draft} (from ${live})`}</option>;
}

function cell(value, granularity) {
  if (value == null) return '(null)';
  if (value === '') return '(empty)';
  return granularity ? formatTime(value, granularity) : String(value);
}

function Results({ selection }) {
  const { resultSet, loading, error, retry } = useCubeQuery(selection.query);
  if (error) return <Failure error={error} retry={retry} />;
  if (loading || !resultSet) return <p role="status">Running preview…</p>;
  const rows = resultSet.rawData().slice(0, previewLimit);
  if (!rows.length) return <p role="status">No rows returned.</p>;
  return (
    <table>
      <caption>{selection.query.timeDimensions
        ? 'Newest periods first · UTC'
        : 'Query preview · up to ' + previewLimit + ' rows'}</caption>
      <thead><tr>{selection.columns.map(({ draft }) =>
        <th scope="col" key={draft}>{draft}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>
        {selection.columns.map(({ live, granularity }) => <td key={live}>{cell(row[live], granularity)}</td>)}
      </tr>)}</tbody>
    </table>
  );
}

function Controls({ choices }) {
  const [measure, setMeasure] = useState(choices.measures[0]?.draft);
  const [group, setGroup] = useState('');
  const [interval, setIntervalValue] = useState(defaultInterval);
  const [run, setRun] = useState(0);
  const selection = previewSelection(choices, measure, group, interval);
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
          onChange={e => { setRun(0); setGroup(e.target.value); setIntervalValue(defaultInterval); }}>
          <option value="">No grouping</option>
          {choices.dimensions.map(option)}
        </select>
      </Field>
      {selection.query.timeDimensions && <Field label="Interval">
        <select value={interval} onChange={e => { setRun(0); setIntervalValue(e.target.value); }}>
          {GRANULARITIES.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </Field>}
      <Button onClick={() => setRun(n => n + 1)}>Run preview</Button>
    </div>
    {!choices.dimensions.length && <p className="muted">No dimensions are available for grouping.</p>}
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
      <p>Try one measure on the current view with your existing access. The preview shows up to {previewLimit} rows
        with draft column names. It leaves the model unchanged.</p>
      {!attempt ? <Button onClick={() => setAttempt(1)}>Try a query</Button>
        : error ? <Failure error={error} retry={() => { setError(null); setAttempt(n => n + 1); }} />
        : cubes ? <Controls choices={previewChoices(view, members, cubes)} />
        : <p role="status">Loading available members…</p>}
    </section>
  );
}
