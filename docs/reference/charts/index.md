# Charts

How CubeBI decides what a chart shows, where its limits are, and how to add a chart type. The reasons are in
[ADR 0053](/decisions/0053-charts).

## The types

See [Number formats](./formats) to configure currencies, percentages and precision.

See [Choosing a chart in Explore](./recommendation) for suggestions, Number comparisons and CSV export.

| Type in `viz.type` | Name in the picker | What it needs | How it is drawn |
|---|---|---|---|
| `table` | Table | nothing | a table of the rows |
| `kpi` | Number | a measure | up to four measures as numbers; with a time granularity the last period and its change against the one before |
| `line` | Line | a measure, and a dimension or a time granularity | a line for each series |
| `area` | Area | the same | lines with a wash below |
| `bar` | Column | the same | upright bars, side by side |
| `stacked` | Stacked | the same | upright bars, on each other |
| `hbar` | Bar | the same | bars that lie on their side |
| `pie` | Donut | the same | a ring of the first series |
| `scatter` | Scatter | two measures, at least one category | a point for each complete row |
| `heatmap` | Heatmap | one measure, two dimensions or grouped time and a dimension | a grid with a colour scale |
| `combo` | Columns and line | two to eight measures of one unit, one category | columns and lines on one scale |
| `funnel` | Funnel | one measure by dimension, or two to eight measures of one unit without grouping | centred bars in stage order |

See [Scatter and heatmap](./scatter-heatmap) and [Columns and line, and funnel](./combo-funnel) for examples and limits.
An unknown type is shown as a table.

## What stands where

- **The category axis** is the time dimension when it has a granularity, otherwise the first dimension.
- **The series** come from the other dimensions and the measures. They take their colours by sorted name, so a series keeps its
  colour whatever the order of the rows.
- When something is missing in the query, the chart is a sentence: "Pick at least one measure to chart." or "Add a dimension or a time
  granularity for this chart type."

## Loading a chart

The first graphical chart loads the shared ECharts runtime and its series modules. Columns and lines share a
module. Donuts, scatter plots and heatmaps load their own modules when needed. Tables and numbers work independently.
If the download takes longer than 30 seconds, the chart continues waiting and shows a message. If it fails,
save any edits before choosing **Load again**. You can still switch to the table.

## Dashboard filters

When the dashboard enables click filtering, select a column, bar, stacked segment, line or area point, or donut slice.
A click uses the raw category and series values, including any grouped period. The combined donut slice, comparison
queries and charts with multiple grouped time fields do not produce filters. Use the [value menu](/guide/drill#value-actions) for table cells.

## Styling a report

In Explore, run a query and choose a chart. Use **Series names and order** to rename or reorder series.
**Axes and reference lines** controls number formats, axis bounds and up to five reference lines.
Use labels and normal or percentage stacking where the chart supports them. Save the report to keep the style.

In **Table settings**, reorder and resize columns, freeze leading columns, and choose 25, 50, 100 or 200 rows
per page. Paging covers the result returned by the query. Pivot up to two dimensions into columns.
On long pages, the table draws only rows near the viewport. Focusing a cell makes the entire page available
for keyboard navigation. Image tables keep every row on the current page because row heights vary.
Print view renders all loaded rows, including rows beyond the first page.

Totals and subtotals use separate Cube queries across matching data, including rows beyond the report limit.
Some queries, including those with measure filters, cannot show reliable totals. SQL tables support paging
without pivot or totals.

### Formatting cells

In **Table settings**, select **Bar** for a numeric column. A common zero line separates negative and
positive values. Bars and colour scales use the range of the entire loaded result, including off-page
rows and other pivot columns for that measure. Totals stay unformatted.

Use conditional formatting to highlight values above a threshold, inside a range or matching a category.
Rules use the underlying value before rounding or display formatting. The first matching comparison
takes precedence over the colour scale. Each tone includes a symbol and a screen reader label.

Only dimensions marked by the model can display images or links. Use **Plain text** to turn this off.
Inline PNG, JPEG, GIF and WebP images must be base64 data URLs of at most 65,536 characters.
CubeBI never fetches remote images. A permitted HTTPS address offers a link that opens in a new tab.
The external host list starts empty and matches exact hosts, including nonstandard ports.
A declared link that resolves to multiple addresses stays plain text. SQL results stay plain text too.

## Limits

- **Eight series,** one for each colour of the palette. With more, the first eight by name are drawn, and a note below says so: "Showing
  the first 8 of 9 series. Filter, or use the table view for all."
- **A donut** shows one series, without a note when there are more. Its accessible name says so. From nine categories on it shows the seven
  largest and "Other".
- **Number** plots up to 12 returned values. Empty or hidden values leave gaps. The comparison is hidden when either
  value is missing or the preceding value is zero. Equal nonzero values read "No change".
- **Grouped dates** can show a zero for a missing period of an additive measure. Empty or hidden values in returned rows stay empty.

## Ranking and comparing results

In Explore, use the **Style** tab to choose a ranking or comparison. Save the report to reuse these settings.

- Missing dates show zero in time charts for supported additive measures when the result is complete. Missing values for averages and distinct counts stay blank. Use the table settings to request a totals row.
- **Top N** ranks groups by one measure across the current range. With **Other** selected, Cube calculates the
  remaining groups together. This keeps a distinct count or average meaningful. A real group named Other keeps its name.
- **Compare** uses the previous period or the same period last year. Choose a single date range. The table shows
  earlier values and change alongside the current values. Change is a percentage of the absolute earlier value.
  It stays blank when the earlier value is zero or either value is unavailable. Percentage measures show
  differences in percentage points. The earlier period uses the current ranking, so each group has the same meaning.
- Check the date label and any row limit warning before interpreting a comparison. A group with no earlier match
  has an empty earlier value. The original query and its access rules apply to every request.

## The name of a drawing

A drawing has the role `img` and a name for screen readers, for example "Line chart: Revenue by Channel per month, 4 series". It holds the
type, the titles of the model and counts. It never holds a value of the data. The values are in the table: "Show table" on a report's page
and on a tile, the tab "Results" in Explore.

## For developers: the parts

All paths are under `web/client/src/components/`.

| File | What it holds |
|---|---|
| `Chart.jsx` | The component the pages use. It shows what `whatToDraw` answers and decides nothing itself |
| `charts/types/<id>.js` | One type |
| `charts/views/<Name>.jsx` | A type that React draws and not ECharts |
| `charts/settings/<id>.jsx` | Type-specific controls for Number and Columns and line |
| `charts/registry.js` | Finds the files of the three folders with Vite's `import.meta.glob` |
| `charts/registryRules.js` | `buildRegistry`, the rules a type has to keep, and `whatToDraw` |
| `charts/shape.js` | `describe` (what stands on the axes), `pivotRows` (the rows), `unitOf` (a measure's unit) |
| `charts/cartesian.js` | The drawing with a category axis and one value axis |
| `charts/base.js` | Fonts, tooltip box, legend, the limit of eight, the drawing's name |
| `charts/html.js` | `esc`, for everything from data that enters a tooltip |
| `charts/EChart.jsx` | Mounts an SVG drawing and handles resizing and clicks |
| `charts/library.js`, `charts/runtime/` | Pick and load the ECharts modules used in an option. Register a new series type here before using it in a drawing |
| `DataTable.jsx` | The table |

### Add a type

1. **Write `charts/types/<id>.js`.** The file's name is the `id`. It imports no package, no React and no `.jsx` file, so that the
   tests can load it.

   ```js
   import { drawingName, needsCategory } from '../base.js';
   import { pivotRows } from '../shape.js';

   const strings = { label: 'Dots', kind: 'Dot chart', none: 'There is no value to draw.' };

   export default {
     id: 'dots',
     label: strings.label,      // the name in the picker
     order: 130,                // its place there; no two types share one
     uses: [],                  // the common controls that work for it: series, category, value, stack, referenceLines, labels
     problem: needsCategory,    // (shape, options): null, or a sentence judged from the query alone
     build({ resultSet, query, shape, options, pal }) {
       const { categories, series } = pivotRows(resultSet, shape);
       if (!series.some((s) => s.data.some((v) => v !== null))) return { problem: strings.none };
       return {
         option: { /* an ECharts option, colours from pal */ },
         notes: [],             // sentences below the drawing
         name: drawingName(strings.kind, shape, { drawn: series.length }),
       };
     },
   };
   ```

2. **Or name a view.** `view: 'Name'` in place of `build` shows `charts/views/Name.jsx`. It gets exactly `resultSet`, `query`, `shape`,
   `options`, `pal` and `height`, and shows its own sentences.
3. **Read stored options with a check.** `options` is what the report holds, or an empty object. It may hold anything. A type reads
   its own keys, falls back to its default and never throws.
4. **Give a sentence for every state** that cannot be drawn, and say in it what to change. `problem` is for the query, `{ problem }` from
   `build` for the data. A `build` that answers neither an option nor a problem is an error.
5. **Pass everything from data through `esc`** in a tooltip: it is an HTML string for ECharts.
6. **Test it** in `tests/web/`: options for normal, empty, missing, negative and single values, and markup in a name. Add a browser check in
   `tests/ui/pages/`. A component that no page shows yet gets a case file for the render check (below).

The registry refuses a file whose `id` is not its name, a repeated `id` or `order`, both or neither of `build` and `view`, a type without a
`label`, an `order`, a `problem` or `uses`, an unknown word in `uses`, and a settings file without a type. Each `build` must be a function and each `view` must name an available component.
The registry also requires `table.js` as the fallback for unknown types. The message names the file. `tests/web/charts-registry.test.mjs` finds the new file by
itself.

For dashboard clicks a chart can return `points: { rows, series }` alongside its `option`. Keep both arrays in the same
order as the drawn marks after sorting or truncation. Leave a combined slice without a row. The click handler checks
the raw mark against the sent query and calls `onPick` only when `pickOf` accepts it.

### Rows

`pivotRows(resultSet, shape)` answers `categories` (each with its raw `values` and its `label`), `series` (all of them, each with `name`,
`meta`, `measure`, `yValues` and `data`) and `sent(category, series)`, both by their places. `data` holds a number or `null` for each category.

| What Cube answered | `data` | `sent` |
|---|---|---|
| a number, also as a text | the number | `true` |
| a row that holds the measure with `null` | `null` | `true` |
| no row, or a row without the measure's key, on a grouped time axis, when the measure's annotation says `adds: true` | 0 | `false` |
| the same in every other case | `null` | `false` |

`adds: true` says that the measure adds up, like a count or a sum: then a month without a row is a month with nothing in it. CubeBI checks
the measure metadata before enabling this for reports. Cumulative measures, measure filters and results at the row limit disable it.

### The unit of a measure

`unitOf(meta)` answers `currency:` and the code (`USD` when the model names none), `percent` (a value from 0 to 100), `fraction` (a value
from 0 to 1 that the model shows with a percent sign, such as `percent_1`) or `number`. Measures with different units do not belong on one
axis.

### The render check

`tests/web/render.check.mjs` renders components without a browser and compares texts, names, roles, and checked and disabled controls with a case
file, `tests/web/render/<name>.jsx`. It needs the packages of `web/`, so it runs in a throwaway container and not in CI. In a copy of the
repository's `web/` and `tests/` folders, inside the pinned Node image:

```sh
(cd web && npm ci) && node tests/web/render.check.mjs          # every case file; or name some: render.check.mjs chart
```

## Calculated fields

In Explore select measures, then open **Style → Calculated fields → Add calculated field**.
Name the field, enter an expression such as `round(sales.revenue / sales.units, 2)` and choose **Apply field**.
Save the report to reuse it. For Percent, give the percentage in points, such as `100 * sales.gross_profit / sales.revenue`.

A formula can use numbers, selected measure names, parentheses, `+ - * /`, `abs(x)`, `round(x, digits)` and
`coalesce(x, fallback)`. Missing or masked inputs leave the result blank, even in a fallback. Division by zero
also returns blank unless you supply a fallback. Each report can have ten formulas of up to 500 characters and
20 nesting levels. The browser evaluates the formula on each group's own measures, including Other, earlier
periods and requested totals. It cannot filter or rank in Cube and sorting uses the loaded rows only.
Use expressions in the statement itself for Semantic SQL reports. KPI tiles use their saved measure.
