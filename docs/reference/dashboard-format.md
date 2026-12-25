---
prev: false
next: false
---

# Dashboard format

A dashboard is one JSON document. This page describes format version 1. Its rules stand in the JSON Schema
`platform/schemas/dashboard-v1.schema.json` and, for what a schema cannot say, in `platform/src/dashboardFormat.ts`. If this page and the
code differ, the code is right. The reasons are in [ADR 0050](/decisions/0050-dashboard-document).

Migration 0010 converts existing dashboards in place. Half-width tiles occupy six columns and wide tiles occupy twelve.
Report links and grants stay in their original tables. The [API](/reference/http-api#dashboards) returns a layout with tile IDs
and checks access to each report separately.

## Drafts and publication

Choose **Edit** to open a dashboard's shared draft. Changes save as you work. **Done** returns to the viewer and
keeps your draft for later. Until the first publication only editors can open the new dashboard. Use **Publish**
and confirm to make the draft visible to readers with access. If another editor saves first, CubeBI refuses
your stale change and reloads the draft. Check what changed before retrying.

Use **History** to restore an earlier publication into the draft, then check it and publish when ready.
**Discard changes** returns the draft to the current publication. Both operations replace the shared draft.
A version records the dashboard layout, title, description, date range and references to reports. Report definitions,
query results, sharing, link names and folders stay current. Restoring a dashboard cannot recover a deleted report
or grant someone access to it. Migration 0013 starts existing dashboards at version 1.

## Portable files

Open a published dashboard and choose **Export dashboard**, then **Download JSON**. The file contains
the published layout and current definitions of all reports it references. Unsaved viewer settings,
draft changes, results, permissions, folder placement, version history and personal presets stay behind.
Titles, links, queries, parameter defaults and text can contain sensitive information. Review the file
before sharing. You need access to every report and permission to read any SQL.

To copy a dashboard, open **Dashboards**, choose **Import dashboard**, select a trusted file, review
the title and report count, then choose **Create private copies**. An Explorer or higher can import
JSON reports. SQL reports require Developer or higher. Every import creates an unpublished dashboard
and new private reports owned by you. Repeating the action creates another set. Check that the target
model supports the reports before publishing and granting access to the dashboard and its reports.

The outer JSON object uses `format` of `cubebi-dashboard`, `formatVersion` of 1, a `dashboard` with
`uid` and `document`, and a `reports` array. Include each referenced report once. Each report has
`uid`, `name`, `description`, `queryKind`, `query` and `viz`. UUIDs link definitions inside the file.
Import assigns fresh identities. See `content/README.md` in the repository for the demo file and
offline validation and formatting commands. To push a file from the repository, use the
[interactive apply command](http-api#portable-dashboard-files).

## Dashboard time zone

In **Edit**, select **Time zone** to give the dashboard one clock for grouping and relative ranges.
The default **As saved per report** preserves each report's query. An explicit choice such as **UTC** applies
to both JSON and Semantic SQL tiles. It does not rewrite the report or change the browser's freshness timestamps.
Drafts, publications and exported layouts carry this setting. Importing a layout with a null zone clears the override.

The operator can set `CUBEBI_TIME_ZONES=UTC,Asia/Dhaka` in the installation environment and recreate the platform,
Cube API and refresh worker. Each zone can require additional summary tables. Removing a zone leaves existing
dashboards editable. Change them to a supported zone before removing it to avoid queries without a matching summary.
See [configuration](/reference/configuration).

## Editing and viewing

Choose **Edit** to move or resize a widget. Drag its handle or focus the handle and use the arrow keys. Enter saves the move
and Escape cancels it. At narrow widths the dashboard reads as one column and the settings panel offers numeric grid fields.
Changes save immediately. Use **Add layout** for a stack, grid or two tabs, then **Move to** in a widget's settings to place it
in a group. Move the contents out before removing a group. Text accepts headings, bullets, emphasis, inline code and HTTP(S)
links. HTML displays as text.

**Add filter** lists dimensions from the models used by visible JSON reports. Choose an operator for the field type,
a label and an optional default. For string equality, **From my country** resolves separately for each reader.
A missing country leaves that control unset. In view mode, search text values in pages of 25, select values or type
a comma-separated list. For date ranges, choose a relative period (using the dashboard zone, otherwise the report zone or UTC) or inclusive start and end dates.
Choose **Apply** to update the dashboard. **Clear** removes a condition, including its default. **Reset** restores
that control's default. **Reset filters** restores all controls.
Enable **Cross-filter charts** to let viewers
[select a mark](/reference/charts/#dashboard-filters) and filter other matching charts. Use a chart's settings to opt out.
Selections last until reset or navigation. Filter labels, defaults and notes are visible to everyone who can view the dashboard.

**Export layout** downloads a v1 file with report UUIDs, widget text and filter defaults. It omits query definitions, results
and permissions. Keep that file private if the dashboard contains sensitive text. **Import layout** replaces the layout after
confirmation. Both actions require editing rights and visibility of every report. The destination must already have the same
reports, including repeated tiles. Import keeps the destination title, description, date range and permissions.

### Choose which tiles a filter reaches

In **Edit**, open a filter's settings. Change its label, operator and default values, then choose **Save**.
**Duplicate to canvas** makes an independent copy of a filter or text widget at dashboard level.
Use **Apply to** to include or exclude individual tiles. These checkboxes save immediately.

For JSON reports, CubeBI checks the fields visible to the reader. A filter uses its own dimension first,
then a compatible dimension chosen under **Filter aliases**, then a unique field with the same model origin.
A tile with an active condition it cannot use shows a notice. Expand it to see the reason. Report filters
remain in force. Clearing a control leaves the reader's data access rules unchanged.

An SQL chart widget can map parameter names to filter widget IDs with `"parameters": {"ch": "channel-filter"}`.
A mapped control uses equality and supplies one value of the same type as the parameter. A missing, invalid or excluded control blocks the query.
See [Explore with Semantic SQL](/guide/getting-started#explore-with-semantic-sql).

For Semantic SQL, users with SQL permission can apply controls through Cube's `/v1/sql-filters` endpoint.
Choose the original field used by the SQL report. Automatic mapping and aliases apply to JSON reports only.
Cube may reject a field outside the outermost SELECT, a UNION or a limited subquery. The tile shows an error
and withholds the unfiltered result. Exclude that tile from the control or clear the filter. The dashboard's
general date range still applies only to JSON reports.

### Change time grain or field across tiles

In **Edit**, choose **Add switcher**. Give the control a label, select its choices and set a default.
Use its settings to revise the choices or exclude individual tiles. **As saved** uses each report's own
grouping and fields. Resetting a switcher restores the dashboard author's default.

- **Time grain** changes all already-grouped time dimensions of participating reports. A chart grouped
  by month can show weekly results over the same period. The date range remains unchanged.
- **Field switcher** offers 2 to 20 measures or 2 to 20 non-time dimensions from one view. A report must
  use exactly one of the offered fields. For example, switching Revenue to Units also changes a sort by
  Revenue to a sort by Units. The saved report stays unchanged.

The tile indicates what it now shows. SQL tiles, reports without a suitable grouping and reports with
unavailable or ambiguous fields keep their original query and show a notice for unapplied choices.
Changing a switcher clears chart selections so a mark from the old grouping cannot filter other tiles.
Dashboard links and saved views keep explicit choices as `g.<id>` for grain and `s.<id>` for field.
An empty value selects **As saved** when the dashboard has a different default.

## The document

| Key | Value |
|---|---|
| `formatVersion` | `1` |
| `title` | A text, not empty. No limit of its own |
| `description` | A text, may be empty |
| `settings` | See [Settings](#settings) |
| `widgets` | The list of widgets on the canvas, may be empty |

All five are required. A key this page does not name is refused, at every level. The order of keys means nothing, and neither does the order of
the widgets in a list, except in a stack.

## Settings

| Key | Required | Value |
|---|---|---|
| `dateRange` | yes | `null`, or a text that is not empty, such as `last 12 months`. The text itself is not checked |
| `timeZone` | yes | `null`, or the name of a time zone, such as `Europe/Berlin`. The time zone list of the server's Node decides which names exist. An offset such as `+02:00` is not a name |
| `crossFilter` | yes | `true` or `false` |
| `refresh` | no | `null`, or 60, 300, 900, 1800 or 3600 seconds |

## Places

The canvas, each group of the type `grid` and each tab have a grid of their own: **12 columns** wide, starting at column 0 and row 0. A row is
40 px high and the gap between cells is 16 px. Both belong to the format version and are not fields.

A widget there has a `position` with exactly four whole numbers:

| Key | Value |
|---|---|
| `x` | The first column, from 0. `x + w` is at most 12 |
| `y` | The first row, from 0. `y + h` is at most 10,000 |
| `w` | Columns, at least 2; a chart at least 3 |
| `h` | Rows, 1 to 100; a chart at least 3. For `grid` and `tabs` see below |

- **Widgets of one grid do not overlap.** They may touch.
- **A `grid` or `tabs` widget is exactly one row higher than its content.** That row is its title or its tab bar. The content ends at the lowest
  edge of its widgets, for `tabs` those of the tallest tab, and counts as 2 rows when there are none. So an empty group is 3 rows high.
  The limit of 100 rows does not hold for these two.
- **A `stack` has the size it was given,** 1 to 100 rows. Its widgets share the space in their order, and have no `position`.

## Widgets

Every widget has an `id` and a `type`, and a `position` unless it lies in a stack. An `id` has 1 to 64 letters, digits, `_` or `-`, and
is unique in the whole document; the ids of tabs count too.

| `type` | Own keys (optional ones in italics) | May lie in |
|---|---|---|
| `chart` | `report`, *`title`*, *`crossFilter`*, *`parameters`* | canvas, tab, grid, stack |
| `text` | `markdown` | canvas, tab, grid, stack |
| `filter` | `member`, `operator`, `values`, *`also`*, *`defaultFrom`*, *`label`*, *`exclude`* | canvas, tab, grid, stack |
| `time-grain` | `grains`, `default`, *`label`*, *`exclude`* | canvas, tab, grid, stack |
| `field-switcher` | `members`, `default`, *`label`*, *`exclude`* | canvas, tab, grid, stack |
| `stack` | `direction`, `widgets` | canvas, tab |
| `grid` | `widgets`, *`title`* | canvas, tab |
| `tabs` | `tabs` | canvas |

- **`report`** is the `uid` of a saved report: a UUID, in lower case only.
- **`crossFilter`** on a chart can only be `false`: the chart takes no part in cross-filtering.
- **`member`**, and each entry of `also` and `members`, is a view and a field of it, such as `sales.country`.
- **`also`** has at most 8 members, each of another view than `member` and than the others.
- **`operator`** is one of the filter operators Cube publishes: `equals`, `notEquals`, `contains`, `notContains`, `startsWith`, `notStartsWith`, `endsWith`,
  `notEndsWith`, `gt`, `gte`, `lt`, `lte`, `set`, `notSet`, `inDateRange`, `notInDateRange`, `beforeDate`, `beforeOrOnDate`, `afterDate`,
  `afterOrOnDate`, `measureFilter`. `values` is a list of texts.
- **`defaultFrom`** can only be `"country"`, and only with `equals` and empty `values`.
- **`grains`** has 1 to 8 different entries out of `second`, `minute`, `hour`, `day`, `week`, `month`, `quarter` and `year`.
- **`members`** has 2 to 20 different members of one view. When saving, CubeBI checks that these are all visible measures or all visible non-time dimensions.
- **`default`** is `null`, which means "as saved per report", or one of the `grains` or `members`.
- **`exclude`** lists the ids of widgets the control does not reach. Each must be in the document. A tab is not a widget.
- **`direction`** is `row` or `column`.
- **`tabs`** has at least one tab, each with an `id`, a `title` that is not empty, and `widgets`.

## Supported settings

| Setting | State |
|---|---|
| Setting `refresh` | All intervals in the schema |
| Setting `timeZone` | `null`, or a zone from the install's list, spelled as there |

## Limits of the whole document

- At most **500 widgets**, those in groups and tabs included.
- At most **262,144 bytes** (256 KB): the length in UTF-8 of the text `JSON.stringify` gives for the document. Spaces and line breaks in a
  file do not count.
- No text holds a NUL character or half of a surrogate pair, because the database cannot store them.

## Refusals

The first thing that is wrong is named, as a path and a rule:

```text
document is not valid: /widgets/3/position/w must be >= 2
```

A message never repeats a value from the document. For an unknown key it gives the path of the object that holds it, not the key.

## Versions

A new optional key keeps the number. A removal or a change of meaning raises it, and brings a function that turns the older version into the newer one
when a document is read. A document with a higher number than the server knows is refused with a message that says so.

## Example

It uses every type.

```json
{
  "formatVersion": 1,
  "title": "Sales overview",
  "description": "Revenue by month and country.",
  "settings": { "dateRange": "last 12 months", "timeZone": "Europe/Berlin", "crossFilter": true, "refresh": 300 },
  "widgets": [
    { "id": "filter-country", "type": "filter", "position": { "x": 0, "y": 0, "w": 4, "h": 2 },
      "member": "sales.country", "also": ["orders_overview.country"], "operator": "equals", "values": [],
      "defaultFrom": "country", "label": "Country", "exclude": ["tile-2"] },
    { "id": "grain", "type": "time-grain", "position": { "x": 4, "y": 0, "w": 4, "h": 2 },
      "grains": ["week", "month", "quarter"], "default": "month", "label": "Group by" },
    { "id": "measure", "type": "field-switcher", "position": { "x": 8, "y": 0, "w": 4, "h": 2 },
      "members": ["sales.revenue", "sales.units"], "default": null, "label": "Show" },
    { "id": "tile-1", "type": "chart", "position": { "x": 0, "y": 2, "w": 12, "h": 7 },
      "report": "7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a10", "title": "Revenue by month" },
    { "id": "numbers", "type": "stack", "position": { "x": 0, "y": 9, "w": 12, "h": 4 }, "direction": "row",
      "widgets": [
        { "id": "tile-2", "type": "chart", "report": "0b9a2f36-8f0c-4d7e-a1a4-52c1f7be9d21", "crossFilter": false },
        { "id": "note-1", "type": "text", "markdown": "All amounts **before tax**." }
      ] },
    { "id": "more", "type": "tabs", "position": { "x": 0, "y": 13, "w": 12, "h": 9 },
      "tabs": [
        { "id": "tab-countries", "title": "Countries", "widgets": [
          { "id": "details", "type": "grid", "position": { "x": 0, "y": 0, "w": 12, "h": 8 }, "title": "Details",
            "widgets": [
              { "id": "tile-3", "type": "chart", "position": { "x": 0, "y": 0, "w": 8, "h": 7 },
                "report": "c2f4d8a0-1e57-4b63-9f1d-6a0e8b7c5d32" },
              { "id": "note-2", "type": "text", "position": { "x": 8, "y": 0, "w": 4, "h": 3 },
                "markdown": "## How to read this\n\nOne bar per country." }
            ] }
        ] },
        { "id": "tab-later", "title": "Later", "widgets": [] }
      ] }
  ]
}
```

## Sharing a filtered view

In view mode, change the dashboard date range, choose filter values or click a chart mark. Copy the resulting
address to share those choices. Back and Forward revisit earlier choices. Reset restores the saved values.
Use Edit to change the saved date range.

The part after the hash can include `range`, `f.<control-id>` for filter changes and `x.<tile-id>` for chart
selections. Each tab group opens on its first tab unless the address specifies another tab,
for example `t.breakdown=category`. Copied links, saved views, print and dashboard downloads
use the selected tabs. **Reset filters** preserves them. If a tab is missing or belongs to another
group, CubeBI drops that choice and opens the first tab in the group.

[Dashboard links](/guide/drill#open-a-linked-dashboard) can also supply a dimension value as `m.<member>`. These values are visible to anyone who receives the link and may appear in browser history.
Only share links with people who can see the selected values. Opening a link still requires access to the
dashboard and its data. A disabled chart filter or a missing control can make an older selection inapplicable.
For sign-in, CubeBI keeps the choices in the same tab for up to ten minutes.

### Saved views

Open **Saved views** to apply a named view or copy a link. People with content write permission can name
private views. Dashboard editors can share a view with everyone who can open the dashboard.
Explicit selections are visible to those readers. Profile defaults resolve for each reader. Use **Rename** or
**Delete** to manage an existing view. Saving a view leaves the underlying report and layout unchanged.

### Highlight matches

Enable **Highlight matches** and select a category in another tile. A second query loads the totals before
the selection, keeping the other dashboard filters. A solid section shows the selected share of a bar or
donut slice. Switch to the table to compare selected rows with all rows. Highlighting needs complete,
nonnegative sum or count results. Percentage stacks, comparisons, unsupported charts and incomplete results
keep the filtered view. A slow or failed total query leaves the selected results available.

## Refresh and present

In **Edit**, choose **Auto-refresh** to reload the dashboard every 1, 5, 15, 30 or 60 minutes.
Choose **Off** to disable it. The setting is saved with the layout for all readers.
Refresh pauses while editing, sharing, or viewing another browser tab. Returning to an overdue
tab triggers one refresh. Each refresh checks access again before reloading tiles and preserves
the current dashboard filters. A tile that is still loading or has been stopped is skipped.
The data source and Cube cache determine how recent the results are.

In view mode, choose **Present** to hide the navigation and open the dashboard full screen.
If the browser blocks full screen, the dashboard fills the tab. Session and view-as notices stay
visible. Choose **Exit presentation** or press Escape to return to the normal view.
