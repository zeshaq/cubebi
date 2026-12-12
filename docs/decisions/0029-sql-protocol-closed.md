# ADR 0029: Cube's SQL protocol closed; semantic SQL only over the REST API

**Status:** Accepted · **Date:** 2026-12-12 · **Applies from:** epic 1.4, package 3 (task 1.4.10) · **Supersedes:**
the SQL API part of [ADR 0013](/decisions/0013-refresh-worker-and-sql-api)

## Context

Since [ADR 0013](/decisions/0013-refresh-worker-and-sql-api) Cube's SQL API (the Postgres wire protocol) listened on
`CUBEJS_PG_SQL_PORT` inside `cubebi-cube`, published on `127.0.0.1:18454`, with one shared login: user `cubebi` and the
password `CUBEJS_SQL_PASSWORD` from `.env`. Anyone with that password saw every row as one anonymous user. The plan
was per-user SQL credentials (task 1.4.3) and personal access tokens (task 1.4.4).

On 2026-12-12 the owner decided otherwise (decision O17, "Retire, close SQL"): CubeBI runs on DataMesh (O10), governed
data is reached only through DataMesh, as the person (O12), and SQL tools go there. Tasks 1.4.3 and 1.4.4 were
retired, and task 1.4.10 closes CubeBI's own SQL login. Package 1 of the plan (task 1.4.1,
[ADR 0028](/decisions/0028-per-user-cube-tokens)) had already put a per-person token on every call the platform
forwards to Cube, so a shared login beside the access policies of task 1.4.2 would have been the one way around them.

Two facts of Cube 1.8.35 shaped the change (gate P pass 1 of the plan, finding B2, and the package's spike):

- `CUBEJS_PG_SQL_PORT` does more than open the Postgres port: it is what starts Cube's SQL interface, which the REST
  routes `cubesql`, `cubesql/params`, `convert-query` and `sql-filters` (proxied by the platform) also run on. Without
  it those routes stop working.
- With the port set but no SQL user or password, Cube builds its default SQL check: user `cube` and a **generated**
  password, which it prints in a start-up warning. That would be a working login on `cubebi-net` with its password in
  the container log. Cube builds that default only when no `checkSqlAuth` hook is defined
  (`api-gateway/dist/src/sql-server.js`, `buildCheckSqlAuth`).

## Decision

- **No sign-in to the SQL protocol.** `cube/cube.js` defines `checkSqlAuth`, which refuses every sign-in, whatever the
  user and password. Defining it keeps Cube's default check (and its generated password) from being built at all.
  Cube uses the same hook for a `__user` switch inside a SQL session, so that is refused too; Cube's default
  `canSwitchSqlUser` (left undefined, with no `CUBEJS_SQL_SUPER_USER`) already refuses a switch to another user before
  the hook is asked. `checkAuth` stays undefined (hard rule 3, [ADR 0004](/decisions/0004-server-side-cube-proxy)):
  the REST API keeps Cube's own JWT check.
- **The port stays inside, unpublished.** `docker-compose.yml` keeps `CUBEJS_PG_SQL_PORT: "15432"` on `cubebi-cube`,
  drops `CUBEJS_SQL_USER`, `CUBEJS_SQL_PASSWORD` and the published port `127.0.0.1:18454:15432`, and declares the port
  with `expose: ["15432"]` (published nowhere), so that the Kimi launcher's reachability probe, which takes its
  targets from each container's exposed ports, keeps testing the SQL interface that still listens on `cubebi-net`.
  Port 18454 stays
  reserved for CubeBI and unused; the guard scripts keep it in their port tables (`scripts/rehearse-rebuild.sh`, the
  Kimi probe in `scripts/run-kimi.sh`), so a rehearsal of an older tree that still publishes it keeps working.
- **No SQL password in `.env`.** `.env.example` and `scripts/init-env.sh` no longer create `CUBEJS_SQL_PASSWORD`. An
  existing `.env` keeps the unused key (`--add-missing` never removes a line); it may be deleted by hand.
- **Semantic SQL per person, over REST.** `cubesql`, `cubesql/params`, `convert-query` and `sql-filters` stay, through
  the platform's proxy, with the person's own token: the security context, the query log's `user_sub` and (from task
  1.4.2) the access policies are that person's. `cubesql/params` takes `:name` placeholders (Cube's planner refuses
  `$1` and `?`).
- **Proof.** `scripts/verify.sh` checks that a sign-in at `cube:15432` from inside the network is refused (28P01) for
  the old login (user `cubebi` with the env file's old password, or a made-up one when the file has none, and an
  information line says which of the two was sent, never the value), for user
  `cube` with a made-up password, and with an empty password (sent by a small client, since libpq never sends one);
  that Cube's log names the hook for those refusals (one line per refusal Cube answered); that the logs of both Cube containers since their start hold no
  generated password (a count only, never a line); that nothing listens at the former port and `cubebi-cube`
  publishes only 4000; that its environment sets no SQL user, password or super user (with `CUBEJS_PG_SQL_PORT` as a
  positive control, so an environment it cannot read fails as unreadable); that the running `cube.js`
  defines a refusing `checkSqlAuth` and no `checkAuth`; and that the four REST routes answer with a token it signs.
  `tests/cube/sql-auth-hook.test.mjs` tests the hook without Cube, and `tests/api/cube-sql-routes.test.mjs` the four
  routes through the proxy for a signed-in test user, a refused `__user` switch, and 401 without a session.

## Consequences

- No Postgres client or BI tool connects to CubeBI's Cube any more. A tool of the owner's that used the SQL port stops
  working; SQL tools reach governed data through DataMesh (O17). Semantic SQL inside CubeBI (the coming AI agent's
  `cubesql` and `convert-query`, the app) uses the REST routes, per person.
- A refused client sees only Cube's generic 28P01 "password authentication failed", never the hook's text, which goes
  to Cube's log (one line per refused sign-in, through the logger hook, at the `warn` level). Repeated sign-in
  attempts therefore leave lines in Cube's log; they hold no password.
- The SQL interface still runs inside `cubebi-cube`, reachable on `cubebi-net` only and refusing every sign-in; it is
  needed by the REST routes. Turning it off would need a change in Cube Core, which CubeBI does not patch.
- An existing install keeps `CUBEJS_SQL_PASSWORD` in its `.env`, unused. Restoring an old `.env` changes nothing for
  Cube.

## Alternatives considered

- **Remove `CUBEJS_PG_SQL_PORT` entirely:** closes the port, but also stops `cubesql`, `cubesql/params`,
  `convert-query` and `sql-filters`, which the app and the coming AI agent use (gate P pass 1, B2).
- **Keep the port and drop only the user and password:** Cube then builds its default check with user `cube` and a
  generated password printed in its log, a working login on `cubebi-net` (gate P pass 1, B2).
- **Per-user SQL credentials in `checkSqlAuth`** (the retired tasks 1.4.3 and 1.4.4): a second way in beside the
  per-person token, with its own credentials to issue, rotate and revoke; the owner chose DataMesh for SQL tools
  instead (O17).
