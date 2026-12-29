# Dashboards

A dashboard arranges saved reports on one canvas, with filters and switchers that
change what matching tiles show. Edits go to a shared draft. Readers see the
published version. The file format is described in
[Dashboard format](/reference/dashboard-format).

## Create a dashboard

1. Open **Dashboards**, type a name in **New dashboard name**, choose
   **Only me** or **Everyone can view**, and choose **Create**. The button
   stays disabled while CubeBI creates the dashboard. If creation fails,
   check the error before you try again.
2. The new dashboard opens as an unpublished draft. Only editors can open it
   until you publish it. You need the `content.write` permission. Viewers
   cannot create dashboards.

## Edit

Choose **Edit**. Changes save as you work. Choose **Done** to return to the
viewer while keeping the draft. The draft bar shows the state — for example
*Not yet published* or *Unpublished changes · version 1 is live*.

- **Dashboard name** and **Description** save when you leave the field.
- **Date range** sets the saved range for JSON reports. Choose
  **As saved per report** to keep each report's own range. SQL reports keep
  their own range.
- **Time zone** sets the clock for grouping dates and resolving relative periods. Choose **As saved per report** to remove this override.
- Choose **Add saved report…**, pick a report, then **Add report**. Use
  **New report** to build one in Explore first. A tile's **Settings** offers
  **Half**/**Full** width, **Move earlier**/**Move later** and **Remove**
  (the saved report is kept). Drag a widget's handle, or focus it and use the
  arrow keys, then Enter to save the move.
- **Add text**, **Add layout…** (Grid group, Stack, Tabs), **Add filter** and
  **Add switcher…** (Time grain or Field switcher) add controls. A widget's
  **Settings** panel changes its size and place, moves it into a group or tab,
  and — for filters and switchers — edits choices, defaults and which tiles
  the control reaches (**Apply to**).
- Tick **Cross-filter charts** to let a selection in one chart filter others.
  **Auto-refresh** reloads every 1, 5, 15, 30 or 60 minutes. Leave it
  **Off** to disable it. The first automatic read and a catch-up after
  a hidden tab returns can start up to five seconds later to spread the
  load. An in-progress refresh must finish before the next interval starts.
  When many people share a connection, a traffic limit can delay loading.
  When a standalone HTTPS server reports high demand, the browser uses
  3.4-second intervals for up to two more quick dashboard visits.
  Loading and reading the previous page count toward the wait. During the
  final second, a dashboard can start loading its tiles in stages. Each
  visit still checks access and requests current data.
  The standalone browser client retries dashboard
  reads, model field requests and tile queries up to twice when the server
  asks it to wait 1–3 seconds. After two seconds without a new limit,
  the first affected read can use a shorter delay if no other read on the page
  is waiting for a traffic retry. It adds up to 1.5 seconds of random delay.
  If the browser already waited at least 1.5 seconds before navigating,
  a first short retry in the following second adds at most 250 ms of random
  delay. The full server wait still applies.
  Other reads in the burst can add up to five seconds on their first retry.
  Second retries add up to three seconds. If Cube is restarting,
  the browser can spend up to 90 seconds waiting to retry the model
  request. Each tile query has its own 90 seconds of retry delays for
  both restarts and summary table builds. A traffic limit
  during startup does not restart either wait sequence.
  If the limit persists, wait before trying again. Saves are
  never retried by this mechanism.
- **Link name** gives the dashboard a short name for
  [drill-through links](/guide/drill#open-a-linked-dashboard). Changing it
  breaks links that use the old name.
- With full access in Edit mode, **Delete dashboard** removes the dashboard. The reports remain available.

## Publish and restore

In Edit mode, choose **Publish**, then **Confirm publish** to make the draft
visible to everyone with access. Resolve or dismiss failed changes first.

If you follow a link while a change is saving, CubeBI waits for the result.
If another editor saved first, the editor stays open. For a name or description
conflict, compare the latest saved value in the field with your text beside
the error. Choose **Try again** to apply your text to the newer draft or
**Discard edit** to keep the saved value. Then follow the link again.

If someone removes a note while you are editing it, copy the text from **Unsaved Markdown**
or choose **Save as new note** to add a new widget. Use **Discard edit** only when you no
longer need the text.

- **Discard changes** → **Confirm discard** returns the draft to the current
  publication. It appears only once a version exists.
- **History** lists published versions. **Restore** loads one into the
  draft — confirm with **Restore version N** — then check it and publish.
  Restoring never changes the published version, and cannot recover a
  deleted report or grant access to one.

## Share

With full access, choose **Share** to grant people, groups or **Everyone** access at view, edit
or full level. A person's role still limits what they can do. Sharing a
dashboard leaves report permissions unchanged. Each reader needs access to
the underlying reports and sees only the rows their data policies allow.
People with view access can open the dashboard after the first publication.
If your access changes while you edit, choose **Open dashboard again** to
check what you can still open.

## View

Viewers use the **Date range** control for this view only. A changed range
shows **Changed for this view**, and **Reset to saved** restores the saved
one. **Present** fills the screen. Choose **Exit presentation** or press
Escape to return. Use **Show table** or **Show chart** to change a tile’s
display. Clicking a tile title opens the report.

Select a tab in each group before choosing **Print view**. The A4 landscape
preview and [PNG and PDF downloads](/guide/downloads) use those selections.
During a temporary chat preview, choose **Reset chat view** to restore the
previous view and its output controls.

### Filters, switchers and cross-filtering

Filter controls change the dashboard for this view. **Apply** updates the
tiles. **Clear** removes a condition, **Reset** restores that control's
default, and **Reset filters** restores all controls. Active choices appear
as removable chips above the canvas. When a query changes, the affected
tiles show a loading state until the matching results arrive. You can then
select points and open the updated table.

A **Time grain** switcher regroups already-grouped time dimensions (for
example month to week) without changing the range. A **Field switcher**
swaps one measure or dimension for another from the same view (for example
`sales.revenue` to `sales.units`). **As saved** uses each report's own
grouping or field. Tiles that cannot use a choice keep their original query
and show a notice. A compatible ranking follows the new measure. If a calculation needs
the original measure, its tile keeps that measure and explains why. Changing a switcher
clears chart selections.

With **Cross-filter charts** on, select a chart point to filter other
reports from the same cube. Right-click a mark (or use **Show table** and
select a cell) for **Filter**, **Exclude** and **Drill** — see
[Drill](/guide/drill). Selections last until you reset them or navigate
away, and appear in the address.

### Links and saved views

The address records view choices after the hash, including `range`,
`f.<control-id>`, `x.<tile-id>`, `g.<id>`, `s.<id>` and `t.<group-id>` for
a selected tab. Copy the address to share that exact view. Back and
Forward revisit earlier choices. Values in the link are visible to anyone
who receives it and may stay in browser history. Share links only with
people who may see the selected values. Opening one still requires access
to the dashboard and its data.

Open **Saved views** to apply a named view or **Copy link** for the current
one. People with `content.write` can save private views. Dashboard editors
can share a view with everyone who can open the dashboard, including its
explicit values. Use **Rename** or **Delete** to manage a view. Tick
**Highlight matches** to compare a selection with the unfiltered totals.

## Export and import a layout

In Edit mode, **Export layout** downloads a format version 1 `.json` file
with report UUIDs, widget text and filter defaults. It omits query
definitions, results and permissions, so keep it private if the dashboard
contains sensitive text. **Import layout** replaces the layout after
confirmation. Both need editing rights and access to every report, and the
destination must already hold the same reports, including repeated tiles.
Import keeps the destination's title, description, date range and sharing.
The file carries `settings.timeZone`. A named zone must be available on the
destination installation. A null value clears the override.

## Build a retail sales dashboard

Using the seeded retail data, build **Regional overview** from saved reports.

1. Create the dashboard, then **Edit**. Add **Monthly headline** as a
   full-width tile and **Revenue by channel** and **Revenue by category**
   as half-width tiles.
2. Choose **Add filter**, pick `sales.country`, and set the default to
   **From my country** to use each reader’s profile country when available.
3. Choose **Add switcher…** → **Time grain**, label it *Group by*, offer
   week, month and quarter, and default to month. Add a second switcher,
   **Field switcher** on the `sales` view, offering `sales.revenue` and
   `sales.units`, labelled *Show*.
4. Tick **Cross-filter charts** and set **Date range** to *Last 12 months*.
   Add **Top products** below, then **Publish** and **Confirm publish**.
5. As a reader, pick a channel in **Revenue by channel** to filter the
   other tiles, switch *Group by* to week, and copy the address to share
   that view. Right-click a category mark and choose **Drill** for detail
   rows, or **Open in** to follow the `category-detail` link.
