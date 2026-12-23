import { bindParams } from './sqlParams.js';
import Field from '../../ui/Field.jsx';

const TYPES = ['string', 'number', 'time', 'boolean'];

export default function SqlParams({ params = [], values = {}, onChange, onParams }) {
  const list = Array.isArray(params) ? params : [];
  const current = (param) => Object.hasOwn(values, param.name) ? values[param.name] : (param.default != null ? String(param.default) : '');
  const setValue = (param, raw) => onChange?.({ ...values, [param.name]: raw });
  const patch = (index, next) => onParams?.(list.map((p, i) => (i === index ? next : p)));
  const hasDefault = (param) => param.default !== undefined && param.default !== null && param.default !== '';

  if (!list.length) return <p className="muted small">No SQL parameters.</p>;

  return (
    <div className="sql-params">
      {list.map((param, index) => {
        const value = current(param);
        const { default: unused, ...plain } = param;
        const binding = bindParams([plain], { [param.name]: value });
        const type = TYPES.includes(param.type) ? param.type : 'string';
        const input = type === 'boolean' ? (
          <select aria-label={param.label || param.name} value={value === 'true' || value === 'false' ? value : ''}
            onChange={(e) => setValue(param, e.target.value)}>
            <option value="">Select</option>
            <option value="true">True</option>
            <option value="false">False</option>
          </select>
        ) : (
          <input aria-label={param.label || param.name}
            type={type === 'number' ? 'number' : 'text'}
            step={type === 'number' ? 'any' : undefined}
            value={value} placeholder={type === 'time' ? 'YYYY-MM-DD or ISO timestamp' : undefined}
            onChange={(e) => setValue(param, e.target.value)} />
        );
        return (
          <div className="sql-param" key={param.name}>
            <Field label={param.label || param.name}>{input}</Field>
            {onParams && (
              <>
                <Field label="Type">
                  <select aria-label={`${param.label || param.name} type`} value={type}
                    onChange={(e) => patch(index, { ...plain, type: e.target.value })}>
                    {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </Field>
                <Field label="Label">
                  <input type="text" aria-label={`${param.label || param.name} label`}
                    value={param.label ?? ''} placeholder={param.name}
                    onChange={(e) => patch(index, { ...param, label: e.target.value })} />
                </Field>
                <span className="muted small">{hasDefault(param) ? `Default: ${param.default}` : 'No default'}</span>
                <button type="button" disabled={!!binding.error || !value}
                  onClick={() => patch(index, { ...plain, default: binding.params[0].value })}>Set as default</button>
                <button type="button" disabled={!hasDefault(param)} onClick={() => patch(index, plain)}>Clear default</button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
