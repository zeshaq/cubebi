import { useEffect, useMemo, useState } from 'react';
import { loadMeta } from '../api.js';
import { isSqlReport } from './reportQuery.js';
import { operatorsFor } from './dashboard/filterChoices.js';
import { validCondition } from './dashboard/viewState.js';
import Button from '../ui/Button.jsx';
import Field from '../ui/Field.jsx';

const strings = {
  formLabel: 'Add dashboard filter',
  dimension: 'Dimension',
  noDimensions: 'No dimensions available',
  operator: 'Operator',
  noOperators: 'No operators available',
  label: 'Label',
  defaultValue: 'Default value',
  defaultValueFrom: 'Default value from',
  defaultValueTo: 'Default value to',
  chooseValue: 'Choose a value',
  fromMyCountry: 'From my country',
  save: 'Save',
  cancel: 'Cancel',
};

const UNARY = new Set(['set', 'notSet']);
const DATE_PAIR = new Set(['inDateRange', 'notInDateRange']);
const DATE_ONE = new Set(['beforeDate', 'afterDate', 'beforeOrOnDate', 'afterOrOnDate']);

function viewOf(name) {
  const dot = typeof name === 'string' ? name.indexOf('.') : -1;
  return dot > 0 ? name.slice(0, dot) : null;
}

function usedViews(items) {
  const seen = new Set();
  const views = [];
  const add = (name) => {
    const view = viewOf(name);
    if (view && !seen.has(view)) {
      seen.add(view);
      views.push(view);
    }
  };
  for (const item of items || []) {
    const report = item?.report;
    if (!report || isSqlReport(report) || !report.query) continue;
    for (const name of [...(Array.isArray(report.query.measures) ? report.query.measures : []),
      ...(Array.isArray(report.query.dimensions) ? report.query.dimensions : [])]) add(name);
    for (const timeDimension of Array.isArray(report.query.timeDimensions) ? report.query.timeDimensions : []) {
      add(timeDimension?.dimension);
    }
    for (const filter of Array.isArray(report.query.filters) ? report.query.filters : []) add(filter?.member);
  }
  return views;
}

function visibleDimensions(meta, views) {
  const seen = new Set();
  const dimensions = [];
  for (const view of views) {
    const cube = (meta || []).find((candidate) => candidate?.name === view && candidate.public !== false);
    if (!cube) continue;
    for (const field of cube.dimensions || []) {
      if (typeof field?.name !== 'string' || !field.name || typeof field.type !== 'string' || !field.type) continue;
      if (field.public === false || field.isVisible === false || seen.has(field.name)) continue;
      seen.add(field.name);
      dimensions.push({ name: field.name, type: field.type });
    }
  }
  return dimensions;
}

export default function AddDashboardFilter({ items, onAdd, onCancel }) {
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState('');
  const [member, setMember] = useState('');
  const [operatorChoice, setOperatorChoice] = useState('');
  const [label, setLabel] = useState('');
  const [defaults, setDefaults] = useState({ key: '', values: [] });
  const [fromCountry, setFromCountry] = useState(false);

  useEffect(() => {
    let live = true;
    loadMeta().then((data) => {
      if (live) setMeta(Array.isArray(data) ? data : []);
    }, (error) => {
      if (live) setMetaError(error?.message || String(error));
    });
    return () => { live = false; };
  }, []);

  const views = useMemo(() => {
    const direct = usedViews(items);
    // SQL reports do not expose a view name. Let Cube validate a selected
    // visible field when the report runs, without parsing SQL here.
    return items.some(item => isSqlReport(item.report))
      ? [...new Set([...direct, ...(meta || []).map(c => c.name)])] : direct;
  }, [items, meta]);
  const dimensions = useMemo(() => visibleDimensions(meta, views), [meta, views]);
  const selected = dimensions.some((dimension) => dimension.name === member) ? member : dimensions[0]?.name || '';
  const type = dimensions.find((dimension) => dimension.name === selected)?.type || '';
  const operators = useMemo(() => {
    if (!type) return [];
    const list = operatorsFor(type);
    return Array.isArray(list) ? list.filter((operator) => typeof operator === 'string' && operator) : [];
  }, [type]);
  const operator = operators.includes(operatorChoice) ? operatorChoice
    : operators.includes('equals') ? 'equals' : operators[0] || '';

  const defaultsKey = selected + '\0' + operator;
  const defaultValues = defaults.key === defaultsKey ? defaults.values : [];
  const setDefaultValue = (index, value) => {
    setDefaults((previous) => {
      const current = previous.key === defaultsKey ? previous.values : [];
      const next = [...current];
      next[index] = value;
      return { key: defaultsKey, values: next };
    });
  };

  const isUnary = UNARY.has(operator);
  const isDatePair = DATE_PAIR.has(operator);
  const defaultCount = isUnary ? 0 : isDatePair ? 2 : 1;
  const entered = Array.from({ length: defaultCount }, (_, index) => String(defaultValues[index] ?? '').trim());
  const hasDefault = entered.some(Boolean);
  const canUseCountry = type === 'string' && operator === 'equals';
  const useCountry = canUseCountry && fromCountry;
  const values = useCountry || !hasDefault ? [] : entered;
  const defaultsInvalid = !useCountry && hasDefault && !validCondition(type, operator, values);
  const canSave = Boolean(selected && type && operator && !defaultsInvalid);

  const chooseMember = (value) => {
    setMember(value);
    setOperatorChoice('');
    setDefaults({ key: '', values: [] });
    setFromCountry(false);
  };
  const chooseOperator = (value) => {
    setOperatorChoice(value);
    setDefaults({ key: '', values: [] });
    setFromCountry(false);
  };

  const submit = (event) => {
    event.preventDefault();
    if (!canSave || !onAdd) return;
    const trimmedLabel = label.trim();
    if (useCountry) {
      onAdd({
        member: selected,
        ...(trimmedLabel ? { label: trimmedLabel } : {}),
        operator: 'equals',
        values: [],
        defaultFrom: 'country',
      });
      return;
    }
    onAdd({
      member: selected,
      ...(trimmedLabel ? { label: trimmedLabel } : {}),
      operator,
      values,
    });
  };

  const defaultInput = (index) => {
    const value = defaultValues[index] ?? '';
    const onChange = (event) => setDefaultValue(index, event.target.value);
    if (isDatePair || DATE_ONE.has(operator)) {
      return <input type="date" value={value} onChange={onChange} />;
    }
    if (type === 'number') {
      return <input type="number" step="any" value={value} disabled={useCountry} onChange={onChange} />;
    }
    if (type === 'boolean') {
      return (
        <select value={value} disabled={useCountry} onChange={onChange}>
          <option value="">{strings.chooseValue}</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      );
    }
    return <input type="text" value={value} disabled={useCountry} onChange={onChange} />;
  };

  return (
    <form className="card add-dashboard-filter" aria-label={strings.formLabel} onSubmit={submit}>
      <Field label={strings.dimension}>
        <select value={selected} disabled={dimensions.length === 0} onChange={(e) => chooseMember(e.target.value)}>
          {dimensions.length === 0
            ? <option value="">{strings.noDimensions}</option>
            : dimensions.map((dimension) => <option key={dimension.name} value={dimension.name}>{dimension.name}</option>)}
        </select>
      </Field>
      {metaError && <p className="error small" role="alert">{metaError}</p>}
      {selected && (
        <Field label={strings.operator}>
          <select value={operator} disabled={operators.length === 0} onChange={(e) => chooseOperator(e.target.value)}>
            {operators.length === 0
              ? <option value="">{strings.noOperators}</option>
              : operators.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </Field>
      )}
      <Field label={strings.label}>
        <input type="text" value={label} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      {operator && defaultCount === 1 && (
        <Field label={strings.defaultValue}>{defaultInput(0)}</Field>
      )}
      {operator && isDatePair && (
        <>
          <Field label={strings.defaultValueFrom}>{defaultInput(0)}</Field>
          <Field label={strings.defaultValueTo}>{defaultInput(1)}</Field>
        </>
      )}
      {canUseCountry && (
        <label>
          <input type="checkbox" checked={fromCountry} onChange={(e) => setFromCountry(e.target.checked)} />
          {' '}{strings.fromMyCountry}
        </label>
      )}
      <div className="row">
        <Button type="submit" variant="primary" disabled={!canSave}>{strings.save}</Button>
        <Button type="button" onClick={() => onCancel?.()}>{strings.cancel}</Button>
      </div>
    </form>
  );
}
