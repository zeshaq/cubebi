# Rebuild from scratch

How to recreate CubeBI on this host or a new one, from the repository alone.

- **Sections 2–4 are tested end to end.** `scripts/rehearse-rebuild.sh` runs them against a temporary copy; it
  last passed on 2026-12-08.
- **Section 6** records how the GitHub and Cloudflare side was set up in session 1, with account names replaced by
  placeholders. The lookups were re-checked on 2026-12-02; the create commands were run once, when the project
  was set up.

## What is and is not reproducible

| Thing | Reproducible? | How |
|---|---|---|
| Software | Exactly | Images pinned by digest, npm lockfiles ([bill of materials](/reference/versions)) |
| Sample warehouse data | Exactly | `SEED_ANCHOR_DATE=2026-12-02` on the pinned Postgres image |
| Demo reports and dashboard | Exactly | `scripts/seed-demo.sh` |
| Semantic model, web app, configuration | Exactly | In git |
| Secrets | New values each time, by design | `scripts/init-env.sh`. To keep the old ones, restore your own copy of `.env` |
| Content people created in the app | From a backup only | [Backup and restore](/runbooks/backup-restore) |
| Realms `master` and `cubebi`: their settings, roles, group and the client `bi-platform` | Exactly | The realm scripts in `keycloak/realm/` (`0001_realm.json` to `0006_admin_events.sh`), applied by `cubebi-realm` on every `up` (ADR 0023) |
| Realm `cubebi`'s admin events (who changed a role, group or user in the admin console, task 1.7.3) | From a backup only | They are rows of the `keycloak` database, in its dump ([ADR 0032](/decisions/0032-audit-log)); a new install starts with none, and `0006_admin_events.sh` turns them on |
| Keycloak's users (the demo users and everyone added in the console), their passwords and one-time-code set-ups, the realms' signing keys | From a backup only | The `keycloak` dump of a backup ([Backup and restore](/runbooks/backup-restore#restore-the-keycloak-database)). The demo users alone can be created again with `scripts/seed-users.sh` (new users, new ids) |
| Pre-aggregations | Rebuilt automatically | The refresh worker builds them in well under a minute on the sample data |
| Cube's documentation snapshot | Approximately | `scripts/fetch-cube-docs.sh`; Cube's site changes over time |
| GitHub and Cloudflare setup | By following section 6 | Not stored in git: they are account settings |

To rebuild the state at the end of a phase, check out its tag (`phase-0`, `phase-1`, …) before starting. A tag
is created on `main` when a phase's pull requests are merged, so `phase-0` exists once pull requests #1 and #2
are in.

## 1. Prerequisites

| Tool | Version used | Needed for |
|---|---|---|
| Linux host | Ubuntu 24.04 | |
| Docker Engine | 29.3.1 | Everything |
| Docker Compose | 5.1.1 (at least 2.39.0) | Everything. `docker-compose.yml` sets `build.provenance` on every build, which Compose accepts from v2.39.0 on; an older one stops at the first `docker compose` command with a schema error (`build` allows no unknown key). Check with `docker compose version` |
| git | 2.43 | Clone |
| bash, curl, openssl, python3 | any recent | Scripts |
| GitHub CLI (`gh`) | 2.96 | Only for section 6 |

The host must be able to pull images from Docker Hub once, or have them loaded already. After that the stack needs
no internet access.

**Check for conflicts first.** The stack uses subnet `10.246.10.0/24` and loopback ports 18450 (app),
18451 (Cube), 18452 (database) and 18456 (Keycloak administration). The optional docs site uses 18455.
Port 18454 is reserved for the closed SQL API ([ADR 0029](/decisions/0029-sql-protocol-closed)).

```sh
ss -tln | grep -E ':1845[0-6] '
ip -4 route | grep -F 10.246.10
docker ps -a --format '{{.Names}}' | grep '^cubebi-'
```

Investigate existing containers and port conflicts before starting. Use the [service status report](service-status)
for a running installation.

## 2. Get the code and create secrets

```sh
git clone git@github.com:zeshaq/cubebi.git && cd cubebi
# git checkout phase-0                             # optional: a specific point in history

SEED_ANCHOR_DATE=2026-12-02 ./scripts/init-env.sh   # exact copy of the original sample data
# or: ./scripts/init-env.sh                         # sample data ending today
```

`init-env.sh` writes `.env` with new random secrets, readable only by you, and refuses to overwrite an existing
file. Which choice to make:

- **`2026-12-02`** gives the identical dataset. The demo dashboard uses relative ranges such as "last 12 months",
  so it will look emptier the further today is from that date.
- **No anchor** gives fresh data ending today with the same shape, which is better for a demo.

The anchor only matters on the first start of an empty database volume. It must be a real date written as
`YYYY-MM-DD`: `init-env.sh` rejects any other format, and the database's first-start script checks it again
(format, then that it is a real calendar date) before it creates anything. A value such as `02-12-2026` would
otherwise be read as 12 February and seed a different dataset.

## 3. Start

```sh
docker compose up -d --build --wait
```

This builds the platform image (`cubebi-platform:local`) and the proxy image (`cubebi-proxy:local`, Caddy with the
built client), starts Postgres (which creates the roles and databases and seeds the warehouse), Cube Store, the Cube
API and the refresh worker, then runs `cubebi-migrate` once, which creates the tables of `bi_app` from
`platform/migrations/` and exits, then starts the platform service and, once it is healthy, `cubebi-proxy`, which
publishes the app on `127.0.0.1:18450`. Expect one to three minutes on first run. `cubebi-migrate` stays in state
"exited" (`docker compose ps -a` lists it; `docker logs cubebi-migrate` shows what it applied); that is normal, and
`--wait` accepts it only with exit status 0.

Keycloak ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)) comes up in the same `up`: the one-shot
`cubebi-db-setup` creates its role and database `keycloak` in `cubebi-db`, `cubebi-keycloak` starts (about 20 seconds;
it publishes no port), the one-shot `cubebi-realm` creates the permanent administrator `admin` of realm `master`,
removes the temporary bootstrap admin, applies the pending realm scripts (`0001`–`0007` on a fresh install, including the
read-only directory client `bi-directory`) and points `master` at the admin listener; it also creates the once-only `owner`
of realm `cubebi` as described below. Only then does `cubebi-proxy` start,
with the app on 18450 and Keycloak's admin console on `http://127.0.0.1:18456/auth/admin/` (sign in as `admin` with
`KEYCLOAK_ADMIN_PASSWORD` from `.env`). Both one-shot containers stay "exited" like `cubebi-migrate`.

### The first administrator

The realm driver creates `owner` in realm `cubebi` only while the realm attribute `cubebi_first_admin` is absent. It
uses `CUBEBI_FIRST_ADMIN_PASSWORD` from `.env` (20–128 characters, not `owner`) as a **temporary** password and adds
`UPDATE_PASSWORD` and `VERIFY_PROFILE`; the realm role is exactly `admin` plus Keycloak's default roles, the one group
is `all-countries` (through which it sees every country's rows; [ADR 0030](/decisions/0030-access-policies)), and it
has no client role or user attributes. Read that first password once from `.env`, open `http://127.0.0.1:18450` in Chrome and
sign in as `owner`. Keycloak asks for a new password first, then an e-mail address and name. Abandoning the password
update leaves the first password valid. You may add a one-time code to this account; it is not required.

The marker holds the creation time and user id and is written last. Later deploys change nothing once it exists:
deleting, disabling or renaming `owner` is never undone. If an `owner` already existed before the marker, the driver
never resets its password, enables it or changes its required actions; it only adds the missing `admin` role, the
group `all-countries` and the marker. On a realm that had its marker before task 1.4.2, the realm script
`0005_all_countries.sh` puts the marker's account in `all-countries` once. The realm script `0006_admin_events.sh` (task
1.7.3) turns Keycloak's admin events on in realm `cubebi` (details off, no expiration, login events off), so on a
fresh install the creation of `owner`, and on every install each later change in the admin console, leaves an admin event ([ADR 0032](/decisions/0032-audit-log));
`verify.sh` fails while those settings differ.
`verify.sh` fails for an unreadable marker, a failed account read or more than one exact `owner`, or when the marker's
account is not in `all-countries`, but reports a missing, disabled or first-password-pending account as information
rather than failing.

**Giving people their rows** (task 1.4.2, [ADR 0030](/decisions/0030-access-policies)). The views show a person only
the rows of their own `country` (a user attribute, editable by administrators only), every row in the group
`all-countries`, and the true `cost`, `gross_profit` and `gross_margin` only in the group `finance`. A person with no
country who is not in `all-countries` gets empty answers. In the admin console (`http://127.0.0.1:18456/auth/admin/`,
realm `cubebi`, Users, the user): set `country` under Attributes (spelled as in the data, for example `United Arab
Emirates`), or add the group under Groups. The change reaches the person's queries at their next session check, on the
first request once a minute has passed since the last one ([ADR 0025](/decisions/0025-sign-in-and-sessions)). After the
deploy of task 1.4.2, every live account without a `country`, other than the first administrator, sees no rows until
it gets one or a group. Keep exactly one group named `finance` and one named `all-countries`, both at the top level:
the token carries a group by its name only (the mapper `groups` of `bi-platform` has "full path" off), so a nested group
of the same name, `/divisions/finance` for example, would grant the same access. `verify.sh` fails (the check "the first
administrator … is in the group all-countries") while the account the marker `cubebi_first_admin` names is outside
`all-countries`; a deleted or disabled account is information only. Taking that account out of the group on purpose
therefore fails merge condition 2 until it is put back, or until a planned change alters the check.

The first password remains in `.env` and the env copy of each backup after first use. It is dead once the password is
changed, but an older `keycloak` restore can bring back the temporary credential and make it valid again; use the env
copy belonging to that backup. See [Backup and restore](/runbooks/backup-restore#secrets-in-a-restored-keycloak-database).

**Recovery after a lockout.** The public user name and local sign-in page mean 20 wrong passwords can disable `owner`.
Open `http://127.0.0.1:18456/auth/admin/`, sign in to realm `master` as `admin` with `KEYCLOAK_ADMIN_PASSWORD`, select
realm `cubebi` → Users → `owner`, and enable the account (clear its brute-force failures if the console offers that
action). The next realm driver run leaves this recovery alone. `verify.sh` reports a disabled owner without failing.

**Upgrading an existing install to this flow:** run `./scripts/init-env.sh --add-missing`; on a tree that already has
`CUBEBI_SESSION_KEY`, it adds `CUBEBI_FIRST_ADMIN_PASSWORD` alone. The usual deploy creates the owner on the existing
realm, adds no numbered realm script and needs no Keycloak restore to roll back. The live deploy does not wait for a
hand-created user.

**Upgrading an existing install to a commit that adds `.env` keys** (from epic 1.2 on, for example the three
`KEYCLOAK_…` passwords): first `./scripts/init-env.sh --add-missing`, which appends only the keys `.env` lacks, with
generated values, changes no line that is there and prints the key names only; then the usual
`docker compose up -d --build --wait --remove-orphans`. Without it, `up` stops at once with `required variable
KEYCLOAK_DB_PASSWORD is missing a value` and nothing is changed. On an install from before Keycloak, the `keycloak`
role and database are created inside the existing `cubebi-pgdata` volume; going back to an older commit leaves them
in place, unused.

**Upgrading an existing install to task 1.2.2** (realm `cubebi` as versioned scripts,
[ADR 0023](/decisions/0023-realm-as-versioned-scripts)): `./scripts/init-env.sh --add-missing` must print exactly
`Added to .env: KEYCLOAK_PLATFORM_CLIENT_SECRET` (on an install that already ran epic 1.2's package 1); if it names any
other key, or refuses the file, stop and find out why before the `up`. Then the usual
`docker compose up -d --build --wait --remove-orphans`: `cubebi-realm` is rebuilt with the scripts and run again; it
creates realm `cubebi` on the existing Keycloak (`docker logs cubebi-realm` lists `0001_realm.json` and
`0002_user_profile.sh` as applied and recorded) and sets the client's redirect URIs and secret. `./scripts/verify.sh`
then checks the realm against this tree (the four checks of "Realm cubebi"). From then on a change to the realm is a
new script ([workflow](/guide/workflow#a-change-to-the-realm)); a hand edit in the console of something the check reads
makes `verify.sh` fail.

**Upgrading an existing install to the session store** (plan 1.3 package 1,
[ADR 0025](/decisions/0025-sign-in-and-sessions)): `./scripts/init-env.sh --add-missing` must print exactly
`Added to .env: CUBEBI_SESSION_KEY` (64 hexadecimal characters, made with `openssl rand -hex 32`; the name is printed,
never the value); if it names any other key, or refuses the file, stop and find out why before the `up`. Without the
key, `up` stops at once with `required variable CUBEBI_SESSION_KEY is missing a value: set in .env
(scripts/init-env.sh --add-missing)` and nothing is changed. Then the usual
`docker compose up -d --build --wait --remove-orphans`: `cubebi-migrate` applies `0002_sessions.sql` (`docker logs
cubebi-migrate` names it), which creates the empty table `sessions` in `bi_app`, and `cubebi-platform` starts with the
key and the public address. Once `0002` is applied, the previous version's `cubebi-migrate` refuses the database, so going
back to an older commit needs a restore of `bi_app` from the backup taken before the upgrade
([Backup and restore](/runbooks/backup-restore)). The same rule applies once package 5's `0003_sign_out_everywhere.sql`
has been applied: after the live deploy, the way back is an owner-decided restore, not a redeploy of older code.

**Upgrading an existing install to task 1.4.8** (the identity provider as settings,
[ADR 0035](/decisions/0035-identity-provider-settings)): no `.env` key is added (the fourteen new keys are optional and
unset), so `./scripts/init-env.sh --add-missing` prints that none were missing. Take the usual backup first, then the
usual `docker compose up -d --build --wait --remove-orphans`: `cubebi-migrate` applies `0005_session_issuer.sql`, which
**deletes every session** (everyone signs in once more; no saved content changes) and adds the column `issuer`, and
`cubebi-platform` is rebuilt and recreated. The migration cannot be rolled back by redeploying an earlier commit: the
earlier `cubebi-migrate` refuses the database (it holds a version it does not know), and the earlier platform could
not write the table; the way back is an owner-decided restore of `bi_app` from that backup
([Backup and restore](/runbooks/backup-restore)).

**Upgrading an existing install to task 1.4.6, the server part** ("view as" for admins,
[ADR 0036](/decisions/0036-view-as)): no `.env` key is added, so `./scripts/init-env.sh --add-missing` prints that none
were missing. Take the usual backup first, then the usual `docker compose up -d --build --wait --remove-orphans`:
`cubebi-migrate` applies `0006_view_as.sql`, which adds the nullable column `view_as` to `sessions` (existing sessions
stay, with none) and replaces the audit log's action check by one that also lists `view-as.start` and `view-as.stop`
(no row is changed, the append-only trigger is not touched), and `cubebi-platform` is rebuilt and recreated; nothing
under `cube/` changes, so no Cube container is recreated. **The way back** is not a redeploy of an earlier commit: the
earlier `cubebi-migrate` refuses a database that holds 0006 ("migrated by newer code") and exits 1, and
`cubebi-platform` waits for it, so the platform would stay down. The way back is an owner-decided restore of `bi_app`
from the backup taken before the deploy ([Backup and restore](/runbooks/backup-restore)), which also puts the audit
log back to that time. Short of that, a bad build is answered by a fix on top: with no context stored, every request is
decided exactly as before.

**Upgrading an existing install to task 1.6.1** (reports, [ADR 0039](/decisions/0039-report-object)): no `.env` key is added.
Take the usual backup first, then the usual `docker compose up -d --build --wait --remove-orphans`: `cubebi-migrate` applies
`0007_reports.sql`, which renames the table `charts` to `reports` in place (every row keeps its id; the new columns get their
defaults) and `dashboard_items.chart_id` to `report_id`, and adds the report's actions to the audit log's checks, and
`cubebi-platform` and `cubebi-proxy` are rebuilt and recreated. Between the migration and the start of the new platform, the old
platform's chart and dashboard pages fail; a browser tab opened before the deploy gets 404 for its reports until it is
loaded again. **The way back** is, as for 1.4.6, an owner-decided restore of `bi_app` from that backup: the earlier
`cubebi-migrate` refuses a database that holds 0007.

**Upgrading an existing install to task 1.6.2** (folders, [ADR 0040](/decisions/0040-folders)): no `.env` key is added. Take the usual
backup first, then the usual `docker compose up -d --build --wait --remove-orphans`: `cubebi-migrate` applies `0008_folders.sql`, which
adds the table `folders` and the empty column `folder_id` to `reports` and `dashboards` (so everything starts at Home, and no
row is changed otherwise) and the folder's actions to the audit log's checks, and `cubebi-platform` and `cubebi-proxy` are rebuilt and
recreated. **The way back** is, as for 1.6.1, an owner-decided restore of `bi_app` from that backup: the earlier `cubebi-migrate` refuses a
database that holds 0008.

**Upgrading an existing install to task 1.6.3, the first half** (content permissions, [ADR 0041](/decisions/0041-content-permissions)): no
`.env` key is added. Take the usual backup first, then the usual `docker compose up -d --build --wait --remove-orphans`: `cubebi-migrate`
applies `0009_content_permissions.sql`, which adds the table `content_grants` and the empty column `owner_sub` to `dashboards`, gives
everyone full access to each top-level folder and to each report and dashboard that is in no folder (so nobody loses anything), and
adds the moves and grants to the audit log's actions. `cubebi-platform` and `cubebi-proxy` are rebuilt and recreated. **The way
back** is, as for 1.6.1, an owner-decided restore of `bi_app` from that backup: the earlier `cubebi-migrate` refuses a database that
holds 0009.

**Upgrading to dashboard history (2.1.3).** Back up the app database before rebuilding.
Migration 0013 copies every existing dashboard document to version 1 and installs triggers for
legacy writes. Allow space for those snapshots and for subsequent versions. A rollback requires
restoring the matching pre-upgrade backup on a copy before switching back to the old build.

**Upgrading to dashboard links (2.5.2).** Back up the app database before rebuilding. Migration 0012 adds a
nullable unique slug to dashboards. Existing dashboards keep their content and start without a slug.
A fresh demo seed names Sales overview `category-detail`. On a previously seeded installation, an editor can set it manually.

**Upgrading to dashboard presets (2.3.6).** Back up the application database before the normal rebuild.
Migration `0011_dashboard_presets.sql` adds the initially empty preset table and extends the audit log
checks for shared preset saves and deletions. Existing dashboard permissions are unchanged. To revert to
an older version, restore the pre-upgrade backup with the owner's approval.

After deploying the content grants migration (0009), count the content that nobody was given access to:

```sh
docker exec -i cubebi-db psql -X -U cubebi_ops -d bi_app -At -v ON_ERROR_STOP=1 <<'SQL'
-- content without a grant: the count
SELECT (SELECT count(*) FROM public.folders o
    WHERE o.parent_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.folder_id = o.id))
  + (SELECT count(*) FROM public.reports o
    WHERE o.folder_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.report_id = o.id))
  + (SELECT count(*) FROM public.dashboards o
    WHERE o.folder_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.dashboard_id = o.id));
SQL
```

**Expect 0.** The earlier platform writes no grant, so something it saved while the migration ran would have none, and only
Admins would see it. If the count is not 0, run the repair, which is the migration's own three inserts, and count again. An
item that has a grant is passed over, so running it twice changes nothing. It writes no audit record: note it in the build log.

```sh
docker exec -i cubebi-db psql -X -1 -U bi_app -d bi_app -v ON_ERROR_STOP=1 <<'SQL'
-- content without a grant: the repair
INSERT INTO public.content_grants (folder_id, principal_type, principal, level)
  SELECT o.id, 'everyone', '', 'full' FROM public.folders o
  WHERE o.parent_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.folder_id = o.id);
INSERT INTO public.content_grants (report_id, principal_type, principal, level)
  SELECT o.id, 'everyone', '', 'full' FROM public.reports o
  WHERE o.folder_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.report_id = o.id);
INSERT INTO public.content_grants (dashboard_id, principal_type, principal, level)
  SELECT o.id, 'everyone', '', 'full' FROM public.dashboards o
  WHERE o.folder_id IS NULL AND NOT EXISTS (SELECT 1 FROM public.content_grants g WHERE g.dashboard_id = o.id);
SQL
```

**Only before package 4 is deployed** (the second half of task 1.6.3, which lets people give and take access). After that,
content without a grant is private, and the repair would open it to everyone. `./scripts/test-migrations.sh` runs these two
statements as they stand here.

**Going back after a deploy that changed the token for Cube** (task 1.4.5 added the role to it,
[ADR 0034](/decisions/0034-api-scopes-per-role)): roll the platform and Cube back together, from the same earlier
commit (`docker compose up -d --build --wait` of that checkout rebuilds both), never one of them alone: an earlier
platform's tokens carry no role, which the later Cube's hook refuses on every scoped route, and a later platform's
tokens meet an earlier Cube that ignores the role.

**Which containers an upgrade recreates.** Compose recreates a container when its configuration or its image id
differs. `cubebi-db` and `cubebi-cubestore` run pulled images pinned by digest and are recreated only when their own
service changes; neither may be recreated by an upgrade that does not change them (Cube Store's volume holds the
pre-aggregations). Every other container runs an image built by `up -d --build` (`cubebi-cube`, `cubebi-cube-refresh`,
`cubebi-platform`, `cubebi-migrate`, `cubebi-db-setup`, `cubebi-keycloak`, `cubebi-realm`, `cubebi-proxy`). Until task
1.2.2, buildx attached a provenance attestation to each build, and on this host's containerd image store that gave every
build a new image id even when nothing had changed (the image's "created" date stays that of the first build, so
`docker images` does not show it). That is why the deploy of package 1 recreated `cubebi-cube`, `cubebi-cube-refresh`,
`cubebi-platform` and `cubebi-migrate` although their files and configuration were unchanged. Since task 1.2.2 every
build in `docker-compose.yml` has `provenance: disabled=true`, so an unchanged image keeps its id and its containers are
kept. The deploy of task 1.2.2 itself still recreates all eight once (their images get new ids without the
attestation); after that, an upgrade recreates only the containers whose image or configuration it changes. A
one-shot container (`cubebi-migrate`, `cubebi-db-setup`, `cubebi-realm`) runs again on every `up` either way.
`./scripts/rehearse-rebuild.sh --upgrade-from` lists what the upgrade recreated and why, then deploys the target again
unchanged from the same folder and lists what that recreated; it fails if Cube Store is recreated by the upgrade, or
the database or Cube Store by the unchanged deploy. (On a copy the upgrade also recreates `cubebi-rb-db`, because its
`db/init` bind mount names the target tree's folder; the live stack always deploys from one folder.)

**Upgrading an existing install** from before task 1.1.2 (versioned migrations): the same
`docker compose up -d --build --wait --remove-orphans` as any upgrade. Take a backup first
([Backup and restore](/runbooks/backup-restore)). The new `cubebi-migrate` finds the existing tables, applies the
baseline `0001`, which only says `IF NOT EXISTS` and so changes no table or row, and records it in a new table,
`schema_migrations`; then the platform is recreated. `./scripts/verify.sh` then checks that `cubebi-migrate`
exited with code 0 and that `schema_migrations` is at `0001`. Code from before task 1.1.2 ignores that table, so
going back to an older commit needs no restore as long as no migration after `0001` was applied.

**If a migration fails at `docker compose up`** (this one or any later one), `up` exits non-zero, `cubebi-migrate`
stays exited with status 1 (`docker logs cubebi-migrate` says why) and the platform is **not started**. Expect the app
to be down until you take the way back: when the image changed, Compose replaces the platform container in its create
phase, before it starts `cubebi-migrate` and waits for it, so the old platform is already gone when the migration
fails. This is read from how Compose orders an `up`; the rehearsal has not run a deploy whose migration fails. What
the rehearsal does check (`./scripts/test-restore-runbook.sh`, case "refused") is the other half: when
`cubebi-migrate` exits 1 during `docker compose up -d --wait`, `up` fails and the platform stays stopped. The way
back is the backup taken before the deploy and the restore in [Backup and restore](/runbooks/backup-restore), from a
checkout of the commit the stack ran before (its "Before you start" says how to find that commit and to build its
image first). A failed file leaves no trace of itself, so when it was the only new
file of the deploy, the old code's `docker compose up -d --build --wait` brings the old version up again without a
restore; when files before it in the same deploy were applied, the old code refuses the database (it holds versions
it does not know) and the restore is needed. A file that contained `COMMIT` may have left part of itself (ADR 0020).

**Upgrading an existing install** from before task 1.1.4, when the app ran in a container named `cubebi-web`: use
`docker compose up -d --build --wait --remove-orphans`. The service is now `platform`, and without
`--remove-orphans` the old container keeps port 18450 and the new one cannot start.

**Upgrading an existing install** from before task 1.1.5 (the proxy): the same
`docker compose up -d --build --wait --remove-orphans`. Compose recreates `cubebi-platform` without its published
port, and only then, because the proxy waits for a healthy platform, creates `cubebi-proxy`, which takes port 18450.
This step orphans nothing: every container of the old install is still a service of the new compose file, so
`--remove-orphans` changes something only on an install that still runs `cubebi-web` from before task 1.1.4. No
volume is created or touched. The app is unreachable for the seconds between the platform's recreation and the
proxy's start.

**Upgrading an existing install** from before task 1.2.5 (Cube's configuration in an image, ADR 0024): the same
`docker compose up -d --build --wait --remove-orphans`. It builds `cubebi-cube:local` from `cube/` and recreates
`cubebi-cube` and `cubebi-cube-refresh` from it, without the bind mount of `./cube`. Cube Store keeps its volume, so
the pre-aggregations are not rebuilt from nothing. Queries fail for the seconds Cube takes to start again. From then
on a change to `cube/cube.js` or `cube/model/` reaches Cube only through `up -d --build`; editing the files in the
checkout changes nothing that runs, and `CUBEBI_EXPECT_TREE=1 ./scripts/verify.sh` says when the running files and
the checkout differ.

The last step of the database's first-start script creates a marker table, `cubebi_init_complete`, in the
`postgres` database. The database counts as healthy only when Postgres answers over TCP **and** that marker
exists, so a first start that failed or was interrupted part-way leaves `cubebi-db` unhealthy and `--wait` fails,
instead of reporting a half-built database as ready.

## 4. Seed the demo and verify

```sh
./scripts/seed-demo.sh      # creates the "Sales overview" dashboard (SQL in cubebi-db, no sign-in); skips if one exists
./scripts/verify.sh         # exits non-zero on any failure
```

On a brand-new install the verify script may say it is waiting for the refresh worker to finish building the
pre-aggregation. That is normal and takes well under a minute on the sample data.

For a short time whenever the pre-aggregation is built from nothing, queries can return **partial totals with no
error**. That happens after the first start and again whenever the Cube Store volume (`cubebi-cubestore`) is
recreated, so it applies to an established install too. The refresh worker builds the pre-aggregation one monthly
partition at a time; until the first partition exists, queries fail with "No pre-aggregation partitions were built
yet", and from then until the last one exists, Cube answers from the partitions built so far. The verify script
waits (up to 5 minutes, each request cut off after 30 seconds) until the revenue total Cube serves from the
pre-aggregation equals the total computed directly from the database, and then checks it ("pre-aggregated revenue
total equals the database total"). Do not read figures from the app until that check passes. See [partial totals on sample data](/guide/limitations#queries-and-cube).

If you used the anchor `2026-12-02`, the last check reads **"sample warehouse is identical to the reference
dataset"**. That line is the proof of an exact rebuild.

Open <http://127.0.0.1:18450>, the app's one address (never `localhost`; [getting started](/guide/getting-started)
says why). From another machine: `ssh -L 18450:127.0.0.1:18450 <host>` with the local port 18450, then open
`http://127.0.0.1:18450` there; a tunnel on another local port is redirected to 18450 and stops working.

## 5. Restore content (optional)

To bring back reports and dashboards from an earlier install, follow
[Backup and restore](/runbooks/backup-restore) after section 3 and before section 4. A rebuilt install has new realms
with only the once-only `owner` created by the driver. Other Keycloak users, their passwords and one-time-code set-ups,
and the realms' signing keys come back only from the `keycloak` dump of a backup, restored the same way
([Restore the Keycloak database](/runbooks/backup-restore#restore-the-keycloak-database)). Demo users are not
created by a rebuild; see [Demo users](/guide/demo-users).

## 6. Recreate the repository and docs pipeline

Only needed when setting the project up under a new GitHub or Cloudflare account.

### GitHub repository

```sh
gh repo create <owner>/cubebi --private --description "Self-hosted BI platform on Cube Core (monorepo)"
git remote set-url origin git@github.com:<owner>/cubebi.git
git push -u origin main
```

Push over SSH. A `gh` token without the `workflow` scope cannot push workflow files over HTTPS.

### Cloudflare Pages project and CI token

You need a Cloudflare API token allowed to create Pages projects and API tokens. Keep it out of GitHub; it is
used only here. The commands read it from a file so it never appears on screen.

```sh
CF=$(cat /path/to/cloudflare-admin-token.txt)
API=https://api.cloudflare.com/client/v4
ACCOUNT=$(curl -s -H "Authorization: Bearer $CF" $API/accounts | python3 -c "import json,sys; print(json.load(sys.stdin)['result'][0]['id'])")

# 1. The Pages project (production branch: main)
curl -s -X POST -H "Authorization: Bearer $CF" -H 'Content-Type: application/json' \
  "$API/accounts/$ACCOUNT/pages/projects" -d '{"name":"cubebi","production_branch":"main"}'

# 2. Find the ID of the "Pages Write" permission group
PG=$(curl -s -H "Authorization: Bearer $CF" $API/user/tokens/permission_groups | \
  python3 -c "import json,sys; print([g['id'] for g in json.load(sys.stdin)['result'] if g['name']=='Pages Write'][0])")

# 3. A CI token that can only deploy Pages on this account
BODY=$(python3 -c "import json; print(json.dumps({'name':'cubebi-docs-ci (GitHub Actions, Pages only)','policies':[{'effect':'allow','resources':{'com.cloudflare.api.account.$ACCOUNT':'*'},'permission_groups':[{'id':'$PG'}]}]}))")
CI_TOKEN=$(curl -s -X POST -H "Authorization: Bearer $CF" -H 'Content-Type: application/json' $API/user/tokens -d "$BODY" | \
  python3 -c "import json,sys; print(json.load(sys.stdin)['result']['value'])")

# 4. Store it, and the account ID, as repository secrets (values go through stdin, not the screen)
printf '%s' "$CI_TOKEN" | gh secret set CLOUDFLARE_API_TOKEN -R <owner>/cubebi
printf '%s' "$ACCOUNT"  | gh secret set CLOUDFLARE_ACCOUNT_ID -R <owner>/cubebi
```

If the project name `cubebi` is taken on `pages.dev`, choose another and change `--project-name` in
`.github/workflows/deploy-docs.yml`.

### First deploy

Push any change under `docs/` to `main`, or run the workflow by hand:

```sh
gh workflow run "Deploy docs (Cloudflare Pages)" -R <owner>/cubebi
gh run watch -R <owner>/cubebi
```

The site appears at `https://<project>.pages.dev`. Other branches deploy to `https://<branch>.<project>.pages.dev`.

**The site is behind Cloudflare Access** (since 2026-12-04, at the owner's request; [ADR 0008](/decisions/0008-docs-site-and-deploys)
has a dated note). In Cloudflare Zero Trust, an Access application of type "self-hosted" covers the project's
production host name and its preview subdomains (a wildcard for `*.<project>.pages.dev`), with one Allow policy that
admits only the owner's e-mail address and the one-time PIN login method. A rebuild of the Pages project must set this
up again **before** the first deploy, or the site is public until it is: Access is configured on the account, not in
this repository, and a new project starts without it. The deploy workflow is not affected (it uploads through the
API with its token). Plain `curl` of the site now gets a redirect to Cloudflare's sign-in page, so nothing in CI or in
the scripts fetches the published site; the docs deploy's own result is the check that it was published.

### Research source (optional)

```sh
./scripts/fetch-cube-docs.sh     # about 350 requests to docs.cube.dev, into docs/cloud-vs-core/source/
```

## 7. Rehearse without risk

```sh
./scripts/rehearse-rebuild.sh                     # the current commit
./scripts/rehearse-rebuild.sh phase-0             # any tag, branch or commit
TMPDIR=<scratch> ./scripts/rehearse-rebuild.sh --worktree   # the working tree, uncommitted work included
./scripts/rehearse-rebuild.sh --upgrade-from main           # start main, then upgrade the copy to HEAD
./scripts/rehearse-rebuild.sh --upgrade-from HEAD --worktree   # ... or from HEAD to the working tree
KEEP=1 ./scripts/rehearse-rebuild.sh              # leave the copy running (any mode)
./scripts/rehearse-rebuild.sh --remove            # remove a copy left running
KEEP=1 ./scripts/rehearse-rebuild.sh --quick --since <commit> --worktree   # a quick copy, not a rehearsal (below)
./scripts/rehearse-rebuild.sh --self-test         # the guards, the file list and the quick form on made-up files; no Docker
```

**Slots** (plan 1.1 package 8, [ADR 0027](/decisions/0027-parallel-builders)): the names below are slot 0's, the main
checkout's. In slot N (1 to 9), run it from the slot's worktree with `CUBEBI_SLOT=N` (or `--slot N`) and `TMPDIR` set to
the slot's scratch folder (a folder named `slotN`): the copy is then `cubebi-rbN` on `127.0.0.1:18550+10N` to
`18556+10N` and `10.246.(11+20N).0/24`, its folders `cubebi-rehearsalN-XXXXXX`, and a name, port or subnet of another
slot fails the guards like a live one. `CUBEBI_SLOT` must be the slot of the tree the script lies in; while any slot
worktree exists it has no default (the main checkout needs `CUBEBI_SLOT=0`). `KEEP=1` prints the slot with the six
variables. A tree from before task 1.1.8 knows only `1855x`, so rehearse it (and `--upgrade-from` it) in slot 0; one from
before task 1.1.13 knows the slots up to 3, so rehearse it (and `--upgrade-from` it) in slot 0, 1, 2 or 3. See
[Slots](/reference/testing#slots).

**Tickets and free disk** (plan 1.1 package 12, [ADR 0042](/decisions/0042-nine-slots-and-building-ahead)). Before a copy is
made (a normal run, `--upgrade-from` and `--quick`; not `--remove` or `--self-test`), and before anything is exported:

- **Free disk.** `TMPDIR` and Docker's data folder must each have 200 GB free, in slot 0 20 GB. When `docker info` names
  containerd's snapshotter, the images and the build cache lie in containerd's own folder, so `/var/lib/containerd` must have
  it too. Docker does not say where that folder is: a containerd set up to keep its data elsewhere is not found, and its
  disk is not checked. Less space is refused (exit 2, "Nothing was done"), and so is a folder or a size that cannot be read.
  Only a data folder of Docker or containerd that does not exist on this host (Docker in a virtual machine) is passed over, with
  a line that says so. No option and no variable lowers the line.
- **A ticket.** The run locks one of the files `<scratch>/tickets/1`, `2`, … (`<scratch>` is the folder `TMPDIR` lies in) and
  holds it until it ends, however it ends. Their number, six today, is how many rehearsals run at once. With none free it
  waits, says so every minute, and after 90 minutes ends with exit 2 and "Nothing was done". A copy kept with `KEEP=1`
  holds no ticket once the run has ended.
- **No tickets.** In slots 1 to 9 a missing folder, or one without a file named by a number, is refused (exit 2) with the
  line that makes it. A symbolic link is no ticket. Slot 0 says "no cap" and goes on, so CI and a clone without slots need none. The orchestrator makes
  the files, and makes them again after a restart of the host has emptied the scratch folder. They are read-only, since the lock
  needs no more and no file is then added by mistake, which would raise the cap:
  `mkdir -p <scratch>/tickets && (cd <scratch>/tickets && chmod 755 . && touch 1 2 3 4 5 6 && chmod 444 1 2 3 4 5 6 && chmod 555 .)`.
- **"Ticket lost"** before the last line: the process that held the ticket ended during the run, so another rehearsal may
  have run past the cap. The verdict and the exit status are those of the rehearsal all the same.

It exports the tree to a new folder `cubebi-rehearsal-XXXXXX` under `$TMPDIR` (default `/tmp`), renames every
resource to `cubebi-rb-*` on subnet `10.246.11.0/24` and ports 1855x (`127.0.0.1:1845x` and `localhost:1845x`
become `1855x`), generates new secrets, builds and seeds it,
runs the tree's own verify script against it and then the tree's own API tests (`scripts/test-api.sh`, when the
tree has it; an older commit without it is verified only), the tree's own browser checks (`scripts/test-ui.sh`, whole,
when the tree has it, [reference](/reference/testing#interface-checks-test-ui-sh); the screenshots go into
`.rehearsal-ui/` of the copy's folder and are removed with it) and the tree's own restore runbook test
(`scripts/test-restore-runbook.sh`, when the tree has it, from the copy's folder: it runs the
[backup and restore](/runbooks/backup-restore) blocks as written against the copy), then the refusal cases of
`verify.sh`'s deployed-configuration checks (when the tree has them): it changes the copy's `cube.js`, adds a model
file and moves one away, and `verify.sh --deploy-only` must report all three as files the running Cube does not hold
(a failure with `CUBEBI_EXPECT_TREE=1`, information lines without it); it then rebuilds Cube's image from that tree
without deploying it, and the image-id check must fail for both Cube containers. It puts the image's name and the
tree back and checks that all five deployed-configuration checks pass again; nothing is recreated. Then it removes
it all: containers, volumes, network, built images and folder. After every start it checks the one-shot `cubebi-rb-migrate`, when the tree has one: it
must have exited with code 0, and a platform container started by that start must have started after the
migrations finished; otherwise the run fails. The real stack is not touched. Run it before tagging a phase and after upgrading any
pinned image.

The modes:

- **A commit** (the default, `HEAD`) is exported with `git archive`, so nothing untracked can help.
- **`--worktree`** copies exactly the tracked files plus the untracked files that are not git-ignored, minus
  tracked files deleted in the working tree. So `.env`, `backups/`, `node_modules` and the docs snapshot never enter
  the copy. It refuses to run when `TMPDIR` is unset, so a builder's copy is written to its scratch folder.
- **`--upgrade-from <ref>`** starts the copy from `<ref>` and seeds it, takes a hash of the saved content (the
  ordered rows of `folders`, `reports`, `dashboards` and `dashboard_items`, every column, and the grants of each; a stack from before migrations 0007,
  0008 and 0009 is read as they leave it; only the hash is printed), then brings the target
  (a commit, `HEAD` by default, or the working tree with `--worktree`) up over the same containers and volumes with
  `--remove-orphans`. The target tree gets the first tree's `.env`, to which the target's own
  `scripts/init-env.sh --add-missing` adds the keys the target needs (as on the live `.env` before such a deploy). It fails if the hash changed or the content is
  empty, and then runs the **target tree's own** `verify.sh` and, if the target has one, its own `test-api.sh`
  and `test-ui.sh`, so a roll-back rehearsal checks old code with old checks.
- **`KEEP=1`** leaves the copy running and prints the six variables that point `verify.sh` at it
  (`CUBEBI_PREFIX`, `CUBEBI_URL`, `CUBE_URL`, `CUBEBI_SUBNET`, `CUBEBI_ADMIN_URL`, the copy's admin listener on 18556,
  and `CUBEBI_ENV_FILE`, the copy's own `.env`), with
  the folder of the tree the copy runs (the target tree after `--upgrade-from`). Run `verify.sh` with all six,
  from the repository or from that folder. Without `CUBEBI_ENV_FILE`, `verify.sh` reads the env file only for the
  live prefix `cubebi`; for a copy the checks that read it fail unread (the first SQL protocol check, which then sends
  no password from a file, and the Keycloak checks that need a secret), so no live secret reaches a copy. The same happens, without reading the file, when `CUBEBI_ENV_FILE` names a file
  outside the folder the copy's `cubebi-rb-db` container was started from (the live `.env`, for example). Run the
  API tests against it from the repository with
  `CUBEBI_URL=http://127.0.0.1:18550 ./scripts/test-api.sh` (they create and delete `apitest-` objects on the copy
  only), and the browser checks with `./scripts/test-ui.sh` (with `TMPDIR` set; `--only <file>` for one area). A kept copy
  keeps the rehearsal's screenshots. Remove the copy with `./scripts/rehearse-rebuild.sh --remove`; a new run also
  replaces it. Neither works while a `test-ui.sh` runs, because its container is attached to the copy's network: let it
  end, or remove a container left over with `./scripts/test-ui.sh --clean`.
- **`--quick --since <commit>`** (with `KEEP=1`, and `--worktree` or a commit, `HEAD` by default) makes a **quick copy**:
  it exports, renames, builds, starts, seeds and runs `verify.sh` as a normal run does, and stops there. It runs no API,
  browser, restore or refusal tests, so it is **not a rehearsal**. It exists for a fix round that changes only page code
  ([How we work](/guide/workflow#the-loop-for-one-work-package), "Fix rounds"), and the head that is merged still needs a
  full run. Before it exports anything or touches an earlier copy, it compares every file of the commit with the target
  (path, executable bit, bytes; untracked files included), prints each path that differs, and refuses (exit 2) unless all
  of them are page code, its checks or docs pages by [its own table](/reference/testing#the-quick-copy). Its last
  line before the `KEEP=1` block is `QUICK COPY READY (no rehearsal; since …)` with exit 0, or `QUICK COPY FAILED.` with
  exit 1. Run the whole `./scripts/test-ui.sh` on the copy only after `QUICK COPY READY`, then remove it with `--remove`.
  After `QUICK COPY FAILED.` the block prints no test command. It says what is left (a copy with containers stays, to look
  at) and how to remove it: fix what failed and make a new quick copy.
- **`--remove`** removes a kept copy with the same guards. With no copy present it changes nothing and says so.
  If the folder the copy was started from is gone (a reboot cleared the scratch folder, while the containers came
  back), it removes the copy through a fresh renamed export of `HEAD`, since Compose finds the containers by their
  project label. A folder whose `docker compose down` failed is kept while parts of the copy remain, so that
  `--remove` can use it again.
- **When `--remove` cannot remove all of a copy**, it says so and changes nothing more; every later run stops the
  same way until the copy is gone. Two situations lead there, and the way out of both is for the person operating
  the host or the orchestrator. **A builder does not take it: it stops and reports, and never types a `docker`
  or `docker compose` command to remove a copy.**
  - *"could not remove all of the copy; left: …"*, naming an image, volume or network that the committed compose
    file does not declare. This happens when a kept `--worktree` copy declared a new object (for example a new
    service's `cubebi-rb-…:local` image) and its folder was cleared (a reboot): the fresh export of `HEAD` that
    `--remove` falls back to does not name the object, so Compose leaves it. Either commit the change that declares
    it and run `--remove` again, or remove each object it lists by hand, after checking that every name starts with
    `cubebi-rb-` (`docker image rm`, `docker volume rm`, `docker network rm`; `docker rm -fv` for a container).
  - *"the copy was started from …, which fails the guards (no compose file at …). Nothing removed."*: the copy's
    folder still exists but has lost its compose file (`/tmp` ages files out, after 30 days on this host). Check
    that the folder named is a `cubebi-rehearsal-XXXXXX` folder under the scratch folder or `/tmp`, delete it
    (`rm -rf`), and run `--remove` again: it then removes the copy through the fresh export of `HEAD`, as for a
    folder that is gone (and may stop at the first situation).

  Finish with `./scripts/rehearse-rebuild.sh --remove`, which must answer "No rehearsal copy found".

Safeguards: every Compose command goes through one function with the fixed project name `cubebi-rb` and the
copy's own compose file and folder, and that function repeats the folder test and the rename check on every call.
Every tree, including the target tree of `--upgrade-from`, passes two guards before any Compose command other than
a read-only `config` uses its file: the rename must be complete in the text (the `name:` line, no real container or
volume names, no real subnet or ports left), and in the configuration Compose resolves from it (project, container,
volume, network and built-image names start with `cubebi-rb-`, published ports are `127.0.0.1:1855x`, the subnet is
`10.246.11.0/24`, bind mounts lie inside the copy's folder, nothing is external, and no environment value names a
`1845x` address, a host and port such as `localhost:18450`; the refusal names the service and the key, never the
value, which may be a secret). A tree that fails stops the script
before anything starts. A failed `docker compose up` fails the script in every mode. A folder is deleted only if
it is named `cubebi-rehearsal-XXXXXX`, is neither the repository, nor one of its parents, nor inside it, and (when
the run did not create it) holds a renamed compose file. With the reference anchor `2026-12-02` (the default) it
sets `CUBEBI_EXPECT_REFERENCE=1`, so a dataset that no longer matches the reference fingerprint fails the rehearsal.
`TMPDIR` must be neither the repository, nor one of its parents, nor inside it; the script checks that before it
makes a folder.

## Signing in through another identity provider

By default CubeBI signs people in through its own Keycloak, and nothing below is needed. To use another OpenID Connect
provider (task 1.4.8, [ADR 0035](/decisions/0035-identity-provider-settings); every key and rule is in
[Configuration](/reference/configuration#the-identity-provider)). The live stack does not use another provider before
task [5.10.5](/roadmap/phase-5-ops-modeling-lakes), the live switch; until then these steps are for a copy or a test:

1. Register CubeBI at the provider as a **confidential** client with standard flow and PKCE S256, the redirect URI
   `<CUBEBI_PUBLIC_URL>/api/auth/callback`, and a client secret of at least 32 letters, digits or `. _ ~ -`. Check the
   provider against the list "What another provider must offer" in ADR 0035 first: the `iss` parameter, `auth_time` and
   `max_age`, RS256, `sid`, a refresh token for `openid`, ID tokens on refresh **with the groups, roles and country claims
   again**, `prompt=login`, `invalid_grant` for a disabled person, revocation, and a clock within one second of this
   host's.
2. Set in `.env` all five addresses (`CUBEBI_OIDC_ISSUER`, `…_AUTHORIZATION_URL`, `…_TOKEN_URL`, `…_JWKS_URL`,
   `…_REVOCATION_URL`, from the provider's own documentation, never from a discovery document), `CUBEBI_OIDC_CLIENT_ID`
   and `CUBEBI_OIDC_CLIENT_SECRET`; the claim names (`CUBEBI_OIDC_GROUPS_CLAIM`, `…_COUNTRY_CLAIM` or `-`,
   `…_ROLES_CLAIM`) and the provider's four role names (`CUBEBI_OIDC_ROLE_NAMES`; name the role groups distinctly, so
   that no other group matches by accident); `CUBEBI_COOKIE_PREFIX` when another application shares the host name (only
   with the five addresses; while CubeBI's own Keycloak is still in the stack, its pages then receive the app's cookies
   if a browser opens them, so leave `/auth` and the admin listener alone); and,
   for a provider whose certificates come from a private authority, `CUBEBI_OIDC_CA_FILE` with the authority's
   certificate mounted into `cubebi-platform` by the deploying side. Leave these keys out of a checkout where commits are
   made: `check-secrets.sh` treats every `.env` value of 8 or more characters as a secret.
3. Changing an install's issuer is a new install as far as people's identities go (one database belongs to one
   issuer): sessions of the old issuer are no longer loaded, and the audit log and sign-out cut-offs carry no issuer.
   Deploy with the usual `docker compose up -d --build --wait --remove-orphans`. A refused setting stops
   `cubebi-platform`; `docker logs cubebi-platform` names the key (`Configuration error: …`), never a value.
4. **Sign in once, then read the platform's log** (`docker logs cubebi-platform`): `sign-in failed: <code> (<reason>)`
   names a failed requirement; `cube identity: groups claim missing` (written at sign-in only) means the groups claim
   name or the provider's mapping is wrong. Check `/api/me` (the role and the groups). **Look again after the first
   minute**, when the first session check has replaced the claims: a provider that leaves the claims out of refreshed ID
   tokens turns everyone into a Viewer with no groups then, and logs nothing. Do the same after any change to the
   provider's claim mapping.
5. **A provider clock that is off** shows as: sign-in after a sign-out failing with `sign-in failed: failed (auth_time)`
   for every browser of that person (the provider is behind); or, for a provider whose ID tokens carry `nbf`, some
   sign-ins and session checks failing near a second boundary (the provider is ahead). Fix the clock; no tolerance is
   configured.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `required variable … is missing a value` | No `.env`, or (for a `KEYCLOAK_…` key or `CUBEBI_SESSION_KEY`) an `.env` from before the commit that added the key | Run `scripts/init-env.sh`, or `scripts/init-env.sh --add-missing` for an existing `.env` |
| `up` fails at `cubebi-realm`: "the bootstrap admin temp-admin could not sign in either" | `KEYCLOAK_ADMIN_PASSWORD` was changed in `.env` alone, or a restored `keycloak` dump holds another administrator password | Follow [Rotating the administrator's password](/decisions/0022-keycloak-behind-the-proxy#rotating-the-administrator-s-password): change it in the console first, or create a temporary admin with `kc.sh bootstrap-admin` while Keycloak is stopped; then `up` again. `docker logs cubebi-realm` says what it tried |
| `up` fails at `cubebi-realm` (exit 2) naming `KEYCLOAK_DIRECTORY_CLIENT_SECRET` | The value is under 32 URL-safe characters, or equal to `KEYCLOAK_PLATFORM_CLIENT_SECRET` | Put a fresh independent value (for example `openssl rand -hex 32`) in `.env` and run the same `up` again; `cubebi-realm` sets the client's secret from it |
| `up` fails at `cubebi-db-setup` with exit 3 ("REFUSED: a set-aside Keycloak database exists") | A restore of the `keycloak` database was not finished: a `keycloak_saved_…` database exists beside a missing or empty `keycloak` | Finish the restore, or put the set-aside database back ([Backup and restore](/runbooks/backup-restore)); nothing was created or changed |
| The admin console on 18456 answers `{"error":"Host not allowed"}` | The address bar holds `localhost:18456` or another name | Use exactly `http://127.0.0.1:18456/auth/admin/`; the admin listener accepts no other `Host` |
| `cubebi-db` never becomes healthy (`up --wait` fails) | The first-start script failed or was interrupted (bad `SEED_ANCHOR_DATE`, full disk, a stop or reboot during the seed), so the `cubebi_init_complete` marker was never written. Postgres skips its init scripts once the data folder exists, so a restart does not repair it | Read `docker logs cubebi-db` to find the cause and correct it. Then start from an empty volume: `docker compose down -v` (**this deletes the data volumes**; on a new install there is nothing to lose) and `docker compose up -d --build --wait` |
| `up` fails at `cubebi-db-setup` with exit 5 ("the grants of cubebi_ops on bi_app could not be made as bi_app") | It could not sign in to `bi_app` as `bi_app` ([ADR 0038](/decisions/0038-ops-read-role)); usually `APP_DB_PASSWORD` in `.env` is not the role's password in Postgres | Put the right password in `.env`, or alter the role, and run the same `up` again |
| `up` fails at `cubebi-db-setup` with exit 6 ("still hold their lock") | `cubebi-migrate` has held the migrations' lock for 10 minutes | Read `docker logs cubebi-migrate`, then run the same `up` again |
| `cubebi-db` is unhealthy on an install created before 2026-12-02 | Those installs were initialised before the marker existed | Once only: `docker exec cubebi-db psql -U cubebi_admin -d postgres -c "CREATE TABLE IF NOT EXISTS cubebi_init_complete (completed_at timestamptz NOT NULL DEFAULT now(), seed_anchor date NOT NULL); INSERT INTO cubebi_init_complete (seed_anchor) SELECT '2026-12-02' WHERE NOT EXISTS (SELECT 1 FROM cubebi_init_complete);"`. Use your own anchor date if you seeded with a different one |
| Queries fail with "No pre-aggregation partitions were built yet" | First start, or the Cube Store volume was recreated; the refresh worker is still building | Wait a minute; check `docker logs cubebi-cube-refresh` |
| Shortly after the first start or after the Cube Store volume was recreated, totals are too low or a query returns fewer rows than expected, with no error | The refresh worker builds the pre-aggregation one monthly partition at a time, and until the last one exists Cube answers from the partitions built so far ([known limitation](/guide/limitations#queries-and-cube)) | Wait until `./scripts/verify.sh` passes "pre-aggregated revenue total equals the database total"; it waits for this by itself. If it still fails after 5 minutes, check `docker logs cubebi-cube-refresh` |
| The fingerprint check says "differs from the reference dataset" | Seeded without the anchor, or a different Postgres image | Expected without the anchor (the check still passes and prints the fingerprint). For an exact copy, set it and start from an empty volume. With `CUBEBI_EXPECT_REFERENCE=1`, as the rehearsal sets it, a mismatch is a failure |
| The web app shows an old version after a rebuild | Browser cache of an older build | Hard-refresh. `index.html` and `theme-init.js` are served with `no-cache` (by `cubebi-proxy` since task 1.1.5) |
| `cubebi-proxy` does not start: port 18450 is already allocated | An install from before task 1.1.4 still runs the old `cubebi-web` container, which holds the port | `docker compose up -d --build --wait --remove-orphans` removes it (it has no volume; no data is lost) |
| `cubebi-proxy` exits at once with `CUBEBI_ALLOWED_HOSTS has an entry that is not a plain host name` | An entry of `CUBEBI_ALLOWED_HOSTS` in `.env` has a port, a wildcard, a space or another character the proxy refuses | Give host names only, comma-separated (for example `bi.example.lan`), then `docker compose up -d --wait` |
| The browser shows `{"error":"Host not allowed"}` | The address bar holds a name that is not `localhost`, `127.0.0.1`, `[::1]` or listed in `CUBEBI_ALLOWED_HOSTS`, or a sign-in page (`/auth/…`) was opened on any name but `127.0.0.1:18450` | Use `http://127.0.0.1:18450`. A name added to `CUBEBI_ALLOWED_HOSTS` gets only the redirect to that address |
| The address bar changes from `localhost:18450` (or another name) to `127.0.0.1:18450` | The proxy redirects every page load to the one address (a 307, not cached) | Nothing to fix; bookmark `http://127.0.0.1:18450` |
| `cubebi-proxy` exits at once with `CUBEBI_PUBLIC_URL must look like http://127.0.0.1:<port>` | The anchor `app-public-url` in `docker-compose.yml` was changed to another shape (`localhost`, a path, a trailing slash, `https`) | Put back `http://127.0.0.1:18450`; the one address is on `127.0.0.1` until task 6.1.5 |
| `./scripts/verify.sh` fails "nothing but 127.0.0.1 listens at the app's port …" naming `[::1]:18450` (or another address) | Something else listens at the app's or the admin port on an address other than `127.0.0.1`: possibly a look-alike for a person who types `localhost` | Do not touch it if it is not yours, and do not roll back or restore for it: the deployed stack is not at fault. Tell the owner the address and port. Naming no address but "no listener at 127.0.0.1:…": the proxy is down |
| The app loads, but every API call answers `{"error":"Bad Gateway"}` (502) | `cubebi-platform` is stopped or restarting; the proxy cannot reach it | `docker compose ps -a` and `docker logs cubebi-platform`; `docker compose up -d --wait` |
| `cubebi-platform` exits at once with `Configuration error: … is required but not set` or `… is malformed` | A variable it needs is missing from `.env`, or `APP_DB_URL` is not a valid `postgres://` URL | Read `docker logs cubebi-platform`: the message names the variable, never its value. Fix `.env` (keys in `.env.example`) and run `docker compose up -d --wait` |
| A changed model does not show up | The model and `cube.js` are built into the image `cubebi-cube:local` (ADR 0024); Cube compiles them at start and never reads the checkout | `docker compose up -d --build --wait` after every change to `cube/model/` or `cube/cube.js`: it rebuilds the image and recreates both Cube containers. `CUBEBI_EXPECT_TREE=1 ./scripts/verify.sh` then checks that they run the checkout's files |

## Upgrading the admin directory

Before deploying a revision containing realm script `0007_directory_client.sh`, run `./scripts/init-env.sh --add-missing` in the deployment checkout. This generates `KEYCLOAK_DIRECTORY_CLIENT_SECRET` (64 hex digits) for the new read-only client `bi-directory`. It must stay independent of `KEYCLOAK_PLATFORM_CLIENT_SECRET` and at least 32 URL-safe characters: `cubebi-realm` refuses the deploy (exit 2) if it is not, and the platform refuses to start. No database migration is involved. Follow the usual backup and deployment procedure (`docker compose up -d --build --wait --remove-orphans`); `cubebi-realm` applies `0007` and sets the client's secret from `.env`, then verify the stack and open **People** and **Groups** as an Admin. See [People and access](/runbooks/people-and-access).

To rotate the directory credential, replace only that value in the protected environment file with a fresh random 64-character hex string (keeping it different from the sign-in secret), then run the usual `docker compose up -d --build --wait --remove-orphans`: `cubebi-realm` reconciles the client's secret on every `up` when it differs, and the recreated platform reads the new value. The directory can be temporarily unavailable until they agree. An issued access token may remain valid until it expires (five minutes on the tested realm).
