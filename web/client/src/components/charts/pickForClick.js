import { markOfPoint } from '../interaction/marks.js';
import { pickOf } from '../interaction/filters.js';

/** ECharts indices refer to the rows and series in drawing order. Ignore the legend, axes and unindexed strokes. */
export function pickForClick(points, { componentType, dataIndex, seriesIndex }) {
  if (componentType !== 'series' || !Number.isInteger(dataIndex) || !Number.isInteger(seriesIndex)) return null;
  const mark = markOfPoint(points, dataIndex, seriesIndex);
  const pick = pickOf(mark);
  return pick.reason ? null : pick;
}
