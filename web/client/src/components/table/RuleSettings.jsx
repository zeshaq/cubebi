import { useState } from 'react';
import { readRules } from './readRules.js';
import Field from '../../ui/Field.jsx';

const MAX_RULES = 50;
const MAX_TEXT = 200;
const OPERATORS = [
  ['eq', 'is equal to'], ['ne', 'is not equal to'], ['gt', 'is greater than'],
  ['gte', 'is greater than or equal to'], ['lt', 'is less than'],
  ['lte', 'is less than or equal to'], ['between', 'is between'],
];
const TONES = [['good', 'Good'], ['warn', 'Warning'], ['bad', 'Bad'], ['note', 'Note']];
const empty = { member: '', kind: 'compare', operator: 'eq', value: '', value2: '', tone: 'note' };

function describe(rule) {
  if (rule.kind === 'scale') return 'Shade by size';
  const operator = OPERATORS.find(([op]) => op === rule.operator)[1];
  const tone = TONES.find(([tone]) => tone === rule.tone)[1];
  return operator + ' ' + rule.value + (rule.operator === 'between' ? ' and ' + rule.value2 : '') + ' · ' + tone;
}

// Keep incomplete edits local. Only a complete rule can reach the report.
export default function RuleSettings({ columns, rules, onChange }) {
  const [draft, setDraft] = useState(empty);
  const [editing, setEditing] = useState(null);
  if (!columns.length) return null;
  const column = columns.find(c => c.member === draft.member) || columns[0];
  const numeric = column.type === 'number';
  const index = editing && JSON.stringify(rules[editing.index]) === editing.saved ? editing.index : -1;
  const update = field => event => setDraft({ ...draft, [field]: event.target.value });
  const reset = () => { setDraft(empty); setEditing(null); };
  const operator = numeric || ['eq', 'ne'].includes(draft.operator) ? draft.operator : 'eq';
  const kind = numeric ? draft.kind : 'compare';
  const number = text => text.trim() ? Number(text) : NaN;
  const [candidate] = readRules([{
    member: column.member, kind, operator, tone: draft.tone,
    value: numeric ? number(draft.value) : draft.value || null,
    value2: number(draft.value2),
  }]);
  const save = () => {
    onChange(index < 0 ? [...rules, candidate] : rules.map((rule, i) => i === index ? candidate : rule));
    reset();
  };
  const move = (i, step) => {
    const next = [...rules];
    [next[i], next[i + step]] = [next[i + step], next[i]];
    onChange(next);
    if (editing) reset();
  };
  return (
    <fieldset className="rule-settings">
      <legend>Conditional formatting</legend>
      <ol>
        {rules.map((rule, i) => {
          const label = columns.find(c => c.member === rule.member)?.title;
          return (
            <li key={i}>
              <span>{label || rule.member} {describe(rule)}</span>
              <button type="button" disabled={!label} onClick={() => {
                setEditing({ index: i, saved: JSON.stringify(rule) });
                setDraft({ ...empty, ...rule, value: String(rule.value ?? ''), value2: String(rule.value2 ?? '') });
              }}>Edit</button>
              <button type="button" aria-label={`Move rule ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)}>Up</button>
              <button type="button" aria-label={`Move rule ${i + 1} down`} disabled={i === rules.length - 1} onClick={() => move(i, 1)}>Down</button>
              <button type="button" onClick={() => { onChange(rules.filter((_, j) => j !== i)); reset(); }}>Remove</button>
            </li>
          );
        })}
      </ol>
      <Field label="Rule column"><select value={column.member} onChange={e => setDraft({ ...empty, member: e.target.value })}>
        {columns.map(c => <option key={c.member} value={c.member}>{c.title}</option>)}
      </select></Field>
      {numeric && <Field label="Rule type"><select value={kind} onChange={update('kind')}>
        <option value="compare">Compare</option>
        <option value="scale">Shade by size</option>
      </select></Field>}
      {kind === 'compare' && <>
        <Field label="Condition"><select value={operator} onChange={update('operator')}>
          {OPERATORS.slice(0, numeric ? OPERATORS.length : 2).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></Field>
        <Field label="Value"><input type={numeric ? 'number' : 'text'} step={numeric ? 'any' : undefined}
          maxLength={MAX_TEXT} value={draft.value} onChange={update('value')} /></Field>
        {operator === 'between' && <Field label="Upper bound">
          <input type="number" step="any" value={draft.value2} onChange={update('value2')} />
        </Field>}
        <Field label="Tone"><select value={draft.tone} onChange={update('tone')}>
          {TONES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></Field>
      </>}
      <button type="button" disabled={!candidate || (index < 0 && rules.length >= MAX_RULES)} onClick={save}>
        {index < 0 ? 'Add rule' : 'Update rule'}
      </button>
      {index >= 0 && <button type="button" onClick={reset}>Cancel</button>}
    </fieldset>
  );
}
