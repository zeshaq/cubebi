# Demo users

Seventeen users of realm `cubebi` that match the sample data, for trying out sign-in (epic 1.3) and the access rules of
epic 1.4: one per country of the sample warehouse, one in the group `finance`, and one per built-in role (`demo-admin`
also in the group `all-countries`). They are created by `./scripts/seed-users.sh`, never by the realm scripts, so a
fresh install has none.

| User | Country (attribute `country`) | Group | Realm role |
|---|---|---|---|
| `demo-ae` | United Arab Emirates | | `viewer` |
| `demo-sa` | Saudi Arabia | | `viewer` |
| `demo-qa` | Qatar | | `viewer` |
| `demo-kw` | Kuwait | | `viewer` |
| `demo-om` | Oman | | `viewer` |
| `demo-bh` | Bahrain | | `viewer` |
| `demo-eg` | Egypt | | `viewer` |
| `demo-jo` | Jordan | | `viewer` |
| `demo-gb` | United Kingdom | | `viewer` |
| `demo-de` | Germany | | `viewer` |
| `demo-fr` | France | | `viewer` |
| `demo-us` | United States | | `viewer` |
| `demo-finance` | United Arab Emirates | `finance` | `viewer` |
| `demo-admin` | United Arab Emirates | `all-countries` | `admin` |
| `demo-developer` | United Arab Emirates | | `developer` |
| `demo-explorer` | United Arab Emirates | | `explorer` |
| `demo-viewer` | United Arab Emirates | | `viewer` |

Each has the e-mail address `<user>@example.invalid` (marked verified; no mail is ever sent), the first name "Demo" and
the password in `DEMO_USERS_PASSWORD` of `.env`. The countries are spelled as in the sample warehouse
(`db/init/sql/warehouse.sql`), because the access policies match the claim `country` against `customers.country`. The
roles and the groups `finance` and `all-countries` come from the realm scripts
([ADR 0023](/decisions/0023-realm-as-versioned-scripts)); the role users have a country too, so that they see rows now
that rows are filtered. Each also has Keycloak's default roles
(`default-roles-cubebi`), as a user created in the admin console does; they are not in the `roles` claim, which carries
only the four CubeBI roles.

In the ID token (client `bi-platform`), `demo-finance` carries `"groups": ["finance"]`; a user in no group carries no
`groups` claim at all, not an empty list, and the platform reads a missing claim as "no group".

## What each one sees

The access policies on the views `sales` and `orders_overview` (task 1.4.2,
[ADR 0030](/decisions/0030-access-policies)) give each person:

| Who | Rows | `cost`, `gross_profit`, `gross_margin` |
|---|---|---|
| a country, not in `finance` (`demo-ae` … `demo-us`, `demo-developer`, `demo-explorer`, `demo-viewer`) | their own country's | masked (null) |
| a country and `finance` (`demo-finance`) | their own country's | true values |
| `all-countries`, not in `finance` (`demo-admin`, by its own identity) | every country's | masked |
| `all-countries` and `finance` | every country's | true values |
| no country and not in `all-countries` | none (an empty answer) | none |

`demo-admin`, by its own identity, sees every row through the group, not through its role: a realm role is not a group
in the token Cube gets, and `cost` and the margins stay masked for it. As an admin it can also start a "view as" context
for one of its sessions ("View as…" in the account menu, [View as](/guide/view-as)):
that session then answers as the chosen role, groups and country would, `finance` included, and every start and stop
is in the audit log. A role decides which features a person may use; the admin role holds this one feature, which reads
CubeBI's own data as any context, audited. The first administrator `owner` is in `all-countries` too (the realm script `0005_all_countries.sh` on an existing
realm, the driver on a new one). Putting a user in `finance` or `all-countries`, or setting their `country`, takes
effect at their next session check (on the first request once a minute has passed since the last check;
[ADR 0025](/decisions/0025-sign-in-and-sessions)), when the platform reads the new claims.

A user cannot change their own `country` or leave `finance`: `country` is editable by administrators only (the account
API answers `400 error-user-attribute-read-only`), and Keycloak's account API has no way to leave a group.

## What each one can do

The realm role decides which features of CubeBI a person may use (task 1.5.1,
[ADR 0031](/decisions/0031-roles-and-permissions); the full table is in the
[configuration reference](/reference/configuration#roles-and-permissions)); the rows they see stay the access policies'
above, whatever the role. Roles stack: each role may do everything of the roles below it. The navigation rail shows each
role its own items: Home, Dashboards and Reports (under "Look") for every role, Explore (under "Build") from Explorer up, and
Data model from Developer up.

| Role | Demo users | What they can do |
|---|---|---|
| Viewer | `demo-ae` … `demo-us`, `demo-finance`, `demo-viewer` | View dashboards and reports and run their queries. Home shows every folder and what is in it. The Reports page opens a report on its own page, read-only; one written in Semantic SQL says "Your role does not allow this"; a dashboard's date range can be changed for the view, without saving (the page marks it "Changed for this view", with "Reset to saved"). No Explore page, no saving, editing, moving or deleting, no Model page |
| Explorer | `demo-explorer` | Also the Explore page, saving, editing and deleting reports and dashboards, and adding reports to dashboards. On Home: creating, renaming, moving and deleting folders, everyone's, and moving any report or dashboard to another folder. No semantic SQL (neither running nor saving such a report), no generated SQL, no Model page, no query log |
| Developer | `demo-developer` | Also semantic SQL through the API (`cubesql` and the three routes beside it; a Developer's since owner decision D-1.5-f, because cubesql's `EXPLAIN` can show the generated SQL), the generated SQL (under Explore's "Query" tab), dry runs, the Model page (and Cube's `meta` with a query string) and the query log |
| Admin | `demo-admin` | Everything, including "view as" ([View as](/guide/view-as): one session answered as a chosen role, groups and country), the [audit log](/guide/audit-log), and the admin area (task 1.5.2) when it arrives |

A person who signs in with none of the four roles (or with a `roles` claim the platform cannot read) is a Viewer. A
refusal answers 403 `{"error":"Not allowed for your role"}`, and the app shows "Your role does not allow this". A change of
role in the admin console takes effect on the server at the person's next session check, like a change of group (at most
about 70 seconds): from then on the server allows and refuses by the new role. A page that is already open keeps the
navigation and controls of the old role until it is reloaded, since the app reads the role's permissions once, when the
page loads: a person whose role was raised sees no Explore page until a reload, and one whose role was lowered still
sees it and gets "Your role does not allow this" when saving. Only an admin's open page follows without a reload by hand,
the next time they look at it again or go to another page ([View as](/guide/view-as)).

## Creating them

On a copy of the stack (a kept rehearsal copy; the rehearsal itself does this), with the copy's prefix and its own
`.env`:

```sh
CUBEBI_PREFIX=cubebi-rb CUBEBI_ENV_FILE=<copy folder>/.env ./scripts/seed-users.sh   # forced: each new user must
                                         # change the password at the first sign-in; add --unforced for tests
```

The default makes every user it creates change the shared password at the first sign-in. On a copy, in CI and in the
tests, where tests sign in with the shared password through the standard flow, the seed runs with `--unforced`.

On the live stack (the prefix `cubebi`, which is also what you get with no `CUBEBI_PREFIX`) the seed refuses (exit 2,
nothing asked) unless it is given `--live`, and `--unforced` is refused there whatever else is set. So
`./scripts/seed-users.sh` typed on its own does nothing. Only with the owner's word:

```sh
./scripts/seed-users.sh --live          # the live realm; always forced
```

Running it again changes nothing: it only creates users that do not exist, never changes an existing one (not its
password either; an existing `demo-admin` is put in `all-countries` once by the realm script
`0005_all_countries.sh`), and then checks that every demo user has its country, group and role. If one differs it says so
and exits 1; correct the user in the admin console (`http://127.0.0.1:18456/auth/admin/`, realm `cubebi`, Users), or
delete it and run the seed again.

**On the live install demo users are created only with the owner's word.** They share one password, and one of them
is an administrator of CubeBI. Nothing before epic 1.3's package 4 uses them there.

## The security settings they meet

Set by the realm script `0003_security.sh` ([ADR 0023](/decisions/0023-realm-as-versioned-scripts#security-settings)):

- **Passwords:** 12 to 128 characters, not the user name, not the e-mail address, none of the last 3. The forced
  change at the first sign-in refuses a password that breaks the policy and says why.
- **Wrong passwords** (or one-time codes) in a row: the first 4 lock nothing; the 5th to the 9th each lock the user
  out for 60 seconds, the 10th to the 14th for 120 seconds, the 15th to the 19th for 180 seconds; attempts while
  locked out are refused and not counted. The 20th disables the user until an administrator enables it (Users, the
  user, "Enabled"; a temporary lockout can be lifted under the user's "Brute force" state). Two wrong passwords less
  than a second apart also lock for 60 seconds. While locked out or disabled the login page says only "Invalid
  username or password." A successful sign-in clears the count, and so does a wrong password more than 12 hours after
  the one before.
- **One-time codes:** optional. An administrator adds the required action "Configure OTP" to a user, who then sets
  up an authenticator app at the next sign-in; from then on that user is asked for a code after the password, and
  everyone else is not. Security keys and passkeys (WebAuthn) are off; they are deferred to task 6.1.5, with HTTPS and
  a passkey policy.
- **No password grant:** no client of realm `cubebi` accepts a user's password without the browser sign-in (the
  realm's own `admin-cli` included), so a password alone never yields tokens.

## Removing them

In the admin console, realm `cubebi`, Users: search for `demo-` and delete them. Or, as the administrator, with
`kcadm.sh` inside `cubebi-keycloak` (the password passed by name, never on the command line):

```sh
KC_CLI_PASSWORD="$(grep '^KEYCLOAK_ADMIN_PASSWORD=' .env | cut -d= -f2-)" sh -c '
  for id in $(docker exec -e KC_CLI_PASSWORD cubebi-keycloak /opt/keycloak/bin/kcadm.sh get users -r cubebi \
      -q search=demo- --fields id,username --format csv --noquotes --no-config --server http://localhost:8080/auth \
      --realm master --user admin | grep ",demo-" | cut -d, -f1); do
    docker exec -e KC_CLI_PASSWORD cubebi-keycloak /opt/keycloak/bin/kcadm.sh delete "users/$id" -r cubebi \
      --no-config --server http://localhost:8080/auth --realm master --user admin
  done'
```

`verify.sh` on the live stack does not look for demo users, so removing them fails nothing there.
