import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import { pickForClick } from './pickForClick.js';
import './charts.css';

/** Draws an ECharts option as SVG. The only module that imports ECharts. `name` is what the drawing is for assistive technology. */
export default function EChart({ option, name, height, points, onPick }) {
  const el = useRef(null);
  const inst = useRef(null);
  useEffect(() => {
    inst.current = echarts.init(el.current, null, { renderer: 'svg' });
    const ro = new ResizeObserver(() => inst.current?.resize());
    ro.observe(el.current);
    return () => { ro.disconnect(); inst.current?.dispose(); inst.current = null; };
  }, []);
  const interactive = Boolean(points && onPick);
  useEffect(() => {
    // A line without symbols has no reliable dataIndex on its stroke. Expose point targets on interactive charts.
    const drawn = interactive ? {
      ...option,
      series: option.series.map((s) => s.type === 'line' ? { ...s, showSymbol: true, symbolSize: 6 } : s),
    } : option;
    inst.current?.setOption(drawn, true);
  }, [option, interactive]);
  useEffect(() => {
    if (!points || !onPick) return;
    const chart = inst.current;
    const click = (event) => {
      const pick = pickForClick(points, event);
      if (pick) onPick(pick);
    };
    chart.on('click', click);
    return () => { if (!chart.isDisposed()) chart.off('click', click); };
  }, [points, onPick]);
  return <div ref={el} className="chart-drawing" role="img" aria-label={name} style={{ height }} />;
}
