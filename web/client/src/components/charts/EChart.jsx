import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import './charts.css';

/** Draws an ECharts option as SVG. The only module that imports ECharts. `name` is what the drawing is for assistive technology. */
export default function EChart({ option, name, height }) {
  const el = useRef(null);
  const inst = useRef(null);
  useEffect(() => {
    inst.current = echarts.init(el.current, null, { renderer: 'svg' });
    const ro = new ResizeObserver(() => inst.current?.resize());
    ro.observe(el.current);
    return () => { ro.disconnect(); inst.current?.dispose(); inst.current = null; };
  }, []);
  useEffect(() => {
    inst.current?.setOption(option, true);
  }, [option]);
  return <div ref={el} className="chart-drawing" role="img" aria-label={name} style={{ height }} />;
}
