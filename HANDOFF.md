# CubeBI handoff · 24 December 2026

**Paused after [PR #122](https://github.com/zeshaq/cubebi/pull/122), product commit `be924ed`.** All 15 PR checks and both merge runs passed. No next batch started. Read [AGENTS.md](AGENTS.md) first, then check current main and the [roadmap](docs/roadmap/index.md). This is a dated snapshot.

## Start here next time

1. Check the commands below. Look for intervening work, active leases and CI failures. Preserve other people's changes.
2. Recommended next task **3.6.2**, the evaluation runner. Start with [the existing dataset and exact grader](tests/evals/README.md), [plan 3.2](docs/plans/3.2-agent-tools.md) and [Phase 3](docs/roadmap/phase-3-ai-agent.md). Split cost preview, runner, judge and failure tests into separate briefs with explicit file ownership. Keep fixtures deterministic. Exercise refusal, missing key, budget and malformed judge responses. Show estimated spend before a live run.
3. Keep actual provider calls off until credentials and spend are agreed. The Codex builder and Claude reviewer logins are separate from CubeBI's application provider. No application Anthropic key was available during #122. Never substitute a local model for a measured Claude result.
4. Independent work can proceed on 3.1.2 (agent-only outbound access and verification) or 1.8.9 (document known limitations). Coordinate edits to shared scripts and docs. Recheck prerequisites and scope before scheduling.

```sh
git fetch origin main
git status -sb
git log -5 --first-parent --oneline
git worktree list
git branch --no-merged main
gh pr list --state open
gh run list --branch main --limit 5
scripts/builder-pool.py status
curl -fsS http://127.0.0.1:18732/api/status | jq '.pipeline | {ended,open,ready,built,failed,queued,testFailed}'
```

## Progress at the pause

The phase Markdown tables in [docs/roadmap](docs/roadmap/) track milestones and dependencies. GitHub tracks code review and CI. **190 of 268 tasks complete (70.9%), 78 open, 30 with listed dependencies satisfied.** Counts give each task equal weight. Ready tasks may overlap or require external services.

| Phase | Done | Open |
| --- | ---: | ---: |
| 0 Foundations | 39 | 0 |
| 1 Identity and content | 50 | 4 |
| 2 Dashboards | 45 | 0 |
| 3 AI agent | 29 | 9 |
| 4 Scheduling and alerts | 12 | 15 |
| 5 Operations, modeling and lakes | 5 | 34 |
| 6 Hardening and packaging | 10 | 16 |
| Total | 190 | 78 |

Phase 1 still has 1.1.12, 1.8.3, 1.8.9 and 1.8.11. Keep deployment inventories private and preserve Claude settings. For Phase 3, follow 3.6.2 with 3.6.3 (measured baseline and pass bar), then 3.6.4 (manual CI regression check) and 3.7.3 (cheaper-model comparison). Also open are 3.1.2, 3.3.4 and closeout tasks 3.10.1–3.10.3. See [build history](docs/history/build-log.md), [decisions](docs/decisions/) and [plans](docs/plans/) for earlier work.

## Product state and latest batch

The local standalone stack uses Postgres sample data, Cube, Cube Store, Keycloak, the platform and web app. The optional AI overlay is separate. The local app responded at [port 18450](http://127.0.0.1:18450/) but was not redeployed for #122. HTTP success alone does not verify the running version or login. Keep live deployment separate from source changes. See [README](README.md) and [architecture](docs/design/platform.md).

DataMesh integration remains open. [Phase 5, track 5.10](docs/roadmap/phase-5-ops-modeling-lakes.md) calls for per-person governed measures through DataMesh's measures service. Do not assume a live SQL gateway connection. Phase 4 owner identity and delivery work also depends on DataMesh decisions. Production release requires the 5.10.6 review and DataMesh acceptance before the live switch.

[PR #121](https://github.com/zeshaq/cubebi/pull/121) added dashboard context and chat actions. #122 completed five tasks.

| ID | What shipped in source |
| --- | --- |
| 3.5.3 | Authorized developers and admins receive up to three relevant certified examples filtered by conditions and visible members. Admins dry-run and download a Markdown candidate for review under `agents/certified_queries/`. Chat cannot publish it. |
| 3.6.1 | Verified 52 reference questions across 67 distinct Cube loads on a seeded copy with six personas and zero faults. Model accuracy remains unmeasured. |
| 3.8.2 | AI disclosure and `CUBEBI_AI_ROW_CAP` from 1 to 100 rows per result, default 100. |
| 3.9.2 | Explicit Apply to this view approval previews a filter, time grain or cross-filter. Reload or leave to clear. No saved view or URL write. |
| 3.9.3 | Opt-in dashboard sharing supports editable summary, tile explanation and period comparison prompts. Saved calculations and filters can differ from the analysis. |

**3.3.4 stays open.** Static tools and system instructions request ephemeral caching. The scoped catalogue, examples, guidance and questions stay outside that prefix. Synthetic streaming and PostgreSQL tests covered cache counters, pricing and admin totals. Verify a real provider cache read in usage records before marking complete. No live model evaluation or paid application request was made.

See [chat](docs/guide/chat-history.md), [configuration](docs/guide/agent-config.md), [data disclosure](docs/guide/ai-and-your-data.md), [limits](docs/guide/ai-usage.md) and [HTTP API](docs/reference/http-api.md).

## Verification and recovery

- Passed agent tests (101), combined web, Cube and tools tests (997), platform build, types, format, tests and lint, worker/Postgres tests, browser demo in light desktop and dark narrow modes, docs build, restore and verify self-tests, secret checks and pinned web tests. The integrated streaming check used a simulated response.
- Both certified examples compiled. The reference run preserved the content hash, passed audit checks and cleaned up its test users. The temporary slot 0 rehearsal copy was removed. Recreate a seeded disposable copy before repeating [the truth command](tests/evals/README.md). Never target the live app. The offline subset is `node --test tests/web/evals.test.mjs`.
- The previous batch ended with 24 builder drafts reviewed, zero builder or test failures, 32 advisory reviews across several ranges, one pinned web test job, 32 clean source slots and four available workers. Builder counts measure briefs. Several briefs can contribute to one roadmap task.
- All inspected worktrees were clean before this handoff. [PR #90](https://github.com/zeshaq/cubebi/pull/90) is older, open and conflicting. Review its workflow proposals against current instructions before deciding its fate. No branch cleanup was performed as part of this note.

## How to run the next batch

Use the [active workflow](docs/guide/workflow.md#source-builders-and-test-workers) and [parallel development guide](docs/guide/parallel-development.md). Codex selects work, integrates, fixes findings and owns the PR. The owner retired Kimi and Muse. Use Codex for every builder task. Preserve `CLAUDE.md` and `.claude/agents/` for fallback. Formal gates and full rehearsals resume at 5.10.6. Continue enforcing access controls, isolation, secret checks, relevant failure cases and CI fixes now.

1. From main, start `scripts/builder-pool.py batch LABEL`. Use a fresh integration branch and worktree. Launch independent briefs with `scripts/builder-pool.py build N /private/path/to/brief --task X.Y.Z`. Six builds can run at once by default. Routine work uses GPT-6.2 Sol low. Use GPT-6.3 Astra with `--effort medium` for complex work or `--effort high` for security and data access. Send only relevant source via `--context FILE:START-END` or `--context FILE`. Source slots 01–32 share the CLI installation and have no Docker resources.
2. Inspect drafts, integrate selected changes and run `scripts/check-secrets.sh` before each commit. For significant changes, run `scripts/builder-pool.py advise BASE HEAD` on committed ranges from main using actual refs. Local Claude CLI uses Opus 5.6 high, up to eight read-only reviewers. Split large diffs. Codex checks cross-file behavior.
3. Record accepted, reworked and discarded slots with `review`. Add `--ref BRANCH` to the final accepted or reworked group to test the pinned commit. Workers 1, 2, 4 and 9 are scheduler-owned. Use the correct slot and scratch directory for copy tests. Run affected package, integration, UI and docs checks separately.
4. Update phase tables, affected guides, changelog and build log. Check `git diff --check origin/main..HEAD` and `scripts/check-secrets.sh --range origin/main..HEAD`. Push the branch, open a PR, verify checks and merge through GitHub. Fast-forward clean main. Follow CI to completion.
5. Record only completed IDs with `scripts/builder-pool.py merged ID ...`, then `scripts/builder-pool.py end`. Check per-task builder tokens with `scripts/builder-pool.py usage`. Preserve drafts before reuse. Confirm clean source slots, available workers and no leaked temporary resources. Keep credentials out of git, briefs, logs and review material.
