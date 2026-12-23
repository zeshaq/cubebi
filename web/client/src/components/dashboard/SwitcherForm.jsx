import { useState } from 'react';
import Button from '../../ui/Button.jsx';
import Field from '../../ui/Field.jsx';

const GRAINS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'];
const MAX_MEMBERS = 20;

function isVisibleField(field) {
  return field && typeof field.name === 'string' && field.name !== ''
    && !field.synthetic && field.public !== false && field.isVisible !== false;
}

function visibleCubes(cubes) {
  return (Array.isArray(cubes) ? cubes : []).filter((cube) =>
    cube && typeof cube.name === 'string' && cube.name !== '' && cube.public !== false);
}

function eligibleFields(cube, role) {
  if (!cube) return [];
  const fields = role === 'measure' ? cube.measures : cube.dimensions;
  const seen = new Set();
  return (Array.isArray(fields) ? fields : []).filter((field) => {
    if (!isVisibleField(field) || seen.has(field.name)) return false;
    if (role === 'dimension' && field.type === 'time') return false;
    seen.add(field.name);
    return true;
  });
}

function initialFor(type, widget, cubes) {
  const label = typeof widget?.label === 'string' ? widget.label : '';
  if (type === 'time-grain') {
    const grains = GRAINS.filter((grain) => Array.isArray(widget?.grains) && widget.grains.includes(grain));
    const chosen = grains.length ? grains : ['day', 'week', 'month'];
    return {
      label, grains: chosen, members: [], cube: '', role: '',
      defaultValue: chosen.includes(widget?.default) ? widget.default : '',
    };
  }
  const members = [...new Set((Array.isArray(widget?.members) ? widget.members : [])
    .filter((name) => typeof name === 'string' && name !== ''))];
  const cube = members[0]?.split('.')[0] || '';
  let role = '';
  const found = visibleCubes(cubes).find((candidate) => candidate.name === cube);
  if (found && members[0]) {
    if ((found.measures || []).some((field) => field?.name === members[0])) role = 'measure';
    else if ((found.dimensions || []).some((field) => field?.name === members[0])) role = 'dimension';
  }
  return {
    label, grains: [], members, cube, role,
    defaultValue: members.includes(widget?.default) ? widget.default : '',
  };
}

export default function SwitcherForm({ type, widget, cubes, onSave, onCancel }) {
  const effectiveType = type === 'time-grain' || type === 'field-switcher'
    ? type
    : widget?.type === 'time-grain' || widget?.type === 'field-switcher' ? widget.type : null;
  const initial = initialFor(effectiveType, widget, cubes);
  const [label, setLabel] = useState(initial.label);
  const [grains, setGrains] = useState(initial.grains);
  const [members, setMembers] = useState(initial.members);
  const [cubeId, setCubeId] = useState(initial.cube);
  const [role, setRole] = useState(initial.role);
  const [defaultValue, setDefaultValue] = useState(initial.defaultValue);

  if (!effectiveType) return null;

  const isGrain = effectiveType === 'time-grain';
  const cubeList = visibleCubes(cubes);
  const cube = cubeList.some((candidate) => candidate.name === cubeId) ? cubeId : (cubeList[0]?.name || '');
  const cubeObject = cubeList.find((candidate) => candidate.name === cube);
  const roles = [];
  if (eligibleFields(cubeObject, 'measure').length) roles.push('measure');
  if (eligibleFields(cubeObject, 'dimension').length) roles.push('dimension');
  const effectiveRole = roles.includes(role) ? role : (roles[0] || '');
  const candidates = cube && effectiveRole ? eligibleFields(cubeObject, effectiveRole) : [];
  const unavailable = members.filter(name => !candidates.some(field => field.name === name));
  const defaultChoices = isGrain
    ? grains
    : [...candidates.filter((field) => members.includes(field.name)).map((field) => field.name),
       ...members.filter((name) => !candidates.some((field) => field.name === name))];
  const canSave = typeof onSave === 'function'
    && (isGrain ? grains.length >= 1 && grains.length <= GRAINS.length : !unavailable.length && members.length >= 2 && members.length <= MAX_MEMBERS);

  const toggleGrain = (grain) => {
    const next = grains.includes(grain) ? grains.filter((item) => item !== grain) : [...grains, grain];
    setGrains(GRAINS.filter((item) => next.includes(item)));
    if (defaultValue === grain && !next.includes(grain)) setDefaultValue('');
  };

  const toggleMember = (name) => {
    if (members.includes(name)) {
      setMembers(members.filter((item) => item !== name));
      if (defaultValue === name) setDefaultValue('');
    } else if (members.length < MAX_MEMBERS) {
      setMembers([...members, name]);
    }
  };

  const submit = (event) => {
    event.preventDefault();
    if (!canSave) return;
    if (isGrain) {
      onSave({ type: effectiveType, label: label.trim(), default: defaultValue || null, grains });
    } else {
      onSave({ type: effectiveType, label: label.trim(), default: defaultValue || null, members });
    }
  };

  return (
    <form className="card switcher-form" aria-label={`${widget ? 'Edit' : 'Add'} ${isGrain ? 'time-grain' : 'field'} switcher`} onSubmit={submit}>
      <Field label="Label">
        <input type="text" value={label} onChange={(event) => setLabel(event.target.value)} />
      </Field>
      {isGrain ? (
        <fieldset>
          <legend>Grains</legend>
          {GRAINS.map((grain) => (
            <label key={grain} className="field inline">
              <input type="checkbox" checked={grains.includes(grain)} onChange={() => toggleGrain(grain)} />
              <span>{grain}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <>
          <Field label="Cube">
            <select value={cube} disabled={!cubeList.length}
              onChange={(event) => { setCubeId(event.target.value); setRole(''); setMembers([]); setDefaultValue(''); }}>
              {cubeList.length === 0
                ? <option value="">No cubes available</option>
                : cubeList.map((candidate) => <option key={candidate.name} value={candidate.name}>{candidate.name}</option>)}
            </select>
          </Field>
          <Field label="Role">
            <select value={effectiveRole} disabled={!roles.length}
              onChange={(event) => { setRole(event.target.value); setMembers([]); setDefaultValue(''); }}>
              {roles.length === 0
                ? <option value="">No fields available</option>
                : roles.map((item) => <option key={item} value={item}>{item === 'measure' ? 'Measure' : 'Dimension'}</option>)}
            </select>
          </Field>
          <fieldset>
            <legend>Fields</legend>
            {unavailable.map(name => (
              <label className="field inline" key={name}>
                <input type="checkbox" checked onChange={() => toggleMember(name)} />
                {name} (unavailable, uncheck to remove)
              </label>
            ))}
            {candidates.length === 0
              ? <p className="muted small">No fields available</p>
              : candidates.map((field) => (
                <label key={field.name} className="field inline">
                  <input type="checkbox" checked={members.includes(field.name)}
                    disabled={!members.includes(field.name) && members.length >= MAX_MEMBERS}
                    onChange={() => toggleMember(field.name)} />
                  <span>{field.name}</span>
                </label>
              ))}
          </fieldset>
        </>
      )}
      <Field label="Default">
        <select value={defaultChoices.includes(defaultValue) ? defaultValue : ''} onChange={(event) => setDefaultValue(event.target.value)}>
          <option value="">As saved</option>
          {defaultChoices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
        </select>
      </Field>
      <div className="row">
        <Button type="submit" variant="primary" disabled={!canSave}>Save</Button>
        {onCancel && <Button type="button" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
