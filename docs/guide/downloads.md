# Download a dashboard, tile or report

With downloads enabled, choose **PNG** for an image or **PDF** for A4 landscape pages.
The buttons appear in the published dashboard header, on a data tile when you hover or focus it,
and on a saved report. Files use the light print layout and run the queries again.
Dashboard files use the filters in the address and the selected tab in each tab group.
Use **Print view** to check the selection before downloading the whole dashboard.

On a saved SQL report with parameters, **Print view**, **PNG** and **PDF** are unavailable even if you use the
defaults. A separate print page cannot reliably reconstruct the values you applied. The
report keeps them out of the address. Opening a print link directly shows the explanation
without running the query.

During a temporary chat preview, CubeBI hides **Print view**, **PNG** and **PDF**. Choose
**Reset chat view** to return to the previous view. Unsaved edits, temporary report selections
and custom report SQL parameter values are outside this workflow. Return to the saved report
to download it.

The first 100 rows per table appear in an image and the first 500 in a PDF. A note marks shortened tables.
The renderer handles one request at a time. If it is busy or the request times out, wait until
the buttons are available and choose the format again. A timed-out request cannot start a late download.
If a chart fails, the layout is too large, you lose access, or someone edits the object during rendering,
refresh before trying again.

A rendered file can be at most 10 MiB. Once saved, a copy can outlive your access. Store it accordingly.

## Save the rows from one tile

On a published standalone dashboard, hover over a data tile or move keyboard focus into it. Choose **CSV** to save the loaded rows, including rows beyond the table preview. You can also open a scheduled dashboard from the Inbox, check the saved filters and choose **CSV** on a tile. This works without the image renderer.

The file uses the tile’s current selection and query limit. It includes the selected rows when the chart compares them with all rows. It excludes the comparison series. Refresh the dashboard first if you need newer data. While a query is running or has no rows, the action is hidden.

You need `content.download` and current access to both the dashboard and its report. The action is unavailable during **View as**, editing, print and temporary chat previews. CubeBI checks access and revisions with the server and writes the CSV in your browser. If the report changed or access expired, reload before trying again.

To get the loaded rows on a schedule, select [CSV per visible tile](/guide/jobs#receive-a-dashboard-file-by-email). The email contains a file for every chart on the selected tabs. Both paths use the same spreadsheet formatting and guard against text being interpreted as a formula.

## Download a scheduled view

In **Inbox**, find **Dashboard ready** and choose **PDF** or **PNG** beside **Saved view with current data**. These buttons require an enabled renderer and the download permission. Opening the link first lets you check the dashboard before exporting it.

CubeBI uses the controls saved with the schedule. It queries data when you request the file. A relative date range such as the last 90 days moves with the date. Edits in another browser tab have no effect. The Inbox stores a private link. If you opted into a [scheduled attachment](/guide/jobs#receive-a-dashboard-file-by-email), the file in your mailbox reflects an earlier run. Downloading from the Inbox makes a new file.

If a download fails, refresh the Inbox. A later publication, replaced schedule, change of role or lost access can invalidate the notice. A file that you already downloaded stays on your device.

## Enable on one Linux Docker host

Start with an initialized development checkout, its private environment file and the usual backup.
The default stack leaves the service off. From the checkout root, run

```sh
docker compose -f docker-compose.yml -f docker-compose.renderer.yml config -q
docker compose -f docker-compose.yml -f docker-compose.renderer.yml up -d --build --wait
docker inspect --format '{{.HostConfig.NetworkMode}}' cubebi-renderer
```

The last command should say `none`. The build needs the pinned Playwright and Node base images
and npm packages. The renderer runs offline after the build. Allow 1.5 GiB for its container.
Use both Compose files for subsequent starts and upgrades. The overlay sets
`CUBEBI_RENDERER=1` on the platform and provisions two temporary socket volumes. Setting
the flag alone is insufficient. Migration 0014 adds the two audit actions to the base stack.

Sign in as an Explorer or higher, open a published dashboard you can view, and check that the
PDF shows your data. A Viewer should have no download buttons. To disable the service,
recreate the platform with the base Compose file and stop the renderer.

```sh
docker compose -f docker-compose.yml up -d --no-deps --force-recreate platform
docker compose -f docker-compose.yml -f docker-compose.renderer.yml stop renderer
```

## Access and isolation

For PNG and PDF the effective role must hold `content.download`, and the user must have view access.
A tile also requires access to its report. The normal print view enforces content visibility,
Semantic SQL restrictions, row policies, masking and the active view-as context.
The platform rechecks the session and visible content before handing over the file and records
`report.download` or `dashboard.download` in the audit log. It does not keep the file.

A fresh browser loads the bundled client from a fixed synthetic origin. It has no network
interface beyond loopback. The platform and renderer communicate through Unix sockets.
A temporary in-memory ticket lets the renderer request the signed-in identity, one content
object and the Cube reads used by the page. The platform keeps the session cookie, checks
the effective identity on each request and revokes the ticket on completion or disconnect.
The same interactive checks apply to downloads from the Inbox. The platform verifies the notice, successful run, schedule, published version, saved controls and recipient again before returning a file. Unattended rendering would need a separate identity flow.
