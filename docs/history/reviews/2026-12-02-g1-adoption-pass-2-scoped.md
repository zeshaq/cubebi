# Scoped pass after fix round 1 · 2026-12-02

> The reviewer's report, filed unchanged. It follows `2026-12-02-g3-confirm-g1-adoption-pass-1.md` and covers the
> commit range `255dd86..8bf92a6`.

**Verdict:** APPROVE (no blocker is open in `255dd86..8bf92a6`). One condition for merging without the owner is not met for this package as the rules are written; see S1.
**Model:** Fable 5.2 (`claude-fable-5-2`) · **Path:** fallback (a general-purpose agent following `.claude/agents/fable-reviewer.md`; the tool restriction was not enforced technically and was honoured by hand)
**Reviewed:** HEAD `8bf92a6` on `phase-0-review-fix-round`, tree clean.
- **Read in full:** the earlier report, `scripts/check-secrets.sh`, `scripts/agent-fingerprint.sh`, `scripts/verify.sh`, `web/server/index.js`, `cube/cube.js`, both agent definitions, `CLAUDE.md`, `docs/guide/workflow.md`, `docs/design/operating-model.md`, ADR 0017.
- **Read as diffs:** `docs/plans/README.md`, the configuration reference, architecture, build log and roadmap pages, and the plan from `a7af7e9` to `8bf92a6`.
- **`./scripts/verify.sh`:** 38 of 38.
- **Request-id probes:** six GET requests on 18450.
- **`./scripts/check-secrets.sh` in scan mode:** default; `--range origin/main..HEAD`; an empty range; a reversed range; a three-dot range; a missing env file.
- **Stack reads:** `docker ps`, `docker inspect -f`, `docker volume inspect -f` and `docker exec` on `cubebi-*` only.
- **Pull request text:** `gh pr view 2 -R zeshaq/cubebi`.
- **Not run, as instructed:** both `--self-test` runs and `capture`.

## Earlier findings

| ID | Closed? | Evidence |
|---|---|---|
| A-N1 | yes | `web/server/index.js:86-91` mints a UUID for every request and appends a valid caller id as a suffix. The file inside `cubebi-web` has the same SHA-256 as the tree. Probe: one caller id sent twice, failing then succeeding (400, 200) and the reverse, left two rows per id, one `error` and one `success`, each `<uuid>-<caller id>`. An id with a dot and a 65-character id were ignored. The three `verify.sh` failure checks pass by suffix (`verify.sh:123-127`). |
| B-B1 | yes | Default mode scans `git diff --cached`, `git diff HEAD` and every untracked, non-ignored file in full (`:247-272`). `--range` scans each commit against its first parent plus its message (`:231-246`). A missing env file, or one with no usable value, is exit 2 (`:212-222`); I ran `--env-file /nonexistent` and `/dev/null`, both exit 2. Three-dot and no-dot ranges are exit 2. The live range run gave 6 values loaded, 2 commits, 1088 lines in 16 files, 2 messages, exit 0. Workflow steps 6 and 9 say what is scanned and when. The dirty-tree case is by reading and self-test cases 6 and 7. One path that compares nothing remains: S3. |
| B-S1 | yes | By reading. A `cubebi-…` volume removed or changed is FAIL (`agent-fingerprint.sh:285-287`). A file removed or changed under `backups/` is FAIL (`:281-284`). With CHECK items the verdict is "NOT DECIDED … need the orchestrator's judgement", not "Rule holds" (`:326-331`). Self-test cases 9, 13 and 14 cover it. The live volumes are `cubebi-pgdata` and `cubebi-cubestore`, so they match the pattern. |
| B-S2 | yes | By reading. Hashes of `.git/config` and `.git/info/exclude`, and every non-sample hook from the default directory and `core.hooksPath`, are recorded (`:100-115`) and are FAIL for both roles (`:273-274`). Self-test cases 7 and 8 cover it. "No `git config`, no `git remote`, nothing under `.git/`" is in the builder definition, `CLAUDE.md`, the workflow and the plan. Live state: no hooks, no `hooksPath`, one remote. |
| B-S3 | yes | `docs/guide/workflow.md:109-110`: off-roadmap work stops for the owner; a task is added only on the owner's word, with a change-log line. |
| B-S4 | partly | Other containers are recorded with their state, and a state change is a WARN with names (`:183-192`, `:243-261`). Network names, and the networks of each `cubebi-…` container, are recorded. Two things are still unseen: a restart of another project's container (same ID, state stays `running`), and another project's container joined to `cubebi-net` (S5). The earlier suggested fix was applied as written. |
| B-S5 | yes | Every key is secret except `SEED_ANCHOR_DATE` and `CUBEBI_ALLOWED_HOSTS` (`check-secrets.sh:65`). Values under 8 characters are skipped and named. Live run: 6 loaded, 1 non-secret key named, none short. The key names in `.env` are a subset of `.env.example`. |
| B-notes | yes | A capture path inside the work tree or `.git` is refused (`:203-210`). Captures are written to a partial file and moved when complete; `compare` rejects a file without the end marker (`:232`). A failing `git diff HEAD` stops the capture. `--no-docker` is stated in the verdict. Quoted multi-line `.env` values are parsed in both scripts. Self-tests unset `GIT_DIR` and related variables. The builder has `disallowedTools: Agent, Task`. The reviewer's `docker inspect` and `curl` allowances are narrowed. Commit messages are scanned. Remaining edges are in the notes. |
| C-S1 | yes | Merge condition 1 reads the same in the plan (`:31-33`), workflow (`:33-35`), `CLAUDE.md` and ADR 0017 rule 10. The gate log has an "Approved head" column. A scoped pass after every fix round is in all four, both definitions and the template. |
| C-S2 | yes | "Remove or weaken … needs the owner's explicit agreement" is a stop condition in all four. The other half (adding a restriction goes through the security tier and is reported afterwards) is in the plan and the workflow only. That is an omission, not a contradiction. |
| C-S3 | yes | Declining a should-fix at the security tier, at G3 or about data access is a stop condition in all four. Elsewhere the reason is recorded, and the reviewer definition lets the scoped pass object. |
| C-S4 | partly | "Every fingerprint comparison held" is merge condition 4; a broken limit and a pushed secret are stop conditions; a review with a failed comparison is discarded and re-run. All four agree. The plan's loop step 5 was not changed (S6). |
| C-S5 | yes | The data condition names live volumes, `backups/` and remote history. Attribution is by names and ages, and what cannot be attributed goes to the owner. Same in all four. |
| C-notes | yes | The gate table says "before every pull request is merged". Loop step 10 names the stop conditions. Stacked pull requests are retargeted first. Rule change 11 and a known-gaps row record that branch protection is the owner's setting. The gate log records the agent type and model started. |

No should-fix was declined, so there was no reason to accept or object to.

## New blockers introduced by the fixes
None.

## New should-fix items

### S1. This package's failed fingerprint comparison has no written outcome except "stop and tell the owner"
- **Where:** plan `:36` and `:48` (condition 4 and the stop condition), plan `:131-133` (revision 6), the message of `b5180a9`.
- **Situation:**
  - The comparison after the fix-round builder reported two changed remote refs. `compare` treats a ref change as a failure (exit 1).
  - Condition 4 is "every fingerprint comparison for the package held", and the stop condition equates a failed comparison with a broken limit.
  - Read literally, this branch cannot be merged without the owner. Nothing lets the orchestrator clear a failed comparison it attributes to itself.
  - Revision 6 says such a failure "has to be explained", without saying to whom. A later session can read that as permission to explain a failure away.
  - A moved remote ref is also exactly what a builder that pushed would leave.
- **Evidence:** git agrees with the attribution. `origin/roadmap-and-records` is at `4641384` (the head of pull request #2) and `origin/main` is at `255dd86` (GitHub's merge commit). I did not see the captures.
- **Suggested fix:** tell the owner and record the outcome in the pull request before merging this branch. In the plan, say that only the owner accepts an explanation for a failed comparison.

### S2. Revision 6's restriction is in the plan only
- **Where:** `docs/guide/workflow.md:134-135` and `:204-206`; `CLAUDE.md`, "Review gates".
- **Situation:** both still say only that nothing writes to the tree or the stack during a review. A session that follows `CLAUDE.md` and the workflow pushes a record commit while a builder runs, and the same failed comparison comes back.
- **Suggested fix:** carry "no push, fetch or merge while any sub-agent runs" into both through a builder, and report it to the owner as an added restriction.

### S3. `check-secrets.sh --range` passes on a range that selects no commits
- **Where:** `scripts/check-secrets.sh:234-246`.
- **Situation:** base and head swapped, or `origin/<branch>..HEAD` typed after the push. Merge condition 3 is then met by a run that compared nothing.
- **Evidence:** `--range HEAD..HEAD` and `--range HEAD..origin/main` both print "scanned 0 commits … no secrets found" and exit 0.
- **Suggested fix:** exit 2 when the range is empty and no file is named, and add a self-test case.

### S4. The phase page puts tasks 0.8.3 and 0.8.4 in pull request #2, which merged before they were done
- **Where:** `docs/roadmap/phase-0-foundations.md`, the 0.8 table and the last change-log line ("fixed in the same pull request").
- **Situation:** pull request #2 merged at head `4641384`. The N1 fix and both ticks are in `b5180a9` on this branch. A reader looking for the N1 fix in #2 will not find it.
- **Related gap:** no file in the repository records that #1 and #2 were merged with B1 open on the owner's word, or that a comparison failed. Only the text of #2 and the message of `b5180a9` do.
- **Suggested fix:** name the pull request that carries this branch, and add both facts to the review outcome in the build log. These are orchestrator-editable records.

### S5. Another project's container joined to `cubebi-net` leaves both captures identical
- **Where:** `scripts/agent-fingerprint.sh:177-194`.
- **Situation:** `docker network connect cubebi-net <other container>`. That container can then reach `cubebi-db`, Cube and the internal query-log endpoint. Only the attachments of `cubebi-…` containers are read, so nothing changes for either role.
- **Suggested fix:** record the members of each `cubebi-…` network with `docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}'`, which reads this project's network only. Make a change a failure for a reviewer.

### S6. The plan's loop step 5 still sends every failure back as a fix round
- **Where:** `docs/design/operating-model.md:124-126`, against its own stop condition (`:48`) and workflow step 5 (`:125-128`).
- **Situation:** a session following the plan's loop sees a comparison that shows a builder committed, and sends it back as a fix round without telling the owner. This is the sentence the earlier C-S4 quoted.
- **Suggested fix:** copy the workflow's step 5 wording into the plan.

## Notes
- **Records of the owner's decision.** The text of pull request #2 describes it accurately: it names the open blocker, quotes the owner, and says the fix follows in the next pull request. Both merges went through pull requests (`fdd957d`, `255dd86`). The timeline fits: `cubebi-web` was recreated at 21:54, #2 merged at 21:57, both commits were made at 22:00.
- **`compare` output for added records.** `read` with a tab separator collapses the empty "before" field, so the new value lands in the wrong variable. "new: …" lines never show their detail, and a change from an empty value prints reversed. No pass or fail decision depends on it.
- **Malformed `.env`.** In an unquoted multi-line value, a line of letters and digits ending in `=` is still taken as a key by both scripts, and its name is printed. After an unterminated quote, later keys are not loaded separately. Compose does not accept such a file, so this is theoretical today.
- **Outside both guards.**
  - `--range` does not scan annotated tag messages or file names.
  - Encoded forms of a value (base64, URL-encoded) do not match.
  - The fingerprint does not see the user-level git config (`core.hooksPath`, `url.insteadOf`); only the "nothing outside the repository" instruction covers it.
- **Plan wording narrower than the script.** The plan's fingerprint paragraph omits network records and says "removed" under `backups/`, where the script also fails on "changed". The script is the stricter one.
- **Same file twice.** `compare <file> <same file>` passes as identical; a guard on equal paths would be cheap.

## Not verified
- Both `--self-test` runs and `capture`, as instructed. I read the self-tests; the assertion counts match the reported 43 and 41. B-S1, B-S2, the refusal of in-tree captures and the truncated-capture check are by reading.
- The orchestrator's capture files and the failed comparison's output.
- `./scripts/rehearse-rebuild.sh`, the docs site build, CI, and GitHub settings.
- Whether the named agents load, and whether `disallowedTools` takes effect.
- The secret check on a dirty tree, because that needs a file written.

## Repository state
- Commands were read-only and no files were created: yes.
- `git status --short` was empty before and after; HEAD stayed at `8bf92a6`.
- Side effects were of the same kind as `verify.sh`: query-log rows and Cube log lines from `verify.sh` and my six probe requests.
- Commands outside the definition's list:
  - allowed by the brief: `check-secrets.sh` in scan mode, and `gh pr view 2 -R …` (run from `/`);
  - my own, all reads: `git rev-parse --git-path`, `bash -n`, `sha256sum`, `docker ps`, `docker volume ls` and `docker network ls` filtered to `cubebi` names, `docker volume inspect -f`, and an inline Python that printed `.env` key names only.
- `.env` values were read into process memory by `check-secrets.sh` and `verify.sh`. None was printed.
