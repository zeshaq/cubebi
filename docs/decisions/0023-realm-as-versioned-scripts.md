# ADR 0023: The realm as versioned scripts

**Status:** Accepted · **Date:** 2026-12-04 · **Applies from:** Phase 1 (task 1.2.2, package 2 of the 1.2 plan) ·
**Builds on:** [ADR 0010](/decisions/0010-keycloak-identity), [ADR 0020](/decisions/0020-versioned-migrations),
[ADR 0022](/decisions/0022-keycloak-behind-the-proxy)

## Context

[ADR 0010](/decisions/0010-keycloak-identity) said the realm configuration would be "a file in git". Keycloak offers
two ways to load such a file, and neither keeps a running install in line with git: `--import-realm` skips a realm
that already exists ("If a realm already exists in the server, the import operation is skipped", Keycloak's import
guide), and `kc.sh import` replaces a realm together with its users and needs the server stopped. The owner decided
(D-1.2-c, 2026-12-03) that realm changes are versioned, idempotent scripts in git, applied by a one-shot container on
every deploy, with a check that the live realm matches, the way [ADR 0020](/decisions/0020-versioned-migrations) does
it for the schema of `bi_app`.

## Decision

- **Scripts** in `keycloak/realm/`, built into the image `cubebi-realm:local` (rule 2 of the 1.2 plan: no container
  reads the working tree), named `NNNN_<lower-case name>.json` or `.sh`. The one-shot `cubebi-realm`
  (`keycloak/realm/driver.sh`) applies the ones not yet applied, in order, on every `docker compose up`, after
  Keycloak is healthy and before the proxy starts. **An applied script is never edited**; a change is a new script.
- **`.json`: a realm representation in Keycloak's own format, which creates its realm.** It must be the first script
  of its realm and may not name `master` (which exists before any script). Its first two lines are `{` and
  `"realm": "<name>",`, so the driver knows the realm without a JSON parser (the Keycloak image has none). When the
  realm does not exist, the driver creates it from the whole file in one request: Keycloak creates all of it or
  nothing. When the realm exists without this script's record (the run that created it stopped before it could record
  it), the driver applies the file's top-level settings with `kcadm.sh update --merge` and adds, by partial import
  with existing ones skipped, the groups, roles, clients and identity providers the realm lacks.
- **`.sh`: everything after that.** A bash script whose first line is `# realm: <name>`, run by the driver with its
  helpers (`kc`, `kc_in`, `realm_update`, `json_str`, `say`, `die`) and `REALM`, signed in already, and with no
  password or secret in its environment. It must be idempotent: a script that stops half-way runs again on the next
  deploy and must end in the same realm.
- **Package 2's scripts:**
  - `0001_realm.json` creates realm `cubebi`: `sslRequired` `external`; registration, e-mail verification, password
    reset and user-name edits off; no identity provider; the top-level group `finance` (task 1.4.2 masks a member for
    the groups other than `finance`); the realm roles `admin`, `developer`, `explorer` and `viewer` (task 1.5.1;
    without the `cubebi-` prefix, so the rehearsal's rename never touches them); and the client `bi-platform`
    (confidential, client secret; standard flow only; PKCE `S256` required; no implicit flow, direct grant, service
    account, device or CIBA grant or token exchange; its scope limited to the four roles, `fullScopeAllowed` off, so
    the `roles` claim never carries Keycloak's default roles), with three mappers into the ID token and userinfo only:
    `groups` (group membership, full path off), `country` (the user attribute) and `roles` (realm roles, a list). It
    holds no redirect URI, no secret and no address: those differ per install.
  - `0002_user_profile.sh` sets the user profile: Keycloak 26.8.2's four default attributes unchanged, and `country`
    (one value, 1 to 64 characters), which the user sees and only an administrator may change, because it decides
    which rows a user sees. Unmanaged attributes stay off, so Keycloak keeps no attribute the profile does not
    declare. A `.sh` script because the user profile is not part of the representation `create realms` takes (it is a
    component holding a JSON string), while its own endpoint takes the whole configuration and replaces it, which is
    idempotent by nature.
- **Records.** After each script the driver writes, in the same run, the attribute
  `cubebi_script_NNNN = "sha256:<hex> <file name>"` on the realm the script applies to (on `master` for a script that
  names `master`) and reads every record of that realm back. Before writing it, the driver checks that every record the
  realm held before the script is still there; a script that removed one is not recorded, so the next run applies the
  lost scripts again instead of refusing (fix round 1 of package 2, S3). A table in the `keycloak` database would need a second
  credential in the driver, and the Keycloak image has no `psql`. The checksum is SHA-256 over the file's bytes;
  `.gitattributes` keeps git from converting their line endings, as for migrations.
- **Refusals, before anything is changed** (exit 3; the file checks before signing in, exit 2): an applied script whose
  checksum or name changed; a realm that records a version no script in the image has (it was set up by newer code);
  a script that was never applied but is numbered below the newest applied one; a file in the folder that is not a
  script; two scripts with one version; a `.json` script that is not the first of its realm or names `master`; a
  script that names the record attributes (`cubebi_script_`).
- **Attributes are merged, never replaced** (gate P review, pass 2 S6). A realm update that carries an `attributes` map
  without `--merge` replaces the realm's whole attribute map, and with it the records and `master`'s `frontendUrl`
  (seen on Keycloak 26.8.2 on 2026-12-04). So the driver and the scripts update realms only with `--merge` (scripts
  through `realm_update`); after each script the driver checks that no record of that realm went missing and stops
  if one did; and after a script for `master` it signs in again, since such a script may change `master`'s issuer.
- **Per-install values, on every run, after the scripts** (rule 4 of the 1.2 plan): `master`'s `frontendUrl`
  (`KEYCLOAK_ADMIN_URL`), and for `bi-platform` the redirect URI `CUBEBI_PUBLIC_URL/api/auth/callback`, the
  post-logout redirect `CUBEBI_PUBLIC_URL/` and the secret `KEYCLOAK_PLATFORM_CLIENT_SECRET` (a new `.env` key). Each
  is written only when it differs (writing the secret again would change its creation time on every run) and read
  back. `CUBEBI_PUBLIC_URL` is written once in `docker-compose.yml` (`http://localhost:18450` on the live stack when this was
  written; note of 2026-12-05, plan 1.3 package 0: the live address is `http://127.0.0.1:18450`), where
  the rehearsal's rename and guard see it. Changing the secret in `.env` and deploying rotates it.
- **Secrets** stay where rule 1 of the 1.2 plan puts them: the client secret reaches `kcadm.sh` only in a JSON body on
  stdin (`-f -`), the read-back compares it in memory, and no command line, log or file holds it.
- **The drift check** in `./scripts/verify.sh` reads the realm with `docker exec` into the running `cubebi-keycloak`
  and `kcadm.sh --no-config`, the administrator's password passed by name only; it starts no container and writes no
  file (the owner's answer on G2-S3). It fails when the records differ from this tree's scripts, when realm
  `cubebi`'s settings, identity providers, group or roles, the client `bi-platform` (type, flows, PKCE, exact redirect
  URIs, post-logout redirect, mappers, scope, secret) or the user profile's `country` differ from the values written
  in `verify.sh` itself, and when any of these reads fails. Package 1's check that the temporary bootstrap admin is
  gone stays.
- **Tests never use a direct grant**, and no script ever enables one (a frozen script would keep it for good). Tests
  sign in through the standard flow: `scripts/test-realm.sh` follows the login page with form posts
  (`tests/realm/oidc-flow.mjs`), and on a copy a headless browser does.

## Consequences

- A hand edit in the admin console of something the drift check reads makes the next `verify.sh` fail; a change that
  should stay is a new script. What the check does not read (for example a client added by hand) it cannot see.
- Every deploy signs in to `master` and reads every realm's records; with nothing pending it only reads and sets the
  per-install values that differ (usually none).
- A script is frozen once any deploy applied it, including one that was rolled back. There is no down-script; the way
  back is the `keycloak` database's backup (package 3).
- Keycloak keeps the client secret in its database in plain text (its design). `cubebi-db` logs no statements
  (`log_statement` is `none`, and no parameters on error), so the secret reaches no log; turning statement logging on
  would put it in `cubebi-db`'s log, which `verify.sh`'s secret check would then report.
- Realm `cubebi`'s own `admin-cli` client kept Keycloak's default, direct access grants on until package 4's
  `0003_security.sh` turned them off (see [Security settings](#security-settings)); now no client of the realm allows
  one, and the drift check fails if one does.
- `scripts/test-realm.sh` (CI and locally) proves the refusals, a run stopped half-way, the merge of attributes, the
  rotation of the secret, the standard flow with and without PKCE, an unlisted redirect URI and the account API's
  refusal to change `country`, on throwaway containers.

## Security settings

**Amendment, 2026-12-05** (package 4 of the 1.2 plan, task 1.2.4). The realm script `0003_security.sh` sets realm
`cubebi`'s password policy, brute-force detection and OTP policy, checks Keycloak's default conditional second factor,
and turns off the direct access grant of the realm's `admin-cli`. It runs before any user is seeded (the seed,
`scripts/seed-users.sh`, refuses a realm where any client allows a direct grant). `verify.sh` compares every value
below with values written in `verify.sh` itself. The builder proposed the numbers; they are recorded here:

| Setting | Value | Why |
|---|---|---|
| Password policy | `length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3)` | Length rather than character classes, as NIST SP 800-63B recommends; 12 is the builder's choice (the plan names no number). It is below the 15 characters that SP 800-63B revision 4 asks for where a password is the only factor, which it is here for every user without a one-time code (the second factor is optional in this realm); a longer minimum would be a later realm script, since an applied one is never edited (note of 2026-12-05, carried from the 1.2 plan's G2 pass 2). It accepts any long random password (epic 1.3's tests); 128 bounds the hashing work per attempt; not the user name or e-mail address; the last 3 not reused, so the forced first change cannot hand back the shared password |
| Brute-force detection | on; strategy `MULTIPLE`; `failureFactor` 5; `waitIncrementSeconds` 60; `maxDeltaTimeSeconds` 43200; `maxFailureWaitSeconds` 900 (Keycloak's default, never reached) | With `MULTIPLE` Keycloak (26.8.2, `DefaultBruteForceProtector`) waits 60 s times the failures in a row divided by 5, rounded down, after every failure from the 5th on: failures 1 to 4 lock nothing, 5 to 9 lock for 60 s each, 10 to 14 for 120 s, 15 to 19 for 180 s. Attempts while locked out are refused and not counted. The count resets on any successful sign-in and on a failure more than 12 h after the one before, so a test that signs in several times in a row with the right password is never locked. Short enough that a lockout ends by itself, and a test can prove it (it waits 60 s) |
| Quick-login check | `quickLoginCheckMilliSeconds` 1000, `minimumQuickLoginWaitSeconds` 60 (Keycloak's defaults) | Two failures less than a second apart (a script, not a person) lock for 60 s at once |
| Permanent lockout | `permanentLockout` on, `maxTemporaryLockouts` 15 | The plan's "temporary lockouts, then permanent", kept at about 20 guesses: every failure with a wait (the 5th to the 19th) counts as one temporary lockout, and the 20th wrong password in a row, a 16th lockout, disables the user until an administrator enables it. Getting there takes 30 minutes of waiting (5 × 60 + 5 × 120 + 5 × 180 s). (Fix round 1 of the epic's G2, S1: `maxTemporaryLockouts` 3 would have disabled a user at the 8th failure.) `test-realm.sh` proves the count on a test realm with only the wait lowered |
| OTP policy | `totp`, `HmacSHA1`, 6 digits, 30 s, look-around 1, a code not reusable (Keycloak's defaults, written out so a console change is caught) | What every authenticator app supports |
| Second factor | the browser flow `browser` as Keycloak 26.8.2 creates it: subflow "Browser - Conditional 2FA" `CONDITIONAL`, "Condition - user configured" `REQUIRED`, "OTP Form" `ALTERNATIVE`, WebAuthn `DISABLED` | Optional, per user: whoever has set up a one-time code is asked for it, nobody else. An administrator asks a user to set one up with the required action "Configure OTP". The script checks this structure and stops if it differs; it does not build a flow of its own |
| WebAuthn | not enabled (documented) | Deferred, not blocked: browsers treat `http://localhost` as a secure context, but a key registered against the relying party `localhost` would have to be registered again once the stack has its real name and HTTPS (task 6.1.5), and the passkey policy (attestation, user verification, which authenticators) is not decided. Turning on the WebAuthn step of the subflow above, and its policy, is a later realm script, with task 6.1.5 |
| `admin-cli` of realm `cubebi` | `directAccessGrantsEnabled` false (G1 review of package 2, S4) | No client of the realm then accepts a password without the browser flow. `kcadm.sh` signs in through `master`'s `admin-cli`, which is untouched |
| Sessions | not changed: SSO idle 1800 s, SSO maximum 36000 s, remember-me off, no override on `bi-platform` | Epic 1.3 pins them (the drift check compares them exactly since plan 1.3 package 2) |

**The trade-off of a permanent lockout.** Anyone who can reach the sign-in pages on `127.0.0.1:18450` (any local
process or user on this shared host) and knows a user name can disable that user with 20 wrong passwords and 30
minutes of patience; the demo users' names are in git. That is a local denial of service, chosen over unlimited
guessing: an administrator enables the user again in the console. Without `permanentLockout` the temporary lockouts
would go on (up to the 900 s cap) and never close an account. Epic 1.3 and task 6.1.5 (a public address) should
weigh it again.

**Note, 2026-12-06** (package 2 of the 1.3 plan, decision D-1.3-l). The realm script `0004_no_offline_access.sh`
removes the client scope `offline_access` from `bi-platform`'s optional client scopes. On a realm made by `0001` a sign-in
of `bi-platform` that asked for `scope=openid offline_access` got a refresh token of type `Offline`, not bound to the
sign-in session's idle and maximum (spike Q11); afterwards Keycloak 26.8.2 refuses such a request (`invalid_scope`,
before any login page). The script reads both of the client's scope lists first and stops, changing nothing, unless
they are exactly what the spike found (default `acr`, `basic`, `email`, `profile`, `roles`, `web-origins`; optional
`address`, `microprofile-jwt`, `organization`, `phone`, with `offline_access` or already without it), and reads them back
afterwards. It changes nothing else; the realm's role and client scope `offline_access` stay. The drift check pins both
lists, the session settings above exactly (idle 1800 s, maximum 36000 s, remember-me off, no setting on `bi-platform`),
and no offline session of `bi-platform`. `scripts/test-realm.sh` proves both sides: the image without `0004` gives an
offline token (its control), the image with it does not. Once applied, the previous version's driver refuses the realm
(exit 3), so the way back from a deploy of it is a restore of the `keycloak` database
([ADR 0025](/decisions/0025-sign-in-and-sessions), consequences).

**Amendment, 2026-12-08: the once-only first administrator** (package 4 of the 1.3 plan, tasks 1.3.2 and 1.3.3).
After the numbered scripts and per-install reconciliation, the driver reconciles a user named exactly `owner` in realm
`cubebi`. This is deliberately a driver step, not a numbered script: the password must stay out of frozen `.sh` scripts,
and package 4 adds no realm record, so redeploying `main` remains its way back. `CUBEBI_FIRST_ADMIN_PASSWORD` is passed
only to the driver, is in its `SECRET_VARS` (scripts see no secret), and must contain 20–128 characters, no control
character and not the user name; invalid input exits 2 before Keycloak is asked.

The realm attribute `cubebi_first_admin` holds the creation time and user id and is written last, then read back. With
no marker and no exact owner, the driver creates an enabled user with a temporary password, `UPDATE_PASSWORD` and
`VERIFY_PROFILE`, gives realm role `admin`, and leaves Keycloak's default roles; no group, client role or attribute is
added. With no marker but an existing owner (including a run stopped half-way), it never changes the password, enabled
state or required actions: only a missing admin role and the marker are added. With a marker it changes nothing whether
the user exists, was renamed or is disabled. Failed marker, user-search and role-mapping reads stop rather than being
treated as absence; the attribute is also protected by the driver's after-script attribute-preservation check.

The first password remains in `.env` and backup env copies. It works until the forced password change completes, after
an abandoned change, and again if an older dump restores that temporary credential. An older dump without the marker
can therefore create the owner again; one with an existing owner never has its password replaced. The public user name
and sign-in page allow a local denial of service under the permanent-lockout policy above: 20 wrong passwords disable
`owner`. Recovery is enabling it in the master administrator console; `verify.sh` reports disabled, missing or
password-pending states as information, not failure. The owner initially has only a password; adding OTP is optional.
`tests/realm/oidc-flow.mjs` and `scripts/test-realm.sh` prove creation, all stop points, pre-existing enabled/disabled
users, failed reads, non-recreation, and one completed standard-flow sign-in whose ID token has exactly `roles:
["admin"]`.

The demo users are not part of the realm scripts: `scripts/seed-users.sh` creates them (forced password change by
default; `--unforced`, refused for the prefix `cubebi`, on copies and in tests; the prefix `cubebi` needs `--live`), on
the live install only with the owner's word ([Demo users](/guide/demo-users)). Directory federation (LDAP, Active Directory) is a runbook, not built
([Directory federation](/runbooks/directory-federation)).

**Amendment, 2026-12-13: the group `all-countries`** (package 2 of the 1.4 plan, task 1.4.2,
[ADR 0030](/decisions/0030-access-policies)). The sentence above, "no group, client role or attribute is added", no
longer holds for the group: the first administrator sees every country's rows through the group `all-countries`, not
through its realm role. The realm script `0005_all_countries.sh` creates the group and, on a realm that already has its
marker (the live one since 2026-12-08), adds the account the marker names (by its id, never by the name `owner`) and
`demo-admin` when they exist; like every realm script it runs once per realm and is recorded, and a read that fails is
never taken for "absent" (only an empty marker, an empty exact search or Keycloak's "not found" for exactly the
marker's account count), so a failure stops it unrecorded and the next deploy runs it again. On a fresh realm 0005 runs
before the driver's first-administrator step and finds nobody; that step then puts the account it creates or adopts in
`all-countries`, before the marker, and reads the membership back (a realm without the group stops the step with no
marker written). Still no client role or attribute is added, and an existing owner's password, enabled state and
required actions are never changed. `verify.sh` checks that the marker's account is in `all-countries` (a deleted
account passes with an information line); `scripts/test-realm.sh` proves 0005 with and without the marker's account and
`demo-admin`, with a marker naming a deleted account, a second run, a failed read of the account (unrecorded, then
added), and the driver's step on a fresh realm and on an adopted owner. Once 0005 is recorded, the previous version's
driver refuses the realm (exit 3), so the way back from this deploy is a restore of the `keycloak` database.

**Note, 2026-12-15** (package 3 of the 1.7 plan, task 1.7.3, decisions D-1.7-g and D-1.7-h,
[ADR 0032](/decisions/0032-audit-log)). The realm script `0006_admin_events.sh` turns Keycloak's admin events on in
realm `cubebi`: `adminEventsEnabled` true, with `adminEventsDetailsEnabled` (the representations) left off, no admin
events expiration (the realm attribute `adminEventsExpiration` absent) and login events (`eventsEnabled`) left off. It
reads those settings first and stops, changing nothing, unless they are exactly what a realm made by `0001` holds (all
three off, no attribute whose name holds both "admin" and "expir") or already the target; it writes only
`{"adminEventsEnabled":true}` through `realm_update`, reads the settings back, and changes nothing else. On a fresh realm
it runs before the driver's first-administrator step, so that step's changes are recorded too. `verify.sh` pins the four
settings, and `scripts/test-realm.sh` proves the three refusals (details on, an expiration, login events on; each realm
left unchanged), that the realm document before and after differs only in `adminEventsEnabled` and the record, that a
second application changes nothing, and that a second driver run writes no admin event. The made-up scripts of
`test-realm.sh` are numbered from `0007` since. Once 0006 is recorded, the previous version's driver refuses the realm
(exit 3), so the way back from this deploy is a restore of the `keycloak` database; a later realm script that turns
admin events off is the way to undo the setting.

## Alternatives considered

- **A realm file imported on first start** (`--import-realm`): skipped for an existing realm, so later changes never
  reach a running install. Rejected by the owner (D-1.2-c).
- **`kc.sh import` or a full realm replace on every deploy:** needs Keycloak stopped and replaces users and their
  credentials.
- **An external tool** (keycloak-config-cli and similar): a declarative full sync, but another image and dependency
  that runs as the realm administrator, its own conventions to learn and pin, and a full sync deletes what it does not
  know. What we need is a numbered list, records and a few refusals.
- **Only `.json` scripts:** the user profile and any change to an existing object cannot be expressed as an import
  that is safe to run again; partial import either skips an existing object or deletes and recreates it (losing group
  members and client secrets).
- **Records in a table of the `keycloak` database:** would need `psql` and a database credential in the driver.
