# Agent configuration

The files in `agents/` provide guidance. Cube policies and platform permissions still decide which data each person can access.

The optional [AI overlay](/guide/ai-check) mounts this directory read-only at `/app/agents`. With AI enabled, the agent validates the files before listening. The current connection check does not send these files to the provider. Chat selects rules on each turn. Chat lists applicable workflows in the Skill menu. Developers and administrators can receive up to three relevant certified examples that match their conditions and visible model members. For phrases such as “by city” or “by month”, CubeBI checks the example’s grouping fields and time interval against the words in the phrase. It ignores common sorting phrases such as “ordered by revenue”. This helps prevent an example from adding an unwanted breakdown.

## Certify a query

As an administrator, inspect the converted Cube query in Chat and choose **Certify this answer**. Review the question and any filter values before selecting **Check and download**. A successful dry run produces a Markdown candidate. Remove sensitive values and review the example in git under `agents/certified_queries/`. The download leaves the running configuration unchanged. The API test suite dry-runs the bundled queries. Restart the agent after deploying reviewed files.

## Settings

In `agents/config.yml`, list suggested views and up to four questions per view. Both settings are optional. Suggestions are limited to views visible to the current user. If configured, `accessible_views` narrows that list further. Selecting a question fills the composer without making a model call.

```yaml
accessible_views: [sales]
suggestions:
  sales:
    - How does revenue vary by city?
```

## Rules, certified queries and skills

Add one Markdown file per entry, directly under the corresponding folder. Begin each file with YAML between two lines containing `---`. Give each entry a unique `name` using lower-case letters, digits and hyphens.

| Folder | Other frontmatter | Body |
|---|---|---|
| `rules/` | `type` of `always` or `agent_requested`. The latter requires a `description`. | Guidance text |
| `certified_queries/` | `user_request`, optional `description` | One fenced `json` block containing a Cube query with measures or dimensions |
| `skills/` | `title` and `description` | Workflow instructions |

For example, `agents/rules/percentages.md` contains the following.

```md
---
name: percentages
type: agent_requested
description: How to compare rates and margins across groups.
---
Request the percentage measure at the target grain. Do not average group percentages.
```

Each header may include a `conditions` list. An entry can specify `group: finance`, `groups: [finance, sales]`, or `user_attribute: country` together with `values: [Germany]`. All entries must match. A groups list matches any listed group. Country values match exactly. Chat includes matching always rules immediately. For `agent_requested` rules, Chat shows the model the names and descriptions that match the current user. The `read_guidance` tool lists those names as choices. It loads the text only for an exact name match. Keep secrets out of guidance. Conditions select prompt text and grant no data access.

## Slash workflows

A skill named `compare-periods` is available as `/compare-periods` when its conditions match the session. The platform checks the selected name and the agent checks it again before each call. The agent adds the matching file body to its instructions for that question. Keep secrets out of skill files. Changing a skill never grants data access.

## Update the editor index

The [standalone view editor](/guide/semantic-model#check-certified-queries) checks dependencies of the public certified examples that shipped with the platform. Its index is part of the build. Local changes to the agent’s configuration do not update it.

After changing shipped examples in a reviewed source checkout, use Node 22 from the repository root.

```sh
npm --prefix agent ci
npm --prefix agent run index:certified
git diff -- platform/src/shipped-examples.json
npm --prefix agent test
```

Review and commit the index with the example changes. It contains only eligible public example names, qualified member names and a flag for additional manual review. It omits requests, descriptions, filter values and examples with conditions. The offline tests still check eligible restricted examples against the model and flag a stale index.

## Check a change

Run `npm ci && npm test` in `agent/` to validate the repository configuration before deployment. Use regular UTF-8 files up to 16 KiB each, 100 files including settings, and 40 KiB total text for always rules. Avoid symlinks, aliases, custom tags and duplicate YAML keys.

The tests read the two standalone view files in `cube/model/views/` without starting the agent or calling a provider.
They check public names in measures, dimensions and time dimensions of eligible examples, including examples with conditions.
To check a downloaded view before replacing any files, run the [local example check](/guide/semantic-model#check-local-certified-queries). It also accepts a separate agent directory and counts examples for every audience.

An alias replaces the source name. For example, a missing `sales.city` in `revenue-by-city` means the view or the example
needs review. The name check covers explicit, unprefixed includes. Run the API suite on a copy to check compilation,
and [compare results](/guide/semantic-model#review-a-downloaded-view) to check meaning and access.

If the enabled agent cannot start, its log names the faulty files. Correct them on the host and restart the agent. The platform and dashboards can run independently. When AI is disabled the agent skips the folder entirely.
