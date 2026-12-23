# Plans

A plan says what a work package will build and how it will be proven, before any builder starts. The
orchestrator writes it; the reviewer checks it at gate P; builders build from it. The rules are in
`docs/design/operating-model.md` and `docs/guide/workflow.md`.

- **One file per epic:** `docs/plans/<epic-id>-<short-name>.md`, for example `docs/plans/1.2-keycloak.md`, on the
  work branch. Each work package of the epic gets its own section.
- **Kept in git, not published.** This folder is excluded from the docs site (`srcExclude` in
  `docs/.vitepress/config.mts`), because a plan can describe a weakness before it is fixed. Refer to a plan by its
  repository path, never by a site link.
- **Changes after approval.** Status updates and gate-log rows need no review. A change to a package's approach,
  scope, acceptance checks or review tier goes back through gate P, scoped to the change.

## Template

Copy everything between the lines into the new file and fill in every field. Write "None" rather than leaving
a field out.

---

```markdown
# Plan: <epic-id> <epic name>

**Status:** draft | approved at gate P on <date> | done · **Branch:** <branch> · **Roadmap:** <phase page>

## Package <n>: <short name>

- **Goal and task IDs:** what the package delivers, in one or two sentences; the roadmap task IDs it closes. If
  it combines tasks, say why they cannot be proven separately.
- **Owner decisions it depends on:** the decision IDs (O1, O2 … or ADR numbers) and confirmation that each is
  made. A package whose decisions are open does not start.
- **Approach:** how it will be built, step by step, with the reasons for any real choice (and whether that
  choice needs an ADR).
- **Files expected to change:** paths, including docs, `scripts/verify.sh`, `.env.example`,
  `docs/reference/configuration.md`. Mark a file that is changed only at the end, for a number or a list, as "closing
  round". A migration or a realm script is named with its reserved number ("Reserved numbers" in
  `docs/roadmap/index.md`).
- **`.env` keys added or changed:** key names only, never values; "None" if none. The orchestrator adds them to
  the live `.env` at the deploy; a builder never writes it.
- **Containers and volumes:** which `cubebi-…` services are rebuilt or restarted, and any throwaway container.
- **Acceptance checks:** what proves it, including the refusal cases (wrong token, missing token, other user, bad
  input). Name the new `verify.sh` checks. A package that adds cases to a CI job states the job's last time, its limit and
  the expected time; when the estimate is within 5 minutes of the limit, the package splits the job and does not raise
  the limit. A stricter line written at the job's limit in `ci.yml` goes before this one.
- **Risks:** what could go wrong, and how the plan guards against it.
- **Out of scope:** what this package deliberately does not do, and where it goes instead.
- **Depends on:** the packages that must be built or merged first, and what this one takes from each; "None" if none.
- **Built ahead on:** `<branch> at <commit>` when the package starts on a finished one that is not merged yet
  ("Building ahead" on the workflow page; at most two unmerged packages lie below it); "None" if it starts on `main`.
- **Parallel:** independent of <packages by name> | alone. Independent when the expected files share nothing with
  theirs but the record paths (`docs/history/build-log.md`, `docs/history/reviews/**`, `docs/roadmap/**`,
  `docs/plans/**`), whatever the packages change. One of the two plans naming the other is enough, unless the other
  plan's line says `alone` or names it as not beside: a refusal in either plan wins. At each clean start the orchestrator
  compares the two file lists as they then stand, and a shared path ends the independence. The packages below this one in
  its own chain need no mention: their reviews and fix rounds may run beside it. Files marked "closing round" in the file
  list do not count ("Parallel packages" on the workflow page). Exactly one such line per package.
- **Builder:** `opus-builder` | Kimi. Kimi (through `scripts/run-kimi.sh`, ADR 0026) only for a light- or
  standard-tier package that touches no security-tier path; write exactly one such line per package, because the
  launcher reads it at `HEAD`.
- **Step two:** none | `opus-builder` (what): for a Kimi package, what `opus-builder` adds after the Kimi
  pre-evidence pass (the API tests, and anything else in `kimi/protected-paths.txt` that is not security tier).
- **Review tier:** light | standard | security, with the reason. Exactly one such line per package.

## Gate log

| Date | Gate | Pass | Verdict | Commit range or plan commit | Approved head | Reviewer started as | Findings (B / S / N) | Report | Built by |
|---|---|---|---|---|---|---|---|---|---|
```

---

## Gate log format

One row per gate pass, added by the orchestrator when the pass returns:

- **Date** of the pass.
- **Gate:** P, G1 (with tier), G2, G3 or G4.
- **Pass:** 1 for the first pass, 2 and on for the scoped pass after each fix round.
- **Verdict:** approve or changes required.
- **Commit range** reviewed (`<base>..<head>`, short hashes), or for gate P the commit the plan was read at.
- **Approved head:** on an approving pass, the head commit the approval covers (for gate P, the plan commit);
  "-" otherwise. A fix round after an approval needs its own scoped pass, whose approved head then counts. Before
  merging, `git diff --name-only <approved head>..HEAD` must list planning and record files only, or
  `./scripts/check-clean-merge.sh` must pass.
- **Reviewer started as:** the agent type, the model with its version and the effort, as the launch's own record shows
  them, for example `fable-reviewer` (Opus 5.6, `xhigh`), or `general-purpose` (Opus 5.6, `xhigh`) when the fallback was
  used. The report's own model line is checked against it. A review launched at another effort is run again.
- **Findings:** blockers / should fix / notes.
- **Report:** the repository path of the filed report under `docs/history/reviews/`.
- **Below the table,** when they apply: `Built ahead on: <branch> at <commit>; lower approved head <commit>`
  (the head to pass to `--base`, added once the lower package is approved); why a package is paused; and each failed
  comparison accepted under the standing acceptance, with its failure lines, the commands and the check; for the
  desktop app's refresh of `origin/main`, every reflog entry between the two captures with its log line and `baseRepo`, and
  the pull request of each step of `main`.
- **Built by** (gate logs started after task 1.1.7; older logs keep nine columns): for a G1 pass, who built the
  reviewed range: `opus-builder` (Opus 5.6, `low`), or Kimi with the version, the run folder and the `tree_after_patch` of its
  `guard/run.txt` (for example `Kimi 2.9.1, kimi-20270301T101500Z-ab12, tree 3f2a…`), or both; for a Kimi
  pre-evidence pass, also the UTC time the pass returned. "-" for gate P.

## Example

A filled-in package section and gate log, for illustration only:

```markdown
## Package 1: query-log retention

- **Goal and task IDs:** delete query-log rows older than a set number of days, so the table stops growing
  without limit. Closes 5.1.5 (retention part only).
- **Owner decisions it depends on:** None.
- **Approach:** a daily delete in the web server, limited to rows older than `QUERY_LOG_RETENTION_DAYS`
  (default 90), in batches of 10 000. No ADR: this follows ADR 0012.
- **Files expected to change:** `web/server/index.js`, `docker-compose.yml`, `.env.example`,
  `scripts/init-env.sh`, `scripts/verify.sh`, `docs/reference/configuration.md`,
  `docs/roadmap/phase-5-ops-modeling-lakes.md`, `docs/history/build-log.md`.
- **`.env` keys added or changed:** `QUERY_LOG_RETENTION_DAYS` (new).
- **Containers and volumes:** rebuild `cubebi-web`. No throwaway container.
- **Acceptance checks:** a new `verify.sh` check inserts a row dated 400 days ago and confirms it is gone after a
  run; a row from today stays. Refusal: a non-numeric or negative setting stops the server at start with a clear
  message.
- **Risks:** a wrong comparison deletes recent rows. Guarded by the check that today's row stays.
- **Out of scope:** redacting stored SQL (the other half of 5.1.5).
- **Depends on:** None.
- **Built ahead on:** None.
- **Parallel:** independent of plan 2.4 package 2 (disjoint files)
- **Builder:** `opus-builder` (it changes `docker-compose.yml`, `.env.example` and `scripts/`, which are on Kimi's
  protected floor)
- **Step two:** none
- **Review tier:** standard (no authentication, secrets or ports involved).

## Gate log

| Date | Gate | Pass | Verdict | Commit range or plan commit | Approved head | Reviewer started as | Findings (B / S / N) | Report | Built by |
|---|---|---|---|---|---|---|---|---|---|
| 2027-03-01 | P | 1 | changes required | plan at `a1b2c3d` | - | `fable-reviewer` (Opus 5.6, `xhigh`) | 1 / 2 / 3 | `docs/history/reviews/2027-03-01-p-5.1-pass-1.md` | - |
| 2027-03-01 | P | 2 | approve | plan at `d4e5f6a` | `d4e5f6a` | `fable-reviewer` (Opus 5.6, `xhigh`) | 0 / 0 / 1 | `docs/history/reviews/2027-03-01-p-5.1-pass-2.md` | - |
| 2027-03-02 | G1 standard | 1 | approve | `e7f8a9b..0c1d2e3` | `0c1d2e3` | `fable-reviewer` (Opus 5.6, `xhigh`) | 0 / 1 / 2 | `docs/history/reviews/2027-03-02-g1-5.1.5.md` | `opus-builder` (Opus 5.6, `low`) |
| 2027-03-02 | G1 standard | 2 | approve | `0c1d2e3..4f5a6b7` | `4f5a6b7` | `fable-reviewer` (Opus 5.6, `xhigh`) | 0 / 0 / 0 | `docs/history/reviews/2027-03-02-g1-5.1.5-pass-2.md` | `opus-builder` (Opus 5.6, `low`) |
```
