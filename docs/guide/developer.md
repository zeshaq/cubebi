# Developer guide

This page is for someone who has not seen CubeBI's code. It says how to run the tests, which file holds what, and how to
add a route, an audit action, a page, a migration, a realm script or a check. To call the HTTP API from a program, read
the [HTTP API](/reference/http-api).

Two other pages belong beside it. [Architecture](/guide/architecture) says how the parts of the running stack work together.
[How we work](/guide/workflow) holds the rules every change follows. Where this page and that one differ, that one decides.

Every path on this page is written from the top of the repository.

## Set up and run the tests

Install the packages of each folder once, then run its tests. The platform service needs Node 22.19 or later
(`platform/package.json`).

| What | Command | Needs the running stack |
|---|---|---|
| The platform's unit tests | `cd platform && npm ci && npm test` | No |
| The platform's other checks | `cd platform && npm run lint && npm run typecheck && npm run format:check` | No |
| The tests of Cube's hooks | `node --test 'tests/cube/*.test.mjs'`, at the top of the repository | No |
| The client's tests | `node --test 'tests/web/*.test.mjs'`, at the top of the repository | No |
| The client's build | `cd web && npm ci && npm run build` | No |
| The client's dev server | `cd web && npm run dev -- --host 127.0.0.1` | Yes: it passes API requests on to `http://127.0.0.1:18450` |
| This site | `cd docs && npm ci && npm run dev`, then open the address it prints (port 18455) | No |

- **The client's tests are in `tests/web/`.** `web/package.json` has no test script. These tests need no installed packages: they load
  the client's files that import nothing, and read some others as text.
  Keep fonts, icons, scripts and styles in the client. `tests/web/offline-assets.test.mjs` checks literal asset addresses
  in source and public files. The Chromium driver also rejects requests to other origins during UI checks.
- **The dev server.** Sign in at `http://127.0.0.1:18450`, then open `http://127.0.0.1:18453`. Without `--host 127.0.0.1` it may
  listen on the name `localhost` only, where your browser holds no CubeBI session.
- **You cannot save anything from the dev server.** It answers on port 18453, and the platform accepts a change only
  from the app's own address ([the CSRF rule](/reference/configuration#session-and-csrf-gate)). Pages that only read work. To
  try a change that writes, use the built app of a copy.
- **The unit tests have no database.** A stand-in answers their queries, so they never run your SQL. The API tests run
  it, on a copy (below).
- **The migrations have a test of their own:** `CUBEBI_SLOT=N TMPDIR=<scratch folder> ./scripts/test-migrations.sh`. It starts a
  throwaway Postgres and needs no copy.

The commands below use a **copy**: a second, throwaway stack built from your working tree.

```sh
# Build the copy, check it, run the API, browser and restore tests on it, then remove it
CUBEBI_SLOT=N TMPDIR=<scratch folder> ./scripts/rehearse-rebuild.sh --worktree

# Or leave the copy running, and run one kind of test on it. The first command prints the addresses to use
CUBEBI_SLOT=N TMPDIR=<scratch folder> KEEP=1 ./scripts/rehearse-rebuild.sh --worktree
CUBEBI_SLOT=N CUBEBI_URL=<the copy's address> ./scripts/test-api.sh
CUBEBI_SLOT=N TMPDIR=<scratch folder> ./scripts/test-ui.sh --only <file>
CUBEBI_SLOT=N TMPDIR=<scratch folder> ./scripts/rehearse-rebuild.sh --remove
```

`CUBEBI_SLOT` says which checkout you work in ([Slots](/reference/testing#slots)). Never run tests that write against
the live stack. For script options, see [API tests](/reference/testing#api-tests) and
[browser checks](/reference/testing#interface-checks-test-ui-sh).

## Module map: the platform service

The platform service is the folder `platform/`, written in TypeScript. It answers `/api/…`, passes the listed Cube requests on to Cube,
and receives Cube's query log. The tests named below are in `platform/test/`.

| Concern | Files | What they own | Tests |
|---|---|---|---|
| Start and configuration | `platform/src/server.ts`, `platform/src/config.ts` | `server.ts` starts the service, removes expired sessions every 10 minutes, and stops cleanly. `config.ts` reads and checks every environment variable once, at start | `config.test.ts` |
| Order of a request | `platform/src/app.ts` | `createApp` puts the steps below in order and registers every route | `accessControl.test.ts`, `permissions.test.ts` |
| Host name | `platform/src/hostGuard.ts` | Refuses a request sent to a name the app does not expect | `hostGuard.test.ts` |
| Session | `platform/src/session.ts`, `platform/src/sessionStore.ts`, `platform/src/cookies.ts`, `platform/src/seal.ts` | Finds the session from its cookie, checks it again with the identity provider, and refuses a request without one. The store holds the SQL on the sessions tables. `seal.ts` encrypts what is kept but must stay secret | `session.test.ts`, `sessionStore.test.ts`, `poolStore.test.ts`, `cookies.test.ts`, `seal.test.ts` |
| CSRF | `platform/src/csrf.ts` | Refuses a change that does not come from the app's own pages | `csrf.test.ts` |
| Permissions | `platform/src/permissions.ts` | The names of the permissions, the route patterns (`PATHS`), the permission table (`ROUTE_TABLE`, `CUBE_PERMISSIONS`) and the gate that compares each request with it | `permissions.test.ts` |
| Roles and "view as" | `platform/src/roles.ts`, `platform/src/viewAs.ts` | Which role a person has, and whether a request is decided with the person's own role, groups and country or with a "view as" context | `roles.test.ts`, `viewAs.test.ts` |
| Sign-in | `platform/src/oidc.ts`, `platform/src/signinCookies.ts`, `platform/src/authLog.ts`, `platform/src/routes/auth.ts` | The exchange with the identity provider, the two cookies of a sign-in, the sign-in log (it writes only lines of a fixed set), and the routes for sign-in, sign-out and `/api/me` | `auth.test.ts`, `oidc.test.ts`, `authLog.test.ts`, `provider.test.ts`, `transport.test.ts` |
| Cube | `platform/src/cubeIdentity.ts`, `platform/src/cubeProxy.ts` | The token signed for each request to Cube, the list of Cube paths that are passed on (`CUBE_PATHS`), and the passing on | `cubeIdentity.test.ts`, `cubeProxy.test.ts` |
| Routes | `platform/src/routes/*`, for example `platform/src/routes/reports.ts` | One file per resource, each with a `register…` function that `app.ts` calls | A test file of the same name for most |
| Content permissions | `platform/src/contentAccess.ts`, `platform/src/routes/grants.ts`, `platform/src/routes/people.ts` | Who may view, edit or fully manage one report, dashboard or folder ([ADR 0041](/decisions/0041-content-permissions)): the rule, the level each route needs (`CONTENT_CLASSES`), and what a move keeps. It runs after the gate, inside the content routes. Grant updates, safe inheritance changes and exact people lookup are served by the two new routes | `contentAccess.test.ts`, `grants.test.ts`, `people.test.ts` |
| Audit log | `platform/src/audit.ts` | The list of actions, what a record may hold, and the one statement that writes it | `audit.test.ts` |
| Database and migrations | `platform/src/db.ts`, `platform/src/migrate.ts`, `platform/src/migrate-main.ts` | The connection pool and `inTransaction`; the runner that applies `platform/migrations/` in a container of its own before the service starts | `migrate.test.ts`, `migrate-main.test.ts` |
| Errors and request bodies | `platform/src/errors.ts`, `platform/src/validate.ts` | `wrap` turns whatever a handler throws into an answer. `validate.ts` holds the checks of ids and fields | `errors.test.ts`, `validate.test.ts` |

A request goes through `platform/src/app.ts` in this order. The first step that refuses it answers it.

1. The host name.
2. The session. Without one the answer is 401, and the request body has not been read.
3. The CSRF check, for every method that can change something.
4. The permission gate. A path that is not in the table is 404 for everyone. The few routes that need no session, such as
   `/api/health`, pass steps 2 and 4 without one.
5. The sign-in routes, which read no body.
6. The JSON body parser. A missing body becomes an empty object.
7. The route.

So a handler of a route in the table can rely on a session whose role holds the route's permission. A route registered before the body parser gets no body.

## Module map: the web client

The client is React, in `web/client/src/`. It has no router library: the part of the address after `#` names the page.

| Concern | Files | What they own |
|---|---|---|
| Entry and session | `web/client/src/main.jsx`, `web/client/src/App.jsx`, `web/client/src/api.js`, `web/client/src/AuthViews.jsx` | `App.jsx` asks who is signed in and picks the page. `api.js` sends every request, adds the CSRF token, sends a signed-out browser to sign-in, and answers `can('<permission>')`. `AuthViews.jsx` holds the signed-out views and the account menu |
| Pages | `web/client/src/pages/*`, for example `web/client/src/pages/Reports.jsx` | One file per page |
| Interface parts | `web/client/src/ui/*`, for example `web/client/src/ui/Shell.jsx` (the frame and the navigation, `NAV`) and `web/client/src/ui/Button.jsx` | Every button, field, dialog and message. [Interface patterns](/design/ui-patterns#the-parts) says when to use which |
| Data and rules | `web/client/src/components/*`: the chart (`web/client/src/components/Chart.jsx`), the hook that loads a query (`web/client/src/components/useCubeQuery.js`), and modules with rules only, such as `web/client/src/components/exploreQuery.js` | The rule modules import nothing, so `tests/web/` can load them as they are. Put a rule that needs a test there, not in a page |
| Colours, theme and formats | `web/client/src/tokens.js`, `web/client/src/styles.css`, `web/client/src/theme.js`, `web/client/src/format.js` | The design tokens, the same values as CSS variables, light and dark, and how numbers and times are shown. `tests/web/contrast.test.mjs` fails when the tokens and the CSS differ |

The client hides what a role cannot use. That is a convenience, not a control: the server's gate decides.

## The other parts

- `cube/`: Cube's configuration and hooks (`cube/cube.js`) and the data model (`cube/model/`). Tests: `tests/cube/`.
- `proxy/`: the single entry, a Caddy server (`proxy/Caddyfile`). Tests: `./scripts/test-proxy.sh`.
- `keycloak/realm/`: the numbered scripts that set up realm `cubebi`, and the driver that applies them. Tests: `./scripts/test-realm.sh`.
- `db/`: `db/init/` runs once, on an empty database; `db/setup/` runs at every start of the stack.

[Repository layout](/guide/repository) lists every folder.

## How to use the recipes

Each recipe gives the steps, the refusal to test, what fails when a step is forgotten, and the review tier.

- **What fails** was tried by leaving the step out and running the unit tests, `tests/cube/` and `tests/web/`, unless the recipe says
  "from the code". "Nothing" means that you have to remember it.
- **The review tier** comes from the files a change touches. The list in
  [Independent review gates](/guide/workflow#independent-review-gates) decides, not this page.
- Every recipe ends like every change: update the docs, tick the task, and write the build-log entry
  ([Definition of done](/guide/workflow#definition-of-done)).

## Add a route

This is a complete route that reads. The table `notes` and its path are made up.

```ts
// platform/src/routes/notes.ts
import type { Express } from 'express';
import type pg from 'pg';
import { wrap } from '../errors.js';
import { PATHS } from '../permissions.js';

export function registerNotes(app: Express, pool: pg.Pool): void {
  app.get(
    PATHS.notes,
    wrap(async (_req, res) => {
      const { rows } = await pool.query('SELECT id, name FROM notes ORDER BY id');
      res.json(rows);
    }),
  );
}
```

1. **Pattern.** Add the path to `PATHS` in `platform/src/permissions.ts`: `notes: '/api/notes'`.
2. **Permission.** Add its entries to `ROUTE_TABLE` in the same file. `...read(PATHS.notes, 'content.read')` gives `GET` and
   `HEAD`. Every other method is one entry: `{ method: 'POST', path: PATHS.notes, permission: 'content.write' }`.
   - **Two patterns that match one path,** such as `/api/notes/export` and `/api/notes/:id`: the first that has the request's method
     decides, in the table and among the handlers. Put the fixed path first in both.
   - **A new permission** goes into `PERMISSIONS`, with the lowest role that holds it, and into its copies: the lists and `LOWEST` in
     `platform/test/permissions.test.ts`, `LOWEST` in `tests/api/roles.mjs`, the list in `tests/api/auth.test.mjs` when a Developer
     holds it, and the permission tables of the two pages of step 10.
   - **Every new entry** also gets its class in `CONTENT_CLASSES` of `platform/src/contentAccess.ts`: the level it needs on a report,
     dashboard or folder, or an exemption with its reason. Register a route on such an object with `contentRoute`, not with `wrap` alone.
3. **Handler.** Write it in a file of `platform/src/routes/`, always inside `wrap`. Check ids with `parseId` and fields with
   `requireString` and the others of `platform/src/validate.ts`. Pass values to SQL as parameters, never as part of the text.
4. **A handler that changes something** does it in `inTransaction` and calls `writeRecord` with `actorOf(res)` inside the same
   transaction, so that the change and its audit record are stored together or not at all. `platform/src/routes/dashboards.ts` is the example
   to follow. If no audit action fits, [add one](#add-an-audit-action).
5. **Register it.** Call `registerNotes(app, pool)` in `platform/src/app.ts`, after the body parser, beside the other `register…` calls.
6. **Gate cases.** Add a case to `ENTRY_CASES` in `platform/test/permissions.test.ts` for each table entry: one for `GET` and one for
   `HEAD`. The test then sends the request as each role. An entry that needs `admin` also joins the list of admin entries in the same file,
   in the table's order. An entry under `/api/reports` also joins the list in `platform/test/reports.test.ts`.
7. **API tests.** Add them in `tests/api/`. A file whose name ends in `.test.mjs` is found by itself. Any other program has to join a set
   in `API_SETS` of `scripts/test-api.sh`, and needs a section there that starts it, like the one that begins with `if selected roles.mjs`.
8. **Lists written by hand.** Add the route to `ACCESS_SPECS` in `scripts/verify.sh` (every data route refuses a request
   without a session), to `HARMLESS` in `tests/api/access-control.test.mjs`, and to the lists of allowed and refused requests in
   `tests/api/roles.mjs`.
9. **Lines that moved.** Do [this step](#when-lines-move) last.
10. **Docs.** Add the route to the [HTTP API](/reference/http-api) and to three places of the configuration reference: the table of
    permissions and the table of methods and routes, both under [Roles and permissions](/reference/configuration#roles-and-permissions),
    and the table of methods and paths under [Errors](/reference/configuration#errors).

**Test the refusals:** no session (401), a role below the permission (403, and nothing changed), a bad id and a bad body (400), and an
object that does not exist (404).

| Forgotten | What fails |
|---|---|
| The entry in `ROUTE_TABLE` | `platform/test/permissions.test.ts`: "every method and pattern createApp registers has exactly one table entry, or is one of the four public pairs". In the app the route is 404 for everyone |
| The class in `CONTENT_CLASSES` | `platform/test/contentAccess.test.ts`: "no entry is without a class, and no class without an entry" |
| The gate cases | `platform/test/permissions.test.ts`: "covers every table entry with at least one case" |
| An entry that needs `admin`, in the list of step 6 | `platform/test/permissions.test.ts`: "only the generic Cube route is decided in the proxy, and every other entry names a permission" |
| A new permission's copies | `platform/test/permissions.test.ts`: "each permission and its lowest role", among others, and `npm run typecheck`. For the two files in `tests/api/`, from the code: `./scripts/test-api.sh` on a copy. For the tables on the pages: nothing |
| The security page's lines | `tests/web/security-refs.test.mjs`: "every referenced line holds its text" |
| The set of a new test program | From the code: `./scripts/test-api.sh` refuses to run and names the file |
| The section that starts it | From the code: `./scripts/test-api.sh` fails at its end, "the programs that ran are not those of the table" |
| The lists of step 8, the API page, the configuration reference | Nothing |

**Review tier:** security, because the permission table changes.

## Add an audit action

1. **Migration.** The table accepts only the actions its `CHECK` constraint lists. Write a [migration](#add-a-migration) that replaces
   `audit_log_action_check` with one that lists the new action too, as `platform/migrations/0007_reports.sql` does. A
   new type of object needs the same for `audit_log_object_type_check`. Keep every old value: rows that hold them are kept forever.
2. **Platform.** In `platform/src/audit.ts`, add the action to `AUDIT_ACTIONS`, in the migration's order, and to `ACTION_SPEC`: its outcome,
   its object type and the keys of its detail. A new object type goes into `AUDIT_OBJECT_TYPES`.
3. **Unit test.** In `platform/test/audit.test.ts`:
   - Add a valid input to `VALID`, and point `ACTIONS_MIGRATION` at the new file.
   - Add the action to the list in "the outcome and object type per action, …".
   - "the actions are exactly the CHECK of migration …" also compares the first migration's list with today's actions, leaving out those added
     since. Leave the new action out there too.
   - The same test reads the object types from the file `ACTIONS_MIGRATION` names. If your migration does not replace
     `audit_log_object_type_check`, let the test read them from the file that last did.
4. **Client.** Add the action to `web/client/src/components/auditActions.js`, in the same order. The search form reads that list.
5. **`verify.sh`.** Update the text of the constraints in `scripts/verify.sh`: `AUDIT_ACTIONS_SQL`, and `AUDIT_CHECKS` for an object type.
6. **Write the record** where the action happens, and add a case to `tests/api/audit.mjs`.
7. **[Lines that moved](#when-lines-move)**, and the list of actions in the [configuration reference](/reference/configuration#audit-log).

A record never holds a token, a password, the text of a query or a row of the warehouse.

**Test the refusals:** a record with an extra detail key is refused, and a change whose record cannot be written does not happen.

| Forgotten | What fails |
|---|---|
| Everything but step 2 | `platform/test/audit.test.ts`: "the actions are exactly the CHECK of migration …", "the outcome and object type per action, as plan 1.7 step 2 names them", and the two tests that check a valid input and an extra detail key for each action. `tests/web/audit-actions.test.mjs`: "the client's actions are the platform's, in the same order". `npm run typecheck` |
| `ACTION_SPEC` | `npm run typecheck`, and the same four tests of `platform/test/audit.test.ts` |
| The text in `scripts/verify.sh` | From the code: the check of the table's constraints, in `./scripts/verify.sh` on a copy |
| The security page's lines | `tests/web/security-refs.test.mjs`: "every referenced line holds its text" |

**Review tier:** security, because `scripts/verify.sh` changes.

## When lines move

The [security page](/guide/security) names the file and line that hold each of its claims, among them lines of `platform/src/permissions.ts`,
`platform/src/app.ts`, `platform/src/audit.ts` and `platform/src/cubeProxy.ts`. One line added above such a line fails
`tests/web/security-refs.test.mjs`. A new route, a new audit action and a new Cube path all do that.

1. Run `node --test 'tests/web/*.test.mjs'`. The message names each reference that moved, and the line its text is on now.
2. Correct the line in `docs/guide/security.md` and in `tests/web/security-refs.json`, both together.
3. Read the row again. The text on that line must still be what the claim rests on. If it is not, the claim has to change, not only
   the number.

A **Cube path** is passed on only when it is in `CUBE_PATHS` of `platform/src/cubeProxy.ts` and, with its permission, in `CUBE_PERMISSIONS`
of `platform/src/permissions.ts`. A unit test compares the two lists. Which data a new path can show, and which of Cube's scopes it needs, is a
question for the plan: read [ADR 0004](/decisions/0004-server-side-cube-proxy) and [ADR 0034](/decisions/0034-api-scopes-per-role) first.

## Add a page

1. **File.** Write the page in `web/client/src/pages/`. Build it from the parts in `web/client/src/ui/` and follow the
   [rules for every interface change](/design/ui-patterns#rules-for-every-interface-change). Load data through `api` of
   `web/client/src/api.js`. Show loading, empty and failed states.
2. **Address.** In `web/client/src/App.jsx`, add a line that picks the page by its section, with the permission it needs:

   ```jsx
   else if (section === 'notes') page = can('content.write') ? <Notes /> : <NotForRole />;
   ```

3. **Navigation.** Add an entry to `NAV` in `web/client/src/ui/Shell.jsx`: the group, the address, the label, the icon, the permission it `needs`
   (`null` for everyone) and its `sections`.
4. **Browser checks.** Add a file to `tests/ui/pages/` ([Adding checks](/design/ui-patterns#adding-checks)). Nothing has to be registered.
5. **The checks that list the navigation.** Correct `PEOPLE` in `tests/ui/shell.mjs`, which holds the entries each demo user sees, and the
   files that `grep -rn rail-items tests/ui` finds.
6. **The quick copy.** If the new file decides something by role, add a `refuse` row for it to `QUICK_TABLE` in
   `scripts/rehearse-rebuild.sh`, above the `allow` rows, and a case to the script's self-test. A later fix of that file then
   needs the full proof ([The quick copy](/reference/testing#the-quick-copy)).

Look at the page in light and dark, at a wide and a narrow width. `./scripts/test-ui.sh` takes those screenshots.

**Test the refusal:** a user without the permission does not see the entry, and gets the "no access" page when they type the address. The
control is the server's gate, so the routes the page calls need their own refusal tests.

| Forgotten | What fails |
|---|---|
| Steps 4 and 5 | Not the unit tests, `tests/web/` or the client's build: with a new page, its section and its navigation entry, and nothing else, all of them pass. From the code: only the browser checks on a copy show a navigation entry their lists do not name |
| The section in `App.jsx` | From the code: the address shows the dashboards |
| The `refuse` row | Nothing |

**Review tier:** standard. Security when the change touches `tests/ui/shell.mjs` or `scripts/rehearse-rebuild.sh`. A new navigation
entry always changes the first.

## Add a migration

The rules are in [Adding a migration](/guide/workflow#adding-a-migration). Read them first: an applied file is never edited, and
there is no way down. These change together with the new file in `platform/migrations/`:

1. The ordered list in `platform/test/migrate.test.ts` ("reads the real migrations folder: …").
2. A case in `scripts/test-migrations.sh` that applies the file to a database at the version before it, with rows in it.
3. The newest version that `scripts/test-realm.sh` expects in its `--idp` part. Search the script for `bi_app at`.
4. The versions that `scripts/test-restore-runbook.sh` expects after it has restored a dump from an earlier version. Search it for `applying`.
5. The checks in `scripts/verify.sh` of a table you change, if it has any, and the table in the
   [configuration reference](/reference/configuration#databases).
6. For a table that holds what people saved: the content hash, which shows that an upgrade or a test run left the saved content as it was. The
   scripts that take it are the ones `grep -ln 'content_hash()' scripts/*.sh` names.
7. After the deploy that applied it: the file's SHA-256 in the pinned list `APPLIED` of `platform/test/migrate.test.ts`.

**Test the refusal:** a row the new constraint must refuse is refused, and the rows from before are still there.

| Forgotten | What fails |
|---|---|
| The ordered list | `platform/test/migrate.test.ts`: "reads the real migrations folder: …" |
| The version in `scripts/test-realm.sh` | From the build log: `./scripts/test-realm.sh --idp`, which runs in CI. It was forgotten once |
| The versions in `scripts/test-restore-runbook.sh` | From the code: that script, which a full rehearsal and CI run |
| The pinned SHA-256 | Nothing |
| A case in `scripts/test-migrations.sh`, a new table in the content hash | Nothing (from the code) |

**Review tier:** standard. Security when the change is about sign-in, sessions or permissions, or touches a script on that
list, such as `scripts/verify.sh`. A table of saved content always does: three of the scripts of step 6 are on it, `scripts/rehearse-rebuild.sh`,
`scripts/test-api.sh` and `scripts/test-ui.sh`.

## Add a realm script

A realm script changes Keycloak's realm `cubebi`. The rules are in [A change to the realm](/guide/workflow#a-change-to-the-realm).
These change together with the new file in `keycloak/realm/`:

1. What the change must keep, in the comparison `REALM_DRIFT_PY` of `scripts/verify.sh`, with a self-test case that makes it fail.
2. A case in `scripts/test-realm.sh`, and the places there that list this tree's scripts by number: the records a first run leaves, and the
   test scripts, which are numbered above the tree's own.
3. The realm's settings in the [configuration reference](/reference/configuration#realm-cubebi).

**Test the refusal:** what the setting forbids is refused by Keycloak, not only that the setting is there. Run the script twice: the second
run changes nothing.

| Forgotten | What fails (from the code) |
|---|---|
| The places in `scripts/test-realm.sh` | `./scripts/test-realm.sh`, which runs in CI |
| The comparison in `scripts/verify.sh` | Nothing, unless the change contradicts what it already compares. `verify.sh` does check by itself that the realm recorded the new file |

**Review tier:** security.

## Add a `verify.sh` check

`scripts/verify.sh` checks a running stack. It runs after every deploy, on the live stack too, so a check **never writes and never signs in**.
A test that has to do either belongs in `tests/api/`.

1. **Place.** Put the check in the part of the script that prints its area's heading, near the end of the file. Put a function it needs further
   up, above `self_test`, so that the self-test can call it.
2. **Result.** Use `check "<what holds>" "<what was found>" "<what it must be>"`. For anything but a comparison, call `ok "<what holds>"` or
   `bad "<what holds>" "<why it failed>"`. Each call is one check.
3. **Database.** Read `bi_app` as the role `cubebi_ops`, which can read and not write:
   `docker exec "$P-db" psql -X -U cubebi_ops -d bi_app -Atc "<select>"`. Never use the superuser: another check reads the scripts and
   fails on it.
4. **Fail when unsure.** A read that fails, or finds nothing, must fail the check. It must never look like success.
5. **Secrets.** Never print one, and never put one on a command line.
6. **Self-test.** Add a case to `self_test` that gives the check's function a wrong answer and expects it to fail.
   `./scripts/verify.sh --self-test` needs no stack.
7. **Counts.** The last line says how many checks passed, and some pages repeat that number. It differs between the live stack, a copy
   and CI. Compare the previous run with the same environment. Check the [command reference](/reference/agent-commands)
   and the other pages for counts that need updating.

   ```sh
   grep -rnE '<old number>' README.md CLAUDE.md docs/guide docs/runbooks docs/reference
   ```

**Test the refusal:** the case the check exists for, such as a wrong token, a foreign host name or a missing constraint.

| Forgotten | What fails |
|---|---|
| The self-test case, a count on a page | Nothing (from the code) |

**Review tier:** security.

When adding a route, include an unauthenticated request in `ACCESS_SPECS` in `scripts/verify.sh`. The permission table test fails for an uncovered route.
