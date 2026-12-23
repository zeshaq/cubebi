# Drill

Drill looks closer at one figure in the Table view of a saved report or dashboard tile. It does not change the saved report or dashboard.

## Start a drill

1. Select a measure cell and choose **Drill**. Arrow keys move between cells. Right-click a chart mark for the same menu or use **Show table**. A regular chart click can filter other tiles when cross-filtering is enabled.
2. Choose **Detail rows** or a finer period, when offered.

## Value actions

Select a table cell or press Shift+F10 on a focused cell. **Copy value** uses the clipboard when available.
A valid HTTPS address offers **Open link**. Use **Filter** or **Exclude** on a supported category to change a
report temporarily or filter other participating tiles on a dashboard. **Reset filters** clears the selection.
SQL results and totals have no drill target.

## Open a linked dashboard

When a dimension defines a dashboard link, right-click a mark or select its table cell and choose **Open in**
followed by the dashboard name. Use Tab and Enter to follow the link from the keyboard. Only destinations
you can open appear. CubeBI asks Cube for the address of that specific value. A missing or ambiguous
address leaves the action out.

The link carries only the parameters declared in the model. The destination applies each selection to a matching
equality control, or shows a removable chip if there is no unique matching control. The chip filters tiles using
the same Cube view. Back restores the previous view. Like other dashboard selections, values in these links are
visible in browser history and to anyone you send the link to.

Dashboard editors can choose **Link name** in edit mode. Enter a unique name of up to 64 lowercase letters,
digits and single hyphens. Save to make it active. Clearing or changing the name breaks links using the old name.

For example, the demo product category dimension defines this link. On a fresh seed the destination dashboard uses
`category-detail` as its link name. For an existing installation, apply migration 0012 during the upgrade and set this name on **Sales overview** in Edit mode. The value of `sales.category` comes from the selected row.

```yaml
links:
  - name: detail
    label: Category details
    dashboard: category-detail
    params:
      - key: sales.category
        value: "{CUBE}.category"
```

## Detail rows

Detail rows show the rows behind the selected cell, using the drill fields defined for that measure. The drill stays within the selected cell's values and period and the report's date range. On a dashboard, it also uses the filters currently applied to that tile.

Detail rows show at most 500 rows. If more rows match, the drill says there are more.

## Finer period

A finer period shows the same measure for the selected period at a shorter grouping. Only finer groupings are offered: a year can split to quarter, month or day; a quarter to month or day; a month or week to day; a day to hour; and an hour to minute. A finer period does not need drill fields, so it may be available when detail rows are not.

## Filters and access

Filters on dimensions are kept. Filters on a measure, and filter groups containing one, are skipped, and the drill names the filters it skipped.

You see only drill fields your role and access allow. If a measure has no drill fields available to you, detail rows are disabled. In the sample model this includes completed and returned order counts because Cube does not restrict the detail rows to their status.

## Back and close

Use **Back** to go up one step. Use **Close panel** or Escape to dismiss the drill view.

## Semantic SQL

Drill is not offered for reports written in Semantic SQL, whether opened as a report or shown on a dashboard.

## Print the original view

Select **Print view** on a report or dashboard and wait for the data to finish loading. Choose **Print** for A4 landscape output. The preview runs as the signed-in reader and keeps dashboard filters from the address. It shows the saved visualizations and the active dashboard tab. Drill panels, unsaved edits and auto-refresh stay out of the print view.
