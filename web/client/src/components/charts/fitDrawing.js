// The category text is unbounded. Letting containLabel measure the whole
// string can consume the entire plot. Limit only the drawing, leaving the
// original categories and series names for tooltips, the table and picks.
function cartesianLayout(option, height, horizontal) {
  const { grid, xAxis, yAxis } = option;
  const plot = height - grid.top - grid.bottom - 24;
  const ticks = plot < 40 ? 1 : Math.max(2, Math.min(5, Math.floor(plot / 24)));
  const named = xAxis.name || yAxis.name;
  function layout(labelWidth, legendWidth, splits, titleWidth) {
    const category = { axisLabel: { width: labelWidth, overflow: 'truncate' } };
    return {
      xAxis: {
        ...(horizontal ? { splitNumber: splits } : category),
        ...(xAxis.name && { nameGap: 28, nameTruncate: { maxWidth: titleWidth } }),
      },
      yAxis: horizontal ? category : { splitNumber: ticks },
      ...(option.legend && option.legend.show !== false && { legend: { textStyle: { width: legendWidth, overflow: 'truncate' } } }),
    };
  }
  return {
    ...option,
    // ECharts can account for both titles and labels when fitting the grid.
    // Keep the title just outside the labels even if they change on resize.
    ...(named && {
      grid: { ...grid, left: 4, bottom: 4, containLabel: false, outerBoundsMode: 'same' },
      yAxis: { ...yAxis, nameGap: 16, nameTruncate: { maxWidth: Math.max(32, Math.min(120, plot)) } },
    }),
    media: [
      { query: { maxWidth: 300 }, option: layout(58, 104, 2, 82) },
      { query: { minWidth: 301, maxWidth: 460 }, option: layout(88, 150, 3, 130) },
      { option: layout(146, 210, 5, 180) },
    ],
  };
}

// Size the final drawing, including highlighted series. ECharts re-evaluates its
// media queries when the tile is resized, even if the result has not changed.
export function fitDrawing(option, height) {
  if (option.grid && option.xAxis?.type === 'category' && option.yAxis?.type === 'value') {
    return cartesianLayout(option, height, false);
  }
  if (option.grid && option.yAxis?.type === 'category' && option.xAxis?.type === 'value') {
    return cartesianLayout(option, height, true);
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
