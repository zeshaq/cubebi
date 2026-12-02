# Plan review, second pass: operating model · 2026-12-02

> The reviewer's report for gate P on `docs/design/operating-model.md`, filed unchanged. What was done about each
> finding is in the plan's later revisions and in `docs/history/build-log.md`.
**Verdict:** APPROVE
**Model:** Fable 5.2 (`claude-fable-5-2`)

Reviewed `docs/design/operating-model.md` at commit `626c934`, against `CLAUDE.md`, `docs/guide/workflow.md`, ADR 0016, `docs/roadmap/index.md`, `.claude/agents/fable-reviewer.md`, `scripts/rehearse-rebuild.sh`, `scripts/init-env.sh`, `docs/.vitepress/config.mts` and the Phase 1 page, all at the same commit.

## Earlier findings
| ID | Resolved? | What settles it, or what is still missing |
|---|---|---|
| B1 | yes | Clean committed start (step 3), checkpoint commit before review (step 6), reviewer given the range from branch point to checkpoint (step 7), each fix round has its own commit and the next pass is scoped to them (step 8), nothing writes during a review. |
| B2 | yes | Builder limits now name `stash`, `reset`, `clean`, `checkout`/`restore`, branch switching, `compose down`, `-v`, `prune` and writing outside the repo; work is committed at every checkpoint, including partial packages. |
| B3 | partly | The orchestrator's allowed edits are listed (roadmap, plans, filing reports, review outcome in the build log), every other edit goes to a builder, and fix rounds need no new gate P. Merge conflicts and bringing a branch up to date with `main` are still unassigned (see S1 below). I judge the remainder as should-fix, not blocking: it stalls work and destroys nothing, and "stop and ask the owner" exists. |
| B4 | yes | Items 2, 3, 4 and 7 now name the CLAUDE.md gates bullet, the workflow gate table, "How a review runs", "Definition of done", "Finishing a phase", the roadmap index lines and the reviewer method. Eight rule changes are listed and ADR 0017 must record all eight. One omission is in the notes. |
| S1 | yes | One builder at a time, with the reason given; parallel builders are deferred to their own plan. |
| S2 | yes | The orchestrator takes a fingerprint before and after every sub-agent instead of trusting a report. The fallback path is restricted, must be declared, and is covered by the same fingerprint. Blind spots are in the notes. |
| S3 | yes | Two fix rounds per gate, then the owner; disputed blockers go to the owner and are recorded; later passes are scoped; changes after G1 are re-reviewed. |
| S4 | yes | Gate P once per epic; G1 in three tiers; G2 and G3 replace the last G1 instead of adding to it. |
| S5 | yes | The three terms are defined, the plan path is `docs/plans/<epic-id>-<short-name>.md`, and the gate log records loop state. |
| S6 | partly | Rebuild, restart, `verify.sh` and the rehearsal are assigned to the orchestrator, with a failure path. But the rehearsal runs before the checkpoint commit and so tests the wrong tree (see S2 below). |
| S7 | yes | `scripts/check-secrets.sh` runs before every commit and push over staged files, pull-request text and review records; both sub-agent definitions forbid secret values in output. |
| Notes (6) | yes | Bootstrap, unassigned git and CI actions, decision tasks, no sub-agents and model naming, and partial builds are all addressed. Same-model independence is acknowledged under "Cost and limits" but not mitigated. |

## New blockers introduced by the revision
None.

## New should-fix items

### S1. Nobody may resolve a merge conflict or bring a branch up to date (rest of B3)
- **Situation:** the pull request for 1.1.2 is with the owner while 1.1.3 is built on its own branch from `main`. Both append to `docs/history/build-log.md` and edit `scripts/verify.sh`. After the owner merges 1.1.2, the 1.1.3 branch conflicts.
- **Why it sticks:** the orchestrator may not edit scripts or documentation content. A builder may not merge, and may only start on a clean, committed tree, which a half-finished merge is not.
- **Related:** tasks in an epic depend on each other (1.1.2 to 1.1.5 all depend on earlier ones), yet every branch is cut from `main` and only the owner merges. The plan does not say whether the next package waits for the merge or stacks on the previous branch.
- **Suggested fix:** state the sequencing rule. Let the orchestrator start the merge, a builder resolve it in the tree, and the orchestrator commit, counted as a "change after G1".

### S2. The rehearsal in the evidence check tests the previous commit (rest of S6)
- **Situation:** a builder adds a service to `docker-compose.yml` with a mistake that only shows on a fresh start. In step 5 the orchestrator runs `./scripts/rehearse-rebuild.sh`, which exports `git archive HEAD`. `HEAD` is still the pre-build commit, because the checkpoint commit is step 6.
- **Result:** the rehearsal passes without the change, and the pull request says "rehearsal passed".
- **Same root:** the builder limits point builders at the rehearsal script for clean-database experiments, but a builder cannot commit, so its rehearsal never contains its own work.
- **Suggested fix:** run the rehearsal after the checkpoint commit, on that commit, and treat a failure as a fix round.

### S3. The fingerprint forbids `.env` changes that roadmap tasks require
- **Situation:** task 1.1.5 says to add the proxy host name to `CUBEBI_ALLOWED_HOSTS`, and 1.2.1 (Keycloak) needs new secret keys. `scripts/init-env.sh` refuses to touch an existing `.env`, so someone must edit the live file to bring the stack up.
- **Why it sticks:** after a builder the `.env` hash "must be identical", and the orchestrator may not change configuration. The package either cannot be proven on the running stack, or the guard is waived ad hoc the first time it matters.
- **Suggested fix:** the plan names the `.env` keys a package may add or change. The fingerprint then compares the key set and per-key hashes, and accepts exactly those differences.

### S4. An approved plan can be rewritten after gate P without review
- **Situation:** gate P approves the plan for epic 1.4 with 1.4.3 at the security tier and a refusal-case acceptance check. Two packages later the orchestrator edits the plan file, drops the check and sets the tier to standard.
- **Why it passes:** "edits to planning and record files made after a review do not need a new review", and `docs/plans/` is a planning file. The builder's brief is then "the approved plan" that no reviewer saw. "The reviewer may raise it, never lower it" does not stop the author lowering it.
- **Also:** the same exemption covers "this page", the operating rules themselves.
- **Suggested fix:** limit the exemption to status, ticks and gate-log rows. A change to approach, scope, acceptance checks or tier of an approved plan goes back through gate P, scoped to the change.

### S5. The security tier does not cover the files that hold the rules and guards
- **Situation:** a later package removes a line from `.claude/agents/opus-builder.md`, or loosens `scripts/check-secrets.sh` or `scripts/agent-fingerprint.sh`. The first is "documentation only" and gets the light tier; the scripts get standard.
- **Inconsistency:** the plan gives the adoption package the security tier "because it changes the rules every later session follows", but the tier table does not carry that reason forward.
- **Suggested fix:** add `CLAUDE.md`, `.claude/agents/`, the gate and guard sections of `docs/guide/workflow.md`, the two guard scripts and `.github/workflows/` to the security-tier list.

## Notes
- **Dead links from item 8.** Excluding `history/reviews/**` from the site breaks links to `/history/reviews/2026-12-02-g3-phase-0` in ADRs 0004, 0012 and 0014 and in `docs/roadmap/phase-0-foundations.md` (task 0.8.1), not only in the build log (item 9). The VitePress config does not set `ignoreDeadLinks`, so the docs build should fail until they are fixed. Add them to the list.
- **Fingerprint blind spots.** It does not cover tags (forbidden to builders but unchecked), git-ignored paths other than `.env` (`docs/cloud-vs-core/source/`, `backups/`), `cubebi` volumes (a `docker volume rm` is not named in the limits and would not be seen), or other projects' containers (hard rule 1). Hashing `git for-each-ref` over all refs, plus volume names with creation times, closes most of this cheaply.
- **`check-secrets.sh` must match secret keys only.** `.env` also holds `SEED_ANCHOR_DATE` and `CUBEBI_ALLOWED_HOSTS`, which may be empty or a date that appears throughout the docs. Matching "the values in `.env`" literally would flag almost every commit. Limit it to named secret keys or a minimum length.
- **Wording to settle in the workflow rewrite.**
  - The confirming pass is written for "any G1"; the old rule required it for G3, and the rule-change list is silent, so say "any gate".
  - Roadmap ticks appear both under the orchestrator's files and under the builder in rule change 8.
  - Gate P should be given the plan path at a commit, as this pass was, to match rule change 6.
  - The adoption build runs before the guard scripts exist and on the fallback path, so its fingerprint has to be taken by hand.

## Repository state
- Commands you ran were read-only: yes (`git show`, `git log`, `git status`, `git grep`, `git ls-tree` only; no files created, no container commands, `.env` not read)
