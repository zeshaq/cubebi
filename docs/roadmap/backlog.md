# Post-1.0 backlog

These ideas from the [Cloud vs Core research](/cloud-vs-core/) and product reviews remain unscheduled. The [standalone UI roadmap](standalone-ui) tracks planned improvements separately. Move items into the roadmap by pull request.

Sizes are for one engineer: **S** days · **M** 1–2 weeks · **L** 3–6 weeks · **XL** months.

## Likely next (after 1.0)

| Item | Size | Why it waits | Needs |
|---|---|---|---|
| MCP server for CubeBI (list views, query, save report) so Claude and other MCP clients can use the semantic layer | M | The agent's tools come first; the MCP server reuses them | Phase 3 |
| Signed embedding: one-time session exchanged for a short-lived token; embeddable dashboards and chat | M–L | Needs stable dashboards and identity | Phases 1–2 |
| Pin a discussion to an individual data point | L | First validate [discussion on a published tile](standalone-ui#batch-9) and how to handle changes to the point or a reader’s access | 2.17.1 |
| Require review before publishing a dashboard | L | [Batch 6](standalone-ui#batch-6) covers optional endorsement of a published version. A publication approval workflow needs a separate decision. | 2.1.3 |
| Agent memories | M | Needs an embedding model; the Claude API has none, so this means a local embedding model or another provider | Phase 3 |
| SCIM provisioning and custom roles | M each | Keycloak plus four built-in roles cover 1.0 | Phase 1 |
| In-app user administration (replacing links to Keycloak) | M | See decision O3 | Phase 1 |
| Maps, Sankey, box plots, small multiples, decomposition trees, HTML widgets | S–M each | [Batch 8](standalone-ui#batch-8) improves chart choice and styling. Validate demand for additional charts. | Phase 2 |
| Top-N and natural-language date parsing in controls | M | Needs the small-model route from 3.7.3 | Phases 2–3 |
| Python analysis on a report (sandboxed) | L | Needs a sandbox design and review | Phase 3 |
| Workbook authoring agent; AI-proposed model changes | L | The read-only analyst must be trusted first | Phases 3, 5B |
| Per-user OAuth to data sources | M–L | Only matters for sources with their own per-user security | 5.6.3 |
| Slack app (interactive), deliveries to Google Sheets | M each | Need outbound SaaS connections, which is off by default for this product | Phase 4 |
| More languages and right-to-left layout | M | See decision O7 | Phase 2 |
| Trial of a cheaper Claude model as builder, under the same limits, guards and gates, with its fix rounds and cost compared with an Opus build (task 1.1.11 until 2026-12-22) | S | It saves usage, not time; security tier, because it changes who may build | Nothing |

## Possible later

| Item | Size | Why it waits |
|---|---|---|
| Separate tile order for phones | M | Check reading order with the [Batch 10 preview](standalone-ui#batch-10) before adding a second layout to maintain. |
| Multiple agents and spaces; other model providers (BYOM) | M each | One agent on one provider is enough until there is a concrete need |
| Outbound MCP connectors for the agent | M–L | Widens what the agent can reach; needs its own security design |
| Visual (diagram) modeler | L–XL | The YAML round-trip is the hard part; the in-app editor (5.5.1) covers the need |
| Access-policy viewer | M | No Core API exposes policies; requires running the compiler offline |
| Google Sheets and Excel add-ins | L each | Separate products with their own distribution |
| Sync to Snowflake Semantic Views, Databricks Metric Views, dbt push | M each | Useful only for customers on those platforms |
| Apps (agent-built code dashboards) | XL | A sandboxed runtime plus code generation |
| Multiple organisations on one install | L | 1.0 is single-organisation by decision ([ADR 0009](/decisions/0009-compose-single-host-single-org)) |
| Kubernetes/OpenShift packaging (Helm) and high availability | L | 1.0 targets one host with Docker Compose |
| Branch environments per developer with scale-to-zero | L | 5B gives branches without separate infrastructure |

## Not planned

| Item | Reason |
|---|---|
| Cube Store replication | Cloud-only inside Cube Store itself; would mean forking the engine. Use redundant clusters if needed |
| Excel PivotTables over XMLA (DAX/MDX APIs) | Cloud-only protocol servers; very large to rebuild |
| Creator mode (tenants author their own dashboards inside an embed) | Effectively the whole product again, multi-tenant |
| Managed infrastructure features (regions, bring-your-own-cloud, private links, custom domains, billing) | Not applicable to a self-hosted product |
| Customer-managed encryption inside Cube Store files | Needs changes to Cube Store; use encrypted disks or bucket encryption |
