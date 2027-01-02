# Choosing a chart in Explore

Open **Style** after a query finishes. When CubeBI suggests a different chart, choose **Use** to try it.
The report stays unchanged until you save. The suggestion uses the loaded rows and the model's units.
It stays hidden when the result is empty or reaches the query limit.

- Try **Number** for up to four totals. Group by time for a trend. With a single unit, Explore suggests a line.
- With one category, short labels fit under columns. Longer labels fit beside horizontal bars. Two measures
  with different units and ten or more observations can use a scatter plot.
- With two categories, a small breakdown can use stacked columns. Heatmaps show larger grids.
  Percentages and negative values skip the stacked suggestion.
- A table works when a chart would hide too much detail.

## Number comparisons

Group by a single date field without other dimensions. In **Style**, pick the previous period, the same
period a year earlier, or no comparison. A year earlier means 52 weeks for weekly data. The date range
must include the comparison period. CubeBI never substitutes the nearest row for a missing period.

**Last period** uses the latest date in the result, even if you sorted by another field. **Last complete
period** skips periods cut short by the filter or still in progress in the query time zone (UTC by default).

For example, **Last 7 days** across New Year can include part of December and part of January.
The tile shows the dates covered. Only complete calendar periods enter the trend and change calculation.
If the earlier period falls outside the filter, widen the date range to include both periods.
If the period is in range but its value is missing, check the result with **Show table**.

A dash with **Restricted by your access** means Cube marked the measure as masked.
**Unavailable in this view** means the result supplied no usable number. Zero remains a number.
A percentage change from zero is undefined, but a rate can still change by a number of points.

The comparison shows percentage points for rates and percentage change for other values.
Choose **Down is better** for measures such as costs. This reverses the colours and leaves the arrows unchanged.

## Exporting results

**Download CSV** includes the loaded table rows, including any beyond the preview. Query limits still apply.
The timestamp shows when Cube refreshed the data, or when the browser received it if no refresh time is available.
Choose **Stop waiting** on a slow result to stop the browser request. Work already running on the server can continue.

CSV files are for spreadsheets. To prevent spreadsheet software from treating text as a formula, the export
can insert apostrophes before formula signs, including in column titles.
