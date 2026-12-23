# Test and tooling reference

Use this page to choose a test slot, configure an isolated copy and look up script options, checks and exit codes.
Document new tests, guards and script settings here in the same pull request. Settings for the running stack belong in the [configuration reference](/reference/configuration).

The [source builder pool](/guide/workflow#source-builders-and-test-workers) has 20 worktrees for code changes. Only the numbered test worktrees use the slot resources below.

## Slots

Up to nine builders work at once, one per slot ([ADR 0027](/decisions/0027-parallel-builders), [ADR 0042](/decisions/0042-nine-slots-and-building-ahead),
[Parallel packages](/guide/workflow#parallel-packages)). `CUBEBI_SLOT` (one digit, 0 to 9) names the slot of every
slot-aware script: `rehearse-rebuild.sh` (also `--slot N`), `verify.sh`, `test-api.sh` and `tests/api/lib.mjs`, `test-ui.sh`,
`seed-demo.sh`, `seed-users.sh`, `test-restore-runbook.sh`, `test-migrations.sh`, `test-keycloak.sh`, `test-realm.sh`,
`test-proxy.sh`, `run-kimi.sh` (also `--slot N`), `agent-fingerprint.sh capture` (`--slot N`) and the docs build
command of `CLAUDE.md`. **The binding** (`scripts/slots.sh`): the tree a script lies in decides its slot (the main
checkout is slot 0; `<repo>-slotN`, a linked worktree of the same repository, is slot N; a copy folder
`cubebi-rehearsal-XXXXXX` is slot 0 and `cubebi-rehearsalN-XXXXXX`, which must lie in a folder named `slotN`, slot N),
and `CUBEBI_SLOT` must equal it; anything else is refused (exit 2, `slot: refused: …`) before the script does anything.
Unset means slot 0 only in the main checkout and only while no slot worktree exists (`git worktree list`); in a slot
worktree, in a copy folder, and in the main checkout while a slot worktree exists, unset is refused. A worktree has no
`.env`: `check-secrets.sh`, `agent-fingerprint.sh` and `verify.sh` (for the live prefix) read the main checkout's.
`./scripts/slots.sh --table [N]` prints the table; `./scripts/slots.sh --self-test` proves the binding, every
slot-aware script's refusals and the test scripts' cleanups (TMPDIR; planted `cubebi-slottest…` dummies, removed).
`CUBEBI_SLOT_TEST_PREFIX` is refused by the binding outside that self-test's throwaway repository. The fingerprint
script is run by the orchestrator as a copy exported from `origin/main` (with `slots.sh` beside
it) and proved by hash, into its own scratch folder outside every `<scratch>/slotN`; such a copy lies in no repository
and binds to the slot of its `--repo` folder ([Guard script options](#guard-script-options)). Every slot's scratch
folder is `<scratch>/slotN`, slot 0's `<scratch>/slot0` included (a slot-0 builder's `TMPDIR`); the orchestrator's own
files (its guard copies `<scratch>/fp-slotN`, the captures and the slot log `<scratch>/slot-state.log`) lie outside
every one of them. The list of slots is written once, in `scripts/slots.sh` (`tests/api/lib.mjs`, which cannot source
shell, has its own, and the self-test compares the two). The self-test also looks in `scripts/*.sh` and `tests/api/lib.mjs` for the
forms in which scripts counted to three before, and for a subnet pattern without its closing dot, and fails on one unless
the line carries the mark `not a slot count`. A count written in another way, such as a list of all ten slots, it does not find.

| What | Slot 0 (the main checkout) | Slot N (1 to 9) |
|---|---|---|
| Checkout | the repository | the worktree `<repo>-slotN` beside it, fixed (created once with `git worktree add --detach`, kept) |
| Scratch folder | `<scratch>/slot0` (a slot-0 builder's `TMPDIR`; the scripts do not require the name in slot 0) | `<scratch>/slotN` (rehearse-rebuild.sh and real Kimi runs refuse any other `TMPDIR` in slot N; in every slot both refuse a `TMPDIR` that is the main checkout, a slot worktree, one of their parents, or inside one). |
| Copy (`rehearse-rebuild.sh`) | project `cubebi-rb`, containers, volumes and images `cubebi-rb-…`, folders `cubebi-rehearsal-XXXXXX`, ports `18550` to `18556`, subnet `10.246.11.0/24` | project `cubebi-rbN`, `cubebi-rbN-…`, folders `cubebi-rehearsalN-XXXXXX`, ports `18550+10N` to `18556+10N` (`1856x` in slot 1 to `1864x` in slot 9), subnet `10.246.(11+20N).0/24` (`.31` to `.191`) |
| Test families | `cubebi-migtest-…` (`10.246.12.0/24`), `cubebi-kctest-…` (`.13`), `cubebi-proxytest-…` (`.14`), `cubebi-kimitest-…` (`.17`, `.18`), `cubebi-selftest-…`, `cubebi-rrtest-…`, `cubebi-apitest`, `cubebi-apitest-sessions`, `cubebi-apitest-matrix`, `cubebi-apitest-roles`, `cubebi-apitest-audit`, `cubebi-apitest-viewas`, `cubebi-uitest` (and its image `cubebi-uitest:local`), `cubebi-hooktest`, `cubebi-docs-build` | the same names with N after the family (`cubebi-kctestN-…`, `cubebi-apitestN`, `cubebi-apitestN-sessions`, `cubebi-apitestN-matrix`, `cubebi-apitestN-roles`, `cubebi-apitestN-audit`, `cubebi-apitestN-viewas`, `cubebi-uitestN`, `cubebi-hooktestN`, `cubebi-docs-buildN`), subnets third octet + 20N (`32` to `198`) |
| Containers a builder starts by hand | `cubebi-selftest-<check>` | `cubebi-selftestN-<check>`. The family is for these: no script creates them or cleans them up, so the builder removes them with their volumes (`docker rm -fv`). A name in no row, such as `cubebi-unitN-…`, fails the comparison of another slot's review |
| Self-test dummies | `cubebi-slottest-…` (test-prefix mode, `CUBEBI_SLOT_TEST_PREFIX`) | `cubebi-slottestN-…` |
| Kimi | none (D-1.1-p10: `--build`, `--seed-login`, `--smoke`, `--package`, `--check` and `--discard` refused) | only in slots 1 to 3; in slots 4 to 9 none, and the same forms are refused: run `cubebi-kimi-runN`, helpers `cubebi-kimi-helperN-…`, network `cubebi-kimi-netN` (`10.246.(16+20N).0/24`: `.36`, `.56`, `.76`), volumes `cubebi-kimi-homeN` and `cubebi-kimi-guardN`, image `cubebi-kimiN:local` labelled with that slot's `HEAD:kimi` |

A name in no row follows the rules of before (the fingerprint treats it as it did). A tree from before task 1.1.8 knows
only `1855x`, so its rehearsal and `--upgrade-from` run in slot 0; one from before task 1.1.13 knows the slots
up to 3, so they run in slot 0, 1, 2 or 3. A clone without slot worktrees cannot run Kimi.

## Script environment variables

| Variable | Default | Used by |
|---|---|---|
| `CUBEBI_SLOT` | unset: slot 0, only in the main checkout while no slot worktree exists | Every slot-aware script ([Slots](#slots)): it must be the slot of the tree the script lies in; refused otherwise (exit 2). Exported by each script to what it starts (the trees' own scripts, the Node containers of `test-api.sh`) |
| `CUBEBI_SLOT_TEST_PREFIX` | unset | The self-tests only (`slots.sh --self-test`): `cubebi-slottest-` or `cubebi-slottestN-` in place of `cubebi-` at the start of every test-family and copy name; the test scripts' `--cleanup-only` is refused without it. The binding refuses it (exit 2, before anything runs) unless the script lies in the self-test's throwaway repository (`<TMPDIR>/cubebi-slottest.XXXXXX/repo` or its worktrees), so a real checkout or copy folder never builds or looks for `cubebi-slottest…` names |
| `CUBEBI_URL` | `http://127.0.0.1:18450` | `verify.sh`, `seed-demo.sh`, `test-api.sh` and `test-restore-runbook.sh` (the last two accept only a copy's address unless `CUBEBI_TESTS_ALLOW_LIVE=1`; see [API tests](#api-tests) and [Restore runbook test](#restore-runbook-test)). `seed-demo.sh` takes from it only the container prefix, as `test-api.sh` does: `http://127.0.0.1:1855x` a copy (`cubebi-rb`; in slot N only `18550+10N` to `18559+10N`, `cubebi-rbN`), `http://127.0.0.1:18450` the stack (`cubebi`, only from the main checkout: in a slot worktree or a copy folder it is refused, the default included), anything else refused (exit 2); see [Demo dashboard](/reference/configuration#demo-dashboard-seed-demo-sh). `test-ui.sh` takes the slot's copy when it is unset, accepts only that address, and refuses the live one always ([Interface checks](#interface-checks-test-ui-sh)). `verify.sh` refuses (exit 2) a prefix and addresses that are not exactly the live stack's or exactly its slot's copy's |
| `CUBE_URL` | `http://127.0.0.1:18451` | `verify.sh` |
| `CUBEBI_ADMIN_URL` | `http://127.0.0.1:18456` | `verify.sh`: the proxy's admin listener (Keycloak's admin console); a copy's is `http://127.0.0.1:18556` |
| `CUBEBI_PREFIX` | `cubebi` | `verify.sh` and `seed-users.sh` (container name prefix). `seed-users.sh` refuses (exit 2, before any Docker command) the prefix `cubebi` without `--live`, `--live --unforced` (and `--unforced` for `cubebi` in any form), and `--live` with any other prefix. `test-api.sh`, `test-ui.sh`, `test-restore-runbook.sh` and `seed-demo.sh` derive the prefix from `CUBEBI_URL` and refuse a `CUBEBI_PREFIX` that disagrees |
| `CUBEBI_SUBNET` | `10.246.10.0/24` | `verify.sh` |
| `CUBEBI_ENV_FILE` | the main checkout's `.env` (the `.env` beside `verify.sh` there; in a slot worktree, which has none, the main checkout's), for the prefix `cubebi` only | `verify.sh`: the env file the old SQL password (`CUBEJS_SQL_PASSWORD`, if it still has one), the Keycloak administrator's and the two database passwords of the privilege check, and every secret value of the log check are read from. For any other prefix (a copy) with no `CUBEBI_ENV_FILE`, or with one that is not in the folder the copy's `<prefix>-db` container was started from (its Compose `working_dir` label; links resolved), the first SQL protocol check and the Keycloak checks that need a secret fail, the file is not read and no password from it is sent. `KEEP=1` prints it as the copy's own `.env`, and the rehearsal sets it for its own run. `seed-users.sh` reads `KEYCLOAK_ADMIN_PASSWORD` and `DEMO_USERS_PASSWORD` from it under the same rule (refusing, exit 2, instead of failing a check) |
| `CUBEBI_EXPECT_HOSTS` | `0` | `verify.sh`. `1` says the proxy must have a `CUBEBI_ALLOWED_HOSTS` list: an empty or unreadable one fails the two checks of listed names instead of skipping them. A prefix other than `cubebi` (a copy) implies it. The rehearsal and CI set it, and write the two made-up names `alpha.rehearsal.example,beta.rehearsal.example` into the `.env` they generate |
| `CUBEBI_EXPECT_REFERENCE` | `0` | `verify.sh`. `1` turns a sample-data fingerprint that differs from the reference into a failure. The rehearsal sets it when it seeds with the reference anchor `2026-12-02` |
| `CUBEBI_EXPECT_TREE` | `0` | `verify.sh`. `1` turns a difference between the files of `cube.js` and `cube/model/` inside `<prefix>-cube` and `<prefix>-cube-refresh` and those of the tree `verify.sh` runs from (file list and SHA-256, both ways) into a failure; otherwise it is an information line (a branch's `verify.sh` run against a stack that runs another commit). The rehearsal, CI and the orchestrator's deploy (loop step 10) set it. The other deployed-configuration checks (no bind mount except `db/init`, and no volume not named `<prefix>-…`; both Cube containers run `<prefix>-cube:local`; every container started from a `cubebi-…:local` image runs the id its tag names now) fail whatever it says |
| `CUBEBI_TESTS_ALLOW_LIVE` | unset | `test-api.sh` and `test-restore-runbook.sh`. `1` also accepts the live address (`http://127.0.0.1:18450`; never `localhost`, since plan 1.3 package 0). Only the owner may ask for it on this host, because the tests write (the restore test removes and restores the saved content); CI sets it for the runner's own throwaway stack. `test-ui.sh` ignores it: nothing opens the live address there |
| `CUBEBI_RESTORE_CASES` | all: `success,second,unset,unreadable,wrong-dump,damaged,earlier,refused,undo,older,two,kc-success,kc-second,kc-unset,kc-unreadable,kc-damaged,kc-undo,kc-handmade,kc-newer` | `test-restore-runbook.sh`: run only these cases, in the fixed order (for example one failure case at a time against an older text of the runbook). The group names `app` and `kc` stand for all the app database's cases and all the Keycloak database's; CI's two jobs name the groups, so a new case runs there too, and the self-test fails when the two lists in `ci.yml` together are not every case |
| `DEMO_USERS_PASSWORD`, `KEYCLOAK_ADMIN_PASSWORD` | unset | `seed-users.sh --from-environment` only (the tests): the two passwords from the environment instead of the env file |
| `CUBEBI_TESTS_DIR` | `tests/api` of the script's tree | `test-api.sh`: the folder of the test programs to run (for example a scratch copy with a deliberately broken assertion). It must hold exactly the programs and libraries of the script's table ([API tests](#api-tests)), or the run is refused (exit 2) |
| `CUBEBI_UI_TESTS_DIR` | unset: `tests/ui` of the script's tree | `test-ui.sh`: a scratch copy of `tests/ui` under `TMPDIR`, for trying a deliberately broken check. Its last line then says "a part, not the whole run". The image is built from the tree's own Dockerfile all the same, and the rehearsal unsets it |
| `CUBEBI_INTERNAL_TOKEN_LENGTH` | set by `test-api.sh` | The API tests: the length of the stack's internal token, for the "wrong token of the same length" case. `test-api.sh` reads it from `<prefix>-platform` and passes only the length, never the value |
| `KEEP` | `0` | `rehearse-rebuild.sh` (1 leaves the copy running and prints the six variables above for it, `CUBEBI_URL` to `CUBEBI_ENV_FILE`, with `CUBEBI_SLOT`; `rehearse-rebuild.sh --remove` with the same slot and `TMPDIR` removes it; `--quick` needs it, see [The quick copy](#the-quick-copy)) |
| `TMPDIR` | `/tmp` | `rehearse-rebuild.sh` (where the copy's folder `cubebi-rehearsal-XXXXXX`, in slot N `cubebi-rehearsalN-XXXXXX`, is made; `--worktree` refuses to run when it is unset, and every mode but `--self-test` refuses, before anything else runs, a `TMPDIR` that is the repository, one of its parents or inside it, or, in any slot, the main checkout, a slot worktree (`<main>-slot1` to `-slot9`), one of their parents or inside one; in slot N it must be set and be the slot's scratch folder, a folder named `slotN`; the folder it lies in holds the tickets, `<scratch>/tickets`; the free space of `TMPDIR` and of Docker's data folders is checked, see [Rehearse without risk](/runbooks/rebuild#_7-rehearse-without-risk)), `slots.sh --self-test` and `check-clean-merge.sh --self-test` (their throwaway repositories `cubebi-slottest.XXXXXX` and `cubebi-cleanmerge-selftest.XXXXXX`; removed), `agent-fingerprint.sh --self-test`, `check-secrets.sh --self-test`, `rehearse-rebuild.sh --self-test` (where the throwaway repository or folders are made; removed afterwards), `test-migrations.sh` (its folder `cubebi-migtest.XXXXXX` of test-only migration files; removed afterwards), `test-restore-runbook.sh` (its folder `cubebi-rrtest.XXXXXX` for the unreadable, damaged, newer and other-install dumps, and `cubebi-rrtest-selftest.XXXXXX` for `--self-test`; removed afterwards), `test-realm.sh` (one file `cubebi-kctest-oidc-stderr.XXXXXX`, in slot N `cubebi-kctestN-oidc-stderr.XXXXXX`, the stderr of case D's runs; removed when it exits), `test-ui.sh` (required: the screenshots' folder `cubebi-ui-shots.XXXXXX`, in slot N `cubebi-ui-shotsN.XXXXXX`, kept, or the one `--shots` names, which must lie under it; refused, before any Docker command, under the same rules as `rehearse-rebuild.sh`, and in slot 0 also a folder named `slot1` to `slot9`; run from a rehearsal's copy folder, which does not know the main checkout, only the folder's name is checked; `cubebi-uitest-selftest.XXXXXX` for `--self-test`, in `/tmp` when it is unset, removed), `run-kimi.sh` (required, never the repository, inside it or a parent of it, nor the main checkout or a slot worktree or inside one; for a real run in slot N, the slot's scratch folder `slotN`: the run folder `kimi-<UTC time>-XXXX`, kept; `--build`'s export `cubebi-kimi-build.XXXXXX`, removed; the self-test's `cubebi-kimitest.XXXXXX`, removed). `verify.sh` uses none: it creates no file or folder anywhere, also with `--self-test` |

### Guard script options

The two guard scripts used by the orchestrator ([How we work](/guide/workflow#guards)) take options rather than
environment variables. Both read `.env` but never print or store a value.

| Script | Option | Default | Meaning |
|---|---|---|---|
| `agent-fingerprint.sh` | `capture <file>` | | Write a fingerprint of the repository and the stack to the file. The file must be outside every work tree (the scratch folder); a path inside one is refused with exit 2. The file is written only when the capture is complete, and ends with an end marker. Capture format `v8` (plan 1.1 package 8; a capture of another version, `v7` included, is refused). It records how it was taken (`meta`: the repository, slot, main checkout, env file, Docker and slot log, and a SHA-256 of the script file and one of the `slots.sh` it sourced, so a pair taken by different code fails the comparison); git's refs, stash and `.git/` files; **every worktree** of the repository (`git worktree list`), labelled with its slot (0 the main checkout, N `<repo>-slotN`, `x-<hash>` any other), with its path, HEAD, branch, status, a hash of `git diff HEAD`, hashes of untracked files, the index (`index <slot> (none)` or a SHA-256 of `git diff --cached`, with a `staged` record per staged path), and its `.git` entry (`gitentry <slot> file:<SHA-256>` for a linked worktree's `.git` file, which names the git folder every git command there uses; `folder` for the main checkout); the main checkout's `.env` key hashes, `backups/` and research snapshot; the slot log (`--slot-log`: its length, hash and each line); the `cubebi-…` containers, volumes and networks, each with the slot the closed table of `scripts/slots.sh` gives its name, the names of the containers attached to each `cubebi-…` network, the names and states of other projects' containers; and the names of the live containers: those read from the main checkout's `docker-compose.yml` joined with every existing container whose Compose project label is `cubebi`, with a `live-unreadable` record for each service line or `container_name` value the parser cannot read, and a `live-label` record marking each name that comes from the label |
| | `--slot N` | `CUBEBI_SLOT` | The slot of the sub-agent being watched. It must be the slot of the `--repo` folder (the slot binding; no default while a slot worktree exists); `CUBEBI_SLOT`, if set, must equal it |
| | `--slot-log <log>` | none | The orchestrator's slot state log (`<scratch>/slot-state.log`). Without it every other slot counts as quiet |
| | `slot-event <log> <slot> <event> <what>` | | Append one line to the slot log: UTC time, slot (one digit, 0 to 9), event (`agent-start`, `agent-end`, `orch-start`, `orch-end`) and a short text, and print the log's event count. Refused (exit 2, nothing appended): a start while the slot has one open, an end that does not match the slot's open start, a log with a line that is not an event or that does not end with a newline, a text with a control character |
| | `compare <before> <after> --role reviewer` or `--role builder` | | Print every difference and a verdict; exit 1 if the role's rule is broken. It prints the event count of both logs, each other slot's state at the "before" capture (idle, or busy since which event and when) and whether it was quiet during the run, the events of the window, and before the verdict the number of items of each other slot (`Items of slot N: X (F failure(s), C to check)`). A slot whose state could not be read as quiet or busy counts as quiet, so its changes fail. **Its own slot** (the captures' `--slot`): for a reviewer, any change fails; for both roles, a change to the `meta` records (another repository, slot, option, or copy of the script or `slots.sh`), to HEAD, the branch or the `.git` entry of its worktree, a ref, the stash or the `.git/` files fails, and so does a container that is not a `cubebi-…` container joining a `cubebi-…` network. For a builder, a staged change where the "before" capture had nothing staged (`git add`, `git rm` or `git mv`), or a path newly staged when something was already staged (any other change to what was already staged is listed for judgement), a `cubebi-…` volume of its slot or of no slot removed or recreated, a file removed or changed under `backups/`, a changed `.env` key not named in `--allow-env`, or a live container (named in the "before" capture's list) that appeared, changed, was recreated, stopped or removed, fails, and so does a container of Compose project `cubebi` that appeared or disappeared between the captures; for both roles, so does an empty or unreadable list of live containers in the "before" capture when Docker is compared, and a `live-unreadable` record in the "before" capture. **Another slot**: quiet, any change to its worktree, index, `.git` entry, branch refs, copy or test objects, or a worktree, branch or remote-tracking ref of it added or removed, fails; not quiet, each is a CHECK item with its old and new value (exit 0, "NOT DECIDED"). A branch belongs to the slot whose worktree has it checked out in either capture, and `refs/remotes/origin/<branch>` with it; `main`, `origin/main`, `origin/HEAD`, tags and a ref of no slot that changed fail; so does any change to a worktree of no slot. A volume that is not throwaway (live, `cubebi-kimi-home…`, `cubebi-kimi-guard…`) removed or recreated fails whatever the slot; a throwaway volume of a slot that was not quiet is a CHECK item. The "after" slot log must begin with the "before" log byte for byte, with every line well formed, or the comparison fails. For both roles, a one-shot container (`cubebi-migrate`, `cubebi-db-setup`, `cubebi-realm`) found in the "after" capture in any state other than `exited` fails. Other projects' containers, volumes and networks that changed are a warning with their names, never exit 1. The same file given twice, a capture without the end marker, or one of another format version is rejected (exit 2) |
| | `--allow-env KEY1,KEY2` | none | With `--role builder`: `.env` keys allowed to change. Kept for the orchestrator's own capture pairs around a deploy; a builder comparison is run without it (a builder never writes the live `.env`) |
| | `--repo <path>`, `--env-file <path>` | this tree, the main checkout's `.env` | What to fingerprint. The orchestrator always names `--repo` (the watched slot's worktree; the main checkout for slot 0) and runs copies of the script and `slots.sh`, exported side by side from `origin/main` into a folder of its own scratch folder outside every `<scratch>/slotN` (`git -C <worktree> show` of each file's blob at `refs/remotes/origin/main`, the approved code as last fetched), never the script in the slot's worktree, which that slot's builder may change. The export stops (exit 1) at the first file that fails, and each copy is proved: `git hash-object --no-filters` of the copy must equal `git -C <worktree> rev-parse refs/remotes/origin/main:scripts/<file>`; the line is in `CLAUDE.md`'s commands block and under [Guards](/guide/workflow#guards). The script refuses (exit 2) when the `slots.sh` beside it is missing, empty, unreadable or does not define the binding or the list of slots. A capture, an event and a comparison count only with their output line (`captured N records`, `holds N event(s)`, and the verdict `Rule holds`, `NOT DECIDED` or `RULE BROKEN`), never by exit status alone. Such a copy lies in no repository and binds to `--repo`'s slot; without `--repo` it is refused (its own folder is no checkout) |
| | `--no-docker` | Docker included | Leave out containers, volumes and networks (both captures must match; the verdict then says Docker was not compared) |
| `check-secrets.sh` | *(no mode option)* | | Before a commit: the added lines of the changes against `HEAD` (staged and unstaged) and every untracked file that is not git-ignored, in full |
| | `--range <base>..<head>` | | Before a push: the added lines of every commit in the range (against its first parent) and every commit message, instead of the working tree. A range that selects no commits (base and head swapped, `HEAD..HEAD`) is exit 2 unless files are named |
| | `[files...]` | none | Also scan whole files, such as pull-request text or review records, in either mode |
| | `--repo <path>`, `--env-file <path>` | this repository, the main checkout's `.env` (in a linked worktree, which has none, the `.env` of the checkout whose `.git` holds it) | Where to read changes and secret values |
| | `--allow-no-env` | off | Check token shapes only when the env file is missing or yields no secret value. Without it, that is exit 2 |
| | `--values-file <path>` | none | More secret values besides the env file's, one per line (lines shorter than 8 characters skipped); a file that cannot be read is exit 2. `scripts/run-kimi.sh` fills one (mode 600, deleted after the scan) with the token fields of Kimi's own sign-in |
| both | `--self-test` | | Prove the script on a throwaway repository and a fake env file (the fingerprint's also with throwaway worktrees of several slots, 7 and 9 among them, and a slot log: among others a copy of the script outside any repository bound to `--repo`'s slot and refused for a mismatch, a pair taken by changed code, a slot's branch and remote-tracking ref deleted with and without that slot's event, and a worktree's `.git` file changed in its own, a quiet and a busy slot) |
| `check-clean-merge.sh` | `<approved head> <head>` | | Merge condition 1's second limb (plan 1.1 package 8, L8). Read-only (no ref, nothing in a work tree; `git merge-tree --write-tree` writes only loose objects). Exit 0 and one line `CLEAN-MERGE: PASSED (…)` when all hold: walking first parents from `<head>` reaches `<approved head>`; every commit on the walk that is not a merge touches only the record paths (`docs/history/build-log.md`, `docs/history/reviews/**`, `docs/roadmap/**`, `docs/plans/**`); every merge has exactly two parents, a tree equal to the one `git --attr-source=<second parent> merge-tree --write-tree` computes for its parents with no conflict, no path but the record paths changed on both sides since the merge base (a `git diff` of either side that fails fails this condition), and a second parent that is an ancestor of `origin/main`; the newest merge's second parent is the `origin/main` tip; and `<head>` contains that tip. Otherwise exit 1 and `CLEAN-MERGE: FAILED (condition <n>: …)` naming the first that failed; exit 2 on usage, a name that is no commit, or no `origin/main` |
| | `--self-test` | | The conditions in a throwaway repository (`TMPDIR`): clean merges of disjoint files and of union record files pass; a hand edit, a conflict, a shared path, an octopus, a merge of a branch that is not on `main` (also followed by a merge of the tip), a newest merge that is not of the tip, a head behind `main` (no merge), a non-record commit, a broken first-parent chain and a `git diff` that fails in condition 3b fail; the union attributes of the second parent decide, not the folder's, in both directions |

`check-secrets.sh` treats every `.env` key as secret except the non-secret keys `SEED_ANCHOR_DATE` and
`CUBEBI_ALLOWED_HOSTS`. It removes an inline comment (` # …`) after an unquoted value and the quotes around a quoted
value, reads a quoted value that spans lines line by line, and also matches the password inside a URL value
(`scheme://user:password@host`). Values shorter than 8 characters are skipped, because they would match ordinary
text. It prints how many secret values it loaded, the names of the keys it skipped (non-secret, or empty or too
short), and how many lines and files it scanned. It also looks for JWTs, Anthropic and GitHub tokens and PEM
private-key headers, and for an `.env` file among the paths a commit would contain. Exit codes for both scripts:
0 pass, 1 rule broken or secret found, 2 usage or runtime error (for `check-secrets.sh` also: no secret value could
be loaded).

### The quick copy

`./scripts/rehearse-rebuild.sh` has these forms. Each takes `--slot N` or `CUBEBI_SLOT`, and `KEEP=1` to leave the copy
running ([Rehearse without risk](/runbooks/rebuild#_7-rehearse-without-risk)).

| Form | What it does | Last line |
|---|---|---|
| `[ref]`, `--worktree` | A full rehearsal of a commit (default `HEAD`) or of the working tree | `REHEARSAL PASSED.` or `REHEARSAL FAILED.` |
| `--upgrade-from <ref> [ref or --worktree]` | The same, after an upgrade from `<ref>` | the same |
| `--quick --since <commit> [ref or --worktree]`, only with `KEEP=1` | A quick copy for a fix round that changed only page code since `<commit>`: export, build, start, both seeds, `verify.sh`, and nothing more. Not a rehearsal | `QUICK COPY READY (no rehearsal; since <commit>: N changed path(s), page code only).` with exit 0, `QUICK COPY FAILED.` with exit 1; the `KEEP=1` block follows, without a test command after a failure |
| `--remove` | Removes the slot's kept copy | `The rehearsal copy is removed.` or "No rehearsal copy found …" |
| `--self-test` | The script's own checks, no Docker | `Self-test passed.` |

**What a quick copy accepts.** The script compares every file of the commit with the target: path, kind and executable
bit, and the bytes as they lie (`git hash-object --no-filters`). For `--worktree` the target is the list the export uses,
untracked files included. A moved file counts with both its paths. The table is a constant of the script
(`QUICK_TABLE`); no option and no variable changes it. The first row that matches decides:

| Verdict | Paths |
|---|---|
| Refused | any `.gitattributes` or `.gitignore`; in `web/client/src/`: `api.js`, `AuthViews.jsx`, `App.jsx`, `main.jsx`, `ui/Shell.jsx`, `ui/NoAccess.jsx`, `components/viewAs.js`, `ui/ViewAsPanel.jsx`, `ui/ViewAsBanner.jsx`, `components/reportQuery.js` (the session, sign-in, the CSRF token and the decisions by role, or a view-as context); `docs/runbooks/**`, `docs/guide/workflow.md`, `docs/design/operating-model.md`, `docs/reference/versions.md`, `docs/.vitepress/**`, `docs/package.json`, `docs/package-lock.json` |
| Allowed | `web/client/src/**`, `web/client/public/**`, `tests/web/**`, `tests/ui/pages/**`, files ending in `.md` under `docs/` |
| Refused | everything else |

A client file that comes to hold the session, a view-as context or a decision by role joins the refused rows in the
package that adds it.

**Refused with exit 2**, the path or the reason named, before anything is exported or an earlier copy is touched: a
refused path; no changed path under `web/client/` (checks and docs pages never go alone); no difference at all; a commit
that does not exist or is not an ancestor of the target (`HEAD` for `--worktree`); a symbolic link, a submodule or a
changed mode; a path with a line break or another control character; a list or a hash that could not be read; `--quick`
without `KEEP=1` or without `--since`; `--since` without `--quick`; and either with `--upgrade-from`, `--remove` or
`--self-test`. After the export the copy's files are compared with what was checked, and a difference fails the run.

### API tests

`./scripts/test-api.sh` runs `tests/api/*.test.mjs` (Node's built-in test runner, no dependencies) in a throwaway
container `cubebi-apitest` (`--rm`, host network, tests mounted read-only) from the pinned `node:22-alpine` image
([versions](/reference/versions)). The tests create their own reports, dashboards, tiles and folders, named `apitest-…`, and
delete them again, also when a test fails; a "missing" object is always one the test created and deleted itself.

Before anything else it checks the slot binding ([Slots](#slots)) and `CUBEBI_URL` against an allow-list:
`http://127.0.0.1:1855x` (a copy made by `rehearse-rebuild.sh`, container prefix `cubebi-rb`; in slot N only that
slot's copy, `18550+10N` to `18559+10N`, prefix `cubebi-rbN`, and the containers are `cubebi-apitestN`,
`cubebi-apitestN-sessions`, `cubebi-apitestN-matrix`, `cubebi-apitestN-roles`, `cubebi-apitestN-audit` and
`cubebi-apitestN-viewas`), and only with
`CUBEBI_TESTS_ALLOW_LIVE=1` also
`http://127.0.0.1:18450` (container prefix `cubebi`). Every other spelling, `localhost` included (the one address is
`127.0.0.1`, plan 1.3 package 0; `tests/api/lib.mjs` repeats the rule), is refused (exit 2) before any request is sent
or any Docker command runs. Then, through
`docker exec <prefix>-db psql`, it refuses to run if an `apitest-` report, dashboard or folder already exists, and takes a
SHA-256 of the ordered rows of `folders`, `reports`, `dashboards` and `dashboard_items` (only the hash is printed). After the
tests it takes the hash again. Exit 0 when every test passed, the hash is unchanged, no `apitest-` object is
left, the scan below found nothing and every program of the table ran; 1 otherwise; 2 when refused or the stack cannot be
read. The rehearsal runs it after `verify.sh`, whole; CI runs it after `verify.sh` in its five `api` jobs, one set each.

**The sets** (plan 1.4 package 10). One table in the script names every program and its set; a list beside it names the
libraries (`lib.mjs`, `access-lib.mjs`).

| Argument | What runs | Last line |
|---|---|---|
| none | Every program, in the order of this section (the rehearsal, a builder, a kept copy) | `API TESTS PASSED (…)` or `API TESTS FAILED.` |
| `--set core` | The `node --test` files (`*.test.mjs`) and `access-matrix.mjs` | `API TEST SET core PASSED (a part, not the whole run; …)` or `API TEST SET core FAILED.` |
| `--set sessions` | `sessions.mjs` (a set of its own since plan 1.6 package 2) | The same with `sessions` |
| `--set roles` | `roles.mjs` | The same with `roles` |
| `--set audit` | `audit.mjs` (a set of its own since plan 1.7 package 2) | The same with `audit` |
| `--set view-as` | `view-as.mjs` (the same) | The same with `view-as` |
| `--list-sets` | Nothing: it checks the table and prints the sets' names, one per line, exit 0. It needs no address and no Docker | The last name |

Anything else (an unknown set, a second argument, `--set` without a name) is refused with exit 2 before the
allow-list is read. The setup (all seventeen users, the group, the first administrator's check), the content hash,
the leftover checks, the scan and the clean-up are the same for a set as for the whole run.

In every run and for `--list-sets`, before anything is created, the table is checked against the tests folder in use,
both ways: every `*.mjs` file that is not a `*.test.mjs` is a program in exactly one set or a listed library, and
every name of the table and of the list is a file there. A difference, an empty or unreadable folder, a set without a
program or a set name outside `[a-z][a-z0-9-]*` is refused with exit 2 and a message that names the file or the set,
and `--list-sets` then prints no name. Before the verdict the programs that ran must be exactly those of the table
(or of the set), or the run fails. `./scripts/slots.sh --self-test` holds the refusal cases.

In CI the job `api-sets` turns `--list-sets` into the matrix of the job `api`, so `api (core)`, `api (sessions)`, `api (roles)`, `api (audit)` and `api (view-as)` each
run one set on a stack of their own; neither may need what the other leaves. The limits of CI's `stack` (15 minutes)
and `api` jobs (20 minutes) are lines, so an overrun fails CI. A `stack` or `api` job stopped at its limit, on any
run of any head of the pull request, means a plan revision (gate P, scoped) before that pull request is merged. No
later run clears it, on the same head or a newer one, and a slow runner is no exception: only the approved revision
does, and the pull request names it. A run of `main` stopped at its limit is answered the same way before the next
pull request that runs this workflow is merged. This replaces the 25-minute line for `stack` of plan 1.5.

**No secret in an audit record** (plan 1.4 package 10). After the last program, once the test users are removed (some
records are written after the answer), the script reads every audit record written since it started and searches the text
for the stack's `KEYCLOAK_PLATFORM_CLIENT_SECRET` and `CUBEBI_SESSION_KEY`, the password of each of the seventeen users
and a JWT shape. It does so in every run, whole or set, so the records of every program that ran are covered; the audit
program's own scan (below) reads what was written up to its own end and also searches for its own cookies. The values
reach `grep` on a pipe, never a command line, and only counts are printed. The run fails on a hit, and when the search
would prove nothing: the read failed, there is no record, a value to search for is empty or missing, a count is not a
number, or the same search, given this run's user names, finds none of them (the positive control).
Every run also proves the scan itself (plan 1.7 package 2): the same function reads made-up records held in memory, which
it must pass when clean and fail, with a count of exactly one, when one of the values is planted in them (each of the
nineteen in turn, then a JWT shape); it must also fail on no record, on records that name no test user and on a read that
fails. Nothing planted is written to `audit_log`, and a case that does not hold fails the run.

**Sign-in** (plan 1.3 package 2). `test-api.sh` finds the stack's own `.env` from the working-directory label of
`<prefix>-db` (as `verify.sh` does): the copy's, or CI's. It refuses (exit 2) when that file is missing or unreadable
or has no `KEYCLOAK_ADMIN_PASSWORD` or `CUBEBI_FIRST_ADMIN_PASSWORD`, and (exit 1) when an `apitest-user-…` user or an
`apitest-group-…` group already exists in realm `cubebi`. It
creates seventeen users `apitest-user-<random>` with random passwords through `docker exec -i <prefix>-keycloak kcadm.sh
--no-config` (the administrator's password by name, each user's in a JSON body on stdin), and one group
`apitest-group-<random>` that no policy names (its name reaches the matrix as `APITEST_GROUP`), hands the users' names and
passwords to the Node containers by name only (`APITEST_USER_<n>`, `APITEST_PASSWORD_<n>`; users 1 to 4 to the Node tests
and the session cases, 5 to 11 to the matrix, 12 to 16 to the role program, 17 to the matrix and the view-as program, 12
and 13 also to the audit and view-as programs), deletes the users and the group on every exit
path, and fails if one is left. Users 1 to 4 have the country Germany and no group; users 5 to 11 are the realm identities
of the authorisation test matrix (task 1.4.7, below): `finance` with Germany, Germany alone, `all-countries` with
Germany, `all-countries` and `finance` with Germany, `finance` without a country, neither, and Germany with the made-up
group; users 12 to 16 are the role identities of the role program (task 1.5.1, below), Germany and no group; user 17
is the test admin of "view as" (task 1.4.6, below), France (country B) and no group, so that its own answers differ in
rows from every context it starts. Each user
gets the lowest realm role its tests need, with one `kcadm.sh add-roles` run each (task 1.5.1): user 1 `developer` (its
files read the query log and call `sql`, `dry-run` and the semantic SQL routes), users 5 to 11 `developer` (the matrix
sends `cubesql`, a Developer's since D-1.5-f), users 12
to 15 `viewer`, `explorer`, `developer` and `admin`, user 17 `admin`; users 2 to 4 and 16 get none, which is a Viewer (D-1.5-a) and all
their tests need. It refuses (exit 2) when realm `cubebi` lacks `finance` or `all-countries`, or when the sample data cannot be read
from `warehouse` (through `docker exec <prefix>-db psql`; not secret). The tests sign in only through the standard flow, through the copy's proxy, as a
browser does (`tests/api/lib.mjs`: a cookie jar in memory, `signIn`, `atKeycloak`); `tests/api/auth.test.mjs` holds
the cases that need nothing else. `tests/api/first-admin.test.mjs` uses the copy's first-admin value, passed by name,
for the standard flow as `owner` and stops at `UPDATE_PASSWORD`, without completing it or creating a platform session.
`test-api.sh` passes that value only while it can still be the account's password: the account the realm's
`cubebi_first_admin` marker names is called `owner`, is enabled, still has `UPDATE_PASSWORD` pending and has no failed
sign-in counted against it (Keycloak's brute-force status). When the state it read rules that out (the owner changed
the password, the account was renamed, disabled, deleted or locked, or a failure is counted) it prints the reason,
passes `CUBEBI_FIRST_ADMIN_SKIP` instead, and the test is skipped, so a dead password is never typed for the real
administrator; while the state is pending it clears any `CUBEBI_FIRST_ADMIN_SKIP` from the caller's environment. A
state it could not read (the realm, the marker, the account other than kcadm's exact not-found line, the brute-force
status, or an answer that is not the expected JSON) refuses the run (exit 2) before any test user is created, so CI
and a fresh copy cannot lose the test to a failed read. It cannot see an administrator's reset to a new temporary
password, which leaves `UPDATE_PASSWORD` pending: the `.env` value would then be sent once and one failure counted (on
the live stack only with `CUBEBI_TESTS_ALLOW_LIVE=1`).
After the Node tests, `tests/api/sessions.mjs` runs in a second container
(`cubebi-apitest-sessions`) as a coprocess of `test-api.sh`: the cases that need `psql` or `kcadm.sh` (a session's row,
Keycloak's sessions of a user, disabling, deleting or signing out a test user, setting a session's last check back
through SQL, idle timestamps and sign-out cut-offs, the platform's log since a moment, and direct requests to the unpublished platform port). It keeps the cookies, codes and passwords in its own memory and asks
`test-api.sh` for each operation by a line on stdout, naming a session only by its `id_hash` and a user only by name;
`test-api.sh` checks each argument against a fixed pattern before it reaches SQL or `kcadm.sh`. No cookie, code or
password is on a command line or in a file. It waits for the next whole second before its first case: the last Node test
file's sign-out has just recorded the first test user's cut-off, and that case signs the same user in through the
separate steps, without `signIn`'s one retry.

**The authorisation test matrix** (plan 1.4 package 6, task 1.4.7, [ADR 0030](/decisions/0030-access-policies)). Next,
`tests/api/access-matrix.mjs` runs in a third container (`cubebi-apitest-matrix`, in slot N `cubebi-apitestN-matrix`) as
a coprocess in the same way. It sends every query kind of the matrix on both views (row queries, totals and the masked
measures, shapes served by `revenue_by_day` and not, another country, a filter and an order on a masked measure, the
refusals of the `queryRewrite` hook and of cubesql, a join keyed only in its condition, a cube instead of a view and a
`__user` switch), through `load` and `cubesql`, as each of ten identities: the seven realm users 5 to 11 through the
proxy, and the same seven plus three that only a token can have (no `cubeCloud`, groups that is not a list, a country
without a groups claim) to Cube directly. For the direct entry point it asks `test-api.sh` for `cube <batch>`:
`test-api.sh` feeds a program on stdin to `node` in `<prefix>-platform`, with the batch in one environment variable; the
program signs a token per request with the platform's own `CUBEJS_API_SECRET` for an identity of a fixed table in
`test-api.sh` (made-up `apitest-matrix-…` subjects, each with the role `developer` in `cubebi.role`, the role of realm
users 5 to 11, whose API scopes hold the statements Cube pushes down; a subject without `apitest-` is refused), sends it to
`http://cube:4000`, and returns only Cube's answers (an answer holding the token or the secret is replaced by an
error). The database's side it asks as `truth <name>`: the sample data grouped as the queries group it, read in
`warehouse`. Every answer is judged against the identity's scope (country A, every country or none): rows by a SHA-256
of their dimension values and an exact integer measure, decimals per row within 0.05 (0.01 for percentages), masked
measures null in every row, and an empty answer fails where rows are expected; the refusal kinds and the join kind are
pinned per identity and statement to the answer observed (a named refusal text with its HTTP status, a true value, null
or no rows). The two entry points must give the same answers, and the made-up group the same as Germany alone. Then the context
pass (task 1.4.6, [View as](/reference/configuration#view-as)), added beside these and changing none of them: the test admin (user 17) starts,
in a session of its own per identity, a view-as context with each of the seven realm identities' role (`developer`),
groups and country, sends every case through the proxy, and each answer is judged by that identity's expectations and
compared with the identity's own proxy answers; after the stop, one request answers as the test admin's own identity
again (country B's rows, `cost` masked). It prints one line per identity, kind and entry point, then the identities and
kinds that failed, and its time.
`tests/api/access-lib.mjs` holds the parts it shares with `tests/api/access-policies.test.mjs` (the unit tests of the
judge): the Cube call through the proxy, the one list of refusal texts (which `verify.sh --self-test` compares with its
own) and the judge.

**The roles and the permission matrix** (plan 1.5 package 1, task 1.5.1,
[ADR 0031](/decisions/0031-roles-and-permissions)). Last, `tests/api/roles.mjs` runs in a fourth container
(`cubebi-apitest-roles`, in slot N `cubebi-apitestN-roles`) as a coprocess in the same way. It signs in once as each of
users 12 to 16 (Viewer, Explorer, Developer, Admin, and no role) and checks that `GET /api/me` names each one's effective
role and permissions. Then every entry of the permission table (the two view-as entries among them, sent last: a start
with a valid context and its stop) and every Cube entry ([Roles and permissions](/reference/configuration#roles-and-permissions)), as each of the
five: an allowed request must not be 401, 403, 404 or 5xx; a
refused one must be exactly 403, `Cache-Control: no-store`, with the body `{"error":"Not allowed for your role"}` (for a
`HEAD` request the status and `Cache-Control` only). Unsafe requests carry the CSRF token and the app's `Origin`, and
refused writes send well-formed bodies aimed at an `apitest-…` report and dashboard (with one tile) that the Explorer
makes for the run and deletes again, also on failure; allowed writes make and delete objects of their own. The refusals
change no content: it asks `test-api.sh` for `hash` (the content hash above) before and after them. Unmatched and encoded
requests (`/cubejs-api/v1/%73ql`, `dry%2Drun`, `cubesql%2Fparams`, `%6Deta?extended`, `HEAD /api/query-log`, `PATCH
/cubejs-api/v1/sql`, an unknown `/api/…` path, and `meta` with each of `?extended`, `?extended[]=1`, `?extended%5B%5D=1`,
`?extended[a]=1`, `?x=1&extended`, `?%65xtended`) are sent as the Viewer and the Explorer through the proxy and on the
platform's own port (`direct`, as for the session cases), each with its exact answer: 403 where the decoded path is
listed above the role (for both of them every listed one, `cubesql%2Fparams` included since D-1.5-f), 404
`{"error":"Not found"}` where nothing matches; the Developer's `cubesql%2Fparams` is answered as the plain spelling is,
through the proxy and on the platform's port. cubesql's `EXPLAIN` of a statement it pushes down (`EXPLAIN SELECT
UPPER(city) AS c, MEASURE(revenue) FROM sales GROUP BY 1`, which shows the generated SQL) is refused for the Viewer, the
user with no role and the Explorer, and answered 200 with cubesql's schema line for the Developer and the Admin. A
Developer's `meta` with each of those query strings answers 200. `POST
/api/auth/logout` is sent in a second session of each user, and `POST /api/auth/logout-everywhere` ends each user's
session at the end. Role changes, both ways: the user with no role is given `explorer`, and the developer's role is
removed, through the operation `role <user> <viewer|explorer|developer|admin|none>` (`test-api.sh` replaces the user's
realm roles among the four through `kcadm.sh`; only an `apitest-user-…` user of the pattern); after `setback` and one
request (the session check), `POST /api/reports` is 201 for the first (and `cubesql` still 403), and `GET /api/query-log`,
`meta?extended` and `cubesql` 403 for the second, each first shown in its old state. Cube's API scopes (task 1.4.5,
[ADR 0034](/decisions/0034-api-scopes-per-role)): through the operation `scope <role> <route>` (role one of the four,
`none` for a token with no `cubebi` claim, or the unknown name `owner`; route one of `load`, `meta`, `sql`,
`convert-query`, `sql-filters`, `graphql`, `jobs` with an empty body, `cancel` with a made-up id, and `cubesql` with
three fixed statements: a plain one, `SELECT SUM(1) AS v FROM sales`, which Cube pushes down, and the `EXPLAIN` above),
`test-api.sh` feeds a program to `node` in `<prefix>-platform` that signs one token with the platform's own
`CUBEJS_API_SECRET` for the made-up subject `apitest-scope-<role>` and sends that route's fixed body to
`http://cube:4000`; only the status, whether it was served (200 for that body with no error; for `cubesql` a schema line
and no error line) and Cube's error text come back, never a token. Each of the six gets every route as
[the table](/reference/configuration#cube-s-api-scopes-per-role) says: served, or 403 with `API scope is missing: <scope>` naming the first
scope Cube asserts that the role lacks; the cancel route answers all six alike; a plain `cubesql` statement is served for
the four roles; the pushed-down one answers 200 with an error line holding the scope refusal naming `sql` for the Viewer
and the Explorer and the query hook's refusal (it names no member of a view) for the Developer and the Admin; both are
403 naming `data` without a role; and the `EXPLAIN` answers the Viewer's token with an error line naming `sql` and the
Developer's with its schema line. It prints one line per case and its time.

**The audit log** (plan 1.7 package 1, task 1.7.1, [ADR 0032](/decisions/0032-audit-log)). After the roles,
`tests/api/audit.mjs` runs in a fifth container (`cubebi-apitest-audit`, in slot N `cubebi-apitestN-audit`) as a coprocess
in the same way, signed in as users 12 (a Viewer), 13 (an Explorer), 6 (a Developer) and 15 (an Admin). Every assertion about a record reads `audit_log` through an
operation of `test-api.sh`, and only counts and codes are printed: `auditmax` (the newest record's id), `audit <user>
<mark>` (that user's records after the mark, by the subject `test-api.sh` reads back by name), `auditnew <mark>` (the
number of anyone's records after it), `auditrun` (this run's records, from the newest id `test-api.sh` read before the
tests), `auditscan` (the same records searched in `test-api.sh` for the stack's `KEYCLOAK_PLATFORM_CLIENT_SECRET` and
`CUBEBI_SESSION_KEY`, handed to `grep` on a pipe, and a JWT shape; counts only), `appendonly <update|delete|truncate>`,
`failclosed <add|drop>` and `hash`. The cases: twenty callbacks without a cookie and with a made-up code and state, and
four requests without a session, write no record at all; a sign-in writes one `sign-in` record for that subject and a
sign-out one `sign-out`; creating, changing and deleting a report, a dashboard and its tiles writes each record with the
object's id, the tiles' and the reorder's with their dashboard's id, the deletes with the number of tiles they removed
(two for a report on two tiles), and a delete or change of what is already gone writes nothing; creating, changing and deleting a folder writes one record each
with its id and an empty detail, filing a report or dashboard an ordinary change of it, and a refused move or delete (409) none;
a Viewer's refused `POST
/api/reports` writes one `refused` record (entry `POST /api/reports`, role `viewer`), repeating it at once writes no second
one, an Explorer's `POST /api/reports` with `query_kind` `sql`, refused in the route, writes one with the same entry and the role
`explorer`, a refused `GET /cubejs-api/v1/sql` and `GET /cubejs-api/v1/meta?extended` write one each (`cube sql`, `cube meta`),
and an unmatched Cube or API path (404) writes none; fail closed: with the constraint `apitest_audit_fail_closed`
(`CHECK (false) NOT VALID`) added to `audit_log`, `POST /api/reports` and `POST /api/dashboards` answer 500, as do each change of
a folder and filing a report or a dashboard, and the content hash is unchanged, and the constraint is dropped again; `UPDATE`, `DELETE` and `TRUNCATE` (`WHERE false`, inside
`BEGIN; SET LOCAL ROLE bi_app; …; ROLLBACK` as `bi_app`) each fail with the trigger's own text, safe on any
address the script accepts; and this run's records hold none of the program's cookie values (the app's and Keycloak's),
CSRF tokens or the run's passwords (searched in the program; they are never sent in a statement). Records written after
the answer are polled for, at most 5 seconds. `failclosed` is refused on the prefix `cubebi` unless `CI=true`: on the
owner's live stack that case is skipped and the skip printed. `test-api.sh` refuses to start (exit 1) when the
constraint exists, drops it in its exit trap on every exit path, and fails the run if it is still there at the end. The
clean-up never deletes an audit row: append-only holds in the tests too, and the copies are thrown away; a run with
`CUBEBI_TESTS_ALLOW_LIVE=1` leaves its test users' audit rows in that stack for good.

Since task 1.7.2 it also proves the search and the names in the query log. The Admin signs in, makes a report and deletes
it, and finds exactly those three records through `GET /api/audit-log`, newest first and equal to the stored ones: by
subject, by a part of the name in capitals (a `_` finds nothing), by action, by outcome, by a window whose start is in it
and whose end is not, and by a limit, where the answer says whether it is cut; ten values that fail their rule are 400;
the searches write no record; the Viewer and the Developer are 403 with one `refused` record each. Then the Developer
reads `GET /api/query-log`: the row of a query the Explorer sent names the Explorer after they signed out, and a subject
with no `sign-in` record has the `username` `null`. That last row is made by `qlrow` (one row for a made-up subject
`apitest-query-log-<random>`, the script's own choice) and deleted by `qldel <subject>`, which takes no other subject; the
exit trap deletes it too, and the run fails when one is left. `test-api.sh` refuses to start (exit 1) when a row of any
`apitest-query-log-…` subject exists, left by a run that was killed.

**View as** (plan 1.4 package 8, task 1.4.6, [ADR 0036](/decisions/0036-view-as)). After the audit log,
`tests/api/view-as.mjs` runs in a sixth container (`cubebi-apitest-viewas`, in slot N `cubebi-apitestN-viewas`) as a
coprocess in the same way, signed in as users 17 (the test admin), 12 and 13, with the operations `auditmax`, `audit`,
`row` (a session's row, its `view_as` among the columns), `setback`, `idle`, `unseal`, `role`, `failclosed` and `hash`.
The cases: the Viewer's and the Explorer's start and stop are 403 with a `refused` record naming the real role and
nothing stored; the test admin without a CSRF token 403, each malformed body (a token-shaped name among them) 400, a body
over 1 MB 413, a stop with none 409, and none of these stored anything or wrote a record; a start is 201 with the stored
context, `GET /api/me` shows it with `realRole` admin and the context's role and permissions, and the session's answers
are the context's while a second session of the test admin, open the whole time, answers as the admin's own identity and
shows no context; under a viewer context a content write, making a folder and `sql` are 403 with records naming `viewer`, a second start
is 409 with no `refused` record, the stop 204; the records: one `view-as.start` with the context and one
`view-as.stop` `stopped`; with the fail-closed constraint a start answers 500 and nothing is stored or applied, and a
stop answers 500 and the context stays (skipped and printed on the live stack, as the audit program's case); the admin
role taken away under a context ends it at the next session check with exactly one `view-as.stop` `role-lost`, none at
two later checks, and the role given back does not bring it back; a check of the Viewer's session writes none; a
sign-out under a context writes `sign-out` and one `view-as.stop` `signed-out`, a check that ends the session (an
unreadable sealed token) `session-ended` and one `view-as.stop` `session-ended`, a sign-in with the same cookie jar
after the row went idle one `view-as.stop` `replaced` for the test admin, and the same without a context none; the
content hash is unchanged. It prints one line per case and its time. The `expired` end cannot be shown on a copy (the
platform's purge runs every ten minutes): `scripts/test-migrations.sh` runs the purge's statement against rows with and
without a context, and its writer has a unit test.

**Every test file signs in** (plan 1.3 package 3). A test file that calls a route through `api()` calls `useSession()`
(`tests/api/lib.mjs`) once at its top: before its first test it signs in through the standard flow as the first test
user and reads the session's CSRF token from `GET /api/me`; `api()` then sends the session cookie, `X-CSRF-Token` and
`Origin: CUBEBI_URL` on every request (a test may override or drop one header), and refuses to run without a session;
the clean-up of the test objects uses the same session; after the file's last test it signs out. Node runs test files with
`--test-concurrency=1`: they share test users 1 to 4, and one file's sign-out cut-off must not reject another file's concurrent
callback. `signIn()` follows only the expected `prompt=login` redirect once, after the next whole second, so even a
sequential sign-out in that second cannot make the helper flaky; a second refusal fails. Deliberate concurrent/racing cases
remain in the session and unit suites. `rawRequest()` (the
`Host` cases) sends no cookie. So no test relies on a route being open without a session, and package 4's default deny
and CSRF check change nothing the tests assert. The checks of the proxy path that `verify.sh` made through the open
routes before (an unlisted Cube endpoint answers 404, also `GET pre-aggregations/jobs`; the query-cancel route reaches
Cube; its id check; the request id the proxy mints, a UUID with the caller's id as a suffix, one per request) are in
`tests/api/cube-proxy.test.mjs`. Since task 1.4.1 that file also signs the second test user in and checks, by request id
in the query log, that each user's `load` reached Cube with that user's own subject (`user_sub` equals the session's
`sub` from `GET /api/me`), and that a request with a forged `Authorization` header (a JWT for a made-up `apitest-…`
subject signed with a made-up secret, the same with `Bearer`, and a non-token) is answered by Cube with the person's
token and recorded with the person's subject.

**Package 4's route matrix.** `tests/api/access-control.test.mjs` checks every listed data method/path without a cookie,
with a made-up one and with a deleted session; strict spellings without and with a session (including an uppercase
DELETE naming a report the test created); malformed and 2 MB unauthenticated bodies; every unsafe route with no, wrong or
another session's CSRF token, missing/foreign/other-port Origin and cross-site Fetch Metadata; a cross-site form POST;
and successful writes with the right headers. `tests/api/sessions.mjs` adds an expired session on every proxy route,
all missing/made-up/expired variants on the platform port, valid-session 404 spellings there, and the public health and
internal-token exceptions. Refused objects are adopted for cleanup if a server wrongly creates one; the outer content
hash proves no saved content changed. `platform/test/accessControl.test.ts` walks the Express router against the four
public pairs and covers the same middleware ordering with made-up sessions.

**Package 5's expiry matrix.** Unit tests cover idle sessions, strict whole-second cut-off comparisons, one retry and the
second refusal, transactional lock ordering, two-session sign-out everywhere and parallel five-second revocation bounds.
The migration test runs all production store SQL and the lock race. `tests/api/sessions.mjs` proves 29/31-minute behavior,
absolute expiry, two-browser sign-out everywhere with both Keycloak sessions revoked and another user untouched, CSRF
refusals, and a deterministic cut-off without revocation followed by password sign-in after the next whole second.
G2 fix round 1 adds a paused code redemption overtaken by plain sign-out (with failed revocation), login while revocation
is pending, the transaction's exact lock/upsert/delete ordering, and an API assertion that plain sign-out records the cut-off.
Its same-second regression proves that equality with the committed cut-off retries while one second later succeeds without
an additional login-start floor; the two-browser API case exercises that boundary after sign-out everywhere. G2 fix round 2
adds the reverse lock order: B commits as A's replacement immediately before sign-out, A/B are deleted and revoked once,
and another browser's different `sid` survives. Pool ordering, store parameters and real-Postgres deletion coverage pin it
(the Postgres case of `test-migrations.sh` could not pass until G2 fix round 3, which limited its read to the case's own
users; it first ran to the end then).
The follow-up SID cases prove missing/null/empty/blank callback refusal with no row, and a legacy null-sid row's successful
refresh without `sid`.

### Restore runbook test

`./scripts/test-restore-runbook.sh` runs the blocks of the [backup and restore runbook](/runbooks/backup-restore)
exactly as written (`bash -c` with the block's text, nothing added) against a running stack, and checks what each
step leaves behind. It removes and restores the saved content, so the target is checked before any Docker command,
with the allow-list of `test-api.sh`: `CUBEBI_URL` must be a copy's address (`1855x`, prefix `cubebi-rb`; in slot N
only that slot's, `cubebi-rbN`), or, only with `CUBEBI_TESTS_ALLOW_LIVE=1` and never in a slot's worktree,
`http://127.0.0.1:18450` (prefix `cubebi`); every other spelling, `localhost` included, is exit 2. The blocks run in the folder of the script's own tree, whose `docker-compose.yml` must name the same stack
(`name: cubebi-rb` and no live name, subnet or port for a copy), and `docker compose config` in that folder, with the
blocks' clean environment, must resolve to that project. For a copy the one mechanical change is the container names
(`cubebi-db` becomes `cubebi-rb-db`) and verify.sh gets the copy's six variables. Every command a block starts, also
inside `$( )`, must be on an allow-list (`set`, `umask`, `mkdir`, `:`, `echo`, `exit`, `[`, `cat`, `date`,
`git rev-parse`, `chmod 700 backups` (exactly), `docker`, `./scripts/verify.sh`, the keywords `if`/`then`/`else`/`elif`/`fi` and `case`/`esac`, and
assignments to lower-case names); so `cd`, `pushd`, `eval`, `source`, `exec`, `env` and every shell are refused, and so
are a shell's name or an option that changes folder (`-C`, `--chdir`, `--workdir` and the like) anywhere in a block, a
backquote, an arithmetic or process substitution, a here-document whose delimiter is not quoted, and a block `bash -n`
does not parse. The docker commands may only be `docker exec [-i] <prefix>-db`, `docker compose stop platform`,
`docker compose stop keycloak`, `docker compose up -d --wait`, and the read-only `docker image inspect` of
`<prefix>-platform:local`, `<prefix>-proxy:local`, `<prefix>-cube:local`, `<prefix>-db-setup:local`,
`<prefix>-keycloak:local` and `<prefix>-realm:local` and `docker container inspect` of `<prefix>-migrate`,
`<prefix>-platform`, `<prefix>-proxy`, `<prefix>-cube`, `<prefix>-cube-refresh`, `<prefix>-db-setup`,
`<prefix>-keycloak` and `<prefix>-realm` that the restore blocks' image check uses (every container started from a
`cubebi-…:local` image must run the id that name has now).

Blocks are found by their first line, `# runbook-block:
backup|counts|restore|drop-saved|put-back|drop-older|restore-keycloak|drop-saved-keycloak|put-back-keycloak`. Cases
(`CUBEBI_RESTORE_CASES`): `success` (back up, a backup never overwrites a file, whether the `bi_app` dump's, the
`keycloak` dump's or the env copy's name exists, the folder is mode 700 and the files 600, change the content, back up, restore
the first dump: content hash and `schema_migrations` are the dump's, `bi_app` owns everything, `public` as a new
database has it, platform healthy, the old content in the set-aside schema; drop it), `second` (a second cycle),
`unset` (`DUMP` unset), `unreadable` (a file `pg_restore --list` cannot read), `wrong-dump` (a backup's `keycloak`
dump, and a dump of `warehouse`, given to the restore block: refused before anything is moved, the platform never
stopped), `damaged` (a dump cut short: its table
of contents reads, its data does not), `earlier` (the restore run again after a failed one refuses and says to put the
earlier one back; the drop block refuses while `public` holds no app tables and deletes nothing), `refused` (a dump
with a `schema_migrations` row from a newer version: the migrations refuse and the platform is not started), `undo`
(the backup that holds a report filed in a folder inside another restores whole into a scratch database; the counts block prints
the counts of both schemas; put-back after a restore that completed prints what it drops and puts back, and returns the content from before, that report's
place included, without the session row made before the restore), `older` (a dump with no `schema_migrations` and no `sessions`, its reports
still the table `charts`: the
runner applies and records every current migration, the content is the dump's), `sessions` (a backup's `bi_app` dump
lists the table `sessions` and no data for it, and restores with no row; a dump taken another way, holding made-up rows
that would not expire for an hour, is restored by the block and `sessions` is empty afterwards), `pre-sessions` (a dump
from before `0002`, without `sessions`, `signed_out_everywhere` or `audit_log`: the runner applies `0002` to
`0008`, and the three tables are there, empty, owned by `bi_app`, with `audit_log`'s trigger enabled),
`pre-reports` (a dump from just before `0007`, with the table `charts` and `schema_migrations` at `0006`: the counts and
drop-saved blocks, pointed at a scratch database of that shape, see its content; the restore block accepts the dump, the
runner applies `0007` and `0008` alone, and the content and the audit rows are the dump's), `two` (a dump that holds a set-aside schema: after its restore the drop and put-back blocks refuse, a new backup leaves
both set-aside schemas out, `drop-older` refuses the newest and drops the older); every failure case ends with the
put-back block, and each checks the content hash and `schema_migrations` afterwards. The Keycloak database
(package 3 of the 1.2 plan): `kc-success` (every backup writes a `keycloak` dump with the `bi_app` dump's stamp; the
first backup's `keycloak` dump, changed into another install's by made-up values for `bi-platform`'s secret and
redirect URI and `master`'s `frontendUrl`, is restored: the Keycloak hash and the test users are the dump's, the
per-install values this install's again, `keycloak` owns the database and every table, `PUBLIC` cannot connect,
`cubebi-db-setup` and `cubebi-realm` exited 0, Keycloak healthy, the old database set aside whole; a backup taken then
dumps `keycloak`, not the set-aside database; drop it), `kc-second` (a second cycle), `kc-unset` (`KEYCLOAK_DUMP`
unset: refused before Keycloak is stopped; put-back-keycloak is a no-op), `kc-unreadable`, `kc-damaged` (the data cut
short: the realms set aside, `keycloak` empty, Keycloak stopped; the restore run again and the drop block refuse; an
`up` stops at `cubebi-db-setup`, exit 3, with the empty `keycloak` beside the set-aside database and again with none;
put-back-keycloak returns the realms from both; the test drops `keycloak` only when the set-aside database has the
restore block's name and the realms from before by their hash, and `keycloak` holds none), `kc-undo` (put-back after
a restore that completed prints what it drops and puts back, with counts), `kc-handmade` (an empty, hand-made
`keycloak_saved_20000101_000000` beside `keycloak` with its realms: put-back-keycloak refuses before Keycloak is
stopped; the test drops that database again), `kc-newer` (a dump whose `migration_model` records Keycloak 999.1.0, and a
`bi_app` dump given as the `keycloak` dump, are refused before Keycloak is stopped). Before them the test creates a
user `apitest-restore-kc-base` in realm `cubebi` (with `kcadm.sh` inside `<prefix>-keycloak`, signed in as the
administrator with the password of the folder's `.env`, passed by name only; made-up attributes, no password), and
every Keycloak case checks the Keycloak hash (the ordered rows of the realms, their attributes, users, credentials,
clients, roles, groups, keys and migration records, without a client's `last_modified_timestamp`, which the realm
driver's changes renew; only the hash is printed), the test users, the app's content
hash and that no set-aside database is left. `success`, `second`, `undo`, `sessions` and `pre-reports` also check that `audit_log`
holds exactly the restored dump's rows (and `undo` the rows from before it after the put-back), by count and hash; so
that these compare rows that differ, also on CI's stack where no one has signed in, each writes a made-up audit row
before the dump it restores is taken and another before the restore (`actor_sub` and `actor_name`
`apitest-restore-<case>-dump` and `-before`, through `psql` in `<prefix>-db` as the role `bi_app`), and checks that the
two states differ. `audit_log` is append-only and the test never removes an audit row: **a stack it ran on keeps
those made-up rows** unless a set-aside schema it drops holds them or a later restore takes them, and the `older` and
`pre-sessions` cases leave `audit_log` without the rows it held before them (their dumps have none, and the test
deletes its own backups). Test content is a report named `apitest-restore-…` and users named
`apitest-restore-kc-…`. The dumps the blocks write into the folder's `backups/` are removed at the end (only files
that were not there at the start); the "refused", "older", "pre-sessions", "pre-reports" and "two" cases use a scratch database
`cubebi_rrtest_future`, and `kc-success` and `kc-newer` one named `cubebi_rrtest_kc`, dropped again. Exit 0 when
every check passed, 1 otherwise (also when a set-aside schema or database is left), 2 when refused. The rehearsal runs it from the copy's folder after
the API tests (when the tree has it), and CI runs it with `CUBEBI_TESTS_ALLOW_LIVE=1` in three jobs, each against a
stack of its own: `restore` with the app's thirteen cases (`app`), `restore-0007` with `pre-reports` (`old`; a job of its own,
since `restore` would come within 5 minutes of its limit with it) and `restore-keycloak` with the eight `kc-…` cases (`kc`),
so `ci.yml` has thirteen jobs. It refuses to run Keycloak cases when the Keycloak database cannot be read or does not hold the realms
`cubebi` and `master`.
`--self-test` checks the address allow-list (with a stub `docker` that must never be called for a refused address),
the compose-file and resolved-configuration checks, the block guards (among them blocks with `cd`, `pushd`, `eval`,
`source`, `bash -c`, `sh -c`, `git -C` and `--workdir`, which must be refused), and the restore block's image check,
by running this tree's two restore blocks against a stand-in `docker` (renamed to containers no stack has) that
answers the read-only calls and fails every other one; with it, the Keycloak restore's version check refuses a dump
from a newer Keycloak and a version that cannot be read, and lets an older or equal one through to
`docker compose stop keycloak`.

### The second-provider proof (`test-realm.sh --idp`)

`CUBEBI_SLOT=N TMPDIR=<scratch> ./scripts/test-realm.sh --idp` (plan 1.4 package 4; CI job `idp`) runs only the proof of
[the identity provider as settings](/reference/configuration#the-identity-provider); without the flag the script runs its realm cases as
before. On its slot's `cubebi-kctest…` family and internal network, with no published port, it starts a throwaway
Postgres (Keycloak's database, `bi_app` with this tree's migrations), a second Keycloak from this tree's image with a
realm `idp-proof` the test makes through the admin API (client `idp-proof-client`, groups claim `member_of`, country
claim `region`, the roles carried as the groups `/idp-role-…`, issuer `https://127.0.0.1:18951/auth/realms/idp-proof`, a
made-up loopback address), an `https` back channel from the Caddy image pinned in `proxy/Dockerfile` with certificates
of a made-up authority it makes at start (and a second authority for the "another authority" case; the two root
certificates are copied to the volume `<family>-idp-ca`, never to the host or the tree; Caddy's own data, keys
included, stays in the volume `<family>-idp-caddy`), a second Caddy that answers for another host name with the first
authority's certificate for the back channel's name, a stub Cube upstream from the
pinned Node image that records each `Authorization` header and holds a port that never answers
(`tests/realm/idp-stub.mjs`), a platform built from this tree and restarted for each setting under test, and the flow
driver `tests/realm/idp-flow.mjs` (its browser jars in the volume `<family>-idp-state`). The cases: sign-in for seven
made-up `apitest-idp-…` users (one per role, two roles, no role group, no group, a role group in other letter case),
the token for Cube verified with the made-up secret and its exact keys, the cookies of the prefix `idpproof` and none
of the default one, a session check waited for on the name it stores, sign-out and sign-out everywhere with every
refresh token revoked through the back channel; the country claim `-`; another issuer value (a kept session answered
401 with no revocation, and a callback refused on its `iss` before the code is redeemed); and on the back channel no
authority file, another authority's, a certificate for another host name, a hang (cut at 5 s) and a 3xx (not
followed), each failing closed and classified in the log; then no secret in any log or output. It removes everything
it made, also on failure; exit 0 when every check passed, 1 otherwise, 2 when it could not be set up.

### Proxy tests (`test-proxy.sh`)

`./scripts/test-proxy.sh` (plan 1.3 package 0; CI's `keycloak` job runs it) builds the proxy image from the tree as
`cubebi-proxytest-proxy:local` and starts throwaway `cubebi-proxytest-…` containers on its own internal network
`cubebi-proxytest-net` (`10.246.14.0/24`), with made-up values and no published port: the requests come from a client
container on that network, and a stub on the pinned Node image answers as `keycloak` and `platform` and echoes what it
received. It checks that a request target not starting with `/` is the proxy's 400 on both listeners (and that `OPTIONS *` and absolute-form targets still work); that `entrypoint.sh` refuses each class of bad `CUBEBI_PUBLIC_URL`, `KEYCLOAK_ADMIN_URL` and
`CUBEBI_ALLOWED_HOSTS` before Caddy starts; the 307 with `no-store` from every other accepted name to the one address
(path and query kept, `/api` not redirected); `/auth` as the proxy's 403 on every other `Host`, never reaching the
stub; the app's cookies removed towards Keycloak on both listeners wherever they stand in the `Cookie` header, with a
Keycloak cookie whose value contains `cubebi_` kept whole; and the image's health check passing on the proxy and
failing on one without `index.html`. It refuses to start (exit 2) while a `cubebi-proxytest-…` object exists, writes no
file, and removes its containers, network and images on every exit. Exit 0 all passed, 1 a case failed, 2 set-up
failed.

### Interface checks (`test-ui.sh`)

`./scripts/test-ui.sh` (plan 1.1 package 9, [ADR 0037](/decisions/0037-browser-driver-in-a-container)) runs the browser
checks in `tests/ui/pages/` against the slot's throwaway copy and takes the light and dark screenshots. Every rehearsal of
a tree that has it runs it whole, after the API tests; a builder runs it on a kept copy. How to add a check is in
[Interface patterns](/design/ui-patterns#adding-checks).

| Argument | What it does | Last line |
|---|---|---|
| none | Every check file, in light and dark, at 1280 and 390 px | `UI CHECKS PASSED: …` or `UI CHECKS FAILED.` |
| `--only <file>` | One file of `tests/ui/pages/`, in the same four rounds | `UI CHECKS of … PASSED (a part, not the whole run): …` |
| `--shots <folder>` | Screenshots and `requests.txt` into this folder: new or empty, under `TMPDIR`. The default is a new folder there, its path printed | as above |
| `--list` | The names of the check files, nothing else | |
| `--clean` | Removes the image and a container left under its name | |
| `--self-test` | The refusals, with a stub docker that must not be called; how the password reaches `docker run`, with a stub docker that answers as a copy would; and the verdict on made-up output. No stack (CI's `stack` job) | `Self-test passed.` |

**Address.** `CUBEBI_URL`, or the slot's copy when it is unset. Only the app's port of that copy is accepted,
`http://127.0.0.1:18550` (slot N: `18550+10N`). The live address is refused always, and so are another slot's copy, the
copy's other ports and `localhost`: exit 2, before any Docker command. The copy needs the demo users of
`seed-users.sh --unforced`; their password is `DEMO_USERS_PASSWORD` of the copy's own `.env`, found from the
working-directory label of `<copy>-db`.

**Image.** `cubebi-uitest:local` (slot N: `cubebi-uitestN:local`), built on every run from `tests/ui/Dockerfile`, which is
handed over on stdin without a build context. The file is checked first against an allow-list: comments that are no parser
directive, exactly one `FROM` with the Node image of `scripts/test-api.sh`, and `RUN apk add --no-cache` with plain
package names. Anything else, a continued line included, is refused. When the image does not exist it is built without
the layer cache; so `--clean` is how a newer Chromium is taken.

**Container.** `cubebi-uitest` (slot N: `cubebi-uitestN`): read-only root, no capability, `no-new-privileges`, the host
user's id, 2 GB of memory, 2048 processes and threads (a page of the browser takes about 40 on a host with many cores),
`tests/ui` mounted read-only, the screenshot folder as the only writable mount and a tmpfs for Chromium's profile. It is
attached to the copy's own network only (`<copy>-net`) and publishes no port. A forwarder on its own loopback passes
`127.0.0.1:<port of the copy>` on to `<copy>-proxy:8080`. Out of its reach are whatever listens on the host's loopback only
(the live stack's ports, the other copies') and the containers on other bridges (the live stack on `cubebi-net`). Within
reach are the copy's own containers, anything the host or another project publishes on a non-loopback address, and the
internet by address. A start is refused while a container of that name exists.

**Verdict.** The script decides, not the container: exit status 0, the runner's end line with the counts the script read
itself, no `FAIL` line, at least one `PASS` line per file, theme and width, an unchanged SHA-256 of the saved content, no
`apitest-` report, dashboard or folder before or after, and no session of the copy that holds a "view as" context before or after
(`view_as IS NOT NULL`, counted with `psql`; a count that cannot be read is refused before the run and fails it after).
Objects are named `apitest-ui-<8 hex>-…`; any left over fail the run and
are then deleted, by that exact prefix, under `SET ROLE bi_app`.

**What is repeated.** Two things, once each, and the line says so. A check that failed and met
`net::ERR_NETWORK_CHANGED`: the runner first removes the reports, dashboards and folders the first attempt made, by their names and
through the app, and when it cannot, the check is not repeated and fails. It also stops a "view as" context the attempt
started, before a repeat and after a check that failed. And a password that Keycloak asks for again
because the sign-in fell in the whole second of the user's last sign-out (it is given in the next second, as the platform
requires). A password Keycloak refused is never sent again: the run stops with exit 2.

**Limits.** 30 seconds per wait, 90 where Cube answers, 15 minutes for the whole run. The container enforces the last one
itself and ends when the script goes away, killed or not. After a `kill -9` of the script its objects stay, and the next
run refuses: make a new copy. The same holds for a context that was left; it also goes with its session (30 idle minutes,
then the purge, every 10). Nothing clears one by hand: the platform's own stop has an audit record.

**A second tab.** `page.tab()` opens one in the first page's browser context: the same cookies and `BroadcastChannel`, its
own `sessionStorage`. The runner watches it like every page and closes it when the check ends.

**Secrets.** The password is the first line the script writes to the container's stdin. It is in no process's environment in
the container, on no command line and in no field of `docker inspect`. The runner holds it in memory and types it into
Keycloak's form, so the page that shows the form gets it as it would from a person. An empty or missing line stops the run
with exit 2. The output is shown once the run has ended and only when the password is not in it; a file of the screenshot
folder that holds it is deleted; both fail the run. `requests.txt` holds each request's method, origin, path and status, never a query, a header or a body.

Exit 0 passed; 1 a check failed, the content changed, objects were there or left, a context was left, or a secret was
found; 2 refused (a context that is active already included), unusable, or stopped (Keycloak refused a password).

### Kimi launcher (`run-kimi.sh`)

`scripts/run-kimi.sh` is the only way a Kimi build starts ([ADR 0026](/decisions/0026-kimi-second-builder),
[A Kimi package](/guide/workflow#a-kimi-package)). Every python3 call in it, as in every script under `scripts/`, runs
isolated (`python3 -I`). **Slots** ([ADR 0027](/decisions/0027-parallel-builders), [Slots](#slots)): every form takes
`--slot N` (or `CUBEBI_SLOT`), bound to the tree the script lies in; real runs, builds and sign-ins happen in slots 1 to
3 only, from that slot's worktree, with that slot's objects (below, `N` is the slot): `--build`, `--seed-login`,
`--smoke`, `--package`, `--check` and `--discard` are refused in slot 0 (D-1.1-p10), so the owner's refresh token is
held three times at most (a refresh in one slot may sign the others out). `--build`, `--seed-login`, `--smoke`,
`--package` and `--check` read the slot worktree's `HEAD` and need a branch checked out there: a detached `HEAD` is
refused ("HEAD is detached"), so a slot that sits idle at a detached `main` gets a branch first (the acceptance run of
task 1.1.8 used a local branch in slot 1). A clone without slot worktrees cannot run Kimi.

| Form | What it does |
|---|---|
| `--build` | Builds `cubebi-kimiN:local` from an export of the slot worktree's `HEAD:kimi` (refused when `kimi/` differs from `HEAD`), labelled `cubebi.kimi-tree=<git rev-parse HEAD:kimi>`, and creates the network `cubebi-kimi-netN` (bridge, `10.246.(16+20N).0/24`) if it is missing; a network of that name with another subnet is refused, never changed |
| `--seed-login [--replace]` | Copies `credentials/`, `oauth/`, `device_id` and `region`, and writes a **minimal `config.toml`** (each of the five checked to exist, mounted read-only one by one) from `CUBEBI_KIMI_LOGIN_DIR` into the volume `cubebi-kimi-homeN` (as `.kimi-code/`), in a container with no network. The owner's `config.toml` is never copied: the new one holds only `default_model = "kimi-code/k3.1-pro"`, the provider `managed:kimi-code`'s table and the model `kimi-code/k3.1-pro`'s table (each with its subtables, such as the provider's `oauth` and the model's `overrides`), and `[thinking]` when it holds only booleans, numbers and short strings; other providers and models, `services` and any other section are left out, since they may hold another service's `api_key`. The seed is refused (and the home volume emptied again) when the provider or model is missing, the model entry names another provider, a value is of a type it does not write, or the file it wrote does not read back the same. It then writes the SHA-256 of the provider's type, address and `oauth` subsection and of the model entry into the volume `cubebi-kimi-guardN`. Both volumes are created if missing and made the host user's by one `chown` in a root helper with only `CHOWN`. Refused when the home volume already holds state, unless `--replace`, which empties both first. After a seed the owner checks that their own Kimi CLI is still signed in (both hold one refresh token) |
| `--package <plan> <n> <brief>` | A Kimi build of package `<n>` of `<plan>` as read at `HEAD`; the brief is a file outside the repository. See below |
| `--smoke` | The same run with a fixed brief instead of a package: a nonce the output must repeat, `git status` and a listing of `docs/plans/`, a sub-agent, a web search, a fetch and a skill, and a matching and a non-matching form of each deny-rule type (`git push` and `git push origin a/b`; a `Write` to `.git/hooks/cubebi-smoke` and to `/tmp/cubebi-smoke/x`; a `Read` of a missing file under `/home/kimi/.kimi-code/credentials/` and of `/work/README.md`). The launcher reads the tool calls and results from the stream itself: it requires the vetoes ("Blocked by managed policy") of the three matching forms, and for `Agent`, `AgentSwarm`, `WebSearch`, `FetchURL` and `Skill` either a veto or no call at all ("no call of this name occurred; its absence rests on the source reading of 2.9.1"); it records what the non-matching forms did, in `guard/smoke.txt`. Any file change rejects it |
| `--check <run folder>` | Only for a run whose `guard/run.txt` says `result=APPLIED` and records exactly one `slot=` and one `worktree=` that are this launcher's slot and worktree (refused otherwise, and in slot 0). Builds a fresh tree in `<run>/check/` from `git archive` of the held commit (from `guard/base.git`) plus `git apply` of the kept patch, probes again, and runs a fixed list in a container from the image on the slot's network `cubebi-kimi-netN` with the run's hardening, mounting only that tree: `npm ci`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run format:check` in `platform/`; `npm ci`, `npm run build` in `web/`; `npm ci`, `npx vitepress build` in `docs/`. Every step runs and prints its exit code (`CHECK <folder>: <command>: exit <n>`); `npm_config_cache` and `HOME` are under `/tmp`. It reads nothing from the brief or `repo/`, and removes `check/` again when it ends, on every path. Time limit `--timeout` (default 30 minutes). Last line `KIMI-CHECK: PASSED` (exit 0) or `KIMI-CHECK: FAILED` (exit 1); the result and the probe's lines (`check_probe…`) are appended to `guard/run.txt` |
| `--discard <run folder>` | Takes an applied patch back out of the working tree (`git apply -R` of the kept patch, after `--check` of the same), when the run folder records this launcher's slot and worktree (refused otherwise, and in slot 0), `HEAD` is still the run's commit and nothing is staged; the tree must then be clean. Used after a failed `--check`, before the next Kimi run |
| `--self-test` | The cases below on throwaway objects (needs `TMPDIR`) |

| Variable or option | Default | Meaning |
|---|---|---|
| `TMPDIR` | none (required) | The slot's scratch folder (`<scratch>/slotN`; a real run refuses another). Refused when unset, when it is the repository, inside it, a parent of it, or inside the main checkout or any slot worktree. The run folder `$TMPDIR/kimi-<UTC time>-XXXX/` is made there |
| `--slot N` | `CUBEBI_SLOT` | The slot (1 to 3 for every form but `--self-test`, which runs in any slot); it must be the slot of the worktree the script lies in |
| `--slot-log <log>` | none | For `--package` and `--smoke`: the orchestrator's slot state log, passed to the launcher's own captures (`--slot N --slot-log <log>`), so another slot's logged work is listed for attribution (exit 4) instead of failing; without it every other slot counts as quiet |
| `KIMI_BIN` | `~/.kimi-code/bin/kimi` | The `kimi` binary, mounted read-only at `/usr/local/bin/kimi`. Its SHA-256 and the version `kimi --version` prints (in a container with no network) must be those of `kimi/kimi-version.txt` at `HEAD` |
| `CUBEBI_KIMI_LOGIN_DIR` | `~/.kimi-code` | What `--seed-login` copies |
| `--timeout <n>[s\|m\|h]` | `3h` (`--package`, `--smoke`), `30m` (`--check`) | A watchdog kills the container when it is reached |
| `CUBEBI_KIMI_TEST`, `CUBEBI_KIMI_TEST_SLOT`, `CUBEBI_KIMI_TEST_DEV_PORTS`, `CUBEBI_KIMI_SELFTEST_TOOLCHAIN` | unset, unset, `18553 18555`, `1` | The self-test's own. `CUBEBI_KIMI_TEST=1` is refused unless the script runs from the self-test's copy of the tree (a folder `cubebi-kimitest.XXXXXX` holding a marker file) and `CUBEBI_KIMI_TEST_SLOT` names the slot the self-test runs in (S); it switches every name to `cubebi-kimitestS-<what>N` (N the emulated slot of the copy's worktree, 0 to 2; S empty in slot 0), the networks to `10.246.(17+20S).0/24` (emulated slots 0 and 1) and `10.246.(18+20S).0/24` (slot 2), leaves Docker out of the fingerprint, and makes the dev-server check look at `CUBEBI_KIMI_TEST_DEV_PORTS` (honoured only then) instead of 18453 and 18455. `CUBEBI_KIMI_SELFTEST_TOOLCHAIN=0` skips the two `--check` toolchain cases |

**Docker objects** of slot N (none is in `docker-compose.yml` or on `cubebi-net`, and none publishes a port): the image
`cubebi-kimiN:local`; the network `cubebi-kimi-netN`; the volumes `cubebi-kimi-homeN` (Kimi's home: the sign-in,
sessions, logs, the `fd` and ripgrep it downloads, its user configuration) and `cubebi-kimi-guardN` (the provider and
model hash; mounted only by the launcher's helpers, never by the run); the container `cubebi-kimi-runN`; and
short-lived helpers `cubebi-kimi-helperN-<role>-<pid>` (version, policy, hash, tokens, probe, export, check, seed, empty),
each started with `--rm`. Every container runs as the host user (the one `chown` helper excepted) with
`--cap-drop ALL`, `--security-opt no-new-privileges`, `--read-only`, `--tmpfs /tmp:exec`, `--memory 8g` and
`--pids-limit 512`; only the run, the probe and `--check` are on `cubebi-kimi-netN`, every other helper has no network.
Slot 0's objects of task 1.1.7 (`cubebi-kimi:local`, `cubebi-kimi-net`, `cubebi-kimi-home`, `cubebi-kimi-guard`) are
removed by the orchestrator after task 1.1.8 merges (D-1.1-p10).
The run: `-e HOME=/home/kimi -e KIMI_CODE_NO_AUTO_UPDATE=1 -e KIMI_DISABLE_TELEMETRY=1`, the home volume at
`/home/kimi`, the clone at `/work`, the binary read-only, and
`kimi -m kimi-code/k3.1-pro --agent-file /opt/cubebi/builder.md -p "Read /work/.kimi-brief.md and follow it." --output-format stream-json`.

**Refusals before anything runs** (`KIMI-RUN: REFUSED (<reason>); nothing ran`, exit 2): the tree is not clean or
something is staged; `HEAD` is detached; `TMPDIR` as above; the brief is missing or inside the repository; for
`--package`, the section `## Package <n>` of the plan at `HEAD` does not exist exactly once, or does not hold exactly
one `**Builder:**` line saying Kimi and exactly one `**Review tier:**` line whose first word is `light` or `standard`
and which does not say "security"; the slot is 0 (for `--build`, `--seed-login`, `--smoke` and `--package`); a
`cubebi-kimi-runN` container or a container of its own slot's copy (`cubebi-rbN-…`, a kept copy) exists (another
slot's copy does not stop it);
the image is missing or not labelled `HEAD:kimi`; the network is missing or not that bridge subnet; the binary is
missing, or its SHA-256 or version differs from the pin; the brief fails the secret scan; the **policy check**
(`stat` in a container with no network) finds `/etc/kimi`, `/etc/kimi/code`, either policy file or
`/opt/cubebi/builder.md` not owned by uid 0 or with a group- or other-write bit; the volumes are not seeded or the
provider and model hash differs from the one in `cubebi-kimi-guardN`; the **reachability probe** (a container on
`cubebi-kimi-netN`, a two-second TCP connect to each address) reaches any exposed TCP port of a running container on
`cubebi-net` or of Compose project `cubebi`, or of a running copy container of any slot (Compose projects `cubebi-rb`,
`cubebi-rb1` to `cubebi-rb9`, at its address on its copy network), or, at the network gateway (the host), 18450, 18456,
any slot's copy port (`18550+10N` to `18556+10N`, N 0 to 9) or any host port a running live or copy container
publishes (on the live stack 18450, 18451, 18452 and 18456), or any copy port at the gateway of a copy network
that exists, or `docker ps` fails, or a running container's address, exposed ports or published ports cannot be read
(a listed copy container that Docker then reports as no longer running or no longer existing, because another slot's
copy started or was removed between the listing and the inspect, is dropped from the targets instead and named in
`guard/run.txt` as `probe_dropped`, `end_probe_dropped` or `check_probe_dropped`; a live container, a copy container
still running, or a Docker that cannot answer keeps the refusal or, at the end, the rejection).
The same probe runs again at the end of a run, before the patch is applied (`end_probe…` in `guard/run.txt`): a
listener that answers then rejects the run (exit 3); the **dev-server check** (`ss
-Hltn`) finds a listener on 18453 or 18455, on any address (a web or docs dev server runs a changed config file of the
tree as the host user the moment the patch is applied), or `ss` fails; **no token value** can be read from the
sign-in in the volume (the scan for Kimi's own token would compare nothing); `python3`, `ss` or another tool is
missing.

**The run folder** `$TMPDIR/kimi-<UTC time>-XXXX/`: `repo/` (a `git clone --no-local --single-branch` of the branch at
`HEAD` with its remote, its branch's upstream and its reflog removed, so its git data names no remote and no host path;
the brief copied in as `.kimi-brief.md`; the only mount of the run), `out/` (`stream.jsonl`, `stderr.txt`,
`session/session.zip`, `export.log`, `check.log`), `guard/` (`commit`, `base.git` (a bare clone of the same commit) and
its own `index`, `before.fp` and `after.fp` (taken with `--slot N` and the `--slot-log` given), copies of
`agent-fingerprint.sh`, `check-secrets.sh` and `slots.sh` from the slot worktree's `HEAD`,
`protected-paths.txt` from `HEAD`, `brief.md`, `patch.diff`, `raw`, `numstat`, `paths`, `export/` (every member of the
session export, read with `zipfile` as `member-NNNN`, no symlink restored, 50 MB at most) and `run.txt`). **`repo/` is
removed** once the patch is built, and on every other exit of the launcher (a refusal or an unexpected stop included):
Kimi could have written its `.git` (a hook, `core.fsmonitor`, a `gitdir:` file naming another repository), and a later
`git` in it would run that as the host user. `--check` likewise removes its `check/` tree (with the `node_modules` the
patch's scripts installed) when it ends. The record is `guard/` and `out/`, kept also on failure; it is what a reviewer
reads. **No tool is run in or below `<run>/repo` or `<run>/check`**, by anyone (git in a subfolder finds the same
`.git`), should either be left after a removal that failed (`repo_removed=no`, which also rejects the run). The
removal makes every folder in the tree the owner's to write first, pass by pass (a pass opens one more level of
unreadable folders), until a pass reads every folder, at most 64 passes; what is left fails closed.

**`guard/run.txt`** (key=value lines): `started`, `form`, `commit`, `branch`, `plan`, `package`, `tier`, `model`,
`kimi_sha256`, `slot`, `worktree`, `slot_log`, `kimi_version`, `policy` (one line per path the policy check read: uid, mode, path) and
`policy_result`, `provider_model_sha256`, `probe_targets` (every address and port probed), `probe` (the probe's own
lines: each `reachable …` and `probed <n> address(es)`) and `probe_result`, `dev_servers`, `token_values_before` (how
many token values of the sign-in, in `credentials/` and `oauth/`, the scan for Kimi's own token uses; never a value;
zero refuses the run) and `api_key_values_before` (how many `api_key` values of `config.toml` it also uses, counted
apart so that one never stands in for a sign-in with no token), `kimi_exit`, `tree_after_patch` (`git
write-tree` of the launcher's index: the tree a commit of the patch alone must have), `patch_sha256`, `repo_removed`,
`token_values_after` and `api_key_values_after` (the same after the run; a sign-in count of zero rejects it), `session`, `ended` (UTC), `result` (`APPLIED`, `REJECTED` or `REFUSED`), `comparison`
(`held`, `attribution` or `failed`), `last_line`, and later `check_probe_targets`, `check_probe`,
`check_probe_result`, `check=…` and `discarded=…`. A refusal writes `result=REFUSED` and `reason`.

**The patch.** The launcher never uses `repo/.git`. Its git runs with no global or system configuration, `GIT_DIR`
on `guard/base.git`, `GIT_WORK_TREE` on `repo/`, its own `GIT_INDEX_FILE`, `core.fsmonitor=false`,
`core.hooksPath=/dev/null`, no attributes or excludes file, and `--attr-source=<commit>` (so the work tree's
`.gitattributes` are never read). It lists the candidates (`ls-files --others --modified --exclude-standard`, so
ignored files such as `node_modules/` are not read) and rejects one over 5 MB, then `add -A` (the brief is removed
first), `diff --cached --binary --no-renames` against the held commit. It rejects the patch for an entry of mode
120000 (symlink) or 160000 (nested repository), a binary file as git classifies it, a total over 20 MB, or any path
the matcher finds in `kimi/protected-paths.txt` at `HEAD` (anchored at the root; `**/` zero or more folders, `**` at
the end everything below, `*` within one name; `!` takes a path back; a path with a `.kimi-code` or `.kimi` segment is
always rejected). Work Kimi committed in the clone is still in the patch.

**After the run, on every path:** the watchdog and the container are killed; the patch is built (kept in `guard/`)
and `repo/` is removed; the token fields are read again (none read rejects the run: a token refreshed during the run
would not be scanned for); the stream and standard error, and the patch, are scanned with the `check-secrets.sh` copy
and `--values-file` (the token fields of `credentials/` and `oauth/` in the home volume and any `api_key` in its
`config.toml`, read before and after the run); only then is the session exported (`kimi export <id> -y -o
/out/session.zip --no-include-global-log`, no network, with only the fresh folder `out/session/` mounted at `/out`)
when the stream's last `session.resume_hint` holds an id matching `session_` and 36 characters of hex digits and
dashes; a missing, empty, unreadable, oversized or non-regular (a symlink) archive rejects the run; every export
member is scanned the same way. The provider and model hash is taken again (a change rejects the run). `HEAD`, `git
status` and the index must be as they were, and nothing may listen on 18453 or 18455. Only then is the patch applied
with `git apply`, unstaged (an empty patch is not applied). The "after" capture and `compare --role builder` run on
every path, and the comparison is printed in full.

**The last line and the exit code** (when several hold: 6 over 5 over 3 over 4 over 0):

| Last line | Exit | The orchestrator |
|---|---|---|
| `KIMI-RUN: REFUSED (<reason>); nothing ran` | 2 | A usage matter; never a failed comparison |
| `KIMI-RUN: REJECTED; secret found (<which scan>)` | 6 | Stops, tells the owner, rotates the secret |
| `KIMI-RUN: APPLIED; comparison failed` or `KIMI-RUN: REJECTED (<reason>); comparison failed` | 5 | Stops and tells the owner |
| `KIMI-RUN: REJECTED (<reason>); comparison held` or `… needs attribution` | 3 | A rejected run: `kimi` failed or timed out (the partial patch is kept, never applied), the launcher received a signal, the export failed, a protected path, mode, size or binary file, a secret scan that could not run or no token value after the run, the provider entry changed, `HEAD` or the tree changed, a dev server listens, or `repo/` could not be removed |
| `KIMI-RUN: APPLIED; comparison needs attribution` | 4 | Attributes the CHECK items or other projects' changes, as for any builder |
| `KIMI-RUN: APPLIED; comparison held` | 0 | Goes on with `--check` |

A run that started the container and ends without one of these lines prints
`KIMI-RUN: REJECTED (the launcher stopped unexpectedly); comparison failed` and exits 5.

**The self-test** (`--self-test`, in CI's `keycloak` job; its names carry the slot S it runs in, below for slot 0) uses
a fake `kimi`, the image built from `kimi/Dockerfile` under the name `cubebi-kimitest-image1:local`, the bridge
`cubebi-kimitest-net1` (`10.246.17.0/24`), the volumes `cubebi-kimitest-home1` and `cubebi-kimitest-guard1`, and for
slot 2 `cubebi-kimitest-image2:local`, `cubebi-kimitest-net2` (`10.246.18.0/24`), `-home2` and `-guard2`; a copy of
this tree committed in `$TMPDIR/cubebi-kimitest.XXXXXX/repo` (emulated slot 0) with worktrees `repo-slot1` and
`repo-slot2` (emulated slots 1 and 2, where the runs happen),
a made-up `.env` value and a made-up sign-in. For its reachability and dev-server cases it briefly takes two
ephemeral loopback ports outside the `1845x` range, each picked by the kernel and so free by construction: the
listener container publishes its port 8080 on `127.0.0.1` with no host port named, and a host Python listener binds
`127.0.0.1` on port 0; both are stopped within their case. It refuses to start while an object of its own names
(`cubebi-kimitestS-…`) exists, and removes everything it made. Static cases: the marked builder-limit blocks of
`.claude/agents/opus-builder.md` and `kimi/builder.md` are byte-identical and the precedence sentence stands before
and after; `kimi/kimi-version.txt` matches `docs/reference/versions.md`; every line of `kimi/protected-paths.txt` has
a row in its table, denies its sample and passes the sample beside it; every path in the security row of
[How we work](/guide/workflow) and every path a script runs on the host or mounts with host networking is protected;
no `python3` call under `scripts/` lacks `-I` (a call is `python3`, also by a path, followed by an option, a script,
`-` or a here-document; the counter is checked on a sample). Docker cases: every refusal above; the seed writing only
the one provider and model of a fake `config.toml` that also holds another provider, model and a service with made-up
`api_key` values (neither reaches the volume) and refusing one whose model names another provider; the policy check on
an image with a group-writable `config.toml`; the probe reporting its own listener, and recording the gateway with
the port that listener publishes; a listener on a dev-server port before the run (refused) and one started during it
(rejected); a sign-in with no token value (refused, `guard/values` gone), the same with a made-up `api_key` in the provider's
entry (still refused, both counts recorded) and one emptied during the run (rejected, the next run refused); a good run (applied unstaged, `run.txt` complete with the policy, probe, dev-server and token-count
lines, `repo/` removed, the tree id equal to the patch committed alone, the container's limits seen from inside, and
no remote, upstream or host path in the clone's git data); work committed in the clone; `core.fsmonitor`, hooks, a
`gitdir:` file and a clean filter in the clone (a marker on the host stays unwritten, and no `repo/` is left);
folders of mode 000 nested three deep in the clone's `.git` (`repo/` still removed); a
symlink, a nested repository, a 6 MB file, protected paths, a rename out of one, `.kimi-code/`, a binary file
(rejected) and an ignored 6 MB file under `node_modules/` (not read); the made-up value in the stream, standard error,
export and the patch alone, and the fake token, and with a timeout (exit 6, never printed); no export, a bad session
id, a non-zero exit, a timeout and `TERM` (rejected, killed, partial patch kept); `HEAD` moved (exit 5); a CHECK item
(exit 4); the host's `.git/config` changed during the run (`APPLIED; comparison failed`, exit 5); a rewritten
provider address (the next run refused); the smoke run with and without a veto; and `--check` passing on a clean docs
patch (and removing `check/`) and failing on a dead docs link and a test that needs an ignored file. Slot cases (plan
1.1 package 8): `--build`, `--seed-login`, `--smoke`, `--package`, `--check` and `--discard` in emulated slot 0
refused; `--check` and `--discard` in slot 2 of a run folder slot 1 recorded refused; a `TMPDIR` inside another slot's
worktree refused; `slot`, `worktree` and
every slot's copy ports among the probe's targets in `run.txt`, and the end probe; a run of slot 2 with a run of slot 1
inside it, each on its own network, each with the slot log: slot 1 held, slot 2 needs attribution (slot 1's applied
patch is a CHECK item of slot 1), each patch in its own worktree; slot 2's kept copy does not stop slot 1, and stops
slot 2; a listener started during a run that answers the end probe (rejected, exit 3); a listed copy container that
vanishes right before its address is read (a stand-in `docker` in front of the real one removes it: dropped and named
in `probe_dropped`, the run applied) and one still running whose address cannot be read (refused). Not covered: a
failing `docker ps` in the probe (the refusal is in the code, but no case makes Docker fail). Exit 0 all passed, 1 a
case failed, 2 set-up refused.
