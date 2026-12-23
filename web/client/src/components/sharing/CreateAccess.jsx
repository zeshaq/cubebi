import { createOptions } from './sharing.js';

// The choice at creation (plan 1.6 package 5, step 5): "Only me" or "Everyone can view", or the forced and
// inside-a-folder forms. Controlled: the caller owns `value` and sends it through createBody.
export default function CreateAccess({ me, inFolder = false, value, onChange, disabled, label = 'Who can access this?' }) {
  const { forced, options, reason } = createOptions(me, { inFolder });
  if (inFolder) return <p className="muted small">{reason}</p>;
  if (forced) {
    return (
      <fieldset className="create-access" disabled={disabled}>
        <legend>{label}</legend>
        <p className="small">{forced.label}</p>
        <p className="muted small">{reason}</p>
      </fieldset>
    );
  }
  return (
    <fieldset className="create-access" disabled={disabled}>
      <legend>{label}</legend>
      {options.map((option) => (
        <label key={option.id} className="create-access-option">
          <input
            type="radio"
            name="create-access"
            value={option.id}
            checked={value === option.id}
            onChange={() => onChange(option.id)}
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
