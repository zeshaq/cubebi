# Agent commands

Use this reference with [the workflow](/guide/workflow) and the `CLAUDE.md` in your checkout.
The [Commands section](https://github.com/zeshaq/cubebi/blob/main/CLAUDE.md#commands)
in that file holds the guard export and the local docs build.

Run one command at a time. Replace placeholders such as `N` and `<scratch>` with the
values for your [test slot](/reference/testing#slots). The check counts in the original command
notes are historical. Use the final result from the script for the version you run.

## Stack and slot checks

```sh
docker compose up -d --build --wait --remove-orphans   # orchestrator only: deploy an approved head (loop step 10)
CUBEBI_SLOT=N ./scripts/…                # slot N (plan 1.1 package 8, ADR 0027): every slot-aware script takes its slot from
                                         # CUBEBI_SLOT and refuses one that is not the slot of the tree it lies in (the main
                                         # checkout is 0, <repo>-slotN is N); no default while a slot worktree exists, and
                                         # here they always exist (fixed), so every line below that runs a slot-aware script
                                         # carries it. Slot N's copy is cubebi-rbN on 18550+10N to 18556+10N
CUBEBI_SLOT=N ./scripts/verify.sh        # 199 checks of the running stack (203 on a copy, 201 in CI); run after every change
CUBEBI_SLOT=0 ./scripts/verify.sh --sockets-only   # only the check that nothing but 127.0.0.1 listens at 18450/18456 (no
                                         # request, writes nothing; fails while the proxy is down); before every live deploy.
                                         # Its "All 1 checks passed" is not merge condition 2
CUBEBI_SLOT=0 CUBEBI_EXPECT_TREE=1 ./scripts/verify.sh   # also fail when the running Cube does not hold this tree's
                                         # cube.js and model (the main checkout, at the deploy)
```

## Rehearsal copies

```sh
CUBEBI_SLOT=N ./scripts/rehearse-rebuild.sh [ref]   # rebuild a renamed copy from a commit (default HEAD), verify, remove
                                         # (every form that makes a copy first takes one of the tickets <scratch>/tickets/1,
                                         # 2, …, waiting up to 90 minutes, and needs 200 GB free, 20 in slot 0; in slots 1
                                         # to 9 no tickets folder is a refusal, exit 2; the orchestrator makes the files)
CUBEBI_SLOT=N TMPDIR=<slot's scratch> ./scripts/rehearse-rebuild.sh --worktree   # the same from the working tree (TMPDIR:
                                         # the slot's scratch folder <scratch>/slotN, slot 0's <scratch>/slot0 like the
                                         # others; never inside the main checkout or a slot worktree)
CUBEBI_SLOT=N ./scripts/rehearse-rebuild.sh --upgrade-from <ref> [ref|--worktree]   # start <ref>, upgrade the copy,
                                         # compare content
CUBEBI_SLOT=N KEEP=1 ./scripts/rehearse-rebuild.sh …   # leave the copy running; CUBEBI_SLOT=N ./scripts/rehearse-rebuild.sh
                                         # --remove (same TMPDIR) removes it
CUBEBI_SLOT=N TMPDIR=<slot's scratch> KEEP=1 ./scripts/rehearse-rebuild.sh --quick --since <commit> [--worktree|ref]
                                         # a quick copy, no rehearsal: only for a fix round that changed only page code
                                         # since <commit> (docs/guide/workflow.md, "Fix rounds"); it builds, seeds and
                                         # verifies the copy and stops; anything else changed is refused (exit 2); last
                                         # line QUICK COPY READY (…) or QUICK COPY FAILED., never a rehearsal's
CUBEBI_SLOT=N CUBEBI_PREFIX=<copy-prefix> … CUBEBI_ADMIN_URL=<copy-admin-url> CUBEBI_ENV_FILE=<copy>/.env ./scripts/verify.sh
                                         # a kept copy: all six variables KEEP=1 prints (use that slot's values)
```

## Slot, API and browser tests

Take `<copy-prefix>`, `<copy-url>` and `<copy-admin-url>` from the commands printed by the same
slot's `KEEP=1` run. Check the slot with `./scripts/slots.sh --table` before running them.

```sh
./scripts/slots.sh --table               # the closed table of names, ports and subnets per slot; CUBEBI_SLOT=N TMPDIR=<scratch>
                                         # ./scripts/slots.sh --self-test: the binding, every slot-aware script's refusals and
                                         # cleanups (cubebi-slottest… dummies, in a throwaway repository only)
CUBEBI_SLOT=N CUBEBI_URL=<copy-url> ./scripts/test-api.sh [--set <name>]   # API tests (tests/api/)
                                         # against a copy; --set core|sessions|roles|audit|view-as runs one set of the programs (CI's api jobs), a part, not
                                         # the whole run; refuses 18450 and localhost;
                                         # reads the copy's own .env (from <prefix>-db's working-directory label) and
                                         # signs in with apitest-user-… users (and one apitest-group-… group) it creates and deletes in
                                         # realm cubebi, each with the lowest realm role its tests need; runs the authorisation test
                                         # matrix (tests/api/access-matrix.mjs), which also sends requests signed inside
                                         # <prefix>-platform to Cube directly, and the role program (tests/api/roles.mjs: the permission
                                         # table as five role users, ADR 0031, with a checked "role" operation, and Cube's API scopes
                                         # per role through a bounded "scope" operation, ADR 0034); also checks owner's
                                         # first password against the copy's own CUBEBI_FIRST_ADMIN_PASSWORD, stopping at UPDATE_PASSWORD,
                                         # only while owner is enabled with UPDATE_PASSWORD pending and no failed sign-in (else that
                                         # test is skipped with the reason; a state it cannot read refuses the run, exit 2)
                                         # and the audit program (tests/api/audit.mjs, ADR 0032: records read through checked
                                         # operations; the Admin's search and the user names in the query log, whose one
                                         # made-up query_log row it deletes again; its fail-closed case adds the constraint apitest_audit_fail_closed, refused on
                                         # prefix cubebi without CI=true, dropped on every exit), and the view-as program
                                         # (tests/api/view-as.mjs, ADR 0036: a test admin's view-as context, its refusals, records
                                         # and ends; the matrix also runs its cases under that admin's contexts). Audit rows are never deleted: a run
                                         # with CUBEBI_TESTS_ALLOW_LIVE=1 leaves its test users' audit rows in that stack for good
CUBEBI_SLOT=N TMPDIR=<slot's scratch> ./scripts/test-ui.sh [--only <file>] [--shots <folder>]   # the browser checks (tests/ui/pages/)
                                         # on the slot's copy: light and dark, 1280 and 390 px, with screenshots; Chromium in a
                                         # container on the copy's network (ADR 0037); refuses the live address always; the
                                         # rehearsal runs it whole; --list, --clean (removes the image), --self-test
(cd <copy> && CUBEBI_SLOT=N TMPDIR=<scratch> CUBEBI_URL=<copy-url> ./scripts/test-restore-runbook.sh)   # the
                                         # backup and restore runbook's blocks as written, on a copy (the rehearsal runs it);
                                         # refuses 18450; the copy folder's slot is the one its name says
CUBEBI_SLOT=N TMPDIR=<scratch> ./scripts/test-migrations.sh   # migration runner on a throwaway Postgres (cubebi-migtest-…)
CUBEBI_SLOT=N ./scripts/test-keycloak.sh # cubebi-db-setup and the realm driver on throwaway containers (cubebi-kctest-…)
CUBEBI_SLOT=N TMPDIR=<scratch> ./scripts/test-realm.sh   # the realm scripts and driver: refusals, standard flow, PKCE
                                         # (cubebi-kctest-…; one temporary file, cubebi-kctest-oidc-stderr.XXXXXX, in TMPDIR);
                                         # with --idp only the proof with a second identity provider (plan 1.4 package 4:
                                         # another realm, client, claims and issuer, an https back channel; CI job idp)
CUBEBI_SLOT=N ./scripts/test-proxy.sh    # the proxy's entry point and the one address on throwaway containers
                                         # (cubebi-proxytest-…, internal network, no published port)
```

## Demo data and environment

```sh
CUBEBI_SLOT=0 ./scripts/seed-demo.sh     # demo dashboard on the live stack (skips if one exists); refused outside the main
                                         # checkout, where CUBEBI_SLOT=N CUBEBI_URL=<the slot's copy> seeds the copy
CUBEBI_SLOT=N CUBEBI_PREFIX=<copy-prefix> CUBEBI_ENV_FILE=<copy>/.env ./scripts/seed-users.sh --unforced   # demo users of
                                         # realm cubebi on a copy (the rehearsal does it); forced password change without
                                         # --unforced; the prefix cubebi (the default) is refused without --live, which needs
                                         # the owner and the main checkout
./scripts/init-env.sh                    # create .env (never overwrites)
./scripts/init-env.sh --add-missing      # append only the keys an existing .env lacks (names printed, never values)
```

## Merge checks, development servers and unit tests

```sh
./scripts/check-clean-merge.sh <approved head> HEAD   # merge condition 1's second limb: record commits and clean merges of
                                         # main only, and HEAD contains origin/main (after the orchestrator's own fetch)
./scripts/check-secrets.sh [files...]    # before a commit: changes vs HEAD + untracked files (+ named files)
./scripts/check-secrets.sh --range <base>..<head> [files...]   # before a push: added lines and commit messages
./scripts/check-secrets.sh --values-file <file> [files...]     # also these values (one per line)
cd web  && npm run dev                   # UI dev server on :18453 (read-only pages work; unsafe requests carry Origin
                                         # http://127.0.0.1:18453 and are refused by CSRF: develop through 18450 for writes)
cd platform && npm test                  # platform unit tests (also: npm run lint, typecheck, format:check)
node --test 'tests/cube/*.test.mjs'      # cube.js hook tests (in a throwaway container on the pinned Node image)
node --test 'tests/web/*.test.mjs'       # the client's tests: design-token contrast, requireLabel, the dashboard's change
                                         # rules and Explore's query rules (same image; CI counts the test files that ran
                                         # against those tests/web/ holds)
cd docs && npm run dev                   # docs dev server on :18455
```
