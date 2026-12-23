import { useEffect, useMemo, useState } from 'react';
import { loadMeta } from '../../api.js';
import Chart, { DataTable } from '../Chart.jsx';
import useCubeQuery from '../useCubeQuery.js';
import Button from '../../ui/Button.jsx';
import EmptyState from '../../ui/EmptyState.jsx';
import ErrorState from '../../ui/ErrorState.jsx';
import SidePanel from '../../ui/SidePanel.jsx';
import Skeleton from '../../ui/Skeleton.jsx';
import { detailQuery, timeQuery } from './drill.js';
import { finerGrains } from './timeBuckets.js';

const SLOW_AFTER = 30_000;

const REASONS = {
  'not-a-value': 'This value can only be copied.',
  'no-measure': 'This value has no measure to drill into.',
  'unknown-measure': 'The model does not hold this measure.',
  'no-drill-members': 'The data model names no rows behind this number.',
  'drill-members-hidden': 'You cannot see any of the fields that show the rows behind this number.',
  'compares-periods': 'This report compares periods, so it cannot be drilled into.',
  'range-unknown': "The report's dates are not known.",
  'outside-range': "This period lies outside the report's dates.",
  'no-period': 'This value has no period to split.',
  'not-finer': 'This period cannot be split into that grouping.',
  'time-not-grouped': 'A time value without a grouping cannot be drilled into.',
  'unknown-grain': 'This grouping is defined in the data model and cannot be split.',
  'bad-period': 'This value is not the start of a period.',
};

const reasonText = (reason) => REASONS[reason] || 'This cannot be drilled into.';
const grainLabel = (grain) => grain.charAt(0).toUpperCase() + grain.slice(1);
const displayValue = (value) => (value === null || value === undefined ? '∅' : value === '' ? '(empty)' : String(value));

function titlesOf(meta) {
  const titles = new Map();
  for (const view of meta || []) {
    for (const member of [...(view.measures || []), ...(view.dimensions || [])]) {
      titles.set(member.name, member.shortTitle || member.title || member.name);
    }
  }
  return titles;
}

function makeChoices(mark, query, answered, meta, metaError) {
  const grains = [...new Set((mark?.parts || []).filter((p) => p.grain).flatMap((p) => finerGrains(p.grain)))];
  if (metaError) {
    return [
      { kind: 'detail', label: 'Detail rows', disabled: true, reason: 'The model could not be loaded.' },
      ...grains.map((grain) => ({ kind: 'time', grain, label: `By ${grainLabel(grain)}`, disabled: true, reason: 'The model could not be loaded.' })),
    ];
  }
  if (!meta) {
    return [
      { kind: 'detail', label: 'Detail rows', disabled: true, reason: 'Loading the model…' },
      ...grains.map((grain) => ({ kind: 'time', grain, label: `By ${grainLabel(grain)}`, disabled: true, reason: 'Loading the model…' })),
    ];
  }
  const detail = detailQuery({ query, answered, mark, meta });
  const choices = detail.reason
    ? [{ kind: 'detail', label: 'Detail rows', disabled: true, reason: reasonText(detail.reason) }]
    : [{ kind: 'detail', label: 'Detail rows', result: detail }];
  for (const grain of grains) {
    const result = timeQuery({ query, answered, mark, meta, grain });
    choices.push(result.reason
      ? { kind: 'time', grain, label: `By ${grainLabel(grain)}`, disabled: true, reason: reasonText(result.reason) }
      : { kind: 'time', grain, label: `By ${grainLabel(grain)}`, result });
  }
  return choices;
}

function DrillResult({ query, leftOut, onMark }) {
  const [chart, setChart] = useState(false);
  const { loading, slow, stopped, stop, error, reference, retry, resultSet, query: loadedQuery } = useCubeQuery(query, { slowAfter: SLOW_AFTER });
  if (error) return <ErrorState what="The drill could not be loaded" message={error} reference={reference} onRetry={retry} />;
  if (stopped) return <EmptyState message="Stopped waiting." action={<Button onClick={retry}>Retry</Button>} />;
  const rows = resultSet ? resultSet.rawData().length : 0;
  return (
    <>
      {slow && (
        <div className="row" role="status">
          <span>Still working…</span>
          <Button onClick={stop}>Stop waiting</Button>
        </div>
      )}
      {loading && !resultSet && <Skeleton lines={3} block />}
      {resultSet && leftOut.map((warning) => <p key={warning} className="muted small">{warning}</p>)}
      {resultSet && rows === 0 && !loading && <EmptyState message="No data" />}
      {resultSet && rows > 0 && (
        <>
          {onMark && <Button onClick={() => setChart(value => !value)}>{chart ? 'Show table' : 'Show chart'}</Button>}
          {chart
            ? <Chart resultSet={resultSet} query={loadedQuery} type="bar" height={260}
                onMark={mark => onMark({ mark, query: loadedQuery, answered: resultSet.query().timeDimensions })} />
            : <DataTable detail resultSet={resultSet} query={loadedQuery} maxRows={500}
                onMark={onMark && (mark => onMark({ mark, query: loadedQuery, answered: resultSet.query().timeDimensions }))} />}
        </>
      )}
    </>
  );
}

export default function DrillPanel({ source, onClose }) {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);
  const [stack, setStack] = useState(() => [source]);

  useEffect(() => {
    let live = true;
    loadMeta().then((m) => { if (live) setMeta(m); }).catch((e) => { if (live) setMetaError(e.message); });
    return () => { live = false; };
  }, []);

  useEffect(() => { setStack([source]); }, [source]);

  const titles = useMemo(() => titlesOf(meta), [meta]);
  const titleOf = (member) => titles.get(member) || member;
  const current = stack[stack.length - 1];
  const choices = useMemo(
    () => (current.kind ? [] : makeChoices(current.mark, current.query, current.answered, meta, metaError)),
    [current, source, meta, metaError],
  );

  const select = (choice) => {
    if (choice.disabled || !choice.result) return;
    setStack((s) => [...s, {
      mark: current.mark,
      kind: choice.kind,
      grain: choice.grain,
      query: choice.result.query,
      leftOut: (choice.result.leftOut || []).map((member) => `The report's filter on ${titleOf(member)} is omitted here.`),
    }]);
  };
  const back = () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
  const onMark = (next) => setStack((s) => [...s, next]);
  const mark = current.mark;

  return (
    <SidePanel
      open focusKey={current}
      title="Drill"
      onClose={onClose}
      footer={stack.length > 1 ? <Button onClick={back}>Back</Button> : undefined}
    >
      {stack.length > 1 && (
        <p className="muted small">
          {stack.map((step, i) => (!step.kind ? displayValue(step.mark.value) : step.kind === 'detail' ? 'Rows' : `By ${grainLabel(step.grain)}`)).join(' › ')}
        </p>
      )}
      {mark.measure && (
        <p>
          <strong>{titleOf(mark.measure)}</strong>
          {mark.value !== undefined && <>: {displayValue(mark.value)}</>}
        </p>
      )}
      {mark.parts?.length > 0 && (
        <ul>
          {mark.parts.map((part) => (
            <li key={`${part.member}:${part.grain || ''}`}>
              {titleOf(part.member)}{part.grain ? ` (${part.grain})` : ''}: {displayValue(part.value)}
            </li>
          ))}
        </ul>
      )}
      {current.kind
        ? <DrillResult key={JSON.stringify(current.query)} query={current.query} leftOut={current.leftOut || []} onMark={current.kind === 'time' ? onMark : undefined} />
        : (
          <ul>
            {choices.map((choice) => (
              <li key={`${choice.kind}:${choice.grain || ''}`}>
                <Button disabled={choice.disabled} onClick={() => select(choice)}>{choice.label}</Button>
                {choice.disabled && choice.reason && <p className="muted small">{choice.reason}</p>}
              </li>
            ))}
          </ul>
        )}
    </SidePanel>
  );
}
