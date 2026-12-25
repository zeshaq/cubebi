// Size the final drawing, including highlighted series. ECharts re-evaluates its
// media queries when the tile is resized, even if the result has not changed.
export function fitDrawing(option, height) {
  if (option.grid && option.xAxis?.type === 'category' && option.yAxis?.type === 'value') {
    // Allow for the legend, axis titles and one row of category labels. The
    // requested split count is approximate: ECharts rounds to a useful step.
    const plot = height - option.grid.top - option.grid.bottom - 24;
    const splitNumber = Math.max(2, Math.floor(plot / 24));
    if (splitNumber < 5) return { ...option, yAxis: { ...option.yAxis, splitNumber } };
  }
  if (option.series?.[0]?.type !== 'pie') return option;

  // The normal ring ends at 38% of the width plus 39% of the height.
  // Reserve room for the legend or move it above the ring in narrow tiles.
  const maxWidth = Math.ceil((height * 0.39 + 164) / 0.62);
  return {
    ...option,
    legend: { ...option.legend, textStyle: { ...option.legend.textStyle, width: 116, overflow: 'truncate' } },
    media: [
      { query: { maxWidth }, option: {
        legend: { orient: 'horizontal', left: 0, right: 0, top: 0 },
        series: option.series.map(() => ({ top: 34, center: ['50%', '50%'] })),
      } },
      // Supply the reverse transition too. ECharts merges media options.
      { option: {
        legend: { orient: 'vertical', left: 'auto', right: 0, top: 'middle' },
        series: option.series.map(s => ({ top: 0, center: s.center })),
      } },
    ],
  };
}
