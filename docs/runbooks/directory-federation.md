# Directory federation (LDAP or Active Directory)

How to let the users of an existing LDAP directory or Active Directory sign in to realm `cubebi`, with the attribute
`country` and the groups `finance` and `all-countries` the access rules need ([ADR 0030](/decisions/0030-access-policies)) (the runbook of task 1.2.4; package 4 of the 1.2 plan,
approach 3). **This is not built.** No realm script sets up a federation, `verify.sh` expects none (it fails when
realm `cubebi` has an identity provider, and it does not look at user federation yet), and nothing has been tested
against a real directory. Follow this when an install needs it, and turn what you set up into a realm script, as
below.

## Before you start

- Keycloak reaches the directory from `cubebi-keycloak` on `cubebi-net`. Keycloak publishes no port and its network
  is the stack's own; a directory on another host must be reachable from the Docker host (check with
  `docker exec cubebi-keycloak bash -c 'exec 3<>/dev/tcp/<directory host>/636 && echo reachable'`).
- Use LDAPS (port 636) or StartTLS. If the directory's certificate is signed by a private authority, Keycloak needs
  that certificate in its truststore (`KC_TRUSTSTORE_PATHS`, a change to `docker-compose.yml` and the Keycloak image,
  which is code: plan it).
- Ask the directory's owners for a **read-only bind account** that can read users and groups under the base you need,
  and for the names of the attributes that hold a user's country and of the group that is to become `finance`.

## The bind credential stays out of git

The bind password is a secret like the others ([configuration](/reference/configuration#secrets-and-settings-in-env)):

- It goes into `.env` under a new key (for example `KEYCLOAK_LDAP_BIND_PASSWORD`), added to `.env.example` and
  `scripts/init-env.sh` in the same pull request, never into a realm script, `docker-compose.yml` or a log.
- A realm script cannot read it: `cubebi-realm` runs every `.sh` script without any secret in its environment
  ([ADR 0023](/decisions/0023-realm-as-versioned-scripts)). So the federation's **structure** (the component, its
  mappers, its settings) is a new realm script, and the **bind password** is a per-install value that the driver
  sets on every run, after the scripts, the way it sets `bi-platform`'s secret (rule 4 of the 1.2 plan): read back,
  compared in memory, sent only in a JSON body on stdin. That is a change to `keycloak/realm/driver.sh` and needs a
  plan of its own.
- Until then, set the password in the admin console only (below); never with `kcadm.sh … -s bindCredential=…`,
  which would put it on a command line every user of the host can read.

## Setting it up in the admin console

In `http://127.0.0.1:18456/auth/admin/`, realm `cubebi`, **User federation**, **Add LDAP providers**:

1. **Connection and authentication:** the vendor (Active Directory or another LDAP), the connection URL
   (`ldaps://…:636`), "Use Truststore SPI" as needed, bind type `simple`, the bind DN and the bind password.
   "Test connection" and "Test authentication".
2. **LDAP searching and updating:** edit mode **READ_ONLY** (Keycloak never writes to the directory, and a user cannot
   change a federated attribute in Keycloak), the users DN, the user-name attribute (`sAMAccountName` or `uid`), the
   RDN and UUID attributes the vendor preset proposes, and a user filter that admits only the people who may use
   CubeBI (for example members of one directory group).
3. **Synchronization:** "Import users" on, periodic changed-users sync as the directory's owners allow. Do **not**
   turn on "Sync Registrations" (that would write new Keycloak users into the directory).
4. **Kerberos:** off.

Then, under the provider's **Mappers**:

- **`country`:** a mapper of type `user-attribute-ldap-mapper` from the directory's attribute (for example `c`, `co`
  or a custom one) to the Keycloak user attribute `country`, "Read only" on, "Always read value from LDAP" on. The
  value must be spelled exactly as in the warehouse (`United Arab Emirates`, not `AE` or `UAE`): epic 1.4 matches it
  against `customers.country`, and a value that matches nothing shows no rows. If the directory holds codes, map them
  in the directory or add a mapping step in a later epic; do not edit the warehouse. `country` is declared in the
  user profile as editable by administrators only, so the user can never change it in Keycloak either; with the
  read-only mapper an administrator's change is overwritten by the directory's value at the next sync.
- **`finance`:** a mapper of type `group-ldap-mapper`, mode `READ_ONLY`, "Preserve group inheritance" off, "Groups
  path" `/` (top level), with its LDAP filter restricted to the one directory group that is to become `finance`. The
  mapper keeps the directory's group names, so that group must be called `finance` in the directory. If it cannot be,
  do not use a group mapper for it: put its members into the realm's own `finance` group in Keycloak (by hand or by a
  script), and accept that membership is then not kept in step with the directory. **A nested group named `finance`
  gives the same claim:** the mapper `groups` of `bi-platform` has "full path" off, so `/finance` and, for example,
  `/divisions/finance` both appear in the ID token as `finance` (G1 review of package 2, note 8). Keep exactly one
  group named `finance` in the realm, at the top level, and make sure no directory mapper can create another one under
  some parent; a "Groups path" other than `/` or "Preserve group inheritance" on can do exactly that.
- **`all-countries`** (task 1.4.2): the same rules as `finance`, for the one directory group whose members may see
  every country's rows. Exactly one group of that name, at the top level; a nested `all-countries` would give the same
  claim.
- **Roles:** keep CubeBI's realm roles (`admin`, `developer`, `explorer`, `viewer`) assigned in Keycloak, or map
  directory groups onto them with `role-ldap-mapper` in `READ_ONLY` mode. Give no one `admin` from the directory
  without a decision on who administers CubeBI (epic 1.5).

Users who sign in through the federation meet the same realm settings as local users: brute-force detection, and
one-time codes for those who set them up. The password policy does not apply to their directory passwords, which the
directory checks.

## What to test

On a copy first (`KEEP=1 ./scripts/rehearse-rebuild.sh --worktree`, with a throwaway directory container named
`cubebi-…` on the copy's network, made-up users and a made-up bind password), then on the live install with one test
account:

1. "Test connection" and "Test authentication" succeed; a full sync imports the expected number of users and no
   one outside the user filter.
2. A directory user signs in through the standard flow (the app's sign-in from epic 1.3, or a browser on the sign-in
   pages) and its ID token carries `country` spelled as in the warehouse, `groups` `["finance"]` for a finance member
   and no `groups` claim at all for a user in no group (not `[]`), and the expected `roles`.
3. Through the account API (`/auth/realms/cubebi/account/`, with the user's own token) the user cannot change
   `country`: `400 error-user-attribute-read-only`.
4. A user removed from the directory's finance group loses `finance` in Keycloak after the next sync, and in the ID
   token at the next sign-in.
5. A disabled or deleted directory account can no longer sign in.
6. Five wrong passwords lock the account in Keycloak for 60 seconds (Keycloak's lockout, not the directory's; check
   that the directory's own lockout policy does not lock the account first).
7. `./scripts/verify.sh` still passes, and `docker logs cubebi-keycloak` and `docker logs cubebi-realm` hold no bind
   password (`verify.sh`'s log check covers every `.env` value, the new key included).

## Making it permanent

What was clicked together in the console drifts from git. Once it works:

1. Write the federation as the next realm script (`keycloak/realm/NNNN_<name>.sh`, ADR 0023): the component
   `org.keycloak.storage.UserStorageProvider` with its settings and mappers, created only when missing, without the
   bind password.
2. Let the driver set the bind password from `.env` on every run (a plan of its own; see above), and add its key to
   `.env.example` and `scripts/init-env.sh`.
3. Extend `verify.sh`'s drift check to the federation's settings and mappers (edit mode, sync registrations off,
   the `country` and `finance` mappers read-only).
4. Delete the console-made provider before the deploy that applies the script, or make the script adopt it.

To remove a federation, delete the provider under User federation; imported users are removed with it ("Remove
imported" on the provider), and with them their sessions.
