import { useId } from 'react';

const MAX_ALIASES = 8;

function isVisible(field) {
  return field && typeof field.name === 'string' && field.name !== '' && typeof field.type === 'string' && field.type !== ''
    && field.public !== false && field.isVisible !== false;
}

export default function FilterAliases({ widget, cubes, onChange }) {
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const member = typeof widget?.member === 'string' ? widget.member : '';
  const sourcePrefix = member.split('.')[0];

  const sourceType = (Array.isArray(cubes) ? cubes : []).flatMap((cube) => Array.isArray(cube?.dimensions) ? cube.dimensions : [])
    .find((field) => field?.name === member)?.type || '';

  if (!member || !sourceType) return null;

  const stored = Array.isArray(widget?.also) ? widget.also.filter((name) => typeof name === 'string' && name !== '') : [];

  const groups = (Array.isArray(cubes) ? cubes : [])
    .filter((cube) => cube && typeof cube === 'object' && cube.public !== false && typeof cube.name === 'string' && cube.name !== ''
      && cube.name !== sourcePrefix
      && !(Array.isArray(cube.dimensions) && cube.dimensions.some((field) => field?.name === member)))
    .map((cube) => ({
      cube,
      candidates: (Array.isArray(cube.dimensions) ? cube.dimensions : []).filter(isVisible)
        .filter((field) => field.type === sourceType && field.name !== member),
    }))
    .filter((group) => group.candidates.length > 0);

  if (!groups.length && !stored.length) return null;

  const selectedFor = (group) => group.candidates.find((field) => stored.includes(field.name))?.name || '';
  const unavailable = stored.filter(name => !groups.some(group => selectedFor(group) === name));
  const selected = stored;
  const atCap = selected.length >= MAX_ALIASES;

  const change = (group, value) => {
    if (typeof onChange !== 'function') return;
    const previous = selectedFor(group);
    if (value === previous) return;
    if (value && !previous && atCap) return;
    const next = stored.filter(name => name.split('.')[0] !== group.cube.name);
    if (value) next.push(value);
    if (next.length > MAX_ALIASES) return;
    onChange({ also: next.slice(0, MAX_ALIASES) });
  };

  return (
    <fieldset className="canvas-fields">
      <legend>Filter aliases</legend>
      <p className="muted small">Also apply {member} to one dimension of the same type in each other view.</p>
      {groups.map((group, index) => {
        const id = `${baseId}-alias-${index}`;
        const value = selectedFor(group);
        return (
          <label key={group.cube.name} className="field" htmlFor={id}>
            <span>Alias in {group.cube.name}</span>
            <select id={id} value={value} onChange={(event) => change(group, event.target.value)}>
              <option value="">Automatic</option>
              {group.candidates.map((field) => (
                <option key={field.name} value={field.name} disabled={atCap && !value}>
                  {field.name}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      {unavailable.length > 0 && <div>
        <p>{unavailable.length} saved mappings are unavailable for this account.</p>
        <button type="button" onClick={() => onChange({ also: stored.filter(name => !unavailable.includes(name)) })}>
          Remove unavailable mappings
        </button>
      </div>}
      <p className="muted small" aria-live="polite">{selected.length} of {MAX_ALIASES} aliases selected.</p>
    </fieldset>
  );
}
