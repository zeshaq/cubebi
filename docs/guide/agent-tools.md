# Agent tools

These local TypeScript functions are available for the future chat service. The [AI check](/guide/ai-check) still sends only catalogue metadata and a fixed prompt. It does not offer SQL or chart tools. No tool here saves a report.

The caller supplies the effective role, Cube URL and short-lived signed Cube token separately from the model input. The dispatcher checks the role on every invocation. Cube applies the caller's data policies.

| Tool | Roles | Input | Cube endpoint |
|---|---|---|---|
| `list_views` | Viewer, Explorer, Developer, Admin | `{}` | `GET /cubejs-api/v1/meta` |
| `query` | Developer, Admin | One `sql` string | `POST /cubejs-api/v1/cubesql` |
| `to_chart` | Developer, Admin | One `sql` string | `POST /cubejs-api/v1/convert-query` |

## From a question to a chart

Use `list_views` to find public, visible views and members, descriptions and text from `meta.ai_context`. A member can be visible while its value is masked. Use a Semantic SQL SELECT to query the chosen view. For example, to compare revenue by city, pass this input to `query`.

```json
{ "sql": "SELECT city, MEASURE(revenue) AS revenue FROM sales GROUP BY 1" }
```

The result contains `rows` and `truncated`. Up to 100 rows fit within a 64 KiB result budget. A truncated answer is a sample. Use a smaller limit or aggregate in SQL before drawing conclusions. A response over 1 MiB may be rejected before a batch of rows can be read. Errors provide guidance without relaying raw server details. The caller can abort an in-flight request. Cancellation at Cube is best effort.

Pass the same SQL to `to_chart` for an editable builder query and a suggested chart type. The example gives a bar chart. A single measure over time gives a line chart. The tool supports a conservative subset of single-view queries and checks for missing filters, sorting and limits. It cannot establish equivalence for every expression. Inspect the converted fields before using them.
