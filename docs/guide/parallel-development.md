# Parallel development

Codex runs the pool commands from the main checkout and integrates each package in its own worktree. Builders edit source only; testing uses separate stack slots. This follows the lightweight workflow in `AGENTS.md` until DataMesh production readiness (5.10.6); the legacy P/G1–G4 gates in [How we work](/guide/workflow) are deferred.

## Three kinds of slot

| Kind | Range | Location and branch | Resources |
|---|---|---|---|
| Source builders | 1–32 | `<repo>-builderNN`, branch `builder/NN` | Source edits only. No Docker, no `CUBEBI_SLOT`, no git, shell, config, secrets or delegation. |
| Stack slots | 0–9 | Main checkout is 0; `<repo>-slotN` for 1–9 | Isolated copies on their own ports and subnets. Set `CUBEBI_SLOT=N` and `TMPDIR=/tmp/cubebi-scratch/slotN`. See `./scripts/slots.sh --table`. |
| Test workers | 1, 2, 4, 9 | `<repo>-slotN`, branch `test-worker/N` | Reserved for `builder-pool.py test`. Never use manually while reserved. |

Stack slots 3, 5, 6, 7 and 8 keep their original bindings for manual slot-aware work. Do not touch another slot's containers, volumes, scratch folder or uncommitted work.

## Start builders

Prepare the 32 source worktrees, check state, then give each builder one independent task and one brief file. Briefs list the exact files to edit and contain no secrets.

```sh
./scripts/builder-pool.py init
./scripts/builder-pool.py status
./scripts/builder-pool.py batch 'Example batch'

./scripts/builder-pool.py build 1 /path/to/first-brief.txt --task 2.3.1 &
first=$!
./scripts/builder-pool.py build 32 /path/to/second-brief.txt --task 2.3.2 --effort medium &
second=$!
wait "$first"
wait "$second"
```

Use `--base REF` on `init` or `build` to pin a different base; the default is `main`. Each build pins its base once and refuses a busy builder, unexpected branch, dirty worktree (including ignored files) or a history that cannot fast-forward. Review a failed builder's edits before reusing its worktree. Run `codex login status` on the coordinator host first.
Provide the roadmap ID with `--task X.Y.Z` on each build. Select effort in the brief's command.

| Work | Flag | Model |
|---|---|---|
| Routine implementation, documentation | `--effort low` (default) | GPT-6.2 Sol |
| Complex implementation | `--effort medium` | GPT-6.3 Astra |
| Identity, security and data access | `--effort high` | GPT-6.3 Astra |

Keep related changes in one brief and PR. Six pool builds can run at once by default. Additional commands
wait for capacity for up to 1800 seconds (`--wait 0` tries once). Use `--burst` on individual additional
jobs when the tasks are independent and extra concurrency is justified. All 32 worktrees stay available.
The coordinator handles planning and architecture with GPT-6.3 Astra high.

Shell and web search are disabled. Supply the relevant code in the brief or use `--context` once per tracked
UTF-8 file. Codex receives the brief and attached source through standard input using the signed-in account.
Keep sensitive material out of both. The coordinator reviews the resulting edits in the assigned worktree.
A missing CLI, failed turn or incomplete result stops the job. There is no automatic fallback.

```sh
./scripts/builder-pool.py build 3 /path/to/brief.txt --task 1.5.1 --effort high \
  --context platform/src/permissions.ts --context platform/test/permissions.test.ts
```

Use `--context path/to/file:15-40` for an inclusive range of lines from the pinned revision.
Repeat the flag for other excerpts. Include enough surrounding lines to locate edits unambiguously.

## Measure builder usage

Run `./scripts/builder-pool.py merged 2.3.1` after completing a roadmap task, then `./scripts/builder-pool.py usage`.
The local report groups recorded attempts across batches by task, including retries. A later attempt reopens
the task until the next merge record. The dashboard shows totals for the selected batch.
Cached tokens are included in input. Subtract cached input from input to find uncached input.
Missing counts flag attempts without a complete usage record, including active or interrupted jobs.
These figures cover Codex pool builders only. They exclude the coordinator, Claude, direct agents and historical
runs without task IDs. Compare similar completed tasks and account for rework before estimating savings.

## Integrate on a pinned commit

Builders leave uncommitted edits. Only the coordinator reviews, commits and tests:

1. Inspect tracked edits and new files in each builder worktree. Copy the intended changes to a separate integration worktree.
2. Review and test the combined change. Run `scripts/check-secrets.sh` there before committing. Run `scripts/check-secrets.sh --range origin/main..HEAD` before pushing.
3. Pin the integrated commit. Independent packages may proceed in parallel even when one touches CI or the database. Keep one migration change in flight per dependency chain. For a dependent package, use the finished parent commit as the base. If the parent changes, update and retest the child before merging.
4. Documentation PRs may merge while builders run. Keep live deployments separate. When running optional fingerprint checks, record and report each difference. Only accept a difference when you can attribute it to a specific concurrent job and verify that it caused no damage.
5. Review, preserve and clear builder drafts before reuse. Run the next pool commands from the main checkout.

## Test workers

Reserve a worker only when its worktree is idle and clean and it has no kept stack: create `test-worker/N` from `main` in `<repo>-slotN`. Later, fast-forward it to `main` while idle. To release it, wait for queued jobs to finish and switch it off that branch.

```sh
./scripts/builder-pool.py test <commit-sha>
./scripts/builder-pool.py test <commit-sha> --stack
./scripts/builder-pool.py test <commit-sha> --wait 0
```

The first form runs `tests/web` from a `git archive` of the commit in the worker's scratch folder; it needs no stack or database. The `--stack` form runs `./scripts/rehearse-rebuild.sh <commit>` in the worker's own slot. A worker must be on `test-worker/N`, clean, with an existing scratch folder and no kept rehearsal. `--stack` also refuses an occupied stack or a worker whose `scripts/slots.sh` or `scripts/rehearse-rebuild.sh` is behind the commit. The default wait is 5400 seconds; `--wait` sets seconds, and `0` tries once.

## Claude CLI advisory review

Reserve advisory review for significant changes. Check the local login first, then review a committed range from the main checkout.

```sh
claude auth status
./scripts/builder-pool.py advise <base> <head>
./scripts/builder-pool.py review accepted 1 2 --ref <pinned-ref>
./scripts/builder-pool.py end
```

`advise` requires `base` to be an ancestor of `head`, runs the secret range check, and packs whole file patches into groups of at most 48 KB. Small diffs need one reviewer. The maximum is eight groups. Each reviewer runs `claude --print --model claude-opus-5-6 --effort high` with tools denied and sees only its diff group; split larger ranges. `review` accepts `accepted`, `reworked` or `discarded`; with `--ref` (not for `discarded`) it queues web tests for that pinned commit. `batch`, `end` and `merged <task-id>...` only record local pool events under `.git/cubebi-pool/`. The coordinator makes the final integration decision.

## Separate docs work

Include related docs with their implementation when practical. For independent documentation work use a separate builder slot and a brief listing only `docs/...` files (plus `docs/.vitepress/config.mts` only when navigation must change). Run it beside code builders when the file lists are disjoint; do not let code builders edit the same docs files. Commit docs separately, check them with:

```sh
(cd docs && npm ci && npm run build)
```

Docs-only work needs the docs deploy, not a stack test. Still run the secret checks, and keep roadmap/build-log record edits in one place to avoid parallel record conflicts.

## Rules that still hold

- Never push directly to `main`; use a pull request and branch protections. Let full CI run in the background while independent work continues.
- For authentication, authorisation or data handling, test refusal cases as well as success.
- Use isolated copies for tests that write data. Migrations and Keycloak realm scripts are append-only once applied.
- Keep secrets only in the local `.env`; never put them in briefs, output or commits.
