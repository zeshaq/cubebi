# Secret rotation

How to rotate every key named in `.env.example`. This page names keys only. It gives no value for any key and no command that prints a value. Edit `.env` directly, in an editor, and keep the new value out of docs, tickets, logs and chat.

Take a backup first, with [Backup and restore](/runbooks/backup-restore), before rotating any key. A rotation changes the live stack, not a backup already taken.

## Before you start

- Change one key at a time, and finish it before starting the next: update the place that holds the old value as well as `.env`, then restart or deploy, then check that the service that uses the key still works.
- Never commit `.env`. Copies of `.env` under `backups/` are secrets too: they hold the values that were current when the backup was taken. Keep `backups/` private, like `.env`.
- Rotation does not erase old dumps. A `keycloak` dump in `backups/` still holds the realms, users and signing keys from when it was taken, and an env copy beside it still holds the old values. Delete old backups only when they are no longer needed.
- Run `scripts/check-secrets.sh` before committing, and run its range check before pushing, for example `scripts/check-secrets.sh --range origin/main..HEAD`.

## Every key in `.env.example`

| Key | Used by | Effect of rotation |
|---|---|---|
| `POSTGRES_PASSWORD` | `cubebi-db` and `cubebi-db-setup` | Update `.env` and the database role, then restart the services that use it. No app session is ended by the change itself. |
| `CUBE_READER_PASSWORD` | `cubebi-db` and Cube | Update `.env` and the database role, then restart Cube. No app session is ended by the change itself. |
| `APP_DB_PASSWORD` | `cubebi-db`, `cubebi-platform` and `cubebi-migrate` | Update `.env` and the database role, then restart the platform. No app session is ended by the change itself. |
| `CUBEJS_API_SECRET` | Cube and `cubebi-platform` | Rotation invalidates outstanding Cube tokens. Restart Cube and the platform together, with the same new value in `.env`. |
| `CUBEBI_INTERNAL_TOKEN` | Cube and `cubebi-platform` | The query-log hook secret. Cube and the platform must change together, then restart together. |
| `SEED_ANCHOR_DATE` | `cubebi-db`, first start only | A setting, not a secret. Changing it after the first start changes nothing; it only sets the last day of sample data on a fresh, empty database. |
| `CUBEBI_ALLOWED_HOSTS` | `cubebi-proxy` and `cubebi-platform` | A setting, not a secret. Takes effect at the next restart. No session is ended by the change itself. |
| `KEYCLOAK_DB_PASSWORD` | `cubebi-db-setup` and `cubebi-keycloak` | Update `.env` and the database role, then restart the services that use it. The next deploy reconciles the role, so a deploy is the restart that applies it. |
| `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD` | `cubebi-keycloak` and `cubebi-realm` | The temporary master bootstrap admin. Changing `.env` alone does not change a running install; it matters only on a fresh Keycloak start or when recovering a lost administrator. |
| `KEYCLOAK_ADMIN_PASSWORD` | `cubebi-realm` and the admin console | The permanent master admin. Change it in the admin console first, then in `.env`. Changing `.env` alone makes the next realm deploy fail. App sessions are not ended by the change itself. |
| `KEYCLOAK_PLATFORM_CLIENT_SECRET` | `cubebi-realm` and `cubebi-platform` | Applied to Keycloak by the realm job on deploy. Deploy so the realm job sets the new secret in Keycloak and the platform restarts with it. |
| `KEYCLOAK_DIRECTORY_CLIENT_SECRET` | `cubebi-realm` and `cubebi-platform` | Applied to Keycloak by the realm job on deploy. Deploy so the realm job sets the new secret in Keycloak and the platform restarts with it. Directory reads fail until then. |
| `DEMO_USERS_PASSWORD` | `scripts/seed-users.sh` only | Only for demo users created by the seed script. Changing `.env` changes no existing user. |
| `CUBEBI_SESSION_KEY` | `cubebi-platform` | Exactly 64 hexadecimal characters. Changing it ends every session at the next request. Restart the platform to pick it up. |
| `CUBEBI_FIRST_ADMIN_PASSWORD` | `cubebi-realm` | The one-time owner password. Used only when the first administrator is first created. After the first password change it is a dead value, unless an older Keycloak dump is restored. |
| `CUBEBI_OIDC_ISSUER` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_AUTHORIZATION_URL` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_TOKEN_URL` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_JWKS_URL` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_REVOCATION_URL` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_CLIENT_ID` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_CLIENT_SECRET` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use, at the provider and in `.env` together, then restart the platform. |
| `CUBEBI_OIDC_SCOPES` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_CA_FILE` | `cubebi-platform` | Optional, commented out. Names a certificate file inside the platform container. Rotate only when another identity provider is in use. Takes effect at the next platform restart. |
| `CUBEBI_OIDC_GROUPS_CLAIM` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next sign-in and session check after a platform restart. |
| `CUBEBI_OIDC_COUNTRY_CLAIM` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next sign-in and session check after a platform restart. |
| `CUBEBI_OIDC_ROLES_CLAIM` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next sign-in and session check after a platform restart. |
| `CUBEBI_OIDC_ROLE_NAMES` | `cubebi-platform` | Optional, commented out. Rotate only when another identity provider is in use. Takes effect at the next sign-in and session check after a platform restart. |
| `CUBEBI_COOKIE_PREFIX` | `cubebi-platform` | Optional, commented out. Names the session cookies. Changing it means cookies under the old prefix are no longer recognised as sessions, so people sign in again. Restart the platform. |
| `AI_ENABLED` | Platform and agent, AI overlay only | Optional, commented out. Rotate only when the AI feature is in use. Takes effect at the next restart. |
| `CUBEBI_AI_ROW_CAP` | Platform and agent, AI overlay only | Optional, commented out. A setting, not a secret. Rotate only when the AI feature is in use. Takes effect at the next restart. |
| `CUBEBI_AI_CHAT_RETENTION_DAYS` | `cubebi-platform`, AI overlay only | Optional, commented out. A retention setting, not a secret. Rotate only when the AI feature is in use. Takes effect at the next restart. |
| `CUBEBI_AI_LIMIT_USER_DAY_USD` | Platform and agent, AI overlay only | Optional, commented out. A spend limit, not a secret. Rotate only when the AI feature is in use. Takes effect at the next restart. |
| `CUBEBI_AI_LIMIT_MONTH_USD` | Platform and agent, AI overlay only | Optional, commented out. A spend limit, not a secret. Rotate only when the AI feature is in use. Takes effect at the next restart. |
| `AI_AGENT_SECRET` | Platform and agent | Optional, commented out. Rotate only when the AI feature is in use. Change it for both services together, then restart both. |
| `ANTHROPIC_API_KEY` | Agent only | Optional, commented out. Rotate only when the AI feature is in use. The provider key stays in `.env` and is not written into the image. Restart the agent to pick it up. |

## Database passwords

The four database passwords are `POSTGRES_PASSWORD`, `CUBE_READER_PASSWORD`, `APP_DB_PASSWORD` and `KEYCLOAK_DB_PASSWORD`. Changing one means updating `.env` and the database role, then restarting the service that uses it. Take a backup first. For `KEYCLOAK_DB_PASSWORD` the next deploy reconciles the role through `cubebi-db-setup`, so deploy rather than editing the role by hand. A change to `.env` alone leaves Postgres on the old password, and the service that uses it then fails to sign in.

## Cube and the platform together

`CUBEJS_API_SECRET` signs Cube JWTs. Rotation invalidates outstanding Cube tokens: tokens signed with the old value are no longer accepted, and new tokens are made only once Cube and the platform both run with the new value.

`CUBEBI_INTERNAL_TOKEN` is the query-log hook secret shared by Cube and the platform. Cube and the platform must change together. Changing only one side leaves the hook refusing requests until the other side changes and both restart.

## Keycloak administrators and client secrets

`KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD` belongs to the temporary master bootstrap admin. It is used when Keycloak first creates realm `master` and when recovering a lost administrator, and the realm job removes the temporary admin once the permanent administrator exists. On a running install, changing it in `.env` changes nothing until one of those moments.

`KEYCLOAK_ADMIN_PASSWORD` belongs to the permanent master admin. Change it in the admin console first, then in `.env`. Changing `.env` alone makes the next realm deploy fail, because the realm job signs in with the value from `.env` and Keycloak still holds the old one.

`KEYCLOAK_PLATFORM_CLIENT_SECRET` is the secret of the platform client, and `KEYCLOAK_DIRECTORY_CLIENT_SECRET` is the secret of the read-only directory client. The platform secret is applied to Keycloak by the realm job on deploy, and so is the directory secret. Change `.env` and deploy: the realm job sets the new secret in Keycloak, and the platform restarts with the same value. Changing `.env` and restarting the platform alone leaves the platform and Keycloak disagreeing.

## One-time passwords

`DEMO_USERS_PASSWORD` is only for demo users created by the seed script. Changing it in `.env` changes no existing user; it sets the password of demo users the next time the seed script creates them.

`CUBEBI_FIRST_ADMIN_PASSWORD` is the one-time owner password, used when the realm job first creates the owner. After the first change, the value in `.env` is a dead value, unless an older Keycloak dump is restored, which can bring back the temporary credential. In that case use the env copy that belongs to that backup, and change the password again at the next sign-in.

`CUBEBI_SESSION_KEY` must be exactly 64 hexadecimal characters. Changing it ends every session at the next request, including sign-ins in progress. Restart the platform, and expect everyone to sign in again.

## Settings, not secrets

`SEED_ANCHOR_DATE` and `CUBEBI_ALLOWED_HOSTS` are settings, not secrets. `SEED_ANCHOR_DATE` is read only on the first start of an empty database. `CUBEBI_ALLOWED_HOSTS` lists extra host names the app answers to. Neither ends a session when changed, and neither needs a database role update.

## Optional identity provider and AI keys

The commented `CUBEBI_OIDC_*` keys and `CUBEBI_COOKIE_PREFIX` are used only when sign-in goes through another identity provider. With none set, the platform signs people in through CubeBI's own Keycloak. Rotate them only when that feature is in use. The five provider addresses go together or not at all, and `CUBEBI_OIDC_CLIENT_SECRET` must match the provider. `scripts/init-env.sh` generates none of these keys.

The commented AI keys are used only when the AI feature is in use: `AI_ENABLED`, `CUBEBI_AI_ROW_CAP`, `CUBEBI_AI_CHAT_RETENTION_DAYS`, `CUBEBI_AI_LIMIT_USER_DAY_USD`, `CUBEBI_AI_LIMIT_MONTH_USD`, `AI_AGENT_SECRET` and `ANTHROPIC_API_KEY`. Rotate them only when that feature is in use. `AI_AGENT_SECRET` must change for the platform and the agent together. `ANTHROPIC_API_KEY` is the provider key: it stays in `.env` and is not written into the image, so rotating it means changing `.env` and restarting the agent, never rebuilding an image with the key inside it.
