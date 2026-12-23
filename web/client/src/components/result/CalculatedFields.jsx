import { useId, useState } from 'react';
import Button from '../../ui/Button.jsx';
import { compileFormula } from './formula.js';

function Editor({ field, measures, apply, cancel }) {
  const id = useId();
  const [title, setTitle] = useState(typeof field.title === 'string' ? field.title : '');
  const [formula, setFormula] = useState(field.formula);
  const [format, setFormat] = useState(field.format === 'percent' ? 'percent' : 'number');
  const [error, setError] = useState('');
  function save() {
    if (!title.trim()) return setError('Enter a field title.');
    try {
      compileFormula(formula, measures);
    } catch (cause) {
      setError(cause.message);
      return;
    }
    apply({ ...field, title: title.trim(), formula, format });
  }
  return <fieldset className="calculated-field">
    <legend>Calculated field</legend>
    <label>Title<input autoFocus value={title} maxLength={160} onChange={event => setTitle(event.target.value)} /></label>
    <label>Formula<textarea maxLength={500} value={formula} aria-describedby={id} rows={3}
      onChange={event => setFormula(event.target.value)} /></label>
    <p className="muted small" id={id}>Use + - * /, parentheses, round(), abs() and coalesce(). Masked inputs stay blank.</p>
    <label>Format<select value={format} onChange={event => setFormat(event.target.value)}>
      <option value="number">Number</option><option value="percent">Percent</option>
    </select></label>
    {error && <p role="alert">{error}</p>}
    <div className="row"><Button type="button" variant="primary" onClick={save}>Apply field</Button>
      <Button type="button" onClick={cancel}>Cancel</Button></div>
  </fieldset>;
}

export default function CalculatedFields({ fields, measures, members, onChange }) {
  const [editing, setEditing] = useState(null);
  const cancel = () => setEditing(null);
  const newId = () => {
    let n = 1;
    while (fields.some(f => f?.id === 'field-' + n)) n++;
    return 'field-' + n;
  };
  return <details className="result-settings">
    <summary>Calculated fields ({fields.length})</summary>
    {editing && <ul aria-label="Available measures" className="small">
      {measures.map(name => <li key={name}><code>{name}</code> · {members.get(name)?.shortTitle || members.get(name)?.title}</li>)}
    </ul>}
    {fields.map((field, i) => <div key={i} className="row">
      <Button disabled={!!editing || typeof field?.formula !== 'string'} onClick={() => setEditing({ ...field, index: i })}>
        {typeof field?.title === 'string' ? field.title : 'Invalid field'}
      </Button>
      <Button disabled={!!editing} onClick={() => onChange(fields.filter((_, index) => index !== i))}>Remove</Button>
    </div>)}
    {editing ? <Editor field={editing} measures={measures} cancel={cancel}
      apply={({ index, ...next }) => {
        const updated = fields.slice();
        updated[index] = next;
        onChange(updated);
        cancel();
      }} /> : <Button disabled={!measures.length || fields.length >= 10}
        onClick={() => setEditing({ index: fields.length, id: newId(), title: '', formula: '', format: 'number' })}>
        Add calculated field
      </Button>}
  </details>;
}
