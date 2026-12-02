# How the research was done

The [Cloud vs Core cross-reference](/cloud-vs-core/) was produced on 2026-12-02. This page records the method so
it can be repeated when Cube changes, and so readers know how far to trust each claim.

## Inputs

| Input | How it was obtained |
|---|---|
| Cube's documentation: 337 pages as markdown (338 with one page the index omits) | `scripts/fetch-cube-docs.sh`, which reads the site's machine-readable index at `docs.cube.dev/llms.txt` |
| Four OpenAPI specs: core data, chat, platform (226 operations), SCIM | Same script |
| Ground truth for Core | The code of Cube Core v1.8.35 inside the running `cubebi-cube` container, under `/cube/node_modules/@cubejs-backend/` |

The documentation snapshot is kept in `docs/cloud-vs-core/source/`. It is git-ignored and never published,
because it is Cube's content ([ADR 0015](/decisions/0015-research-method-and-cube-docs)).

## Why the code was the authority

Cube's docs cover Core and Cloud in one site and mark availability inconsistently. A few pages name a plan; most
say nothing; some badges are wrong in both directions. So every feature was classified by evidence:

- **CORE:** a Core config option, environment variable, endpoint or code path exists in the image.
- **CORE+CLOUD:** the engine capability is in Core and Cloud adds a UI or automation around it.
- **CLOUD-ONLY:** a plan badge, Cloud-only instructions or a Cloud API, **and** no trace in Core's code.
- **UNCLEAR:** stated with what was checked. No feature ended up here.

## Process

1. **Scope.** The index was used to size every section, then the docs were split into eight slices of roughly
   equal reading load.
2. **One brief for everyone.** Eight research agents ran in parallel, one per slice, all given the same
   [agent brief](agent-brief): the goal, the inputs, the classification rules, a required output structure, and
   a rule to use read-only commands against the container.
3. **One findings file per slice**, with a section per feature: what it does (specific enough to rebuild),
   availability with evidence, Core building blocks, what to build, effort, and gotchas.
4. **Independent re-checks.** Before anything was summarised, the lead session re-ran the checks that plans
   depend on directly against the Core code. Each was confirmed:
   - the `/cubejs-system/v1/pre-aggregations/*` endpoints;
   - the event collector and its environment variables;
   - the rewrite of `groups` and `userAttributes` to `securityContext.cubeCloud`, and `contextToGroups`;
   - dimension `links` and the generated `___link_` columns;
   - `/v1/meta?extended`;
   - the absence of any MCP or LLM code;
   - the Redshift role variable name;
   - the `cubesql` and `convert-query` endpoints.
5. **Synthesis.** The overview page deduplicates features that appear in more than one slice, lists where docs
   and code disagree, and proposes a build order. That build order is now superseded by the [roadmap](/roadmap/).

## Slices

| Slice | Covers | Findings |
|---|---|---|
| 01 | Charts and dashboards | [01](/cloud-vs-core/findings/01-charts-dashboards) |
| 02 | Workbooks, chat, alerts, deliveries, content | [02](/cloud-vs-core/findings/02-explore-analyze) |
| 03 | Data modeling | [03](/cloud-vs-core/findings/03-data-modeling) |
| 04 | Pre-aggregations, Cube Store, recipes | [04](/cloud-vs-core/findings/04-preaggs-recipes) |
| 05 | Data sources and deployment | [05](/cloud-vs-core/findings/05-connect-deploy) |
| 06 | Admin: AI, monitoring, users | [06](/cloud-vs-core/findings/06-admin-ai-ops) |
| 07 | Embedding and Cloud APIs | [07](/cloud-vs-core/findings/07-embedding-cloud-apis) |
| 08 | Core APIs and integrations | [08](/cloud-vs-core/findings/08-core-apis-integrations) |

## Limits

- The findings describe Cube's docs on 2026-12-02 and Core v1.8.35. Cube changes quickly. A re-download a few
  hours later already differed in 123 pages, though only in screenshot file names.
- Effort estimates in the findings are the agents' rough judgements. The [roadmap](/roadmap/) carries the
  estimates the project plans by.
- Features were verified by reading code and configuration, not by building each one. Two were later proven
  by use in Phase 0: `cubesql` and `convert-query`. `contextToGroups` is configured but has no policy to match
  until Phase 1.
- Agents were told to read every page in full. That was checked by page counts per slice, not by an audit of
  each section.

## Repeating it

```sh
./scripts/fetch-cube-docs.sh        # refresh the snapshot
diff -rq <old-source>/pages docs/cloud-vs-core/source/pages | less    # see what changed
```

Then re-run only the slices whose pages changed, using the same brief, and re-check the items in step 4 against
the new Cube image before upgrading ([upgrade steps](/reference/versions#upgrading-an-image)).
