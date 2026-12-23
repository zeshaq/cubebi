import { useEffect, useMemo, useRef, useState } from 'react';
import Button from '../../ui/Button.jsx';
import Field from '../../ui/Field.jsx';
import { operatorsFor } from './filterChoices.js';
import { validCondition } from './viewState.js';

const strings = {
  formLabel: 'Edit dashboard filter',
  dimension: 'Dimension',
  operator: 'Operator',
  noOperators: 'No operators available',
  label: 'Label',
  defaultValue: 'Default value',
  defaultValueFrom: 'Default value from',
  defaultValueTo: 'Default value to',
  chooseValue: 'Choose a value',
  fromMyCountry: 'From my country',
  save: 'Save',
};

const UNARY = new Set(['set', 'notSet']);
const DATE_PAIR = new Set(['inDateRange', 'notInDateRange']);
const DATE_ONE = new Set(['beforeDate', 'afterDate', 'beforeOrOnDate', 'afterOrOnDate']);

function typeFor(widget, cubes) {
  const member = widget?.member;
  if (typeof member !== 'string' || !member) return '';
  const dot = member.indexOf('.');
  if (dot <= 0) return '';
  const cube = (cubes || []).find((candidate) => candidate?.name === member.slice(0, dot) && candidate.public !== false);
  const field = (cube?.dimensions || []).find((candidate) => candidate?.name === member
    && candidate.public !== false && candidate.isVisible !== false);
  return typeof field?.type === 'string' && field.type ? field.type : '';
}

function snapshot(widget, operators) {
  const operator = operators.includes(widget?.operator) ? widget.operator
    : operators.includes('equals') ? 'equals' : operators[0] || '';
  return {
    operator,
    label: typeof widget?.label === 'string' ? widget.label : '',
    defaults: (Array.isArray(widget?.values) ? widget.values : []).map((value) => String(value ?? '')),
    fromCountry: widget?.defaultFrom === 'country' && operator === 'equals',
  };
}

export default function FilterEditor({ widget, cubes, onChange }) {
  const type = typeFor(widget, cubes);
  const operators = useMemo(() => {
    if (!type) return [];
    const list = operatorsFor(type);
    return Array.isArray(list) ? list.filter((operator) => typeof operator === 'string' && operator) : [];
  }, [type]);
  const initial = useMemo(() => snapshot(widget, operators), [widget, operators]);
  const [operator, setOperator] = useState(initial.operator);
  const [label, setLabel] = useState(initial.label);
  const [defaults, setDefaults] = useState(initial.defaults);
  const [defaultsDirty, setDefaultsDirty] = useState(false);
  const [fromCountry, setFromCountry] = useState(initial.fromCountry);

  const signature = JSON.stringify([widget?.id, widget?.member, widget?.operator, widget?.label, widget?.values, widget?.defaultFrom, type]);
  const previous = useRef(signature);
  useEffect(() => {
    if (previous.current === signature) return;
    previous.current = signature;
    const next = snapshot(widget, operators);
    setOperator(next.operator);
    setLabel(next.label);
    setDefaults(next.defaults);
    setDefaultsDirty(false);
    setFromCountry(next.fromCountry);
  }, [signature, widget, operators]);

  if (!widget) return null;

  const isUnary = UNARY.has(operator);
  const isDatePair = DATE_PAIR.has(operator);
  const multi = ['equals', 'notEquals'].includes(operator) && ['string', 'number'].includes(type);
  const defaultCount = isUnary ? 0 : isDatePair ? 2 : multi ? Math.max(1, defaults.length) : 1;
  const inputs = Array.from({ length: defaultCount }, (_, index) => String(defaults[index] ?? '').trim());
  const entered = multi ? inputs.filter(Boolean) : inputs;
  const hasDefault = entered.some(Boolean);
  const canUseCountry = type === 'string' && operator === 'equals';
  const useCountry = canUseCountry && fromCountry;
  const preserveDefaults = !defaultsDirty && operator === widget.operator && !useCountry;
  const defaultsInvalid = useCountry ? false : preserveDefaults
    ? Array.isArray(widget.values) && widget.values.length > 0
      && !validCondition(type, operator, widget.values.map((value) => String(value ?? '')))
    : hasDefault && !validCondition(type, operator, entered);
  const canSave = Boolean(type && operator && !defaultsInvalid && typeof onChange === 'function');

  const setDefaultValue = (index, value) => {
    setDefaults((current) => {
      const next = [...current];
      next[index] = value;
      return next;
    });
    setDefaultsDirty(true);
  };

  const submit = (event) => {
    event.preventDefault();
    if (!canSave) return;
    const patch = {};
    const nextLabel = label.trim() || undefined;
    if (nextLabel !== widget.label) patch.label = nextLabel;
    if (operator !== widget.operator) patch.operator = operator;
    const nextValues = useCountry ? [] : preserveDefaults
      ? (Array.isArray(widget.values) ? widget.values : [])
      : hasDefault ? entered : [];
    if (JSON.stringify(nextValues) !== JSON.stringify(Array.isArray(widget.values) ? widget.values : [])) {
      patch.values = nextValues;
    }
    const nextDefaultFrom = useCountry ? 'country' : undefined;
    if (nextDefaultFrom !== widget.defaultFrom) patch.defaultFrom = nextDefaultFrom;
    if (Object.keys(patch).length > 0) onChange(patch);
  };

  const defaultInput = (index) => {
    const value = defaults[index] ?? '';
    const onInputChange = (event) => setDefaultValue(index, event.target.value);
    if (isDatePair || DATE_ONE.has(operator)) {
      return <input type="date" value={value} disabled={useCountry} onChange={onInputChange} />;
    }
    if (type === 'number') {
      return <input type="number" step="any" value={value} disabled={useCountry} onChange={onInputChange} />;
    }
    if (type === 'boolean') {
      return (
        <select value={value} disabled={useCountry} onChange={onInputChange}>
          <option value="">{strings.chooseValue}</option>
          <option value="true">true</option>
          <option value="false">false</option>
        </select>
      );
    }
    return <input type="text" value={value} disabled={useCountry} onChange={onInputChange} />;
  };

  return (
    <form className="card filter-editor" aria-label={strings.formLabel} onSubmit={submit}>
      <Field label={strings.dimension}>
        <input type="text" value={widget.member || ''} disabled readOnly />
      </Field>
      <Field label={strings.operator}>
        <select value={operator} disabled={operators.length === 0}
          onChange={(event) => {
            setOperator(event.target.value);
            setDefaults([]);
            setDefaultsDirty(true);
            setFromCountry(false);
          }}>
          {operators.length === 0
            ? <option value="">{strings.noOperators}</option>
            : operators.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </Field>
      <Field label={strings.label}>
        <input type="text" value={label} onChange={(event) => setLabel(event.target.value)} />
      </Field>
      {multi && !useCountry && <>
        {inputs.map((_, index) => (
          <Field key={index} label={index ? 'Default value ' + (index + 1) : strings.defaultValue}>
            {defaultInput(index)}
          </Field>
        ))}
        <Button disabled={!inputs.every(Boolean) || inputs.length >= 100} onClick={() => setDefaults([...defaults, ''])}>
          Add default value
        </Button>
        {inputs.length > 1 && <small>Clear an entry to remove it on save.</small>}
      </>}
      {operator && !multi && defaultCount === 1 && (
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
          <input type="checkbox" checked={fromCountry} onChange={(event) => setFromCountry(event.target.checked)} />
          {' '}{strings.fromMyCountry}
        </label>
      )}
      <div className="row">
        <Button type="submit" variant="primary" disabled={!canSave}>{strings.save}</Button>
      </div>
    </form>
  );
}
