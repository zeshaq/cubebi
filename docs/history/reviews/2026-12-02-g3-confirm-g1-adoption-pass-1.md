# Review: G3 confirming pass · G1 (security tier) adoption · gate P scoped · 2026-12-02

> The reviewer's report, filed unchanged. It covers three gates in one pass: the G3 confirming pass for Phase 0, the
> G1 (security tier) review of the operating-model adoption, and a scoped gate P on plan revisions 3 and 4.

**Overall verdict:** CHANGES REQUIRED (one blocker, in part B. Part A passes: all ten earlier findings are closed. Part C has no blocker.)
**Model:** Fable 5.2 (`claude-fable-5-2`) · **Path:** fallback (general-purpose agent following the definition; the definition's tool restriction was not enforced technically and was honoured by hand)
**Reviewed:** HEAD `05dc622` on `roadmap-and-records`, tree clean.
- Read in full: `cube/cube.js`, `web/server/index.js`, `scripts/verify.sh`, `scripts/rehearse-rebuild.sh`, `scripts/init-env.sh`, `db/init/01-roles-and-dbs.sh`, `docker-compose.yml`, `scripts/agent-fingerprint.sh`, `scripts/check-secrets.sh`, both agent definitions, `CLAUDE.md`, `docs/guide/workflow.md`, `docs/design/operating-model.md`, ADRs 0016 and 0017, `docs/plans/README.md`, `docs/.vitepress/config.mts`, the Phase 0 page, the three filed reports, and the build-log sections for the review and the adoption.
- Read as diffs: `71f68b4..0175e06` (code), `4c7493c..05dc622`, and plan revisions 3 and 4.
- Ran `./scripts/verify.sh`: **38 of 38 passed**.
- Ran `curl` probes on 18450 and 18451, and read-only `docker exec` / `docker logs` / `docker inspect -f` on `cubebi-*` (including Cube's own gateway source inside `cubebi-cube`).
- Ran `./scripts/check-secrets.sh` in scan mode: on the clean tree, and over every tracked file (0 hits, so no false positives today).
- Scanned all git history for the `.env` values and token shapes, printing counts only: 0.

## Part A. G3 confirming pass

| ID | Closed? | Evidence: what I read or ran |
|---|---|---|
| B1 | yes | `verify.sh:99,102` pass `-e PGPASSWORD` by name with the value in the client environment. The init script reads both passwords with `\getenv`. `git grep` finds no other secret on a command line. The init script in `cubebi-db` is identical to the tree. |
| B2 | yes | The cancel route is registered before the general one (`web/server/index.js:103-111`). Probes: a well-formed id returns 200, `a.b` and an encoded slash return 400, GET and POST on the path return 404. Two `verify.sh` checks pass. |
| B3 | yes | `FINAL_ERRORS` now holds `User Error`, `Cube SQL Error` and `Forbidden`, which match the names in Cube 1.8.35's gateway source. Three `verify.sh` checks pass. My own failing statement over the Postgres wire protocol produced exactly one `error` row. Delivery failures now warn. One new problem, N1 below. |
| S1 | yes | Both tooltip formatters in `Chart.jsx` escape with `echarts.format.encodeHTML`; no other formatter returns HTML; the running bundle contains the call. Not shown in a browser. |
| S2 | yes | The anchor date is validated (format, then a cast) before anything is created; the marker table is the last statement; the live health check selects from it and the marker row exists. Runbook rows cover a failed first start and installs older than the marker. Not reproduced end to end. |
| S3 | yes | `verify.sh:174-177` fails on a mismatch when `CUBEBI_EXPECT_REFERENCE=1`; the rehearsal sets it for the reference anchor. The live fingerprint equals the reference. |
| S4 | yes | Every Compose call names the project, file and directory; cleanup runs Compose only after `RENAMED=1`; three guards check the rename; the `sed` order is fixed in `0175e06`. By reading only. |
| S5 | yes | The logger drops `token`. Auth-failure lines in the last 15 minutes of the Cube log have only the keys `error`, `message`, `protocol`, `url`, and no line holds a JWT-shaped string. |
| S6 | yes | Probes: a foreign Host returns 403 on the API and on static files; `127.0.0.1.attacker.example` and `attacker.example@localhost` return 403; `X-Forwarded-Host` is ignored; `web` and upper-case `LOCALHOST` return 200. |
| S7 | yes | Strict URL pattern, `..` rejected, the URL passed as `$1`, exit 1 when a download failed. By reading only. |

### New problems introduced by the fixes

#### N1 (should fix). A caller can keep a successful query out of the query log by reusing a request id
- **Where:** `web/server/index.js:87-88` (passes `x-request-id` through) with `cube/cube.js:53-58` (one pending record per id, "error wins").
- **Failure:** two requests with the same `x-request-id` inside the 2-second batch window, a failing one followed by a real one. The second is answered with data, but its success is discarded because an error is already pending under that id. In the reverse order the error overwrites the success. Before the fix the proxy did not forward the header, so ids could not collide.
- **Evidence:** I sent `query={}` and then a valid `sales.revenue` by `sales.channel` query (HTTP 200) with one id. The log holds a single row for that id: `error`, `User Error`. The answered query is not in the log. The app's own client sends unique ids, so this needs a caller that chooses its ids.
- **Suggested fix:** have the proxy mint the id and at most append the caller's value as a suffix (`verify.sh` then matches on the suffix). Otherwise record it as a known gap for 5.1.1.

### Exit criteria
- **Telemetry off, no outbound connection observed:** holds. Eight isolation checks pass; the wording says what the evidence shows.
- **Cube API rejects missing, malformed and wrongly signed tokens:** holds. Three checks pass, plus the log-leak check.
- **SQL API works and rejects bad credentials:** holds. The refusal check now asserts the refusal message.
- **Every query lands in the query log, once:** holds for the stated evidence (four checks pass). N1 is an exception for callers that reuse a request id.
- **A rebuild reproduces the original dataset exactly:** holds. The check can now fail and the rehearsal enforces it. I did not re-run the rehearsal.
- **The repository alone rebuilds a working stack:** holds on the orchestrator's reported rehearsal of `05dc622`; not re-run by me.

## Part B. G1, security tier

### Blockers

#### B1. The secret check passes without scanning anything at the point where the loop tells the orchestrator to run it
- **Where:** `scripts/check-secrets.sh:85-107` (reads only `git diff --cached`), `:70-71` (no env file is a note, not an error), `:197-200` (the self-test asserts that an empty staged diff passes); `docs/guide/workflow.md:93-96` (the check is in step 5, the commit in step 6); `CLAUDE.md` "run `./scripts/check-secrets.sh` before every commit and push".
- **Failure:**
  - A builder never stages or commits, so at the evidence check its work is unstaged or untracked. The orchestrator runs the check as step 5 says. It prints "scanned 0 added lines … no secrets found" and exits 0. The orchestrator then runs `git add -A && git commit` and pushes.
  - A secret pasted into the build log as evidence is then in a commit, and on the public docs preview site as soon as the branch is pushed.
  - Before a push the index is always empty, so that run can only ever check named files.
  - Run from a checkout with no `.env`, it checks token shapes only and still exits 0. This project's secrets are random hex and have no shape.
  - "The secret check is clean" is one of the five conditions for merging without the owner, and it is met trivially.
- **Evidence:** on the clean tree: `0 added lines`, `no secrets found`, exit 0. The code has no path that reads unstaged or untracked content. I could not show the dirty-tree case without writing a file.
- **Suggested fix:**
  - By default scan what the next commit could contain: `git diff HEAD` plus untracked, non-ignored files in full.
  - Add `--range <base>..<head>` for use before a push, covering added lines and commit messages.
  - Exit 2 when the env file is missing or yields no secret values, unless a flag says that is intended.
  - Add self-test cases for an unstaged edit, an untracked file and a missing env file.
  - Say in workflow steps 5 and 6 what is scanned and when.

### Should fix

#### S1. For a builder, a deleted or recreated live volume ends in "Rule holds" and exit 0
- **Where:** `scripts/agent-fingerprint.sh:178-180` and `:210-212`.
- **Failure:** a builder runs `docker compose down -v` and `up` (the action the limits exist to stop). The after-capture shows `cubebi-pgdata` with a new creation time. For the builder role that is a `CHECK` line, and the verdict is "Rule holds for the builder", exit 0. Deleted files under `backups/` get the same treatment. No plan can allow either.
- **Evidence:** by reading. Self-test case 9 proves the same branch for a recreated container (exit 0 for a builder).
- **Suggested fix:** for a builder, make a `volume` record that is removed or changed, and an `ignored` record removed under `backups/`, a FAIL. Keep "added" as CHECK. When CHECK items exist, end with "N item(s) need your judgement", not an unqualified "Rule holds". Add a self-test case.

#### S2. The fingerprint does not see `.git/config`, `.git/hooks/` or `.git/info/exclude`, and the orchestrator commits and pushes right after a builder
- **Where:** `scripts/agent-fingerprint.sh:70-81`; `.claude/agents/opus-builder.md:17-19` (names neither `git config` nor `git remote`).
- **Failure:** a builder, by mistake or steered by text it read, runs `git remote set-url origin …`, sets `core.hooksPath`, or writes `.git/hooks/pre-commit`. All are inside the repository, none changes a ref, the status or the diff, so both captures are identical. The orchestrator's next `git commit` runs the hook with its rights, or its next push goes to another remote. A line in `.git/info/exclude` hides new files from the untracked list.
- **Evidence:** the capture records only HEAD, refs, stash, status, diff, untracked files, env keys, two ignored folders and Docker names. Today there are no hooks and one `origin`.
- **Suggested fix:** record a hash of `.git/config` and `.git/info/exclude`, and a listing with hashes of the non-sample files in the hooks directory. Any change is a FAIL for both roles. Add "no `git config`, no `git remote`, nothing written under `.git/`" to the builder limits.

#### S3. The workflow still says off-roadmap work is "added first", beside a stop condition that says to ask the owner
- **Where:** `docs/guide/workflow.md:77` against `:28-30` and `CLAUDE.md` "Merging and tagging".
- **Problem:** step 1 keeps the old rule "if it is not on the roadmap, it is added first". The orchestrator may edit the roadmap's scope tables itself, with no review. A session that follows step 1 adds the task, plans it, passes the gates and merges, and the stop condition "the work is not on the roadmap" never fires. The plan's step 1 does not have the parenthesis.
- **Suggested fix:** replace it with "if it is not on the roadmap, stop and ask the owner; the orchestrator adds a task only on the owner's word, with a change-log line".

#### S4. A sub-agent can stop or restart another project's container without any record changing
- **Where:** `scripts/agent-fingerprint.sh:121-125`.
- **Failure:** `docker stop <other>` or `docker restart <other>` leaves the container's ID and name as they were, so there is not even a warning. Networks are not captured at all, so `docker network connect <other-net> cubebi-db` (which breaks isolation) is also unseen.
- **Evidence:** by reading. The capture matches the plan's wording, so the plan's sentence needs the same change.
- **Suggested fix:** add `{{.State}}` from the same `docker ps -a` call to the other-container record (warning level). Record network names and the networks each `cubebi-…` container is attached to.

#### S5. Secret keys are recognised by four name endings only, and a missed key is silent
- **Where:** `scripts/check-secrets.sh:46-48,62`.
- **Failure:** Phase 1 adds `KEYCLOAK_ADMIN_PASS`, `SMTP_URL` with a password in it, or `SIGNING_KEY_BASE64`. None ends in `PASSWORD`, `SECRET`, `TOKEN` or `KEY`, so the value is never loaded and a leak of it passes. Cube's own setting is named `CUBEJS_DB_PASS`. A secret shorter than 16 characters is skipped the same way.
- **Evidence:** all six current secrets are covered ("6 secret values loaded"); the gap is for new keys.
- **Suggested fix:** treat every key as secret unless it is on a short list of non-secret keys (`SEED_ANCHOR_DATE`, `CUBEBI_ALLOWED_HOSTS`), and print the names it skipped as non-secret or too short.

### Notes
- **Capture file location.** No page says where to write captures. Written inside the repository, the "before" file lists itself half-written as untracked. A reviewer comparison then fails falsely, and `git add -A` would commit files holding key names and per-key hashes. Say "session scratch folder", or refuse an output path inside the work tree.
- **Multi-line `.env` values.** In the fingerprint, a continuation line made only of letters and digits followed by `=` (the last line of a base64 block) is recorded as a key name, in clear, in the capture and on the terminal. The secret check loads only the first line of such a value. No such value exists today.
- **Guards that pass on thin input.**
  - `--no-docker` on both captures passes with no reminder that Docker was not compared.
  - A capture that stopped half-way still passes the format test.
  - A failing `git diff HEAD` is hashed as empty (`2>/dev/null | sha`).
- **Self-tests.** All git calls use `-C` on the throwaway repository with global config off, and Docker is never called, so from a normal shell they cannot touch the real repository or stack. They do honour `GIT_DIR` and `GIT_INDEX_FILE` if exported (inside a git hook, for example), so unset those first.
- **Definitions.**
  - The builder definition has no `tools:` line, so "no sub-agents" is an instruction only.
  - The reviewer may run `docker inspect` and `docker exec` on `cubebi-*`. A bare `docker inspect` prints every container's environment. Say "named fields with `-f` only".
  - The reviewer's `curl` allowance does not exclude requests that change saved charts or dashboards.
- **Secret-check coverage.** Commit messages are not scanned. Values with an inline comment in `.env` never match. Compressed or UTF-16 files are not matched (raw bytes are, because of `--text`).
- **ADRs and site.** ADR 0017 records all ten rule changes. ADR 0016 changed only in its status line. `srcExclude` holds `plans/**` and `history/reviews/**`, the sidebar has no report link, and no page links to a plan or report as a site page.
- **Small mismatches.** The reviewer's gate P field list omits the template's "Containers and volumes". The build records other projects' volume names, which the plan's fingerprint sentence does not list.

## Part C. Gate P, scoped

The second pass's five should-fix items are folded in faithfully, and so are its four notes:
- S1: the "Order and conflicts" paragraph.
- S2: the rehearsal moved to after the checkpoint commit.
- S3: `.env` keys named by the plan, with per-key hashes.
- S4: the exemption limited to status, gate-log rows and filed reports.
- S5: the rules and guards added to the security tier.

### Blockers
None.

### Should fix

#### S1. "The review is approved" does not say that the approval must cover the commit that is merged
- **Where:** the standing instruction; loop steps 8 and 10; "Changes after G1"; the confirming-pass sentence.
- **Problem:** a standard-tier G1 returns "approve" with two should-fix items. A builder fixes them, changing code. The plan's step 8 implies a next reviewer pass, and "Changes after G1" requires one. The confirming-pass rule, the workflow (step 8 and "How a review runs" 5) and `CLAUDE.md` require one only for the security tier or after blockers. A session following the workflow merges fix-round code that no reviewer and no owner has read. This is the most common review outcome.
- **Suggested change:** add the merge condition "the pull request's head is the head of a range a reviewer approved; commits after it touch planning and record files only", checked with `git diff --name-only <approved head>..HEAD`. State that every fix round gets a scoped pass.

#### S2. The orchestrator can change the terms of its own delegation without the owner
- **Where:** "A change … to this page goes back through gate P"; the stop conditions.
- **Problem:** the orchestrator edits the operating model itself, and `CLAUDE.md` and the agent definitions through a builder. Gate P and a security-tier G1 then pass, and it merges. Dropping a stop condition or loosening a builder limit needs only the reviewer's agreement. The standing instruction is the owner's, but nothing reserves changes to it for the owner.
- **Suggested change:** add a stop condition: any change to the standing instruction, its stop conditions, the hard rules, the builder or reviewer limits, or the guard scripts' pass rules needs the owner's explicit agreement, recorded in the pull request.

#### S3. A declined "should fix" is now read by nobody before the merge
- **Where:** "it disputes a finding" against "every should-fix fixed or answered with a reason"; the reviewer definition's "do not reopen findings that were … answered with a reason".
- **Problem:** "disputes a finding" can mean any finding or, as in "Round limit and disputes", only a blocker. On the second reading the orchestrator answers a security-tier should-fix with "out of scope", the confirming pass is told not to reopen it, and the pull request merges. The "Review" section that lists what was declined used to be read by the owner before merging.
- **Suggested change:** say which reading holds. For example: declining a should-fix at the security tier, at G3, or any finding about data access is a dispute and goes to the owner; elsewhere the reason is recorded and the confirming pass may object to it.

#### S4. A broken limit or a failed guard is neither a merge condition nor a stop condition
- **Where:** loop step 5 ("if anything fails, the package goes back to a builder as a fix round"); the five merge conditions.
- **Problem:** the fingerprint reports that a builder committed, changed a `.env` key it was not allowed, or removed a volume; or a secret is found in a commit that was already pushed. The written response is a fix round. The owner is not told, although the second case needs a secret rotated, and both mean the instructions did not hold. Nothing says what happens to a review whose reviewer changed something.
- **Suggested change:** add "every fingerprint comparison for the package held" to the merge conditions. Add stop conditions for a sub-agent that broke a limit and for a secret that reached a pushed commit, a pull request or the site. Say that a review whose fingerprint failed is discarded and re-run.

#### S5. Two stop conditions cannot be applied as written
- **Where:** "when a step would delete data"; "the orchestrator has to attribute the change before accepting the result".
- **Problem:**
  - "A step" may mean only the orchestrator's own commands, or also a merged change such as a migration that drops a column on the live database at the next `up`. The plan template's own example package deletes rows.
  - "Attribute" has no method and no outcome when it fails. The orchestrator may not inspect other projects' containers, so in practice an unexplained disappearance is accepted.
- **Suggested change:** define the first as any command or merged change that removes or overwrites data in the live volumes, `backups/`, or git history on the remote (force-push, deleting a branch or tag). For the second, say what to compare (names and ages, as the build log describes), and that another project's container or volume which disappeared and cannot be attributed is reported to the owner.

### Notes
- **Wording left from before revision 4.**
  - The gate table still says G1 runs "before every pull request is handed to the owner".
  - Loop step 10 does not mention the stop conditions (the workflow does).
  - The fingerprint sentence speaks only of other projects' containers, while the build and the workflow include volumes.
- **Stacked pull requests under automatic merging.** A package branched from an unmerged package targets that branch. Nothing says the base is merged first and the dependent retargeted, so a dependent can be "merged" into a branch that is already in `main` and never reach it.
- **"CI is green" today means the docs deploy only.** "Never push straight to `main`" is an instruction, not a branch-protection rule. Turning on branch protection for `main` and the `phase-*` tags would make two of the conditions technical.
- **The model check rests on the report naming its model.** With the owner out of the merge path, the orchestrator should also record the agent type and model it actually started.

## Not verified
- `./scripts/rehearse-rebuild.sh` and both `--self-test` runs, as instructed. I relied on the orchestrator's reported results and on reading the code.
- Part B, B1's dirty-tree case, S1 and S2: by reading the scripts, because showing them needs files written.
- Part A S2, S4 and S7 end to end; S1 in a browser.
- The docs site build and its dead-link check, GitHub and Cloudflare settings, and CI.
- Whether the named `fable-reviewer` and `opus-builder` agents load with their tool restrictions.

## Repository state
- Commands were read-only and no files were created: yes.
- `git status --short` was empty before and after, and HEAD stayed at `05dc622`.
- Side effects, the same kind as `verify.sh`: a few rows in the query log and error lines in the `cubebi-cube` log from my probes, and `DELETE` on `running-query` with ids that do not exist.
- Two commands were outside the definition's list: `./scripts/check-secrets.sh` in scan mode (it only reads) and an inline Python scan of git history that printed counts only.
- The `.env` values were read into process memory by those two commands and by one `psql` probe that took the password through the environment. No value was printed.
