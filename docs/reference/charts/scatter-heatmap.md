# Scatter and heatmap

## Scatter

Use a scatter plot to compare two measures across a set of records. For example, group by product and select
revenue first and units sold second. A dot near the upper left means many units sold for relatively little revenue.
Read the horizontal and vertical axes independently. Each uses its own measure's format and scale.

Select exactly two measures and at least one dimension or grouped time field. Hover over a dot to identify the row
and see both values. With two or more dimensions, the last dimension supplies the colour groups when it has up to
three values. More groups share a single colour. The chart explains when this happens.

A row needs both numbers to make a point. Missing values skip that row, while a real zero remains a point. The chart
reports omitted rows and shows up to 2,000 complete points. Use the table to check all returned rows or narrow the query
to inspect a smaller group.

## Heatmap

Use a heatmap to see where one measure is concentrated. For example, pick revenue by category and channel. The first
dimension runs across the chart and the second runs down it. A grouped time field can replace the first dimension.

- Colour follows the value. Read the scale for the range shown. When values span both signs, grey marks zero, red is
  below zero and blue is above it. Equal values use a single middle shade.
- A dash marks a missing value. It is distinct from a coloured cell with a value of zero.
- On grids up to 12 by 12 the chart also shows values where labels fit. Hover over a cell to see its details.
- The display is limited to 60 columns and 40 rows. Filter the query to see a smaller region or use the table.
