import RuleSettings from './RuleSettings.jsx';
import { unitOf } from '../charts/shape.js';
import Field from '../../ui/Field.jsx';
import { tableOptions } from './options.js';

const PAGE_SIZES = [25, 50, 100, 200];
const MIN_WIDTH = 48;
const MAX_WIDTH = 800;
const MAX_FREEZE = 10;
const MAX_PIVOT = 2;

export default function TableSettings({ resultSet, query, options, onChange }) {
  const current = tableOptions(options?.table);
  const annotation = resultSet.annotation();
  const times = (query.timeDimensions || []).filter(t => t.granularity);
  const measures = query.measures || [];
  const pivotCandidates = [...new Set([...times.map(t => t.dimension), ...(query.dimensions || [])])];
  const members = [...pivotCandidates, ...measures];
  const stored = new Set(current.columns.map(c => c.member));
  const columns = [
    ...current.columns.filter(c => members.includes(c.member)),
    ...members.filter(m => !stored.has(m)).map(member => ({ member })),
  ];
  const metadata = member => {
    const time = times.find(t => t.dimension === member);
    const field = time ? annotation.timeDimensions?.[member + '.' + time.granularity]
      : annotation.dimensions?.[member] ?? annotation.measures?.[member];
    return field || {};
  };
  const title = member => metadata(member).shortTitle || metadata(member).title || member;
  const numeric = member => metadata(member).type === 'number' || measures.includes(member);
  const ruleColumns = columns.map(({ member }) => {
    const type = numeric(member) ? 'number' : metadata(member).type ?? 'string';
    const unit = unitOf(metadata(member));
    const suffix = unit === 'percent' ? ' (%)' : unit === 'fraction' ? ' (1 = 100%)'
      : unit.startsWith('currency:') ? ' (' + unit.slice(9) + ')' : '';
    return { member, type, title: title(member) + suffix };
  });
  const { totals, pageSize } = current;
  const pivot = current.pivot.filter(member => pivotCandidates.includes(member));
  const rowFields = columns.filter(c => pivotCandidates.includes(c.member) && !pivot.includes(c.member));
  const subtotals = Math.min(totals.subtotals, Math.max(0, rowFields.length - 1));
  const freezeMax = MAX_FREEZE;
  const freezeValue = current.freeze ?? '';
  const update = next => onChange({ ...options, table: next });
  const setColumns = next => update({
    ...current,
    columns: [...next, ...current.columns.filter(c => !members.includes(c.member))].slice(0, 200),
  });
  const move = (index, step) => {
    const target = index + step;
    if (target < 0 || target >= columns.length) return;
    const next = [...columns];
    [next[index], next[target]] = [next[target], next[index]];
    setColumns(next);
  };
  const setWidth = (entry, input) => {
    if (input.validity.badInput) {
      input.value = entry.width ?? '';
      return;
    }
    const width = input.value === '' ? undefined
      : Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.trunc(input.valueAsNumber)));
    input.value = width ?? '';
    if (width !== entry.width) setColumns(columns.map(c => c === entry ? { ...c, width } : c));
  };
  const setFreeze = (value) => {
    const next = { ...current };
    if (value === '') delete next.freeze;
    else next.freeze = Number(value);
    update(next);
  };
  const togglePivot = (member, checked) => {
    update({ ...current, pivot: checked ? [...pivot, member] : pivot.filter((entry) => entry !== member) });
  };
  const setTotal = (key, checked) => update({ ...current, totals: { ...totals, [key]: checked } });

  return (
    <details className="table-settings">
      <summary>Table settings</summary>
      {members.length > 0 && (
        <fieldset>
          <legend>Columns</legend>
          <ol>
            {columns.map((entry, index) => (
              <li key={entry.member}>
                <span title={entry.member}>{title(entry.member)}</span>
                <button type="button" aria-label={`Move ${entry.member} up`} disabled={index === 0} onClick={() => move(index, -1)}>Up</button>
                <button type="button" aria-label={`Move ${entry.member} down`} disabled={index === columns.length - 1} onClick={() => move(index, 1)}>Down</button>
                <input type="number" min={MIN_WIDTH} max={MAX_WIDTH} step={1} placeholder="Auto"
                    key={entry.width ?? 'auto'} aria-label={`Width in pixels for ${entry.member}`}
                    defaultValue={entry.width ?? ''}
                    onKeyDown={event => {
                      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
                    }}
                    onBlur={event => setWidth(entry, event.currentTarget)} />
                <select aria-label={`Show as for ${entry.member}`} value={entry.show ?? 'value'}
                    onChange={event => setColumns(columns.map(c => c === entry ? { ...c, show: event.target.value } : c))}>
                  <option value="value">{numeric(entry.member) ? 'Number' : 'Model default'}</option>
                  {numeric(entry.member) ? <option value="bar">Bar</option> : <option value="text">Plain text</option>}
                </select>
              </li>
            ))}
          </ol>
          <button type="button" onClick={() => update({ ...current, columns: [], freeze: undefined })}>Reset columns</button>
        </fieldset>
      )}
      <RuleSettings columns={ruleColumns} rules={current.rules} onChange={rules => update({ ...current, rules })} />
      <Field label="Freeze columns">
        <select value={freezeValue} onChange={(event) => setFreeze(event.target.value)}>
          <option value="">Auto</option>
          {Array.from({ length: freezeMax + 1 }, (_, count) => (
            <option key={count} value={count}>{count} {count === 1 ? 'column' : 'columns'}</option>
          ))}
        </select>
      </Field>
      <Field label="Rows per page">
        <select value={pageSize} onChange={(event) => update({ ...current, pageSize: Number(event.target.value) })}>
          {PAGE_SIZES.map((size) => <option key={size} value={size}>{size} rows</option>)}
        </select>
      </Field>
      {pivotCandidates.length > 0 && measures.length > 0 && (
        <fieldset>
          <legend>Pivot</legend>
          {pivotCandidates.map((member) => (
            <label key={member}>
              <input type="checkbox" checked={pivot.includes(member)}
                disabled={!pivot.includes(member) && pivot.length >= MAX_PIVOT}
                onChange={(event) => togglePivot(member, event.target.checked)} />
              {title(member)}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset disabled={!measures.length || !pivotCandidates.length}>
        <legend>Totals</legend>
        <label>
          <input type="checkbox" disabled={!rowFields.length} checked={!!rowFields.length && totals.row} onChange={(event) => setTotal('row', event.target.checked)} />
          Grand total row
        </label>
        <label>
          <input type="checkbox" disabled={!pivot.length} checked={!!pivot.length && totals.column} onChange={(event) => setTotal('column', event.target.checked)} />
          Grand total column
        </label>
        <Field label="Subtotal depth">
          <select disabled={rowFields.length < 2} value={subtotals} onChange={(event) => setTotal('subtotals', Number(event.target.value))}>
            <option value={0}>None</option>
            {rowFields.length > 1 && <option value={1}>By {title(rowFields[0].member)}</option>}
            {rowFields.length > 2 && <option value={2}>By {title(rowFields[0].member)} and {title(rowFields[1].member)}</option>}
          </select>
        </Field>
      </fieldset>
    </details>
  );
}
