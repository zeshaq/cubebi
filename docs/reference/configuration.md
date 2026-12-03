# Configuration reference

Every setting, port, endpoint and table in the stack as of Phase 0. Update this page in the same pull request as
any change to them.

## Secrets and settings in `.env`

Created by `scripts/init-env.sh`; documented in `.env.example`; never committed.

| Key | Used by | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | `cubebi-db` | Password of the superuser `cubebi_admin` (setup, backup, restore) |
| `CUBE_READER_PASSWORD` | `cubebi-db`, Cube | Password of `cube_reader`, Cube's read-only login to `warehouse` |
| `APP_DB_PASSWORD` | `cubebi-db`, `cubebi-platform` | Password of `bi_app`, the platform service's login to its own database |
| `CUBEJS_API_SECRET` | Cube, `cubebi-platform` | Signs and verifies the JWTs the platform service sends to Cube. At least 32 characters |
| `CUBEBI_INTERNAL_TOKEN` | Cube, `cubebi-platform` | Shared secret for the query-log receiver |
| `CUBEJS_SQL_PASSWORD` | Cube | Password of the SQL API user `cubebi` |
| `SEED_ANCHOR_DATE` | `cubebi-db`, first start only | Last day of the sample data, `YYYY-MM-DD`. Empty means today. `init-env.sh` rejects another format; the first-start script also rejects a date that does not exist, before creating anything |
| `CUBEBI_ALLOWED_HOSTS` | `cubebi-proxy`, `cubebi-platform` | Not a secret. Extra host names the app answers to, comma-separated, without ports (for example a name that points at `127.0.0.1`). Plain host names only: the proxy refuses to start on an entry with a port, a wildcard or any character other than letters, digits, dots and hyphens. Empty by default; see [Host check](#host-check) |

Changing a database password in `.env` after the first start does not change it in Postgres; alter the role too.
The first-start script reads the passwords inside `psql` (`\getenv`), so they never appear on a command line.

### Environment of `cubebi-platform`

Set in `docker-compose.yml` from the keys above. The service reads and checks them once, at start
(`platform/src/config.ts`). A problem stops it with exit status 1 and a message on the container log that names
the variable and never prints its value (`Configuration error: APP_DB_URL is malformed: …`).

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEJS_API_SECRET` | none | Required, not empty |
| `APP_DB_URL` | none | Required: a `postgres://` or `postgresql://` URL with a host and a database name |
| `CUBEBI_INTERNAL_TOKEN` | empty | Optional; when empty, `/internal/query-log` refuses every request |
| `CUBEBI_ALLOWED_HOSTS` | empty | Comma-separated host names, trimmed and lower-cased |
| `PORT` | `8080` | A port number from 1 to 65535 |
| `CUBE_URL` | `http://cube:4000` | An `http://` or `https://` URL |

### `cubebi-proxy`

The single entry ([ADR 0021](/decisions/0021-caddy-single-entry)): Caddy, built from `proxy/` (`proxy/Dockerfile`,
`proxy/Caddyfile`, `proxy/entrypoint.sh`), on plain HTTP on the container's port 8080, published as
`127.0.0.1:18450`. No volume and no secret.

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEBI_ALLOWED_HOSTS` | empty | `entrypoint.sh` splits it at commas, trims and lower-cases each entry and drops empty ones, and refuses to start (exit 1, the entry named on the log) on one that is not a plain host name. The list becomes `CUBEBI_PROXY_HOSTS`, which the Caddyfile's host matcher reads |

| What | Setting |
|---|---|
| Caddy global options | `admin off`, `auto_https off`, `persist_config off`: no admin endpoint, no certificates and no call to a certificate authority, no configuration written to disk |
| User | `nobody` (65534), the official image's own; port 8080 needs no capability |
| Data and config folders | `/data` and `/config` are `tmpfs` (owned by 65534, mode 0700); Caddy writes only its instance id and lock files there |
| Routes, in order | (1) a `Host` name not allowed: `403 {"error":"Host not allowed"}` on every path; (2) `/internal`, `/internal/…` (cleaned path), or any decoded path with a segment named `internal`: `404 {"error":"Not found"}`, never forwarded; (3) `/api/…` and `/cubejs-api/…`: forwarded to `platform:8080` with the `Host` header unchanged; (4) everything else: the client's files from `/srv`. An unknown path is the file server's `404 {"error":"Not Found"}`; there is no fallback to `index.html`. If the platform cannot be reached: `502 {"error":"Bad Gateway"}` |
| Path matching | Caddy compares the path decoded (`%xx` undone), cleaned (dot segments resolved, repeated slashes merged) and without regard to case, and forwards the path as the client sent it |
| Host matching | The `Host` header without its port, without regard to case: `localhost`, `127.0.0.1`, `[::1]` and the listed names. Caddy also takes the loopback spellings `::1` and `[::1` without brackets or with one. A request with no `Host` (HTTP/1.0) gets 403; in HTTP/1.1 a missing `Host` is refused by the Go HTTP server (400, without the headers below) and an empty one by Caddy (400) |
| Response headers | On every response the proxy sends, the platform's included (the proxy's value replaces one the platform sent): `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`. Caddy also sends `Server: Caddy` |
| Caching | `index.html` (also as `/`) and `theme-init.js`: `Cache-Control: no-cache`; `/assets/…` (Vite's hashed files): `public, max-age=31536000, immutable`; errors: `no-cache` |

### Environment of `cubebi-migrate`

The one-shot container that applies the migrations of `bi_app` ([Migrations](#migrations)) gets one variable and
reads nothing else (`loadMigrateConfig` in `platform/src/config.ts`):

| Variable | Default | Checked at start |
|---|---|---|
| `APP_DB_URL` | none | Required: a `postgres://` or `postgresql://` URL with a host and a database name. The same value as the platform's, built from `APP_DB_PASSWORD`; the runner connects as the role it names (`bi_app`) |

## Settings fixed in `docker-compose.yml`

| Setting | Value | Why |
|---|---|---|
| `CUBEJS_DEV_MODE` | `false` | Development mode disables authentication |
| `CUBEJS_TELEMETRY`, `CUBESTORE_TELEMETRY` | `false` | No outbound traffic |
| `CUBEJS_REFRESH_WORKER` | `false` on `cubebi-cube`, `true` on `cubebi-cube-refresh` | Builds are separated from queries |
| `CUBEJS_PG_SQL_PORT` | `15432` (API container only) | SQL API |
| `CUBEJS_SQL_USER` | `cubebi` | SQL API user until Phase 1 |
| `CUBEJS_SCHEDULED_REFRESH_TIMEZONES` | `UTC` | Time zone for pre-aggregation partitions |
| `CUBEJS_LOG_LEVEL` | `warn` | Container logs show warnings and errors; the query log is separate |
| `CUBEBI_QUERY_LOG_URL` | `http://platform:8080/internal/query-log` (API container only) | Where the logger hook sends records |

No service sets `CUBEJS_FAST_RELOAD_ENABLED`, so Cube does not watch the model files. Both Cube services run the
image `cubebi-cube:local`, built from `cube/Dockerfile` (`FROM` the pinned `cubejs/cube` image) with `cube/cube.js` and
`cube/model/` copied into `/cube/conf`; its build context is `cube/`, filtered by `cube/.dockerignore`, an allow-list
that admits only `cube.js` and `model/` ([ADR 0024](/decisions/0024-cube-configuration-in-an-image)). No Cube
container mounts the working tree; the only bind mount of the repository is `db/init/` into `cubebi-db`. After a
change to `cube/model/` or `cube/cube.js`, `docker compose up -d --build` rebuilds the image and recreates both
containers (on this host the orchestrator deploys, loop step 10); `./scripts/verify.sh` with `CUBEBI_EXPECT_TREE=1`
then checks that they run exactly the tree's files.

### Health checks

| Service | Healthy when |
|---|---|
| `cubebi-db` | `pg_isready` succeeds over TCP **and** the table `cubebi_init_complete` in the `postgres` database has a row. The first-start script creates that table (columns `completed_at`, `seed_anchor`) as its last step, so a failed or interrupted first start stays unhealthy |
| `cubebi-cube` | `GET /readyz` on port 4000 answers 2xx |
| `cubebi-proxy` | `curl -fsS -o /dev/null http://127.0.0.1:8080/` succeeds (the client's `index.html`), every 15 seconds with a 5-second time limit (the image's `HEALTHCHECK`). It starts once `cubebi-platform` is healthy |
| `cubebi-platform` | `wget -qO- http://127.0.0.1:8080/api/health` succeeds (the endpoint runs `SELECT 1` on `bi_app`), every 15 seconds with a 5-second time limit (the image's `HEALTHCHECK`) |
| `cubebi-migrate` | No health check (the image's is turned off for it). It runs once and must exit with status 0; `cubebi-platform` starts only then (`depends_on` with `service_completed_successfully`), and `docker compose up --wait` fails if it exits with any other status |

## Ports

All published on `127.0.0.1` only.

| Port | Service | Protocol |
|---|---|---|
| 18450 | `cubebi-proxy` | HTTP: UI, and the API forwarded to `cubebi-platform` (port 8080 inside `cubebi-net`, not published) |
| 18451 | `cubebi-cube` | HTTP: Cube REST API (JWT required) |
| 18452 | `cubebi-db` | Postgres |
| 18453 | web dev server (`npm run dev` in `web/`) | HTTP |
| 18454 | `cubebi-cube` | Postgres wire protocol: Cube SQL API |
| 18455 | docs dev server (`npm run dev` in `docs/`) | HTTP |
| 1855x | Temporary copy made by `scripts/rehearse-rebuild.sh` | |

Network `cubebi-net`: `10.246.10.0/24` (the rehearsal uses `10.246.11.0/24`).

## Script environment variables

| Variable | Default | Used by |
|---|---|---|
| `CUBEBI_URL` | `http://127.0.0.1:18450` | `verify.sh`, `seed-demo.sh`, `test-api.sh` and `test-restore-runbook.sh` (which accept only a copy's address unless `CUBEBI_TESTS_ALLOW_LIVE=1`; see [API tests](#api-tests) and [Restore runbook test](#restore-runbook-test)) |
| `CUBE_URL` | `http://127.0.0.1:18451` | `verify.sh` |
| `CUBEBI_PREFIX` | `cubebi` | `verify.sh` (container name prefix). `test-api.sh` and `test-restore-runbook.sh` derive the prefix from `CUBEBI_URL` and refuse a `CUBEBI_PREFIX` that disagrees |
| `CUBEBI_SUBNET` | `10.246.10.0/24` | `verify.sh` |
| `CUBEBI_ENV_FILE` | the `.env` beside `verify.sh`, for the prefix `cubebi` only | `verify.sh`: the env file the SQL API password is read from. For any other prefix (a copy) with no `CUBEBI_ENV_FILE`, or with one that is not in the folder the copy's `<prefix>-db` container was started from (its Compose `working_dir` label; links resolved), the two SQL API checks fail, the file is not read and no password is sent. `KEEP=1` prints it as the copy's own `.env`, and the rehearsal sets it for its own run |
| `CUBEBI_EXPECT_HOSTS` | `0` | `verify.sh`. `1` says the proxy must have a `CUBEBI_ALLOWED_HOSTS` list: an empty or unreadable one fails the two checks of listed names instead of skipping them. A prefix other than `cubebi` (a copy) implies it. The rehearsal and CI set it, and write the two made-up names `alpha.rehearsal.example,beta.rehearsal.example` into the `.env` they generate |
| `CUBEBI_EXPECT_REFERENCE` | `0` | `verify.sh`. `1` turns a sample-data fingerprint that differs from the reference into a failure. The rehearsal sets it when it seeds with the reference anchor `2026-12-02` |
| `CUBEBI_EXPECT_TREE` | `0` | `verify.sh`. `1` turns a difference between the files of `cube.js` and `cube/model/` inside `<prefix>-cube` and `<prefix>-cube-refresh` and those of the tree `verify.sh` runs from (file list and SHA-256, both ways) into a failure; otherwise it is an information line (a branch's `verify.sh` run against a stack that runs another commit). The rehearsal, CI and the orchestrator's deploy (loop step 10) set it. The other deployed-configuration checks (no bind mount except `db/init`; both Cube containers run `<prefix>-cube:local`; every container started from a `cubebi-…:local` image runs the id its tag names now) fail whatever it says |
| `CUBEBI_TESTS_ALLOW_LIVE` | unset | `test-api.sh` and `test-restore-runbook.sh`. `1` also accepts the live address (`127.0.0.1` or `localhost` on port 18450). Only the owner may ask for it on this host, because the tests write (the restore test removes and restores the saved content); CI sets it for the runner's own throwaway stack |
| `CUBEBI_RESTORE_CASES` | all: `success,second,unset,unreadable,damaged,earlier,refused,undo,older,two` | `test-restore-runbook.sh`: run only these cases, in the fixed order (for example one failure case at a time against an older text of the runbook) |
| `CUBEBI_TESTS_DIR` | `tests/api` of the script's tree | `test-api.sh`: the folder of `*.test.mjs` files to run (for example a scratch copy with a deliberately broken assertion) |
| `CUBEBI_INTERNAL_TOKEN_LENGTH` | set by `test-api.sh` | The API tests: the length of the stack's internal token, for the "wrong token of the same length" case. `test-api.sh` reads it from `<prefix>-platform` and passes only the length, never the value |
| `KEEP` | `0` | `rehearse-rebuild.sh` (1 leaves the copy running and prints the five variables above for it, `CUBEBI_PREFIX` to `CUBEBI_ENV_FILE`; `rehearse-rebuild.sh --remove` removes it) |
| `TMPDIR` | `/tmp` | `rehearse-rebuild.sh` (where the copy's folder `cubebi-rehearsal-XXXXXX` is made; `--worktree` refuses to run when it is unset, and every mode refuses, before making a folder, a `TMPDIR` that is the repository, one of its parents or inside it), `agent-fingerprint.sh --self-test`, `check-secrets.sh --self-test`, `rehearse-rebuild.sh --self-test` (where the throwaway repository or folders are made; removed afterwards), `test-migrations.sh` (its folder `cubebi-migtest.XXXXXX` of test-only migration files; removed afterwards), `test-restore-runbook.sh` (its folder `cubebi-rrtest.XXXXXX` for the unreadable, damaged and newer dumps, and `cubebi-rrtest-selftest.XXXXXX` for `--self-test`; removed afterwards). `verify.sh` uses none: it creates no file or folder anywhere, also with `--self-test` |

### Guard script options

The two guard scripts used by the orchestrator ([How we work](/guide/workflow#guards)) take options rather than
environment variables. Both read `.env` but never print or store a value.

| Script | Option | Default | Meaning |
|---|---|---|---|
| `agent-fingerprint.sh` | `capture <file>` | | Write a fingerprint of the repository and the stack to the file. The file must be outside the work tree (the session's scratch folder); a path inside it is refused with exit 2. The file is written only when the capture is complete, and ends with an end marker. Besides git, `.env` key hashes and the ignored folders, it records the `cubebi-…` containers, volumes and networks, the names of the containers attached to each `cubebi-…` network, and the names and states of other projects' containers, and the names of the live containers: those read from `docker-compose.yml` joined with every existing container whose Compose project label is `cubebi`, with a `live-unreadable` record for each service line or `container_name` value the parser cannot read, and a `live-label` record marking each name that comes from the label, and the index: `index staged (none)` or a SHA-256 of `git diff --cached`, with a `staged` record per staged path. Capture format `v7` (a capture of another version, `v6` included, is refused) |
| | `compare <before> <after> --role reviewer` or `--role builder` | | Print every difference and a verdict; exit 1 if the role's rule is broken. For a reviewer, any change to this project fails. For both roles, a change to HEAD, a ref, the stash or the `.git/` files fails, and so does a container that is not a `cubebi-…` container joining a `cubebi-…` network. For a builder, a staged change where the "before" capture had nothing staged (`git add`, `git rm` or `git mv`), or a path newly staged when something was already staged (any other change to what was already staged is listed for judgement), a `cubebi-…` volume removed or recreated, a file removed or changed under `backups/`, or a live container (named in the "before" capture's list) that appeared, changed, was recreated, stopped or removed, fails, and so does a container of Compose project `cubebi` that appeared or disappeared between the captures (a new or gone `live-label` record), even one the "before" list did not name; for both roles, so does an empty or unreadable list of live containers in the "before" capture when Docker is compared, and a `live-unreadable` record in the "before" capture; other changes that need judgement end in "NOT DECIDED: … N item(s) need the orchestrator's judgement" (exit 0). For both roles, the one-shot container `cubebi-migrate` found in the "after" capture in any state other than `exited` fails (that it is not running is never a difference; a builder that changed, recreated or removed it fails like for any live container). Other projects' containers, volumes and networks that changed are a warning with their names, never exit 1. The same file given twice, a capture without the end marker, or one of another format version is rejected (exit 2) |
| | `--allow-env KEY1,KEY2` | none | With `--role builder`: `.env` keys the plan allows to change |
| | `--repo <path>`, `--env-file <path>` | this repository, its `.env` | What to fingerprint |
| | `--no-docker` | Docker included | Leave out containers, volumes and networks (both captures must match; the verdict then says Docker was not compared) |
| `check-secrets.sh` | *(no mode option)* | | Before a commit: the added lines of the changes against `HEAD` (staged and unstaged) and every untracked file that is not git-ignored, in full |
| | `--range <base>..<head>` | | Before a push: the added lines of every commit in the range (against its first parent) and every commit message, instead of the working tree. A range that selects no commits (base and head swapped, `HEAD..HEAD`) is exit 2 unless files are named |
| | `[files...]` | none | Also scan whole files, such as pull-request text or review records, in either mode |
| | `--repo <path>`, `--env-file <path>` | this repository, its `.env` | Where to read changes and secret values |
| | `--allow-no-env` | off | Check token shapes only when the env file is missing or yields no secret value. Without it, that is exit 2 |
| both | `--self-test` | | Prove the script on a throwaway repository and a fake env file |

`check-secrets.sh` treats every `.env` key as secret except the non-secret keys `SEED_ANCHOR_DATE` and
`CUBEBI_ALLOWED_HOSTS`. It removes an inline comment (` # …`) after an unquoted value and the quotes around a quoted
value, reads a quoted value that spans lines line by line, and also matches the password inside a URL value
(`scheme://user:password@host`). Values shorter than 8 characters are skipped, because they would match ordinary
text. It prints how many secret values it loaded, the names of the keys it skipped (non-secret, or empty or too
short), and how many lines and files it scanned. It also looks for JWTs, Anthropic and GitHub tokens and PEM
private-key headers, and for an `.env` file among the paths a commit would contain. Exit codes for both scripts:
0 pass, 1 rule broken or secret found, 2 usage or runtime error (for `check-secrets.sh` also: no secret value could
be loaded).

### API tests

`./scripts/test-api.sh` runs `tests/api/*.test.mjs` (Node's built-in test runner, no dependencies) in a throwaway
container `cubebi-apitest` (`--rm`, host network, tests mounted read-only) from the pinned `node:22-alpine` image
([versions](/reference/versions)). The tests create their own charts, dashboards and tiles, named `apitest-…`, and
delete them again, also when a test fails; a "missing" object is always one the test created and deleted itself.

Before anything else it checks `CUBEBI_URL` against an allow-list: `http://127.0.0.1:1855x` or
`http://localhost:1855x` (a copy made by `rehearse-rebuild.sh`, container prefix `cubebi-rb`), and only with
`CUBEBI_TESTS_ALLOW_LIVE=1` also `http://127.0.0.1:18450` or `http://localhost:18450` (container prefix `cubebi`).
Every other spelling is refused (exit 2) before any request is sent or any Docker command runs. Then, through
`docker exec <prefix>-db psql`, it refuses to run if an `apitest-` chart or dashboard already exists, and takes a
SHA-256 of the ordered rows of `charts`, `dashboards` and `dashboard_items` (only the hash is printed). After the
tests it takes the hash again. Exit 0 when every test passed, the hash is unchanged and no `apitest-` object is
left; 1 otherwise; 2 when refused or the stack cannot be read. The rehearsal runs it after `verify.sh`, and so does
CI.

### Restore runbook test

`./scripts/test-restore-runbook.sh` runs the blocks of the [backup and restore runbook](/runbooks/backup-restore)
exactly as written (`bash -c` with the block's text, nothing added) against a running stack, and checks what each
step leaves behind. It removes and restores the saved content, so the target is checked before any Docker command,
with the allow-list of `test-api.sh`: `CUBEBI_URL` must be a copy's address (`1855x`, prefix `cubebi-rb`), or, only
with `CUBEBI_TESTS_ALLOW_LIVE=1`, `127.0.0.1` or `localhost` on 18450 (prefix `cubebi`); every other spelling is exit
2. The blocks run in the folder of the script's own tree, whose `docker-compose.yml` must name the same stack
(`name: cubebi-rb` and no live name, subnet or port for a copy), and `docker compose config` in that folder, with the
blocks' clean environment, must resolve to that project. For a copy the one mechanical change is the container names
(`cubebi-db` becomes `cubebi-rb-db`) and verify.sh gets the copy's five variables. Every command a block starts, also
inside `$( )`, must be on an allow-list (`set`, `umask`, `mkdir`, `:`, `echo`, `exit`, `[`, `cat`, `date`,
`git rev-parse`, `docker`, `./scripts/verify.sh`, the keywords `if`/`then`/`else`/`elif`/`fi` and `case`/`esac`, and
assignments to lower-case names); so `cd`, `pushd`, `eval`, `source`, `exec`, `env` and every shell are refused, and so
are a shell's name or an option that changes folder (`-C`, `--chdir`, `--workdir` and the like) anywhere in a block, a
backquote, an arithmetic or process substitution, a here-document whose delimiter is not quoted, and a block `bash -n`
does not parse. The docker commands may only be `docker exec [-i] <prefix>-db`, `docker compose stop platform`,
`docker compose up -d --wait`, and the read-only `docker image inspect` of `<prefix>-platform:local`,
`<prefix>-proxy:local` and `<prefix>-cube:local` and `docker container inspect` of `<prefix>-migrate`,
`<prefix>-platform`, `<prefix>-proxy`, `<prefix>-cube` and `<prefix>-cube-refresh` that the restore block's image
check uses (every container started from a `cubebi-…:local` image must run the id that name has now).

Blocks are found by their first line, `# runbook-block: backup|counts|restore|drop-saved|put-back|drop-older`. Cases
(`CUBEBI_RESTORE_CASES`): `success` (back up, a backup never overwrites a file, change the content, back up, restore
the first dump: content hash and `schema_migrations` are the dump's, `bi_app` owns everything, `public` as a new
database has it, platform healthy, the old content in the set-aside schema; drop it), `second` (a second cycle),
`unset` (`DUMP` unset), `unreadable` (a file `pg_restore --list` cannot read), `damaged` (a dump cut short: its table
of contents reads, its data does not), `earlier` (the restore run again after a failed one refuses and says to put the
earlier one back; the drop block refuses while `public` holds no app tables and deletes nothing), `refused` (a dump
with a `schema_migrations` row from a newer version: the migrations refuse and the platform is not started), `undo`
(put-back after a restore that completed prints what it drops and puts back, and returns the content from before),
`older` (a dump with no `schema_migrations`: the runner applies and records the baseline, the content is the dump's),
`two` (a dump that holds a set-aside schema: after its restore the drop and put-back blocks refuse, a new backup leaves
both set-aside schemas out, `drop-older` refuses the newest and drops the older); every failure case ends with the
put-back block, and each checks the content hash and `schema_migrations` afterwards. Test content is a chart named `apitest-restore-…`. The dumps the
blocks write into the folder's `backups/` are removed at the end (only files that were not there at the start); the
"refused", "older" and "two" cases use a scratch database `cubebi_rrtest_future`, dropped again. Exit 0 when every check passed, 1
otherwise (also when a set-aside schema is left), 2 when refused. The rehearsal runs it from the copy's folder after
the API tests (when the tree has it), and CI runs it against its own stack with `CUBEBI_TESTS_ALLOW_LIVE=1`.
`--self-test` checks the address allow-list (with a stub `docker` that must never be called for a refused address),
the compose-file and resolved-configuration checks, the block guards (among them blocks with `cd`, `pushd`, `eval`,
`source`, `bash -c`, `sh -c`, `git -C` and `--workdir`, which must be refused), and the restore block's image check,
by running this tree's restore block against a stand-in `docker` (renamed to containers no stack has) that answers
the read-only calls and fails every other one.

## Web app HTTP API

Served by `cubebi-platform` (the platform service, `platform/`), reached through `cubebi-proxy` at
`http://127.0.0.1:18450`, which forwards `/api/…` and `/cubejs-api/…` only. No authentication yet (Phase 1).

### Host check

Every request, to any path, must carry a `Host` header whose name (port ignored, case-insensitive) is
`localhost`, `127.0.0.1`, `[::1]` or a name listed in `CUBEBI_ALLOWED_HOSTS`. Anything else gets
`403 {"error":"Host not allowed"}`, first from `cubebi-proxy`, which checks every path, the client's files included,
and passes the `Host` header on unchanged. The platform keeps its own check, which also accepts `platform` (its
service name inside `cubebi-net`, used by Cube's logger hook); through the proxy that name is refused. Binding to
localhost alone does not stop a web page from reaching the app through the user's browser by pointing its own
domain at `127.0.0.1` (DNS rebinding); such requests carry the foreign name.

### Errors

Errors are JSON `{"error": "..."}`. A request that references a chart or dashboard that does not exist (a
foreign-key violation) returns 404. Unexpected failures return `500 {"error":"Internal error"}`; the details go
to the container log only, never to the client.

Request bodies: a chart needs a `name` (a non-empty string) and a `query`; its `viz` may be left out (it defaults to
a table). A missing `name` or `query`, a `name` that is not a string, and a `query` or `viz` sent as `null` or an
empty string answer 400. A `query` or `viz` should be a JSON object. As before the platform service, other values
are passed to Postgres as they are: a number or a boolean is stored as that value, a string that holds JSON text is
stored as the value it holds (`"5"` becomes `5`), an empty array is stored as `{}`, and any other array or a string
that is not JSON text answers a generic 500. A dashboard needs a `name` (a non-empty string); a missing, `null` or non-string `name` answers 400. Deleting a chart,
dashboard or tile that does not exist answers 204, the same as deleting one that does. Reordering the tiles of a
dashboard that does not exist answers 404.


| Method and path | Purpose |
|---|---|
| `GET /api/health` | Liveness; checks the database |
| `GET, POST /api/charts` | List, create saved charts |
| `GET, PUT, DELETE /api/charts/:id` | Read, replace, delete one |
| `GET, POST /api/dashboards` | List (with tile counts), create |
| `GET, PUT, DELETE /api/dashboards/:id` | Read with tiles, update name/description/date range, delete |
| `POST /api/dashboards/:id/items` | Add a chart as a tile (`chart_id`, `width` 1 or 2) |
| `PUT, DELETE /api/dashboards/:id/items/:itemId` | Change width, remove |
| `PUT /api/dashboards/:id/order` | Reorder tiles (`itemIds`: an array of at most 1000 ids; anything else returns 400) |
| `GET /api/query-log?limit=&status=` | Recent query-log rows; `status` is `success` or `error`; `limit` up to 1000 |
| `POST /internal/query-log` | Receiver for Cube's logger hook, at `http://platform:8080` inside `cubebi-net` only (the proxy answers 404 and never forwards it); needs the `X-Cubebi-Internal` header (403 without it or with a wrong one); a record whose values cannot be built, or that Postgres refuses, is skipped ([details](#query-log-events)) |

### Cube endpoints forwarded by the proxy

Under `/cubejs-api/v1/`, with a server-signed token: an HS256 JWT signed with `CUBEJS_API_SECRET`, subject (`sub`)
`cubebi-web` (the name the service had before task 1.1.4, kept so that `query_log.user_sub` stays alike for old and
new rows), valid for one hour and renewed when less than five minutes remain. Anything not listed returns 404.

`load` · `meta` · `sql` · `dry-run` · `cubesql` · `cubesql/params` · `convert-query` · `sql-filters` ·
`DELETE running-query/:id`

- `DELETE running-query/:id` cancels a running query. The id must match `^[\w-]{1,200}$`, otherwise the proxy
  answers 400 without calling Cube.
- The proxy gives every request its own id (a random UUID) in the `x-request-id` header it sends to Cube, so two
  requests never share a query-log row. If the caller sends an `x-request-id` that matches `^[\w-]{1,64}$`, it is
  appended as a suffix (`<uuid>-<caller id>`, and Cube may add `-span-1` for SQL requests), so the caller can find
  its request in the query log by that suffix; an invalid one is ignored.
- If Cube cannot be reached, the proxy answers `502 {"error":"Cube is unreachable"}`; the underlying error goes to
  the container log only, never to the client.

## Databases

| Database | Role | Tables |
|---|---|---|
| `warehouse` | `cube_reader` (read-only) | Schema `sales`: `customers`, `products`, `orders`, `order_items` |
| `bi_app` | `bi_app` (owner) | `charts`, `dashboards`, `dashboard_items`, `query_log`, `schema_migrations` |

The `postgres` database also holds `cubebi_init_complete` (one row: `completed_at`, `seed_anchor`), written as
the last step of the first start and read by the health check.

The first-start script creates the roles and the databases and seeds `warehouse`; it leaves `bi_app` empty, owned by
`bi_app`. Every table in `bi_app` is created by the migrations below.

### Migrations

The schema of `bi_app` is created and changed only by numbered SQL files in `platform/migrations/`
([ADR 0020](/decisions/0020-versioned-migrations)), copied into the platform image as `/app/migrations`.

| Item | Value |
|---|---|
| Files | `NNNN_name.sql`: four digits, an underscore, lower-case letters, digits and underscores. `0001_baseline.sql` is the schema as it stood before migrations (every statement `IF NOT EXISTS`). An applied file is never edited; how to add one is in [How we work](/guide/workflow#adding-a-migration) |
| Runner | `platform/src/migrate.ts`, started by its entry file as `node dist/migrate-main.js` (which always runs it and exits with its status; `node dist/migrate.js` runs nothing and exits 2, saying to use the entry file) in the one-shot container `cubebi-migrate` (service `migrate`, the platform image, `restart: "no"`), after `cubebi-db` is healthy and before `cubebi-platform` starts. It runs again at every `docker compose up`; with nothing pending it changes nothing |
| Lock | Session-level advisory lock `pg_advisory_lock(109355813134953)` (`cubebi` in ASCII, `0x637562656269`), held for the whole run, so two runners never apply the same file |
| Transactions | One per file, together with its `schema_migrations` row. A failing file is rolled back and the runner exits 1. A file that ends the transaction itself (`COMMIT`, `ROLLBACK`) cannot be rolled back as a whole: the runner detects it, writes no row, exits 1 and says the file was **not** rolled back and `bi_app` must be checked by hand |
| Refusals (exit 1, nothing changed) | An applied file whose checksum or name changed; a version in the database that no file has (newer code migrated it); a file never applied that is numbered below the newest applied one; anything in the folder that is not a migration file; two files with one version; a file that is not valid UTF-8 |
| Output | One line per step on the container log (`docker logs cubebi-migrate`), never the URL or the password |

The table `schema_migrations` in `bi_app`, created by the runner and owned by `bi_app`:

| Column | Type | Meaning |
|---|---|---|
| `version` | `text`, primary key, four digits | The file's number, for example `0001` |
| `name` | `text` | The rest of the file name, for example `baseline` |
| `checksum` | `text` | SHA-256 of the file's bytes (not of its text, so a change of line endings counts) |
| `applied_at` | `timestamptz`, default `now()` | When it was applied |

`./scripts/verify.sh` checks that `cubebi-migrate` exited with code 0 and that the highest `version` in
`schema_migrations` equals the highest file in `/app/migrations` of `cubebi-platform`.

The shape of `schema_migrations` is written in the runner (`CREATE_TABLE` in `migrate.ts`), not in a migration
file, and is as frozen as an applied migration: a change to the table is a new migration file. A unit test pins the
SHA-256 of every applied file (`0001_baseline.sql`: `333b695f…f5d6`), and `.gitattributes` sets
`platform/migrations/*.sql -text`, so git never converts their line endings.

`./scripts/test-migrations.sh` (run in CI; set `TMPDIR` to the session's scratch folder when you run it) builds the
platform image as `cubebi-migtest-platform:local`, starts a throwaway Postgres `cubebi-migtest-db` from `db/init` on
its own internal network `cubebi-migtest-net`, with made-up passwords, and checks: a fresh `bi_app` gets every table,
owned by `bi_app`; a file with invalid SQL leaves no trace; an edited applied file and an unknown higher version are
refused with nothing changed; two runners that wait for the lock at the same moment (a third session holds it until
`pg_locks` shows both waiting) apply each file once; a file with `COMMIT` is reported as not rolled back, and what it
really left (its tables, no row) is checked; `node dist/migrate.js` started directly exits 2 and says to use the entry
file, which still runs the runner. It refuses to start (exit 2) if any `cubebi-migtest…` object exists, and
removes everything it made. Exit 0 when every check passed, 1 otherwise. The backup and restore runbook is tested by
`test-restore-runbook.sh` ([below](#restore-runbook-test)).

## Cube configuration hooks in `cube/cube.js`

| Hook | What it does |
|---|---|
| `contextToGroups` | Returns `securityContext.cubeCloud.groups`, so `group:` access policies can match |
| `logger` | Builds one query-log record per request and posts it to the platform service in batches (details below). Also writes warnings and errors to the container log, without `securityContext` or `token` |
| *(no `checkAuth`)* | Deliberately absent: a custom one replaces Cube's JWT verification ([ADR 0004](/decisions/0004-server-side-cube-proxy)) |

### Query-log events

The hook keeps the generated SQL from `Load Request SQL` and writes a record when a request reaches a final event:
`Load Request Success`, or one of the error events `UserError`, `User Error`, `Cube SQL Error`,
`Orchestrator error`, `Internal Server Error` and `Forbidden` (event names as emitted by Cube 1.8.35; they are not
a documented contract, and `scripts/verify.sh` checks that failing REST and SQL requests are recorded). Records are
keyed by request id, so a request yields one row; if Cube reports a success and then an error for the same
request, the error is kept. Batches go out every 2 seconds or at 50 records. If the receiver cannot be reached or
answers with a non-2xx status, the batch is dropped and the hook writes `Query log records dropped` to the
`cubebi-cube` container log (at most once a minute).

What a record keeps is bounded, because any caller can put text into a query (and through it into the generated
SQL and the error). Each field is measured as the bytes of UTF-8 of its JSON text, as it goes into the batch:

| Field | At most | Beyond that |
|---|---|---|
| `query` | 8192 bytes, and 100 levels of nesting | a placeholder takes its place (below) |
| `sql` | 4096 bytes | cut, and ends with ` [truncated]` |
| `error` | 2048 bytes | the same (before this bound, the first 4000 characters were kept) |
| `request_id`, `user_sub` | 256 bytes each | the same |
| `event`, `db_type` | 128 bytes each | the same |
| `api_type` | 64 bytes | the same |

**The placeholder.** A query is left out of its record, and a placeholder object stored in its place, when it is
nested more than 100 levels (objects and arrays, the query itself counting as one; far below the depth at which Node's
`JSON.stringify` gives up, about 3,837 levels in the receiver's Node 22 and about 4,000 in Cube's Node 24), when
`JSON.stringify` cannot write it (a circular value, a `BigInt`, a getter or `toJSON` that throws), or when its JSON
text is over 8192 bytes:

```json
{ "omitted": true, "reason": "too large", "bytes": 10079, "limit_bytes": 8192, "summary": { … } }
{ "omitted": true, "reason": "too deep", "depth_limit": 100, "summary": { … } }
{ "omitted": true, "reason": "not serialisable", "summary": { … } }
```

The depth is checked first, without recursion, so a query nested thousands of levels is "too deep", not "not
serialisable"; it is checked again on the serialised copy, since a `toJSON` method can return something deeper. The
`summary` says what was asked, never a filter value:

| Key | What it holds |
|---|---|
| `measures`, `dimensions`, `segments` | the member names |
| `timeDimensions` | `dimension`, and `granularity` and `dateRange` (a string or a pair) where they are short strings; a longer one is left out |
| `filters` | `member` (or the older `dimension`) and `operator` of each filter, following nested `and`/`or` up to 8 levels and looking at no more than 1000 entries; never `values` |
| `limit` | a number, or a short string |
| `order` | the member names (of an object or of `[member, direction]` pairs) |
| `sql` | for a SQL API request (Cube passes `{"sql": "<statement>"}`), a prefix of the statement. It can hold literal values the caller wrote into the SQL |
| `queries` | for a multi-query request (an array), the summary of each of the first queries |
| `more` | for a list that was capped, how many entries were left out (for example `{"measures": 20}`) |
| `truncated` | `true` when anything was cut or left out |

Each list keeps at most 10 entries, each name at most 128 bytes and each short string at most 64 bytes (cut text ends
with ` [truncated]`), and the SQL prefix at most 2048 bytes. The whole placeholder is at most 4096 bytes of JSON; when
it would be larger, the caps shrink (5 entries, 64-byte names, 1024 bytes of SQL; then 2, 32 and 256) until it fits.
Lone surrogates and NUL in a name become U+FFFD, since Postgres `jsonb` refuses them and would refuse the record. The
summary reads only strings and numbers (never `String()` of an object); if building it throws (a getter or a `Proxy`
that throws), the placeholder is stored without it. A query that is still serialisable in full but shaped like a
placeholder (a top-level `omitted` key, whatever its value) is stored inside a wrapper,
`{"omitted": false, "reason": "shaped like a placeholder", "query": <the query>}`, so a stored query whose top-level
`omitted` is `true` is always one the hook made. The wrapper counts against the 8192 bytes.

With every field at its bound a record is under 16 KB of JSON, so a full batch of 50 stays under 800 KB (measured:
758,713 bytes in the worst case, with every query in full at 8192 bytes; with every query a placeholder at its largest,
524,613 bytes), well below the receiver's 1 MB body limit. Nothing the hook or its timer does can throw: the query is
checked and serialised inside a `try` when the record is made, and each record is serialised on its own when the batch
is sent. When a flush replaced a query or dropped a record, the hook writes one line `Query log records bounded` to the
`cubebi-cube` log with the counts (`queriesOmittedTooLarge`, `queriesOmittedTooDeep`,
`queriesOmittedNotSerialisable`, `recordsDroppedNotSerialisable`), never a record's content.

**The container-log line.** For warnings and errors (and every event at `info` or `trace`) the hook writes the event's
parameters to the `cubebi-cube` log as one JSON line, without `securityContext` and `token`. The query in that line is
the one the record keeps: in full up to the bounds above, else the placeholder with its summary. A line over 16384
bytes, or one whose other parameters cannot be serialised, is replaced by a short line with the event, `requestId`
and `error` (cut to 256 and 2048 bytes) and `logLine` saying why (`other fields omitted: over 16384 bytes`, or
`other fields omitted: not serialisable`); the first also keeps the bounded query, the second does not.

The receiver (`POST /internal/query-log`, at most 500 records a batch) builds each record's values on its own and
stores the batch with one insert. A record whose values cannot be built (`null`, or a `query` the receiver's
`JSON.stringify` cannot write; since the hook's depth bound of 100 levels, the hook no longer sends one, but a holder
of the internal token could) is skipped. If Postgres refuses a record because of its values (SQLSTATE class 22 or 23; for
example a query whose member name holds a NUL escape, which `jsonb` cannot store, and which any caller can send), it
inserts the records one by one and skips each refused one. The rest of the batch is stored either way. It then
answers 204, also when every record was skipped, and writes one line `Query log records skipped` with the counts and
the codes (the SQLSTATE codes, and `unbuildable` for a record whose values could not be built) to the
`cubebi-platform` log, never a record's content. A record that is a number or a boolean is stored as a row of
defaults; one that is a string or an array is refused by Postgres (its `at` becomes the text of a method, SQLSTATE
22007) and skipped. The batch is answered 500, and so dropped by the hook, when the database fails for another
reason (for example no connection); it is answered 413 and dropped if its body is over 1 MB, which the hook's bounds
prevent.
