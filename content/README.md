# Portable dashboards

`sales-overview.json` is a sample for CubeBI's seeded retail model. It contains a published
dashboard layout and seven report definitions. To try it, open **Dashboards**, choose **Import dashboard**,
select the JSON file and confirm **Create private copies**. Review the new draft before publishing.
Sharing the dashboard and sharing the reports are separate steps.

## Offline checks

Use Node and the dependencies installed in `platform/`. From the repository root, run

```sh
npm --prefix platform run build
node platform/dist/contentTool.js check content/*.json
node platform/dist/contentTool.js format content/sales-overview.json > /tmp/dashboard-formatted.json
```

Both commands accept `-` for standard input. Format prints one file to standard output.
Check accepts several files. Exit status 1 indicates invalid content and 2 indicates a usage or
file access error. The tool checks structure offline. The server checks installation-specific
time zones, field switchers and permissions on import. Cube checks model references when queries run.

Review queries, literals, dashboard text, filter values and parameter defaults before committing any export.
Keep confidential content outside this repository. Files contain no result rows or sharing grants.
