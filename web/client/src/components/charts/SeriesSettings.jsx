import { useId, useState } from 'react';
import { seriesId } from './options.js';

// Keep the active draft separate so trimming a saved name never swallows spaces while typing.
function Alias({ id, name, value, onChange }) {
  const [draft, setDraft] = useState(null);
  return <input id={id} type="text" maxLength={100} placeholder={name} value={draft ?? value ?? ''}
    onBlur={() => setDraft(null)}
    onChange={event => { setDraft(event.target.value); onChange(event.target.value); }} />;
}

export default function SeriesSettings({ options, onChange, series }) {
  const prefix = useId();
  if (!Array.isArray(series) || !series.length) return null;
  const stored = Array.isArray(options?.series) ? options.series : [];
  const order = options?.seriesOrder?.length === series.length ? options.seriesOrder : [...series.keys()];
  const renamed = new Map(stored.map((entry) => [JSON.stringify(entry.id), entry]));

  const rename = (originalIndex, value) => {
    if (typeof onChange !== 'function') return;
    const item = series[originalIndex];
    const id = seriesId(item.yValues);
    const key = JSON.stringify(id);
    const name = value.trim();
    const existing = renamed.get(key);
    if ((!name || name === item.name) && !existing) return;
    if (existing && name === existing.name) return;
    const next = stored.filter((entry) => JSON.stringify(entry.id) !== key);
    if (name && name !== item.name) next.push({ id, name, slot: originalIndex + 1 });
    onChange(next.length ? { series: next } : { series: undefined });
  };

  const move = (position, delta) => {
    if (typeof onChange !== 'function') return;
    const target = position + delta;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[position], next[target]] = [next[target], next[position]];
    onChange(next.some((index, i) => index !== i) ? { seriesOrder: next } : { seriesOrder: undefined });
  };

  return (
    <fieldset className="series-settings">
      <legend>Series</legend>
      <p className="muted small">Everyone with access to this report can read the original values and labels of renamed series. Moving a series saves only its position.</p>
      {order.map((originalIndex, position) => {
        const item = series[originalIndex];
        const entry = renamed.get(JSON.stringify(seriesId(item.yValues)));
        const inputId = `${prefix}-${originalIndex}`;
        return (
          <div className="series-settings-row" key={JSON.stringify(item.yValues)}>
            <label htmlFor={inputId}>Name for {item.name}</label>
            <Alias id={inputId} name={item.name} value={entry?.name} onChange={value => rename(originalIndex, value)} />
            <button type="button" disabled={position === 0}
              aria-label={`Move ${entry?.name ?? item.name} earlier`}
              onClick={() => move(position, -1)}>↑</button>
            <button type="button" disabled={position === order.length - 1}
              aria-label={`Move ${entry?.name ?? item.name} later`}
              onClick={() => move(position, 1)}>↓</button>
          </div>
        );
      })}
    </fieldset>
  );
}
