# Agent tools

Chat uses the read-only data tools and can request applicable guidance. Report tools are not connected to Chat. The [AI check](/guide/ai-check) still sends only catalogue metadata and a fixed prompt. It does not offer SQL or chart tools. The report tools require a session-bound host and are unavailable in the diagnostic.

The caller supplies the effective role, Cube URL and short-lived signed Cube token separately from the model input. The dispatcher checks the role on every invocation. Cube applies the caller's data policies.

| Tool | Roles | Input | Cube endpoint |
|---|---|---|---|
| `list_views` | Viewer, Explorer, Developer, Admin | `{}` | `GET /cubejs-api/v1/meta` |
| `query` | Developer, Admin | One `sql` string | `POST /cubejs-api/v1/cubesql` |
| `to_chart` | Developer, Admin | One `sql` string | `POST /cubejs-api/v1/convert-query` |

## Report tools

A host can bind these tools to the current platform session. The report API rechecks the caller's permissions.

- `get_report` takes an integer `id`. It returns the accessible report definition. SQL reports require Developer or Admin access.
- `save_report` takes `name`, `folderId`, `queryJson` and `chartType`. Supply the editable query as a JSON string and choose table, line, bar or KPI. A Viewer cannot save. The host must obtain [explicit approval](/guide/agent-safety) before writing.

A null folder ID creates a private report at Home. For a folder, the tool checks access before approval and moves the new report after creation. The report then inherits destination permissions. If the move fails, check the returned report ID. If the save cannot be confirmed, check Reports before trying again.

## From a question to a chart

Use `list_views` to find public, visible views and members, descriptions and text from `meta.ai_context`. A member can be visible while its value is masked. Use a Semantic SQL SELECT to query the chosen view. For example, to compare revenue by city, pass this input to `query`.

```json
{ "sql": "SELECT city, MEASURE(revenue) AS revenue FROM sales GROUP BY 1" }
```

The result contains `rows` and `truncated`. The [AI row cap](/guide/ai-and-your-data#row-limits) defaults to 100 rows. A 64 KiB budget also applies. A truncated answer is a sample. Use a smaller limit or aggregate in SQL before drawing conclusions. A response over 1 MiB may be rejected before a batch of rows can be read. Errors provide guidance without relaying raw server details. The caller can abort an in-flight request. Cancellation at Cube is best effort.

Pass the same SQL to `to_chart` for an editable builder query and a suggested chart type. The example gives a bar chart. A single measure over time gives a line chart. The tool supports a conservative subset of single-view queries and checks for missing filters, sorting and limits. It cannot establish equivalence for every expression. Inspect the converted fields before using them.
