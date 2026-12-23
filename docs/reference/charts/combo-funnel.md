# Columns and line, and funnel

## Columns and line

Choose this chart when two or more measures share a unit and a category axis. For example, draw total orders as
columns with completed orders as a line, grouped by month. Both use a single scale that includes zero.

Use one dimension or one grouped time field and two to eight measures. A count and a currency need separate reports,
as do amounts in different currencies. To explore how two measures with different units vary together, try
[Scatter](./scatter-heatmap#scatter).

The last measure starts as a line and the others as columns. Keep at least one of each. When there are just two
measures, **Swap column and line** switches their roles together. Stored choices that no longer leave both a line and
a column fall back to the default. A missing value leaves a gap.

## Funnel

Use a funnel to compare the size of successive stages. Choose one of two arrangements.

- **One measure and one dimension.** Each returned row is a stage. Sort the query into stage order first.
- **Two to eight measures with no grouping.** Each measure is a stage. Place them in the intended order and use
  the same unit throughout.

The width of each bar shows its value. The chart keeps your order even when a later stage grows. Each stage shows
its share of the first, and the tooltip also compares it with the preceding stage. When a denominator is zero or
missing, the corresponding percentage is omitted. These are ratios of the values in the report. They do not establish
that the same people or orders progressed from one stage to the next.

Negative values cannot represent stage sizes. Zero is valid. Up to five stages use a sequence of shades, while
longer funnels use a single colour. The chart displays up to 20 stages. Use the table for the rest.
