# Scoped pass after fix rounds 2 and 3 · 2026-12-03

> The reviewer's report, filed unchanged. It follows `2026-12-02-g1-adoption-pass-2-scoped.md` and covers the commit
> range `8bf92a6..8e0d384`. Approved head: `8e0d384`.

**Verdict:** APPROVE (no blocker is open in `8bf92a6..8e0d384`)
**Model:** Fable 5.2 (`claude-fable-5-2`) · **Path:** fallback (a general-purpose agent following `.claude/agents/fable-reviewer.md`; the tool restriction was not enforced technically and was honoured by hand)
**Reviewed:** HEAD `8e0d384` on `phase-0-review-fix-round`, tree clean. The pass started on 2026-12-02, was interrupted by a usage limit and resumed; no check was repeated.
- **Read in full:** the reviewer definition, the earlier report, `scripts/verify.sh`.
- **Read as diffs over the range, plus the surrounding code:** `scripts/agent-fingerprint.sh` (capture and compare sections, self-test cases 15 to 17), `scripts/check-secrets.sh`, `CLAUDE.md`, `docs/guide/workflow.md`, `docs/design/operating-model.md`, ADR 0017, the build log, the configuration reference, both roadmap pages, the rebuild runbook, Getting started, `README.md`.
- **Read for context:** the pre-aggregation in `cube/model/cubes/line_items.yml`, the verify call in `scripts/rehearse-rebuild.sh`, the seed in `db/init/sql/warehouse.sql`.
- **`./scripts/verify.sh`:** 39 of 39, exit 0, no wait needed (the stack was already built).
- **`./scripts/check-secrets.sh` in scan mode:** `--range HEAD..HEAD`, `--range HEAD..origin/main`, `--range origin/main..HEAD`.
- **One GET on 18450:** the total-revenue query, to see the answer's shape.
- **Git reads:** `git log`, `git diff`, `git show`, `git status`, ref listings.
- **Not run, as instructed:** both `--self-test` runs, `capture`, the rehearsal.

## Items

| # | Closed / holds? | Evidence |
|---|---|---|
| 1 (S1) | yes | "Only the owner accepts an explanation for a failed comparison, including one the orchestrator attributes to itself; the outcome is recorded in the pull request" reads the same in the plan (revision 7 header and loop step 7, `:138`), the workflow (stop condition `:52`, step 7 `:140`), `CLAUDE.md` (`:107`) and ADR 0017 (rule 9, `:60`). Nothing contradicts it. The build log's record matches git: `origin/roadmap-and-records` is at `4641384`, `origin/main` is at `255dd86`, both merges are dated 2026-12-02, and `b5180a9` is not in `origin/main`. The owner's acceptance and the pull request text are not checkable from git. |
| 2 (S2) | yes | `CLAUDE.md:97`, workflow step 7 (`:139`), review rule 2 (`:213`) and the fingerprint paragraph (`:252`), and ADR 0017 rule 6 (`:45`) all carry "no push, fetch or merge while any sub-agent runs". |
| 3 (S3) | yes | `check-secrets.sh:236-242`. `--range HEAD..HEAD` and `--range HEAD..origin/main` both exit 2 with "selects no commits, so nothing was compared". `--range origin/main..HEAD` scanned 6 commits and 6 messages (1673 lines in 36 files, 6 values loaded) and exits 0. With a named file an empty range scans the file only and says so. |
| 4 (S4) | yes | The phase page puts 0.8.3 and 0.8.4 in PR #3. The build log's "Review outcome and merge record" records the merges of #1 and #2 with B1 open on the owner's word, and the failed comparison with its cause. Git agrees on the commits and refs. The edited change-log line kept a stray fragment (see Notes). |
| 5 (S5) | yes | By reading. The capture is format `v3` (`:66`) and writes one `network-member` record per container in each `cubebi-…` network (`:186-192`). In `compare`, an added member whose name is not `cubebi-…` is FAIL before the role is looked at (`:315-321`), so it fails both roles. Other membership changes are CHECK for a builder and FAIL for a reviewer. A v2 capture and the same file given twice are exit 2. Self-test case 15 asserts both roles. Edges are in the Notes. |
| 6 (S6) | yes | Plan loop step 5 (`:130`) now says a failed fingerprint comparison or a secret in something already pushed stops for the owner and is not a fix round. Workflow step 5 (`:130`), `CLAUDE.md:106` and ADR 0017 (`:59`) say the same. |
| 7 (`verify.sh`) | yes | **Wait ending early:** every exit from the loop (`:69-85`) other than "totals agree" leads to a FAIL of the new check, because the check re-tests the same values (`:89-99`). **Pre-aggregation not used:** the loop stops and the check fails on the `usedPreAggregations` comparison (`:93`), before any total is compared. **Comparing nothing:** an empty database total fails (`:89`), and an empty or unparseable Cube answer fails (`:91`). A non-numeric value makes `same_cents` return 2, and `NaN` makes it exit 1; both fail. I ran the comparison expressions in memory for these cases. **Password:** the new `psql` call uses the local socket with no password, and the SQL API lines are unchanged. **Rehearsal copy:** the new lines use `$P` and `$V` only, with the same database user and name as the existing sample-data check. **Other checks:** the REST check is stronger (exactly 8 rows). One piece of coverage was lost (S2 below). Live run: 39 of 39, total 29432231.17 served from `prod_pre_aggregations.line_items_revenue_by_day`. The rollup has no build range, so the full total is the right target. |
| 8 (docs) | yes | The runbook (section 4 and the new troubleshooting row), Getting started, `CLAUDE.md` and the phase 0 known-gaps row describe the same sequence the code handles: an error until the first partition, partial totals with no error until the last, and the script waiting on the total. The count reads 39 in all four. Two wording points are in S3 and the Notes. |

## Blockers
None.

## Should fix

### S1. Roadmap task 5.2.5 was added without a recorded owner's word
- **Where:** `docs/roadmap/phase-5-ops-modeling-lakes.md` (task row and change-log line), commit `a3abc79`; the rule is workflow step 1 and the plan's stop condition.
- **Situation:** the rule says a task is added only on the owner's word. The build log lists two owner decisions on pull request #3 (the explanation and the third round) and not this one. The change-log line says only "found by the rebuild rehearsal". A later reader cannot tell whether the owner agreed to the new scope.
- **Suggested fix:** if the owner agreed, say so in the change-log line. If not, ask before merging or straight after, and record the answer. Both are orchestrator-editable records.

### S2. No check sends a query with a time dimension any more
- **Where:** `scripts/verify.sh:67` and `:102`.
- **Situation:** the old query grouped by month over a date range, so it also proved that a date-grouped query matches the day rollup. Both new queries have no time dimension. A model change that breaks that match (the view's time dimension, or the rollup's granularity) leaves 39 of 39 while every dated chart goes to the source database.
- **Suggested fix:** add a query grouped by month with no date range, which stays independent of today's date. Check that it is served from the pre-aggregation and that its rows sum to the database total.

### S3. The docs tie the partial-totals window to "the very first start" only
- **Where:** `docs/guide/getting-started.md:21`, `docs/runbooks/rebuild.md:98` and `:207`, `CLAUDE.md:143`.
- **Situation:** the window opens whenever the pre-aggregation has to be built from nothing. The builder reproduced it on an existing copy by removing the Cube Store volume (build log, "Fix round 3"). I expect the same after a change to the rollup's definition, but did not test that. An operator who recreates `cubebi-cubestore` on an established install has no warning that figures are partial for a while.
- **Suggested fix:** say "after the first start, and whenever the Cube Store volume is recreated or the pre-aggregation is rebuilt from nothing".

## Notes
- **The new check assumes the warehouse has not changed since the last hourly refresh.** If rows in `sales.order_items` change, `verify.sh` waits five minutes and then fails "Cube X, database Y" until the next refresh. That is correct for the static sample data and will need a decision when live data arrives.
- **"Up to 5 minutes" is not a hard bound.** The loop is 100 rounds of a 3-second sleep plus a `curl` with no `--max-time`. Slow "Continue wait" answers stretch it, and a hung connection never returns. The old loop had the same shape.
- **Duration figures differ between pages.** `CLAUDE.md` and Getting started say "about 15 seconds". The roadmap pages say "about ten seconds" for the partial window. The build log observed about 27 seconds of errors and then 11 seconds of partial totals, and waits of 24 and 36 seconds. The runbook's "well under a minute" fits all of them.
- **Fingerprint edges for network members.**
  - As far as I know, `docker network inspect` lists only running containers, so a stopped foreign container attached during a run is not seen until it starts. I did not test this.
  - A foreign member present in both captures is not flagged.
  - If the inspect fails in both captures, both record "(gone)" and compare as identical.
- **Stray text in the phase 0 change log.** The last line of `docs/roadmap/phase-0-foundations.md` now reads "… fixed in pull request #3 (pull requests #1 and #2 were merged before it …) pull request. Added the branch-protection gap …". The fragment "pull request." is left over from the old sentence, and the parenthesis starts at column 0 inside a list item.

## Not verified
- Both `--self-test` runs, `capture` and the rehearsal, as instructed. I read the self-test cases; the reported 57 and 46 assertions and the two rehearsal passes are the orchestrator's.
- The wait path on a live build. The stack was already built, so my run needed no wait. That the wait covers the partial window is by reading and the builder's reported runs.
- The owner's replies, the text of pull request #3 (including that the outcome of the failed comparison is recorded there) and that this branch is #3. I used no GitHub command.
- The docs site build and CI.
- Whether a change to the rollup's definition reopens the partial window (S3).
- `8e0d384` is local only: `origin/phase-0-review-fix-round` is at `a3abc79`. I did not check the remote beyond the local remote-tracking refs.

## Repository state
- Commands were read-only and no files were created: yes.
- `git status --short` was empty before and after; HEAD stayed at `8e0d384`.
- Side effects were of the same kind as `verify.sh`: query-log rows and Cube log lines from `verify.sh` and my one GET probe.
- Commands outside the definition's list:
  - allowed by the brief: `check-secrets.sh` in scan mode;
  - my own, all reads: `git rev-parse`, `git for-each-ref`, `git merge-base --is-ancestor`, `git grep`, `ls`, `sed -n`, `grep`, and inline Python run in memory on made-up values.
- `.env` values were read into process memory by `check-secrets.sh` and `verify.sh`. None was printed.
