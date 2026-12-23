import { useMemo } from 'react';
import Button from '../../ui/Button.jsx';
import AxisSettings from './AxisSettings.jsx';
import SeriesSettings from './SeriesSettings.jsx';
import { MAX_SERIES } from './base.js';
import { cleanStyle } from './options.js';
import { typeOf } from './registry.js';
import { describe, nameSeries } from './shape.js';
import './charts.css';

const NO_OPTIONS = {};
const keys = ['category', 'value', 'labels', 'series', 'seriesOrder', 'stack', 'referenceLines'];

// Keep other views' settings when a report switches between table, KPI and chart.
export default function ChartStyle({ type, resultSet, query, options = NO_OPTIONS, onChange }) {
  const chart = typeOf(type);
  const series = useMemo(() => {
    if (!chart.uses.includes('series')) return [];
    const shape = describe(resultSet, query);
    if (chart.problem(shape, options)) return [];
    return nameSeries(resultSet.seriesNames(shape.pivotConfig), shape).slice(0, MAX_SERIES);
  }, [chart, resultSet, query, options]);
  if (!chart.uses.includes('series') || !series.length) return null;
  const style = cleanStyle(options);
  const save = next => {
    const rest = { ...options };
    for (const key of keys) delete rest[key];
    onChange({ ...rest, ...cleanStyle(next) });
  };
  const patch = fields => save({ ...style, ...fields });
  const stacks = chart.uses.includes('stack');
  const defaultStack = type === 'stacked' ? 'normal' : 'none';
  const stack = stacks ? style.stack ?? defaultStack : 'none';

  return (
    <div className="chart-style">
      <label>Data labels
        <select value={style.labels ?? 'auto'} onChange={e => patch({ labels: e.target.value === 'auto' ? undefined : e.target.value })}>
          <option value="auto">Automatic</option>
          <option value="all">Show where they fit</option>
          <option value="none">Hide</option>
        </select>
      </label>
      {stacks && <label>Stacking
        <select value={stack} onChange={e => patch({ stack: e.target.value === defaultStack ? undefined : e.target.value })}>
          <option value="none">Off</option>
          <option value="normal">Normal</option>
          <option value="percent">100%</option>
        </select>
      </label>}
      <details>
        <summary>Series names and order</summary>
        <SeriesSettings options={style} series={series} onChange={patch} />
      </details>
      <details>
        <summary>Axes and reference lines</summary>
        <AxisSettings options={style} onChange={patch} bars={['bar', 'hbar', 'stacked', 'combo'].includes(type)} percent={stack === 'percent'} />
      </details>
      {keys.some(key => Object.hasOwn(style, key)) && <Button variant="link" onClick={() => save({})}>Reset chart style</Button>}
    </div>
  );
}
