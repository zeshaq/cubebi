# Brief: cross-reference Cube Cloud docs against Cube Core

> The brief given to each of the eight research agents on 2026-12-02, unchanged except that file paths now
> point into this repository. See [How the research was done](./) for context.

## Goal
The user is building their own versions of Cube Cloud features on top of open-source **Cube Core**.
For your assigned slice of the Cube docs, produce an inventory of every feature: what it does, whether
Core already has it, and what someone would have to build on Core to replicate it.

## Inputs (all local, already downloaded 2026-12-02)
- Docs pages as markdown: `docs/cloud-vs-core/source/pages/`
  (path mirrors docs.cube.dev, e.g. `pages/docs/explore-analyze/dashboards/index.md`).
- OpenAPI specs: `docs/cloud-vs-core/source/specs/{core-data,chat,api,scim}.yaml`; API page index: `docs/cloud-vs-core/source/api.txt`.
- **Ground truth for Core**: the open-source Cube Core v1.8.35 image is running as container `cubebi-cube`.
  Its code is at `/cube/node_modules/@cubejs-backend/*` (packages: api-gateway, server-core, schema-compiler,
  query-orchestrator, cubesql, cubestore-driver, native, the database drivers, `cloud`, ...).
  Use **read-only** commands only, e.g.
  `docker exec cubebi-cube grep -rl "someConfigOption" /cube/node_modules/@cubejs-backend/server-core/dist | head`
  `docker exec cubebi-cube ls /cube/node_modules/@cubejs-backend/api-gateway/dist/src`
  NEVER restart, stop, exec writes into, or reconfigure any container. Don't touch anything outside the scratchpad.
- Core config reference (authoritative list of Core options): `pages/reference/configuration/config.md` and
  `pages/reference/configuration/environment-variables.md`.

## How to classify availability
The docs mark this inconsistently (some pages say "available on Premium/Enterprise plans", many say nothing).
Use these labels, and give the evidence for each:
- **CORE**: fully in open-source Cube Core. Evidence: Core config option/env var/API exists, the Core image
  contains the code, or the docs explicitly say it works in Core.
- **CORE+CLOUD**: the engine capability is in Core, but Cloud adds UI/management/automation on top.
  Say exactly which part is Core and which part is Cloud.
- **CLOUD-ONLY**: a Cube Cloud product feature (UI, hosted service, AI agents, workbooks, dashboards,
  deliveries, SSO, billing, managed infra...). Evidence: plan badge, Cloud-UI-only instructions, Cloud API
  endpoint, or no trace in Core code/config.
- **UNCLEAR**: state what you checked.
Also record any plan tier the docs state (Starter / Premium / Enterprise / all plans).

## Output
Write ONE markdown file to `docs/cloud-vs-core/source/findings/<your-slice-name>.md` (create the `findings` dir if needed)
in this structure:

```
# <Slice name>
Pages read: <count> (list of paths at the bottom)

## <Feature area, e.g. "Dashboards: cross-filtering">
- **Docs:** pages/... (main page(s))
- **What it does:** 3–8 bullets of concrete behaviour a re-implementer needs (UI behaviours, rules, limits,
  data shapes, config). Be specific (e.g. "filters persist in URL query params; apply to all widgets
  sharing the member; agent can set them"). No marketing language.
- **Availability:** CORE | CORE+CLOUD | CLOUD-ONLY | UNCLEAR. Plan tier if stated. Evidence: ...
- **Core building blocks to use:** the Core APIs/config/model features a rebuild would sit on
  (e.g. REST /v1/load, /v1/meta, `queryRewrite`, `contextToAppId`, security context, SQL API, drill_members,
  `meta` on members, pre-aggregations, Orchestration API).
- **To build on Core:** the components needed (UI, backend service, storage, scheduler, LLM, etc.)
  and an effort estimate: S (days) / M (1–2 weeks) / L (3–6 weeks) / XL (months).
- **Gotchas:** anything non-obvious (security, performance, licensing, things Core lacks that the feature
  depends on).
```
One section per distinct feature; group tiny related pages (e.g. individual chart types) into one section
with a sub-list. Cover EVERY page in your slice: read each one fully, don't skim titles. If a page is
pure Core reference (e.g. a data-modeling parameter), you can be brief, but still note it.

End the file with `## Summary table` — one row per feature:
`| Feature | Availability | Plan | Effort to build on Core | Depends on |`

## What to return to the orchestrator
Only a short reply (under 200 words): the findings file path, number of pages read, number of features,
counts per availability label, and the 3–5 most important or surprising findings. The file is the deliverable.
