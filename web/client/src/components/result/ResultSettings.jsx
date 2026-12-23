import { useState } from 'react';
import { availability } from './options.js';
import Field from '../../ui/Field.jsx';
import './resultSettings.css';

function GroupCount({ count, disabled, change }) {
  const [text, setText] = useState(null);
  return <input type="number" min={MIN_N} max={MAX_N} step={1} value={text ?? count ?? ''}
    disabled={disabled} onBlur={() => setText(null)}
    onChange={event => {
      const n = event.target.valueAsNumber;
      setText(event.target.value);
      if (Number.isInteger(n) && n >= MIN_N && n <= MAX_N) change(n);
    }} />;
}

const MIN_N = 1;
const MAX_N = 50;
const DEFAULT_N = 5;

export default function ResultSettings({ query, value, onChange, members }) {
  const { topN, compare } = value;
  const topNEnabled = Boolean(topN);
  const compareEnabled = Boolean(compare);
  const titleOf = name => members.get(name)?.shortTitle || members.get(name)?.title || name;
  const byOptions = (query.dimensions || []).filter(name =>
    ['string', 'number', 'boolean'].includes(members.get(name)?.type));
  const measureOptions = query.measures || [];
  const defaultTopN = byOptions.length && measureOptions.length
    ? { n: DEFAULT_N, by: byOptions[0], measure: measureOptions[0], other: true }
    : null;
  const shownTopN = topN || defaultTopN;
  const status = availability(query, { topN: shownTopN, compare: compare || 'previous' }, members);
  const topNPossible = defaultTopN ? availability(query, { topN: defaultTopN }, members).topN : { ok: false };
  const comparePossible = status.compare.ok;
  const topNReason = !defaultTopN ? 'Top N needs a dimension and a measure.' : status.topN.reason;
  const shownCompareReason = status.compare.reason;
  const emit = next => onChange(value.calculated ? { ...next, calculated: value.calculated } : next);
  const setTopN = patch => onChange({ ...value, topN: { ...topN, ...patch } });

  return (
    <details className="result-settings">
      <summary>Ranking and comparison</summary>
      <fieldset>
        <legend>Top N</legend>
        <Field label="Top N">
          <select value={topNEnabled ? 'on' : 'off'} disabled={!topNPossible.ok && !topNEnabled}
            onChange={(event) => {
              if (event.target.value === 'on' && defaultTopN) {
                emit({ topN: defaultTopN, ...(compareEnabled ? { compare } : {}) });
              } else if (event.target.value === 'off') {
                emit({ ...(compareEnabled ? { compare } : {}) });
              }
            }}>
            <option value="off">Off</option>
            <option value="on">Top N</option>
          </select>
        </Field>
        <Field label="Number of groups">
          <GroupCount count={shownTopN?.n} disabled={!topNEnabled || !topNPossible.ok} change={n => setTopN({ n })} />
        </Field>
        <Field label="Top N by">
          <select value={shownTopN?.by ?? ''} disabled={!topNEnabled || !topNPossible.ok}
            onChange={(event) => setTopN({ by: event.target.value })}>
            {shownTopN && !byOptions.includes(shownTopN.by) && <option disabled value={shownTopN.by}>Unavailable field</option>}
            {byOptions.map((name) => <option key={name} value={name}>{titleOf(name)}</option>)}
          </select>
        </Field>
        <Field label="Rank by measure">
          <select value={shownTopN?.measure ?? ''} disabled={!topNEnabled || !topNPossible.ok}
            onChange={(event) => setTopN({ measure: event.target.value })}>
            {shownTopN && !measureOptions.includes(shownTopN.measure) && <option disabled value={shownTopN.measure}>Unavailable field</option>}
            {measureOptions.map((name) => <option key={name} value={name}>{titleOf(name)}</option>)}
          </select>
        </Field>
        <label className="result-settings__check">
          <input type="checkbox" checked={Boolean(shownTopN?.other)} disabled={!topNEnabled || !topNPossible.ok}
            onChange={(event) => setTopN({ other: event.target.checked })} />
          Include Other for the rest
        </label>
        {topNReason && <p className="result-settings__reason muted small">{topNReason}</p>}
      </fieldset>
      <fieldset>
        <legend>Compare</legend>
        <Field label="Compare">
          <select value={compareEnabled ? compare : 'off'} disabled={!comparePossible && !compareEnabled}
            onChange={(event) => {
              if (event.target.value === 'off') emit({ ...(topNEnabled ? { topN } : {}) });
              else if (event.target.value === 'previous' || event.target.value === 'year') {
                emit({ ...(topNEnabled ? { topN } : {}), compare: event.target.value });
              }
            }}>
            <option value="off">Off</option>
            <option value="previous">Previous period</option>
            <option value="year">The same period a year before</option>
          </select>
        </Field>
        {shownCompareReason && <p className="result-settings__reason muted small">{shownCompareReason}</p>}
      </fieldset>
    </details>
  );
}
