import { useEffect, useRef, useSyncExternalStore } from 'react';
import Skeleton from '../../ui/Skeleton.jsx';
import ErrorState from '../../ui/ErrorState.jsx';
import { chartLibrary } from './library.js';
import { markOfPoint } from '../interaction/marks.js';
import { pickForClick } from './pickForClick.js';
import './charts.css';

/** Draws an ECharts option as SVG. The only module that imports ECharts. `name` is what the drawing is for assistive technology. */
const shared = chartLibrary(() => import('echarts'));
const strings = {
  slow: 'The chart is taking long to load.',
  failed: 'The chart could not be drawn: a part of the app is missing. Save your work first, then load the page again.',
  reload: 'Load again',
};

export default function EChart({ library = shared, ...props }) {
  const { status, echarts } = useSyncExternalStore(library.subscribe, library.snapshot, library.snapshot);
  if (status === 'ready') return <Drawing {...props} echarts={echarts} />;
  if (status === 'failed') {
    return (
      <>
        <div data-chart="failed" />
        <ErrorState message={strings.failed} retryLabel={strings.reload} onRetry={() => window.location.reload()} />
      </>
    );
  }
  return (
    <div className="chart-loading">
      <div role="img" aria-label={props.name} aria-busy="true" style={{ height: props.height }} />
      {status === 'slow' ? <p role="status">{strings.slow}</p> : <Skeleton block />}
    </div>
  );
}

function Drawing({ option, name, height, points, onPick, onMark, echarts }) {
  const el = useRef(null);
  const inst = useRef(null);
  useEffect(() => {
    inst.current = echarts.init(el.current, null, { renderer: 'svg' });
    const ro = new ResizeObserver(() => inst.current?.resize());
    ro.observe(el.current);
    return () => { ro.disconnect(); inst.current?.dispose(); inst.current = null; };
  }, [echarts]);
  const interactive = Boolean(points && (onPick || onMark));
  useEffect(() => {
    // A line without symbols has no reliable dataIndex on its stroke. Expose point targets on interactive charts.
    const drawn = interactive ? {
      ...option,
      series: option.series.map((s) => s.type === 'line' ? { ...s, showSymbol: true, symbolSize: 6 } : s),
    } : option;
    inst.current?.setOption(drawn, true);
  }, [option, interactive]);
  useEffect(() => {
    if (!interactive) return;
    const chart = inst.current;
    const click = (event) => {
      if (!onPick || event.type === 'contextmenu') {
        if (!onMark) return;
        event.event?.event?.preventDefault?.();
        const { componentType, dataIndex, seriesIndex } = event;
        if (componentType !== 'series' || !Number.isInteger(dataIndex) || !Number.isInteger(seriesIndex)) return;
        const mark = markOfPoint(points, dataIndex, seriesIndex);
        if (mark?.measure && !mark.copyOnly && mark.value != null) onMark(mark);
        return;
      }
      const pick = pickForClick(points, event);
      if (pick) onPick(pick);
    };
    chart.on('click', click);
    if (onMark) chart.on('contextmenu', click);
    return () => {
      if (chart.isDisposed()) return;
      chart.off('click', click);
      chart.off('contextmenu', click);
    };
  }, [points, onPick, onMark, interactive]);
  return <div ref={el} className="chart-drawing" role="img" aria-label={name} style={{ height }} />;
}
