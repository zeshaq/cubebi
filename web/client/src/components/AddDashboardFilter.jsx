import { useMemo, useState } from 'react';
import { isSqlReport } from './reportQuery.js';
import Button from '../ui/Button.jsx';
import Field from '../ui/Field.jsx';

const strings = {
  formLabel: 'Add dashboard filter',
  dimension: 'Dimension',
  noDimensions: 'No dimensions available',
  label: 'Label',
  defaultValue: 'Default value',
  save: 'Save',
  cancel: 'Cancel',
};

/** The dimensions of visible JSON reports, in tile order, each once. SQL reports and missing queries hold none. */
function collectDimensions(items) {
  const seen = new Set();
  const dimensions = [];
  for (const item of items || []) {
    const report = item?.report;
    if (!report || isSqlReport(report)) continue;
    const list = report.query?.dimensions;
    if (!Array.isArray(list)) continue;
    for (const dimension of list) {
      if (typeof dimension === 'string' && dimension && !seen.has(dimension)) {
        seen.add(dimension);
        dimensions.push(dimension);
      }
    }
  }
  return dimensions;
}

export default function AddDashboardFilter({ items, onAdd, onCancel }) {
  const dimensions = useMemo(() => collectDimensions(items), [items]);
  const [member, setMember] = useState('');
  const [label, setLabel] = useState('');
  const [defaultValue, setDefaultValue] = useState('');
  const selected = dimensions.includes(member) ? member : dimensions[0] || '';

  const submit = (event) => {
    event.preventDefault();
    if (!selected || !onAdd) return;
    const trimmedLabel = label.trim();
    const value = defaultValue.trim();
    onAdd({
      member: selected,
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
      operator: 'equals',
      values: value ? [value] : [],
    });
  };

  return (
    <form className="card add-dashboard-filter" aria-label={strings.formLabel} onSubmit={submit}>
      <Field label={strings.dimension}>
        <select value={selected} disabled={dimensions.length === 0} onChange={(e) => setMember(e.target.value)}>
          {dimensions.length === 0
            ? <option value="">{strings.noDimensions}</option>
            : dimensions.map((dimension) => <option key={dimension} value={dimension}>{dimension}</option>)}
        </select>
      </Field>
      <Field label={strings.label}>
        <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label={strings.defaultValue}>
        <input type="text" value={defaultValue} onChange={(e) => setDefaultValue(e.target.value)} />
      </Field>
      <div className="row">
        <Button type="submit" variant="primary" disabled={!selected}>{strings.save}</Button>
        <Button type="button" onClick={() => onCancel?.()}>{strings.cancel}</Button>
      </div>
    </form>
  );
}
