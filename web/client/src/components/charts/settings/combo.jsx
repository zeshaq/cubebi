import { useId } from 'react';
import Button from '../../../ui/Button.jsx';
import { comboLines } from '../types/combo.js';

const strings = { column: 'Column', line: 'Line', swap: 'Swap column and line' };

export default function ComboSettings({ shape, options, onChange }) {
  const id = useId();
  const { measures } = shape;
  if (measures.length < 2 || measures.length > 8) return null;
  const lines = comboLines(measures, options);
  const setLines = (next) => onChange({ ...options, combo: { lines: next } });
  return (
    <div className="combo-settings">
      {measures.map((measure, i) => {
        const line = lines.includes(measure);
        const title = shape.measureMeta(measure).shortTitle || measure;
        return (
          <fieldset key={measure}>
            <legend>{title}</legend>
            <label><input type="radio" name={`${id}-${i}`} checked={!line}
              disabled={line && lines.length === 1} onChange={() => setLines(lines.filter((m) => m !== measure))} />
              {strings.column}</label>
            <label><input type="radio" name={`${id}-${i}`} checked={line}
              disabled={!line && lines.length === measures.length - 1} onChange={() => setLines([...lines, measure])} />
              {strings.line}</label>
          </fieldset>
        );
      })}
      {measures.length === 2 && (
        <Button onClick={() => setLines(measures.filter((m) => !lines.includes(m)))}>{strings.swap}</Button>
      )}
    </div>
  );
}
