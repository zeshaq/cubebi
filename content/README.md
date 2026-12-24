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

## Apply with browser approval

To install a file from the command line, use

```sh
node platform/dist/contentTool.js apply --copy content/sales-overview.json http://127.0.0.1:18450
```

The base address must be `https`, or `http` on a loopback address such as
`http://127.0.0.1:18450`. This is an interactive flow and cannot run unattended in CI. The CLI
does not read or write a credential file.

1. The CLI generates a random verifier for the exact file bytes, computes a challenge from it
   and the file bytes, and prints an approval address.
2. Open the printed address in a signed-in browser. Enter the 12 characters after Compare in the terminal to confirm the link. Only approve commands that you started.
3. Approve in the browser. Paste the one-use code into the CLI for that
   approval to send the file to the server.
4. The server rechecks the role, session and SQL permission, then creates only a new private
   dashboard draft and new private report copies. It never overwrites existing content.

The approval code expires after 60 seconds and can be used only once, so start again if it
expires. Review the new draft before publishing. Sharing the dashboard and sharing the reports
are separate steps.

Review queries, literals, dashboard text, filter values and parameter defaults before committing any export.
Keep confidential content outside this repository. Files contain no result rows or sharing grants.
