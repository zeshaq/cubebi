# Configuration reference

Use this page to configure the running stack, check its ports and services, and look up endpoints, database tables and access policies.
Update it in the same pull request as any change to those settings.
For isolated copies, script options and test commands, see the [test and tooling reference](/reference/testing).

For [standalone PostgreSQL](/runbooks/standalone), start with the [private environment file](#secrets-and-settings-in-env), [delivery settings](#standalone-delivery-settings) and [AI and rendering services](#optional-ai-and-rendering-services). Leave the optional catalogue build argument `VITE_DATAMESH_CATALOGUE_URL` unset on a standalone installation. Build arguments in browser code are public.

## Governed measures

The [DataMesh package](/runbooks/datamesh-release) supplies the following platform settings outside
the development Compose stack. Any nonempty measures setting, even the CA file alone,
requires `CUBEBI_MEASURES_URL`, `CUBEBI_MEASURES_AUDIENCE`, `CUBEBI_MEASURES_SCOPE` and
`CUBEBI_MEASURES_PER_PERSON`. The CA file is optional. If all measures settings are absent or empty,
the usual development requirements below apply.

| Variable | Meaning |
|---|---|
| `CUBEBI_MEASURES_URL` | Canonical HTTPS DNS origin without a path, credentials, query or trailing slash. The platform appends the fixed Cube API paths. |
| `CUBEBI_MEASURES_AUDIENCE` | Exact service audience assigned to CubeBI for token exchange. |
| `CUBEBI_MEASURES_SCOPE` | Single read scope registered with the provider. |
| `CUBEBI_MEASURES_PER_PERSON` | Integer from 1 to 32. Choose a value within the approved service limit. The queue covers metadata and loads across one person's sessions in one platform process. |
| `CUBEBI_MEASURES_CA_FILE` | Optional read-only PEM trust bundle for measures only. Without it the process uses Node's normal trust. The identity provider uses its own `CUBEBI_OIDC_CA_FILE`. |

Use HTTPS on the public front, an external provider, explicit client ID and secret,
`client_secret_post`, `openid` and AI disabled. Sign in again when moving from a local session to governed mode.
The provider must supply an opaque bearer token with a positive lifetime and a refresh token at sign-in.
The existing session checker requires a signed ID token on refresh. A missing new refresh token keeps
the existing one. Expired subject credentials cannot be exchanged.

The platform admits plain metadata and a single grouped JSON query per read. It strips the SDK's
`queryType=multi` wrapper before forwarding. The service decides which members the caller may use.
The platform retries only 429 and 503 responses to reads, at most twice. Without a hint it waits
100 ms then 200 ms. A valid Retry-After in seconds or HTTP date takes priority. An invalid hint
or a delay above ten seconds ends the attempt without another request. Cancellation is best effort.
SQL, extended metadata, the development query log, alerts and AI are unavailable in this mode.

## Secrets and settings in `.env`

The setup script creates a private file from `.env.example`. Add optional overlay settings separately. Never commit this file. On an existing install,
`./scripts/init-env.sh --add-missing` appends only the keys `.env.example` names and the file lacks, with generated
values (it never changes, removes or reorders a line, writes through a temporary file and an atomic rename, keeps
mode 600 and prints key names only); the orchestrator runs it on the live `.env` before deploying a change that adds
keys, and the rehearsal on the carried `.env` of `--upgrade-from`. `./scripts/init-env.sh --self-test` checks it on
made-up files.

| Key | Used by | Purpose |
|---|---|---|
| `CUBEBI_OBSERVABILITY` | Platform, Cube, worker and optional AI agent | Set to `true` to enable [request events and local metrics](/runbooks/monitoring). Defaults to `false`. |
| `POSTGRES_PASSWORD` | `cubebi-db` | Password of the superuser `cubebi_admin` (setup, and the backup and restore of `keycloak`; never a session on `bi_app`, [ADR 0038](/decisions/0038-ops-read-role)) |
| `CUBE_READER_PASSWORD` | `cubebi-db`, Cube | Password of `cube_reader`, Cube's read-only login to `warehouse` |
| `APP_DB_PASSWORD` | `cubebi-db`, `cubebi-platform` | Password of `bi_app`, the platform service's login to its own database |
| `CUBEJS_API_SECRET` | Cube, `cubebi-platform` and the optional daily alerts worker | Signs and verifies owner-scoped Cube requests. At least 32 characters. The base and delivery-only workers do not receive it. |
| `CUBEBI_INTERNAL_TOKEN` | Cube, `cubebi-platform` | Shared secret for the query-log receiver |
| `CUBEJS_SQL_PASSWORD` | nothing since task 1.4.10 | No longer created by `.env.example` or `init-env.sh` ([ADR 0029](/decisions/0029-sql-protocol-closed)); an older `.env` keeps it, unused. `verify.sh` sends it once, if the env file still has it, as the old shared login it checks is refused |
| `SEED_ANCHOR_DATE` | `cubebi-db`, first start only | Last day of the sample data, `YYYY-MM-DD`. Empty means today. `init-env.sh` rejects another format; the first-start script also rejects a date that does not exist, before creating anything |
| `KEYCLOAK_DB_PASSWORD` | `cubebi-db-setup`, `cubebi-keycloak` | Password of the role `keycloak`, Keycloak's login to its database `keycloak`. `cubebi-db-setup` sets it in Postgres on every `up` when the role cannot already sign in with it, so a change in `.env` reaches Postgres at the next deploy |
| `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD` | `cubebi-keycloak`, `cubebi-realm` | Password of the temporary admin `temp-admin` of realm `master`, which Keycloak creates only on its very first start and `cubebi-realm` removes once the permanent administrator exists. Also the password `kc.sh bootstrap-admin` is given to recover a lost administrator password ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy#rotating-the-administrator-s-password)) |
| `KEYCLOAK_ADMIN_PASSWORD` | `cubebi-realm`, `verify.sh` | Password of the permanent administrator `admin` of realm `master` (the admin console on `127.0.0.1:18456`). `cubebi-realm` signs in with it on every `up`; changing it in `.env` alone makes the next deploy stop at `cubebi-realm`: change it in the console first ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy#rotating-the-administrator-s-password)) |
| `KEYCLOAK_DIRECTORY_CLIENT_SECRET` | `cubebi-realm`, `cubebi-platform` | Secret of the read-only directory client `bi-directory` ([ADR 0043](/decisions/0043-admin-directory)). At least 32 letters, digits or `. _ ~ -` and never equal to `KEYCLOAK_PLATFORM_CLIENT_SECRET`; `init-env.sh` makes 64 hex digits, so run `--add-missing` before deploying a tree that needs it. `cubebi-realm` sets it on `bi-directory` on every `up` when it differs (on stdin, then reads it back), and the platform refuses to start without it or with another shape. The platform uses it only with `client_credentials` to `KEYCLOAK_URL` (inside the network); with another provider set, the directory answers 501. |
| `KEYCLOAK_PLATFORM_CLIENT_SECRET` | `cubebi-realm`, `cubebi-platform`, `verify.sh` | The secret of the client `bi-platform` of realm `cubebi` ([ADR 0023](/decisions/0023-realm-as-versioned-scripts)). The platform authenticates with it (HTTP Basic) when it redeems a sign-in's code, refreshes a session and revokes one at sign-out or each one at sign-out everywhere ([ADR 0025](/decisions/0025-sign-in-and-sessions)). `cubebi-realm` sets it in Keycloak on every `up` when it differs (on stdin, never on a command line) and reads it back, so changing it in `.env` and deploying rotates it in both. At least 32 letters, digits or `. _ ~ -` (`init-env.sh` makes 64 hex digits). `verify.sh` compares it with the client's secret in memory |
| `DEMO_USERS_PASSWORD` | `scripts/seed-users.sh` | The password of the demo users of realm `cubebi` ([Demo users](/guide/demo-users)). Read by the seed from `.env` (never a command line) and sent to Keycloak only in a JSON body on stdin; a user created by the default (forced) seed must change it at the first sign-in. The realm's password policy applies (12 to 128 characters; `init-env.sh` makes 48 hexadecimal characters). Changing it later changes no existing user: the seed sets a password only when it creates a user. Not used by any container; `verify.sh` checks the logs for it like every other value |
| `CUBEBI_SESSION_KEY` | `cubebi-platform` | The session key ([ADR 0025](/decisions/0025-sign-in-and-sessions)): exactly 64 hexadecimal characters (32 bytes; `init-env.sh` makes it with `openssl rand -hex 32`, also under `--add-missing`). HKDF-SHA256 derives from it one key per use (the refresh token in `sessions`, and from package 2 the sign-in cookie and the signed-out marker). Compose refuses to start without it (`${CUBEBI_SESSION_KEY:?…}`), and the platform refuses any other shape. Changing it ends every session at its next request and every sign-in in progress: that is the rotation. `verify.sh` fails when the env file has none, and searches the logs for it like every other value |
| `CUBEBI_FIRST_ADMIN_PASSWORD` | `cubebi-realm` | Temporary password of the once-only `owner` in realm `cubebi` (plan 1.3 package 4): 20–128 characters, no control character, not `owner`; `init-env.sh` makes 48 hexadecimal characters. Used only when `cubebi_first_admin` is absent and no exact owner exists; sent in JSON on stdin. It stays in `.env` and backup env copies as a dead value after the password change, but an older dump can restore the temporary credential and make it valid again |
| `AI_ENABLED` | platform, agent and optional scheduled AI worker | Set to `true` for the [AI service](/guide/ai-check). Defaults to `false`. Scheduled summaries also require the delivery AI overlay. |
| `CUBEBI_AI_PROVIDER` | platform, agent, egress and optional scheduled AI worker | [Choose one provider](/guide/ai-check#development-setup) for checks, Chat and scheduled summaries. Use `anthropic` (default), `openai` or `deepseek`. Configure only the matching API key. |
| `CUBEBI_AI_ROW_CAP` | platform, agent and optional scheduled AI worker | [Rows per AI query](/guide/ai-and-your-data#row-limits) in the AI overlay. Set all participating services to the same integer from 1 to 100. Empty or missing defaults to 100. |
| `AI_AGENT_SECRET` | platform, agent and optional scheduled AI worker | Shared credential of at least 32 printable ASCII characters without spaces. An enabled agent refuses to start with a missing or invalid credential. |
| `ANTHROPIC_API_KEY` | agent | Required for Anthropic when AI is enabled. |
| `OPENAI_API_KEY` | agent | Required for OpenAI when AI is enabled. |
| `DEEPSEEK_API_KEY` | agent | Required for DeepSeek when AI is enabled. |
| `CUBEBI_LINK_HOSTS` | `cubebi-platform` | Optional public destinations for model links. Empty by default. Not a `.env.example` key or an `init-env.sh` value: set it in `.env` by hand. Up to 50 exact HTTPS host names, comma separated, with a port for nonstandard ports. Wildcards, local addresses and IP literals are refused (see the platform table below). |
| `CUBEBI_ALLOWED_HOSTS` | `cubebi-proxy`, `cubebi-platform` | Not a secret. Extra host names the app answers to, comma-separated, without ports (for example a name that points at `127.0.0.1`). Plain host names only: the proxy refuses to start on an entry with a port, a wildcard, a leading or trailing dot or hyphen, a doubled dot, or any character other than letters, digits, dots and hyphens. Empty by default; see [Host check](#host-check) |
| `CUBEBI_OIDC_*`, `CUBEBI_COOKIE_PREFIX` | `cubebi-platform` | Optional, fifteen keys: the identity provider as settings (plan 1.4 package 4, [ADR 0035](/decisions/0035-identity-provider-settings)); with none set the platform signs people in through CubeBI's own Keycloak exactly as before. `.env.example` lists them commented out and `init-env.sh` generates none (so `--add-missing` adds none). Every key, default and rule: [The identity provider](#the-identity-provider). `check-secrets.sh` treats every `.env` value of 8 or more characters as a secret, so leave these unset in a checkout where commits are made (a provider address would otherwise be refused in every commit that names it); changing that list changes a guard and is the owner's |

Changing a database password in `.env` after the first start does not change it in Postgres; alter the role too
(except `KEYCLOAK_DB_PASSWORD`, which `cubebi-db-setup` reconciles on every `up`).
The first-start script reads the passwords inside `psql` (`\getenv`), so they never appear on a command line.

### Standalone delivery settings

Start with the [standalone runbook](/runbooks/standalone). Keep one private environment file for the Compose project. Only variables interpolated by the selected files take effect. Keep the same overlays on subsequent updates. For example, validate the local mail setup without printing resolved secrets.

```sh
docker compose -f docker-compose.yml -f docker-compose.worker.yml \
  -f docker-compose.deliveries.yml -f docker-compose.mailpit.yml config --quiet
```

| Setting | Default | Effect |
|---|---|---|
| `CUBEBI_DAILY_ALERTS` | Off | [Daily report alerts](/runbooks/standalone#enable-daily-report-alerts) set `true` on platform and worker. Include the worker and delivery overlays first. Requires local Keycloak and standalone Cube. No mail or AI configuration is needed. |
| `CUBEBI_DELIVERIES` | Off in the base stack | The delivery overlay sets `true` on platform and worker. Include the worker overlay first. Delivery requires the local Keycloak directory, its directory client secret and standalone Cube. |
| `CUBEBI_MAIL_ENABLED` | `false` | Set to `true` for the email option on both services. The recipient is the subscriber's current verified Keycloak address. |
| `CUBEBI_DELIVERY_FILES` | Off | [Scheduled files](/runbooks/standalone#test-scheduled-files-locally) require the delivery, worker, mail and renderer configuration plus `docker-compose.delivery-files.yml`. The overlay sets `true` on platform, worker and renderer and adds the worker ticket socket. Each subscriber can choose an Inbox reminder, a PDF, a PNG or CSV files for the visible charts. |
| `CUBEBI_SMTP_HOST` | Empty | Use the relay hostname or IP address without a URL scheme or port. The isolated SMTP profile requires a fully qualified DNS name and passes it to the worker and TCP forwarder. For isolated Keycloak mail, configure that same hostname and port in the realm. See [directory mail](/runbooks/standalone#isolate-a-fresh-https-copy). |
| `CUBEBI_SMTP_PORT` | `587` | Integer from 1 through 65535 without leading zeros. The worker uses implicit TLS on 465 and requires STARTTLS on other relay ports. The local Mailpit exception is described below. |
| `CUBEBI_SMTP_PASSTHROUGH`, `CUBEBI_SMTP_PEER` | Unset | Fixed by the [isolated SMTP overlay](/runbooks/standalone#isolate-a-fresh-https-copy). The worker connects through `smtp-egress:2525` and verifies the original hostname. Only upstream 465 and 587 are supported. The forwarder accepts only the worker’s private IPv4 address. |
| `CUBEBI_SMTP_FROM` | Empty | A single sender mailbox with a dotted domain, without a display name. |
| `CUBEBI_SMTP_USER`, `CUBEBI_SMTP_PASSWORD` | Both empty | Supply both privately to authenticate to a relay. Leave both empty for local capture. Only the worker needs these settings. |
| `CUBEBI_PUBLIC_URL` | `http://127.0.0.1:18450` | The worker uses this for report links. The standalone HTTPS overlay requires a canonical HTTPS origin and applies it to the worker, platform, proxy, Keycloak and realm setup together. The base app uses a fixed Compose anchor. |
| `CUBEBI_SCHEDULED_AI` | Off | The delivery AI overlay sets `true` on platform and worker. Also enable the AI overlay and its credentials. The worker uses the shared agent credential and Cube signing secret. The provider key stays on the agent. |

The Mailpit overlay sets mail on, overrides the worker's destination with `mailpit:1025`, sets the sender to `reports@cubebi.test` and clears both credentials. Only this host and port combination permits plaintext SMTP. The overlay sets `NODE_ENV=development` on the worker so it accepts an HTTP loopback report link. Mailpit sets `MP_MAX_MESSAGES=100`. Use synthetic data and protect access to the [capture page](/runbooks/standalone#test-scheduled-mail-locally).

The base proxy and platform default to `CUBEBI_PROXY_TLS=0`. Setting it to `1` alone requires an external identity provider with five HTTPS addresses. Scheduled delivery requires local Keycloak. For a fresh [standalone HTTPS rehearsal](/runbooks/standalone#rehearse-https-with-local-keycloak), the standalone HTTPS overlay also sets `CUBEBI_LOCAL_KEYCLOAK_TLS=1` on the platform, proxy and worker. It pins `KEYCLOAK_URL` to `https://keycloak:8443/auth`, mounts the internal CA from `CUBEBI_TLS_DIR` and sets `CUBEBI_OIDC_CA_FILE` on the platform and worker. Keep all other `CUBEBI_OIDC_*` settings empty and the default cookie prefix. Never combine this profile with Mailpit or an external provider.

### Optional AI and rendering services

| Setting | Default | Effect |
|---|---|---|
| `CUBEBI_AI_CHAT_RETENTION_DAYS` | Empty | Disable automatic deletion when empty. Set 1–3650 whole days for [daily chat cleanup](/guide/chat-history#automatic-cleanup). Billing records are separate. |
| `CUBEBI_AI_LIMIT_USER_DAY_USD` | `2` | Per user per UTC day. Applies to interactive and scheduled model calls. |
| `CUBEBI_AI_LIMIT_MONTH_USD` | `25` | Total for all users per UTC calendar month. Keep the platform and worker limits consistent. |
| `CUBEBI_AGENT_LOCAL_SUBNET` | `10.246.30.0/28` | Private network for the agent and services that communicate with it. |
| `CUBEBI_AGENT_LINK_SUBNET` | `10.246.30.16/28` | Private connection from the agent to the egress relay. |
| `CUBEBI_UPLINK_SUBNET` | `10.246.30.32/28` | Outbound network for the egress relay. Keep all three ranges disjoint from each other, the host, VPN and other Compose networks. |
| `NODE_USE_ENV_PROXY`, `HTTPS_PROXY`, `NO_PROXY` | `1`, `http://egress:8080`, `cube` | Fixed by the AI overlay on the agent. Provider calls use the [restricted relay](/guide/network-isolation#the-optional-agent-path). Cube stays local. |
| `CUBEBI_RENDERER` | Off | The renderer overlay sets `1` on the platform and supplies the renderer and its shared sockets for [PNG and PDF downloads](/guide/downloads). |

[Spending limits](/guide/ai-usage#spending-limits) accept nonnegative decimal amounts with up to nine whole digits and six decimal places. Empty values use the defaults. Zero or invalid settings block calls. Scheduled summaries also use `CUBEBI_AI_ROW_CAP`.

### Environment of `cubebi-platform`

Set in `docker-compose.yml` from the keys above. The service reads and checks them once, at start
(`platform/src/config.ts`). A problem stops it with exit status 1 and a message on the container log that names
the variable and never prints its value (`Configuration error: APP_DB_URL is malformed: …`). The fields of the loaded
configuration that hold a secret (`CUBEJS_API_SECRET`, `APP_DB_URL`, `CUBEBI_INTERNAL_TOKEN`, `CUBEBI_SESSION_KEY`,
`KEYCLOAK_PLATFORM_CLIENT_SECRET`, `KEYCLOAK_DIRECTORY_CLIENT_SECRET`, and the client secret sent to the provider,
`CUBEBI_OIDC_CLIENT_SECRET` or its default) are not enumerable, so a configuration that reached a log by mistake would
print none of them (a unit test
checks `util.inspect` and `JSON.stringify`). The platform asks the identity provider nothing at start.

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEJS_API_SECRET` | none | Required, not empty |
| `APP_DB_URL` | none | Required: a `postgres://` or `postgresql://` URL with a host and a database name |
| `CUBEBI_QUERY_LOG_RETENTION_DAYS` | 30 | Whole days from 1 through 3650, each 24 hours. Applies only to query history |
| `CUBEBI_INTERNAL_TOKEN` | empty | Optional; when empty, `/internal/query-log` refuses every request |
| `CUBEBI_ALLOWED_HOSTS` | empty | Comma-separated host names, trimmed and lower-cased |
| `CUBEBI_PUBLIC_URL` | none (`docker-compose.yml` sets the anchor `app-public-url`, `http://127.0.0.1:18450`) | Required. The base profile accepts `http://127.0.0.1:<port>` with a port from 1 to 65535, not 80, no leading zero, and no path, trailing slash or query. The [HTTPS front](/guide/security#https-front) requires a canonical HTTPS origin instead. It is the only `Origin` the CSRF check accepts |
| `CUBEBI_SESSION_KEY` | none | Required: exactly 64 hexadecimal characters. The message never holds the value |
| `KEYCLOAK_PUBLIC_URL` | none (`docker-compose.yml` sets the anchor `keycloak-public-url`, `http://127.0.0.1:18450/auth`) | Required: exactly `CUBEBI_PUBLIC_URL` followed by `/auth`. Realm `cubebi`'s issuer and its authorization endpoint are under it (plan 1.3 package 2) |
| `KEYCLOAK_URL` | none (`docker-compose.yml`: `http://keycloak:8080/auth`) | Use `http://<host>:<port>/auth` in the base stack and exactly `https://keycloak:8443/auth` with local TLS. The token, certificates and revocation endpoints stay inside the network |
| `KEYCLOAK_PLATFORM_CLIENT_SECRET` | none | Required: at least 32 letters, digits or `. _ ~ -` (the realm driver's rule). The message never holds the value |
| `KEYCLOAK_DIRECTORY_CLIENT_SECRET` | none | Required: at least 32 letters, digits or `. _ ~ -`, the same rule as above (the realm driver additionally refuses it when it equals `KEYCLOAK_PLATFORM_CLIENT_SECRET`). The message never holds the value |
| `KEYCLOAK_ADMIN_URL` | none (`docker-compose.yml` sets the anchor `keycloak-admin-url`, `http://127.0.0.1:18456/auth`) | Required: exactly `http://127.0.0.1:<port>/auth` with a port from 1 to 65535, not 80, no leading zero. Used only for console links in the base profile (`GET /api/admin/people/:id` and `/api/admin/groups/:id`); the directory reader always contacts `KEYCLOAK_URL` inside the network |
| `CUBEBI_TIME_ZONES` | `UTC` (`docker-compose.yml`: `${CUBEBI_TIME_ZONES:-UTC}`) | Comma-separated zone names, at most 16 distinct, no whitespace, `UTC` included; every name must be recognised. Not a `.env.example` key: set it in `.env` by hand if the default is not wanted |
| `AI_ENABLED` | `false` | Set to `true` for the [AI service](/guide/ai-check). Defaults to `false`. Scheduled summaries also require the delivery AI overlay. |
| `CUBEBI_AI_PROVIDER` | `anthropic` | Use `anthropic`, `openai` or `deepseek`. Keep the same value across the AI overlay. |
| `CUBEBI_AI_ROW_CAP` | `100` | [Rows per AI query](/guide/ai-and-your-data#row-limits) in the AI overlay. Set all participating services to the same integer from 1 to 100. Empty or missing defaults to 100. |
| `AI_AGENT_SECRET` | empty | Shared credential of at least 32 printable ASCII characters without spaces. An enabled agent refuses to start with a missing or invalid credential. |
| `CUBEBI_LINK_HOSTS` | empty | Public destinations for model links: at most 50 host names (a port only for a non-standard port), each with a dot, valid labels, no IP-like trailing numeric label, not `*.localhost`, not a name in `CUBEBI_ALLOWED_HOSTS`; duplicates are dropped. Not a `.env.example` key: set it in `.env` by hand |
| `PORT` | `8080` | A port number from 1 to 65535 |
| `CUBE_URL` | `http://cube:4000` | An `http://` or `https://` URL |

`KEYCLOAK_PUBLIC_URL`, `KEYCLOAK_URL`, `KEYCLOAK_PLATFORM_CLIENT_SECRET`, `KEYCLOAK_DIRECTORY_CLIENT_SECRET` and
`KEYCLOAK_ADMIN_URL` stay required while the stack holds CubeBI's own Keycloak; with another provider's addresses set
(below) the first three are not used for sign-in (the directory then answers 501 instead of reading CubeBI's
Keycloak, and the admin URL is still required).

#### The identity provider

Plan 1.4 package 4, task 1.4.8 ([ADR 0035](/decisions/0035-identity-provider-settings)): every fact about the identity
provider is a setting whose default is CubeBI's own Keycloak, as before. All fifteen keys are optional;
`docker-compose.yml` passes each to `cubebi-platform` with an empty default, and **an empty value means unset**. They are
read in `platform/src/config.ts` only; a key that is refused stops the platform at start with a message that names it
and never holds a value. No discovery document is read.

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEBI_OIDC_ISSUER` | `KEYCLOAK_PUBLIC_URL/realms/cubebi` | The exact `iss` of the provider's tokens and authorization responses, used as written (no normalisation). Absolute, no user part, query (an empty `?` included) or fragment; `https`, or `http` only on host `127.0.0.1` |
| `CUBEBI_OIDC_AUTHORIZATION_URL` | the issuer + `/protocol/openid-connect/auth` | Where the browser is sent. The issuer's rules, and on the issuer's origin (scheme, host and port) |
| `CUBEBI_OIDC_TOKEN_URL`, `CUBEBI_OIDC_JWKS_URL`, `CUBEBI_OIDC_REVOCATION_URL` | `KEYCLOAK_URL/realms/cubebi/protocol/openid-connect/token`, `…/certs`, `…/revoke` | The back channel. Absolute, no user part, query or fragment; `https` for any host, or `http` only for a single-label host name that begins with a letter (a container name on the stack's own network; an all-digit or `0x…` label, which the URL parser reads as an address, is refused). The rule checks the name's shape only: Docker's resolver passes a name that is not a container on the platform's network to the host's resolver and its search domains, so an `http` back-channel address is safe only for a container of the same network (else the client secret could travel in clear to another host) |
| *the five above* | | All five or none: a partial set stops the platform, naming the missing keys (D-1.4-o) |
| `CUBEBI_OIDC_CLIENT_ID` | `bi-platform` | 1 to 255 letters, digits, `_`, `-` or `.`. Also the value `azp` must have when an ID token carries it |
| `CUBEBI_OIDC_CLIENT_AUTH` | `client_secret_basic` | Use `client_secret_post` for DataMesh. This sends the client ID and secret in the form body for code redemption, refresh and revocation. Requires an external provider with HTTPS token and revocation addresses. The provider must keep request bodies out of logs. |
| `CUBEBI_OIDC_CLIENT_SECRET` | `KEYCLOAK_PLATFORM_CLIENT_SECRET` | Sent with HTTP Basic by default (D-1.4-r). At least 32 letters, digits or `. _ ~ -`; **required when the five addresses are set**, so the Keycloak client's secret is never sent to another provider by default. Never printed |
| `CUBEBI_OIDC_SCOPES` | `openid` | Names of lower-case letters, digits, `_`, `.`, `:` and `-` separated by single spaces; `openid` must be among them; `offline_access` is refused (D-1.3-l) |
| `CUBEBI_OIDC_CA_FILE` | unset | A path inside `cubebi-platform` to a PEM file; `docker-compose.yml` mounts nothing (the deploying side mounts the file). It must be readable and hold at least one certificate, every certificate block in it parsing; it is refused when no back-channel address in use is `https`. When set, every call to the provider goes through `undici` 8.14.1's `fetch` with a dispatcher that trusts exactly these certificates (host-name checking, the 5-second limit and "no redirect followed" unchanged); `undici` is loaded then only, and every other outbound call (the Cube proxy's among them) keeps Node's own `fetch`, dispatcher and trust: the platform puts back the global dispatcher `undici` replaces when it loads, and does not start if it cannot (D-1.4-u, [ADR 0035](/decisions/0035-identity-provider-settings)). Unset: `undici` is never loaded; Node's own `fetch`, as before |
| `CUBEBI_OIDC_GROUPS_CLAIM` | `groups` | The ID-token claim of the groups. 1 to 255 letters, digits, `_`, `-` or `.`; one top-level key read as an own property (a `.` is part of the name, never a path) |
| `CUBEBI_OIDC_COUNTRY_CLAIM` | `country` | The same rule; the value `-` means the provider carries no such claim: nobody has a country, so every policy that needs one gives no rows, except under an admin's view-as context, audited, which carries the country the admin chose (task 1.4.6, [ADR 0036](/decisions/0036-view-as), [View as](#view-as)) |
| `CUBEBI_OIDC_ROLES_CLAIM` | `roles` | The same rule; may name the same claim as the groups |
| `CUBEBI_OIDC_ROLE_NAMES` | each role's own name | Exactly four pairs `viewer=<name>,explorer=<name>,developer=<name>,admin=<name>`, in any order, each role once, four different names, each 1 to 64 letters, digits, `_`, `-` or `.` with an optional leading `/` (D-1.4-p). An entry of the roles claim equal to a name, exactly and case-sensitively, is that role; other entries are ignored; the highest role counts; none is a Viewer |
| `CUBEBI_COOKIE_PREFIX` | `cubebi` | A letter, then letters, digits or `_`, at most 32 (so never `__`). Names the three cookies `<prefix>_session`, `<prefix>_signin_<8 hex>` and `<prefix>_signed_out` (D-1.4-s). A prefix other than `cubebi` is refused unless the five addresses are set: CubeBI's own Keycloak is reached through `cubebi-proxy`, which removes the app's cookies on the way to it by the name `cubebi_…` only (`proxy/Caddyfile`). With another provider and another prefix, CubeBI's own Keycloak, still in the stack until task 5.10.4, receives the app's cookies if a browser opens its pages (`/auth`, the admin listener): a limit until the live switch |

The claim names apply only where the ID token's raw claims are read (at sign-in and at every session check); the
session row stores its fixed keys `groups`, `roles` and `country` and is read by them. The library's permission for
plain `http` (`allowInsecureRequests`) is given only when the authorization address or a back-channel address is
`http` (the defaults, by ADR 0021, until task 6.1.5). A failed TLS connection to the provider is logged by a fixed word:
`tls_untrusted`, `tls_host_name` or `tls_other`. What another provider must offer, and what the person sees without it,
is in ADR 0035.

### `cubebi-proxy`

The single entry ([ADR 0021](/decisions/0021-caddy-single-entry), amended by
[ADR 0022](/decisions/0022-keycloak-behind-the-proxy)): Caddy, built from `proxy/` (`proxy/Dockerfile`,
`proxy/Caddyfile`, `proxy/entrypoint.sh`), on plain HTTP on the container's port 8080, published as
`127.0.0.1:18450`, and on its port 8081, published as `127.0.0.1:18456` (Keycloak's admin console only). Its address
on `cubebi-net` is fixed, `10.246.10.250`. No volume and no secret. It starts once `cubebi-platform` and
`cubebi-keycloak` are healthy and `cubebi-realm` has exited with status 0.

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEBI_ALLOWED_HOSTS` | empty | `entrypoint.sh` splits it at commas, trims and lower-cases each entry and drops empty ones, and refuses to start (exit 1, the entry named on the log) on one that is not a plain host name. The list becomes `CUBEBI_PROXY_HOSTS`, which the Caddyfile's host matcher reads |
| `KEYCLOAK_ADMIN_URL` | `http://127.0.0.1:18456/auth` (set in `docker-compose.yml`) | `entrypoint.sh` refuses to start unless it is exactly `http://127.0.0.1:<port>/auth` (a port from 1 to 65535, no leading zero), and makes `CUBEBI_ADMIN_HOSTPORT` (`127.0.0.1:<port>`) of it, the only `Host` the admin listener accepts |
| `CUBEBI_PUBLIC_URL` | `http://127.0.0.1:18450` (the anchor `app-public-url` in `docker-compose.yml`; plan 1.3 package 0) | The app's one address. `entrypoint.sh` refuses to start (exit 1, a message naming the variable, Caddy not started) unless it is exactly `http://127.0.0.1:<port>` (a port from 1 to 65535 other than 80, no leading zero, no path, no trailing slash; a browser leaves `:80` out of `Host`, so with port 80 every page load would be redirected to itself), and makes `CUBEBI_PUBLIC_HOSTPORT` (`127.0.0.1:<port>`) of it: the only `Host` on which 18450 serves page loads and `/auth`. The health check sends it as `Host` |

| What | Setting |
|---|---|
| Caddy global options | `admin off`, `auto_https off`, `persist_config off`: no admin endpoint, no certificates and no call to a certificate authority, no configuration written to disk |
| User | `nobody` (65534), the official image's own; port 8080 needs no capability |
| Data and config folders | `/data` and `/config` are `tmpfs` (owned by 65534, mode 0700); Caddy writes only its instance id and lock files there |
| Routes on 18450, in order | (0) a request whose URI, as Go rebuilds it (`{http.request.uri}`, the same value `{uri}` puts into the 307's `Location`; not the raw request line), does not start with `/` (an opaque form such as `http:@evil.example/x`, which would otherwise end up after the 307's fixed host): `400 {"error":"Bad request"}`, before everything else, also on 18456. Because the guard reads the rebuilt URI, an absolute-form target with an accepted name (`GET http://127.0.0.1:18450 HTTP/1.1`, an empty path included, which Go rebuilds as `/`) and an authority-form `CONNECT` to an accepted name (`CONNECT 127.0.0.1:18450`, rebuilt as `/`) pass it and end on the fixed host like any other request; a `CONNECT` to another name is refused by rule (1); `OPTIONS *` is answered by Go's server itself (200, empty body) and never reaches these rules; (1) a `Host` name not allowed: `403 {"error":"Host not allowed"}` on every path; (2) `/internal`, `/internal/…` (cleaned path), or any decoded path with a segment named `internal`: `404 {"error":"Not found"}`, never forwarded; (3) `/auth` and `/auth/…` (cleaned path, any case): on any `Host` but exactly `CUBEBI_PUBLIC_HOSTPORT` (`127.0.0.1:18450`) `403 {"error":"Host not allowed"}`; on it the [path guard](#keycloak-behind-the-proxy), then only the sign-in allow-list is forwarded to `keycloak:8080`; everything else is `404 {"error":"Not found"}`; (4) `/api/…` and `/cubejs-api/…`: forwarded to `platform:8080` with the `Host` header unchanged, on every accepted name (never redirected); (5) everything else: on any `Host` but exactly `127.0.0.1:18450`, `307` to `http://127.0.0.1:18450` with the same path and query, `Cache-Control: no-store` (a 307, never a 308, which browsers may cache); on it the client's files from `/srv`. An unknown path is the file server's `404 {"error":"Not Found"}`; there is no fallback to `index.html`. If the platform or Keycloak cannot be reached: `502 {"error":"Bad Gateway"}` |
| Routes on 18456, in order | (0) a request whose rebuilt URI (`{http.request.uri}`, as on 18450) does not start with `/`: `400 {"error":"Bad request"}`; (1) any `Host` other than `127.0.0.1:18456` (`localhost`, another port, a missing `Host`): `403 {"error":"Host not allowed"}`; (2) `/auth` and `/auth/…`: the path guard, then only the console's allow-list is forwarded to `keycloak:8080`, everything else `404 {"error":"Not found"}`; (3) everything else: `404 {"error":"Not found"}` |
| Path matching | Caddy compares the path decoded (`%xx` undone), cleaned (dot segments resolved, repeated slashes merged) and without regard to case, and forwards the path as the client sent it |
| Host matching | The allow-list (route 1) compares the `Host` header without its port, without regard to case: `localhost`, `127.0.0.1`, `[::1]` and the listed names. Caddy also takes the loopback spellings `::1` and `[::1` without brackets or with one. A request with no `Host` (HTTP/1.0) gets 403; in HTTP/1.1 a missing `Host` is refused by the Go HTTP server (400, without the headers below) and an empty one by Caddy (400). The one-address test (routes 3 and 5) compares the whole `Host` header, port included, with `127.0.0.1:18450` exactly. A request target in absolute form (`GET http://127.0.0.1:18450/x`) has its authority replace the `Host` header (RFC 9112), so that authority is what every rule here compares; no browser sends one to an origin server |
| Health check | `curl -fsS -o /dev/null -H "Host: ${CUBEBI_PUBLIC_URL#http://}" http://127.0.0.1:8080/` every 15 s (`proxy/Dockerfile`): `/` with the public `Host`, so it passes only when the client's `index.html` is served (on another `Host`, `/` is the 307, which `curl -f` would count as healthy) |
| Response headers | Under `/auth`, a response forwarded from Keycloak follows the [per-header rules](#keycloak-behind-the-proxy) below. On every other response the proxy sends, its own 403, 404 and 502 under `/auth` and on 18456 and the platform's answers included (the proxy's value replaces one the platform sent): `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`. Caddy also sends `Server: Caddy` |
| Caching | `index.html` (also as `/`) and `theme-init.js`: `Cache-Control: no-cache`; `/assets/…` (Vite's hashed files): `public, max-age=31536000, immutable`; errors: `no-cache`; the 307 to the one address: `no-store` |
| Access log | None (nothing in the Caddyfile turns one on; a logout URL can carry an `id_token_hint`) |

### Keycloak behind the proxy

[ADR 0022](/decisions/0022-keycloak-behind-the-proxy). `cubebi-keycloak` publishes no port; browsers reach it only
through `cubebi-proxy`.

| What | Setting |
|---|---|
| Path guard (both listeners, inside each handler that forwards to Keycloak) | `404 {"error":"Not found"}` for a decoded path with a dot segment, `;`, `\` or `//`, and for a raw request target whose part before `?` holds `%2f`, `%5c`, `%2e`, `%25`, `%3b` or `%00` (any case). A `redirect_uri` in the query string is not affected |
| Sign-in allow-list (18450) | `/auth/realms/cubebi/protocol/openid-connect/auth`, `…/logout`, `…/logout/logout-confirm`; `/auth/realms/cubebi/login-actions/…`; `/auth/resources/<version>/login/<theme>/…` and `/auth/resources/<version>/common/<theme>/…` (a theme and a file required: not a realm's message bundle, `/auth/resources/<realm>/<type>/<locale>`). Not the token, certificate, userinfo, account or well-known endpoints, nor realm `master`. A path is added only through gate P |
| Console allow-list (18456) | `/auth/admin/…`, `/auth/realms/master/protocol/openid-connect/…`, `/auth/realms/master/login-actions/…`, `/auth/resources/…`. An object whose name needs an encoded `/`, `%`, `;` or `.` (a role named `a/b`) cannot be opened through it |
| Headers on a response from Keycloak (per header) | `Content-Security-Policy`, `X-Frame-Options` and `Referrer-Policy`: Keycloak's own where it sent one; otherwise `frame-ancestors 'self'; object-src 'none'; base-uri 'self'`, `SAMEORIGIN` and `same-origin`. `X-Content-Type-Options: nosniff` always. `Strict-Transport-Security` removed (task 6.1.5) |
| Forwarding headers to Keycloak | The proxy sets `X-Forwarded-For`, `-Proto` and `-Host`; a client's `X-Forwarded-Port`, `X-Forwarded-Prefix`, `X-Forwarded-Ssl` and `Forwarded` are removed, and so are `Upgrade` and `Connection` (no upgrade reaches Keycloak). Keycloak trusts `X-Forwarded-*` only from `10.246.10.250` |
| The app's cookies | Removed from the `Cookie` header of every request forwarded to Keycloak, on both listeners: every cookie whose name starts with `cubebi_` (the app and the admin console share the cookie host `127.0.0.1` since plan 1.3 package 0). A Keycloak cookie whose value contains `cubebi_` is kept whole. Requests to `/api` keep them |
| Protocol | HTTP/1.1 only on both listeners (`protocols h1`): no HTTP/2 with prior knowledge, no `h2c` upgrade |
| `master`'s `frontendUrl` | The admin URL, `http://127.0.0.1:18456/auth`, set by `cubebi-realm` on every `up`; so `master`'s issuer is `http://127.0.0.1:18456/auth/realms/master` |

### `cubebi-keycloak`

Built as `cubebi-keycloak:local` from `keycloak/Dockerfile` (target `server`; build context `keycloak/`, filtered by
`keycloak/.dockerignore`, an allow-list that admits only `realm/`), the pinned Keycloak image with these build
options run through `kc.sh build`: `KC_DB=postgres`, `KC_HEALTH_ENABLED=true`, `KC_HTTP_RELATIVE_PATH=/auth`,
`KC_HTTP_MANAGEMENT_RELATIVE_PATH=/`. It runs `start --optimized` (production mode) as the image's user 1000.

| Variable | Value |
|---|---|
| `KC_DB_URL`, `KC_DB_USERNAME`, `KC_DB_PASSWORD` | `jdbc:postgresql://db:5432/keycloak`, `keycloak`, `KEYCLOAK_DB_PASSWORD` from `.env` |
| `KC_DB_POOL_MAX_SIZE` | `20` |
| `KC_HTTP_ENABLED` | `true` (plain HTTP until task 6.1.5) |
| `KC_HOSTNAME` | `http://127.0.0.1:18450/auth`: the public base URL of the sign-in pages (the YAML anchor `keycloak-public-url` in `docker-compose.yml`), on the app's one address (plan 1.3 package 0, D-1.3-i); realm `cubebi`'s issuer is `http://127.0.0.1:18450/auth/realms/cubebi` |
| `KC_HOSTNAME_ADMIN` | `http://127.0.0.1:18456/auth`: the admin console's (anchor `keycloak-admin-url`, also given to `cubebi-realm` and `cubebi-proxy` as `KEYCLOAK_ADMIN_URL`) |
| `KC_HOSTNAME_BACKCHANNEL_DYNAMIC` | `true`: the platform can use `http://keycloak:8080/auth` inside the network (epic 1.3) |
| `KC_PROXY_HEADERS`, `KC_PROXY_TRUSTED_ADDRESSES` | `xforwarded`, `10.246.10.250` (the proxy's fixed address only) |
| `KC_BOOTSTRAP_ADMIN_USERNAME`, `KC_BOOTSTRAP_ADMIN_PASSWORD` | `temp-admin`, `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD`; used by Keycloak only when `master` does not exist yet |
| `JAVA_OPTS_KC_HEAP` | `-XX:MaxRAMPercentage=50 -XX:InitialRAMPercentage=25 -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=30` |
| Limits | `mem_limit: 1536m`, `cpus: 2` |

### `cubebi-db-setup` and `cubebi-realm`

Two one-shot containers ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)); each runs on every
`docker compose up` and must exit with status 0. No script is read from the working tree: both are built into their
images.

| | `cubebi-db-setup` | `cubebi-realm` |
|---|---|---|
| Image | `cubebi-db-setup:local`: the pinned Postgres image with `db/setup/setup.sh` (build context `db/setup/`, allow-list `db/setup/.dockerignore`) | `cubebi-realm:local`: the pinned Keycloak image (`keycloak/Dockerfile`, target `realm`) with `keycloak/realm/` in `/opt/cubebi/realm/` |
| Runs | After `cubebi-db` is healthy, as `cubebi_admin` (user `postgres` in the container). A `tmpfs` at `/var/lib/postgresql/data`, the base image's declared volume, so no anonymous volume is created | After `cubebi-keycloak` is healthy, as user 1000; `cubebi-proxy` starts only after it exited 0 |
| Environment | `PGHOST=db`, `PGUSER=cubebi_admin`, `PGDATABASE=postgres`, `PGPASSWORD` (`POSTGRES_PASSWORD`), `KEYCLOAK_DB_PASSWORD`, `APP_DB_PASSWORD` (its one session on `bi_app` runs as `bi_app`) | `KEYCLOAK_URL=http://keycloak:8080/auth`, `KEYCLOAK_ADMIN_URL`, `CUBEBI_PUBLIC_URL` (`http://127.0.0.1:18450`, the anchor `app-public-url` in `docker-compose.yml`), `KEYCLOAK_ADMIN_USERNAME=admin`, `KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME=temp-admin`, `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD`, `KEYCLOAK_PLATFORM_CLIENT_SECRET`, `KEYCLOAK_DIRECTORY_CLIENT_SECRET`, `CUBEBI_FIRST_ADMIN_PASSWORD`, `KCADM_CONFIG_DIR=/run/cubebi-kcadm` (a `tmpfs`, owned by 1000, mode 0700) |
| Does | Role `keycloak` (LOGIN only) created if missing; its password set from `KEYCLOAK_DB_PASSWORD` when it cannot sign in with it (in a transaction with statement, error-statement and slow-statement logging off); database `keycloak` owned by `keycloak` created if missing; every privilege on `keycloak` revoked from `PUBLIC`, on `bi_app` and `warehouse` from `keycloak`; then the read role `cubebi_ops` ([Databases](#databases)) created if missing, its attributes and the missing password set again, and its grants on `bi_app` made as `bi_app` under the migration runner's advisory lock | Signs in to `master` as `admin` (on the first run, or after `kc.sh bootstrap-admin`, as `temp-admin`, then creates `admin`, sets its password from `.env` and gives it `master`'s `admin` role); checks the records of every realm against the scripts; removes every temporary admin (a failed search for them fails the run: exit 1, never "none left"); applies the [realm scripts](#realm-cubebi) not yet applied and records each; sets `master`'s `frontendUrl` to `KEYCLOAK_ADMIN_URL`, and `bi-platform`'s redirect URI, post-logout redirect and secret, and `bi-directory`'s secret (each only when it differs), and reads them back; creates realm `cubebi`'s `owner` once, preserving any pre-existing account as described below, with `cubebi_first_admin` written last |
| Refuses | Exit 3, nothing created or changed: a `keycloak_saved_…` database exists and `keycloak` is missing, has no `realm` table, or an empty one (an unfinished restore of the `keycloak` database; the message names the restore runbook). Exit 2: a password variable is empty. After Keycloak's part is in place: exit 5 when the session as `bi_app` cannot be opened or a grant fails, exit 6 when the migrations hold their lock for 10 minutes (run the same `up` again) | Exit 1: neither `admin` nor `temp-admin` can sign in (the message names the rotation path), or a script failed or removed a record of its realm (it is not recorded and runs again next time, and the scripts whose records it removed run again with it), or a realm's records could not be read before a script (nothing applied), or a first-admin marker/user/role/account read failed. Exit 2, before signing in: a variable is missing or malformed (the first-admin value must be 20–128 characters, contain no control character and differ from `owner`; `KEYCLOAK_DIRECTORY_CLIENT_SECRET` must be at least 32 URL-safe characters and differ from `KEYCLOAK_PLATFORM_CLIENT_SECRET`), `KCADM_CONFIG_DIR` is not a writable `tmpfs` mount, or the scripts break a rule (a file that is not a script, two with one version, a header missing, a `.json` script that is not its realm's first or names `master`, a script naming `cubebi_script_`). Exit 3, nothing changed: an applied script changed, a realm records a version the image lacks, or a pending script is numbered below the newest applied one |
| Secrets | psql reads the password with `\getenv`; nothing printed | `kcadm.sh` signs in with `KC_CLI_PASSWORD` in its environment; a password reaches Keycloak only in a JSON body on stdin (`-f -`); its token file is on the `tmpfs` and removed at exit |

### Realm `cubebi`

Created and changed only by the versioned scripts in `keycloak/realm/`
([ADR 0023](/decisions/0023-realm-as-versioned-scripts)). To add a change, see
[the workflow guide](/guide/workflow#a-change-to-the-realm).

`verify.sh` (its realm drift check, ten checks on the live stack and an eleventh, the demo users, on a copy) compares exactly this, and nothing else of the realm,
with the values written in `verify.sh` itself: the records (`cubebi_script_NNNN` of every realm script of the tree, with its SHA-256, on realm
`cubebi`, and none on `master`); of realm `cubebi`, `enabled` (`true`), `sslRequired` (`external`),
`registrationAllowed`, `resetPasswordAllowed`, `editUsernameAllowed`, `verifyEmail`, `rememberMe`,
`registrationEmailAsUsername` and `duplicateEmailsAllowed` (each `false`), `loginWithEmailAllowed` (`true`), no identity
provider, the groups `/finance` and `/all-countries` present and the four realm roles present; of client `bi-platform`, every setting in its row
below, its three mappers and its role scope, and its secret against `.env`; of the user profile, attribute `country`
(edit `admin` only, view `admin` and `user` at most, one value) and unmanaged attributes off; the security settings
of `0003_security.sh` (the password policy, every brute-force and OTP value in the table below, the browser flow
`browser` with its subflow "Browser - Conditional 2FA" `CONDITIONAL`, its condition "user configured" `REQUIRED`, the
OTP form `ALTERNATIVE` or `REQUIRED` and WebAuthn `DISABLED`); the set of client ids (exactly `account`,
`account-console`, `admin-cli`, `bi-directory`, `bi-platform`, `broker`, `realm-management`, `security-admin-console`, so a client added
by hand fails) and that no client allows a direct access grant (for `bi-directory` that is all `verify.sh` pins: its
scopes, role mapping and secret are set by `0007_directory_client.sh` and the driver, below); the sign-in session settings (SSO idle exactly 1800 s,
maximum exactly 36000 s, remember-me off, refresh-token revocation `revokeRefreshToken` off), no setting with `session`
in its name on `bi-platform`, its default client scopes exactly `acr`, `basic`, `email`, `profile`, `roles`,
`web-origins` and its optional ones exactly `address`,
`microprofile-jwt`, `organization`, `phone` (so `offline_access` back among them fails), and its offline-session count 0
(plan 1.3 package 2); the events settings of `0006_admin_events.sh` (task 1.7.3): `adminEventsEnabled` `true`,
`adminEventsDetailsEnabled` `false`, `eventsEnabled` `false` (each must be present as `true` or `false`), the realm
attribute `adminEventsExpiration` absent and no attribute or top-level field whose name holds both "admin" and "expir"
in any case, with the attributes map holding one of this tree's records as the proof that it was read (read from the
same read of the realm as the security settings, so it adds no sign-in); and on a copy only (any prefix but `cubebi`), the seventeen demo users of
`scripts/seed-users.sh`, each enabled, with its country, its group (`demo-admin` alone in `all-countries`) and exactly
its role. The separate first-admin check requires `cubebi_first_admin` to hold a readable creation time and user id and
at most one exact `owner`; a failed read fails, while missing, disabled and `UPDATE_PASSWORD`-pending states are
information. The second (task 1.4.2) requires the marker's account to be in `all-countries`; a deleted account passes
with an information line, a failed read fails. The third (task 1.5.1, [ADR 0031](/decisions/0031-roles-and-permissions))
requires the marker's account to hold the realm role `admin` among its effective realm roles
(`users/<id>/role-mappings/realm/composite`, which also counts a role held through a group or a composite role, as the
`roles` claim does): without it the first administrator would sign in as a lower role. A deleted account passes with an
information line; a failed read, or an answer that is not a list of roles, fails. Other groups and roles, the
users on the live stack and the remaining realm settings (themes, token lifetimes and so on) are not compared.

| Item | Value |
|---|---|
| Scripts | `0001_realm.json` (creates the realm), `0002_user_profile.sh` (the user profile), `0003_security.sh` (the security settings below, task 1.2.4), `0004_no_offline_access.sh` (no offline tokens for `bi-platform`, plan 1.3 D-1.3-l), `0005_all_countries.sh` (the group `all-countries`, and in it the first administrator the marker names and `demo-admin`, when they exist; task 1.4.2, [ADR 0030](/decisions/0030-access-policies)), `0006_admin_events.sh` (Keycloak's admin events on, task 1.7.3, [ADR 0032](/decisions/0032-audit-log)), `0007_directory_client.sh` (the read-only directory client `bi-directory`, [ADR 0043](/decisions/0043-admin-directory)). Each is recorded on the realm it applies to as the attribute `cubebi_script_NNNN` = `sha256:<SHA-256 of the file> <file name>` |
| First administrator | Driver reconciliation, not a script. Marker `cubebi_first_admin` = creation time and user id, written last. Marker absent/no exact `owner`: enabled `owner`, temporary `CUBEBI_FIRST_ADMIN_PASSWORD`, required actions `UPDATE_PASSWORD` and `VERIFY_PROFILE`, realm role `admin` plus `default-roles-cubebi`, the group `all-countries` (task 1.4.2), no client role or attributes. Marker absent/existing owner: preserve representation and credential, add only the missing admin role, the group `all-countries` and the marker (a realm without the group stops the step, no marker written). Marker present: never re-create, enable, rename or reset the account. No e-mail or name initially; `VERIFY_PROFILE` asks for them after the password change |
| Realm settings | `sslRequired` `external`; registration, e-mail verification, password reset, user-name edits, "remember me", e-mail as user name and duplicate e-mails off; sign-in with the e-mail address on; no identity provider |
| Groups | `finance` (top level, path `/finance`): with a country, the true `cost`, `gross_profit` and `gross_margin` of the person's own rows. `all-countries` (top level, path `/all-countries`, `0005_all_countries.sh`): every country's rows. Neither implies the other ([ADR 0030](/decisions/0030-access-policies)) |
| Realm roles | `admin`, `developer`, `explorer`, `viewer` (and Keycloak's own defaults). What each may do in CubeBI: [Roles and permissions](#roles-and-permissions) |
| Client `bi-platform` | Confidential (client secret `KEYCLOAK_PLATFORM_CLIENT_SECRET`); standard flow only; PKCE `S256` required; no implicit flow, direct grant, service account, device, CIBA or token-exchange grant; `fullScopeAllowed` off, scope: the four roles; no web origins. Redirect URI `CUBEBI_PUBLIC_URL/api/auth/callback` (live: `http://127.0.0.1:18450/api/auth/callback`; Keycloak refuses the same path on another port of `127.0.0.1`, without a port, or on `localhost`), post-logout redirect `CUBEBI_PUBLIC_URL/`, both set by `cubebi-realm` |
| Client `bi-directory` | Confidential service-account client (`0007_directory_client.sh`): `client_credentials` only (no standard, implicit, direct-access, device, CIBA or token-exchange flow, no redirect URIs or web origins, `fullScopeAllowed` off, no protocol mappers, authorization services off). Default scopes exactly `basic`, `roles`, `kc-admin-api` plus Keycloak's automatically attached `service_account`; no optional scopes. Its service account has no groups and exactly one role mapping, `realm-management/view-users` (client scope mapping and user role mapping both), so it can list users and groups and nothing else. The driver sets its secret from `KEYCLOAK_DIRECTORY_CLIENT_SECRET` on every `up` when it differs. The platform uses it only for People and Groups, always to `KEYCLOAK_URL` inside the network; the read-only projection and its limits are in [ADR 0043](/decisions/0043-admin-directory) |
| Client scopes of `bi-platform` | Default: `acr`, `basic`, `email`, `profile`, `roles`, `web-origins`. Optional: `address`, `microprofile-jwt`, `organization`, `phone`. `offline_access` was optional on a realm made by `0001` (spike Q11); `0004_no_offline_access.sh` removes it (it first reads both lists and stops, changing nothing, if they differ from these with or without `offline_access`). Keycloak 26.8.2 then refuses an authorization request of `bi-platform` that asks for `scope=openid offline_access` with `invalid_scope`, before any login page (`scripts/test-realm.sh`). The realm's own role and client scope `offline_access` stay |
| Mappers of `bi-platform` | Into the ID token and userinfo only (not the access token): `groups` (group membership, claim `groups`, full path off: `["finance"]`, `["all-countries", "finance"]`), `country` (user attribute `country`, claim `country`, one string), `roles` (realm roles in the client's scope, claim `roles`, a list) |
| User profile | Keycloak's `username`, `email`, `firstName`, `lastName` as it creates them; `country`: one value, 1 to 64 characters, viewed by the user and administrators, edited by administrators only (the account API answers 400 `error-user-attribute-read-only`). Unmanaged attributes off |
| Password policy | `length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3)`: 12 to 128 characters, not the user name, not the e-mail address, none of the last 3; no rule on character classes. Applies wherever a password is set (the forced change at sign-in, the admin console and API, an import) |
| Brute-force detection | On, strategy `MULTIPLE` (the wait is `waitIncrementSeconds` 60 times the failures in a row divided by `failureFactor` 5, rounded down): wrong passwords or one-time codes 1 to 4 lock nothing, 5 to 9 each lock the user out for 60 s, 10 to 14 for 120 s, 15 to 19 for 180 s (attempts while locked out are refused and not counted). Each of those 15 waits is a temporary lockout, and the 20th failure, a 16th lockout, more than `maxTemporaryLockouts` 15 (`permanentLockout` on), disables the user until an administrator enables it. Two failures less than 1000 ms apart lock for 60 s without counting as a temporary lockout (`quickLoginCheckMilliSeconds`, `minimumQuickLoginWaitSeconds`). The count resets on a successful sign-in and on a failure more than 12 h after the one before (`maxDeltaTimeSeconds` 43200). `maxFailureWaitSeconds` is Keycloak's default 900 and never reached. While locked out or disabled the login page says only "Invalid username or password." |
| One-time codes | OTP policy: time-based (`totp`), `HmacSHA1`, 6 digits, 30 s, look-around 1, a code cannot be used twice. The browser flow is Keycloak's `browser`: its subflow "Browser - Conditional 2FA" asks for a code only of a user who has set one up (an administrator adds the required action "Configure OTP" to a user, who sets it up at the next sign-in). WebAuthn stays disabled; security keys and passkeys are deferred to task 6.1.5 (HTTPS and a passkey policy) |
| Events | `0006_admin_events.sh` (task 1.7.3, decisions D-1.7-g and D-1.7-h, [ADR 0032](/decisions/0032-audit-log)): admin events on (`adminEventsEnabled`), their details off (`adminEventsDetailsEnabled`: no representation of the changed object is kept), no admin events expiration (the realm attribute `adminEventsExpiration`, which Keycloak 26.8.2's admin console writes and its clean-up reads, absent: kept forever), login events off (`eventsEnabled`; CubeBI records its own sign-ins). The events listener stays Keycloak's default `jboss-logging`. The script reads these first and stops, changing nothing, unless they are as `0001` leaves them (all off, no expiration) or already the target. Realm `master`'s events stay off. Admin events are rows of the `keycloak` database (`admin_event_entity`). Each holds the operation, the resource type and path (with the ids of the users, groups or clients changed), the time, and the administrator's realm, client, user id and IP address (behind the proxy, the Docker network's gateway); a group-membership event also holds the changed user's username and e-mail (`details`; the username alone for a user without an e-mail, D-1.7-k); a user update that disables or enables the user holds the flag's old and new value (`details` `previous_enabled` and `updated_enabled`, each `true` or `false`, D-1.7-l); no other event holds `details`, and no event holds a representation. What they do not say, and how to read them: [ADR 0032](/decisions/0032-audit-log) |
| Clients | Keycloak's built-ins, `bi-platform` and `bi-directory`; no client allows a direct access grant (`0003_security.sh` turns off `admin-cli`'s, before any user is seeded) |
| Sessions | As Keycloak creates a realm, untouched by the scripts: SSO idle 1800 s, SSO maximum 36000 s, remember-me off, no session setting on `bi-platform`. They equal the platform's limits (D-1.3-c), and `verify.sh` pins them exactly; no offline session of `bi-platform` |
| Demo users | Not created by the scripts: `scripts/seed-users.sh` ([Demo users](/guide/demo-users)), on a copy, in CI and in the tests; on the live install only with the owner's word |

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
| `CUBEJS_PG_SQL_PORT` | `15432` (API container only, not published) | Starts Cube's SQL interface, which the REST routes `cubesql`, `cubesql/params`, `convert-query` and `sql-filters` run on. Its Postgres wire protocol refuses every sign-in: `checkSqlAuth` in `cube/cube.js` ([ADR 0029](/decisions/0029-sql-protocol-closed)). The port is declared with `expose: ["15432"]` (not published). `CUBEJS_SQL_USER`, `CUBEJS_SQL_PASSWORD` and `CUBEJS_SQL_SUPER_USER` are not set (`verify.sh` checks the names, with `CUBEJS_PG_SQL_PORT` as the proof that the listing was read) |
| `CUBEBI_TIME_ZONES` | `UTC` | Comma-separated dashboard zones offered by the platform and passed to Cube as `CUBEJS_SCHEDULED_REFRESH_TIMEZONES`. Include UTC. Up to 16 distinct zone names recognised by the platform with no whitespace, such as `UTC,Asia/Dhaka`. More zones increase refresh work and storage. |
| `CUBEJS_LOG_LEVEL` | `warn` | Container logs show warnings and errors; the query log is separate |
| `CUBEJS_DEFAULT_API_SCOPES` | `meta,data` (both Cube services) | The backstop of the API scopes (task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role)): with `contextToApiScopes` defined in `cube/cube.js` it restricts nothing (Cube only hands it to the hook, which never uses it); a `cube.js` deployed without the hook would give every token these scopes, never `sql`, `graphql` or `jobs`. A fixed value, not a `.env` key; `verify.sh` checks that both Cube containers hold exactly it |
| `CUBEBI_QUERY_LOG_URL` | `http://platform:8080/internal/query-log` (API container only) | Where the logger hook sends records |
| `build.provenance` | `disabled=true` on every built service | buildx's default provenance attestation gave every build a new image id on the containerd image store, so `up -d --build` recreated every container running a built image even with nothing changed ([rebuild runbook](/runbooks/rebuild)) |

No service sets `CUBEJS_FAST_RELOAD_ENABLED`, so Cube does not watch the model files. Both Cube services run the
image `cubebi-cube:local`, built from `cube/Dockerfile` (`FROM` the pinned `cubejs/cube` image) with `cube/cube.js` and
`cube/model/` copied into `/cube/conf`; its build context is `cube/`, filtered by `cube/.dockerignore`, an allow-list
that admits only `cube.js` and `model/` ([ADR 0024](/decisions/0024-cube-configuration-in-an-image)). No Cube
container mounts the working tree; the only bind mount of the repository is `db/init/` into `cubebi-db`. After a
change to `cube/model/` or `cube/cube.js`, `docker compose up -d --build` rebuilds the image and recreates both
containers (on this host the orchestrator deploys, loop step 10); `./scripts/verify.sh` with `CUBEBI_EXPECT_TREE=1`
then checks that they run exactly the tree's files.

### PostgreSQL and Cube Store

The base Compose file supplies these runtime values. Use the [pilot profile](/runbooks/sizing#try-the-pilot-profile) to rehearse smaller limits on a separate copy.

| Setting | Base value | Use |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_DB` | `cubebi_admin`, `postgres` | Initial administrative role and database. Keep these separate from application and warehouse credentials. |
| `CUBEJS_DB_TYPE`, `CUBEJS_DB_HOST`, `CUBEJS_DB_PORT`, `CUBEJS_DB_NAME` | `postgres`, `db`, `5432`, `warehouse` | Cube API and refresh connect to the local warehouse on the Compose network. |
| `CUBEJS_DB_USER`, `CUBEJS_DB_PASS` | `cube_reader`, from `CUBE_READER_PASSWORD` | Read-only warehouse role and password. |
| `CUBEJS_CUBESTORE_HOST`, `CUBESTORE_SERVER_NAME` | `cubestore`, `cubestore:9999` | Internal store host and server identity. |
| `CUBESTORE_DATA_DIR` | `/cube/data` | Persistent storage in the Cube Store volume. |
| `CUBESTORE_SELECT_WORKERS`, `CUBESTORE_EVENT_LOOP_WORKER_THREADS` | `0`, `4` | Select workers and event loop threads. The pilot uses two threads and a two-CPU ceiling. |
| `CUBEJS_CONCURRENCY`, `CUBEJS_DB_MAX_POOL` | Image defaults | The pilot sets query concurrency and database pool maximum to 4 and 12 on the API, 2 and 8 on refresh. |
| `CUBEJS_REFRESH_WORKER_CONCURRENCY` | Image default | The pilot limits refresh worker concurrency to 1. |

### Health checks

| Service | Healthy when |
|---|---|
| `cubebi-db` | `pg_isready` succeeds over TCP **and** the table `cubebi_init_complete` in the `postgres` database has a row. The first-start script creates that table (columns `completed_at`, `seed_anchor`) as its last step, so a failed or interrupted first start stays unhealthy |
| `cubebi-cube` | `GET /readyz` on port 4000 answers 2xx |
| `cubebi-proxy` | `curl -fsS -o /dev/null -H "Host: ${CUBEBI_PUBLIC_URL#http://}" http://127.0.0.1:8080/` succeeds (the client's `index.html`, asked with the app's public `Host`, since on any other `Host` `/` is a 307 that `curl -f` would accept), every 15 seconds with a 5-second time limit (the image's `HEALTHCHECK`). It starts once `cubebi-platform` and `cubebi-keycloak` are healthy and `cubebi-realm` has exited 0 |
| `cubebi-platform` | `wget -qO- http://127.0.0.1:8080/api/health` succeeds (the endpoint runs `SELECT 1` on `bi_app`), every 15 seconds with a 5-second time limit (the image's `HEALTHCHECK`) |
| `cubebi-migrate` | No health check (the image's is turned off for it). It runs once and must exit with status 0; `cubebi-platform` starts only then (`depends_on` with `service_completed_successfully`), and `docker compose up --wait` fails if it exits with any other status |
| `cubebi-keycloak` | `GET /health/ready` on the management port 9000, read inside the container with bash's `/dev/tcp`, answers 200; every 10 seconds (every 3 during a start period of 180 seconds), a 5-second time limit, 30 retries. It starts once `cubebi-db-setup` has exited 0 |
| `cubebi-db-setup`, `cubebi-realm` | No health check. Each runs once and must exit with status 0: Keycloak starts only after `cubebi-db-setup`, the proxy only after `cubebi-realm`, and `docker compose up --wait` fails otherwise |

## Ports

All published on `127.0.0.1` only.

| Port | Service | Protocol |
|---|---|---|
| 18450 | `cubebi-proxy` | HTTP: UI, and the API forwarded to `cubebi-platform` (port 8080 inside `cubebi-net`, not published). The app's one address is `http://127.0.0.1:18450` (plan 1.3 package 0): page loads on any other accepted name are redirected there, `/auth` answers only there. Nothing of the stack listens on `[::1]`; `verify.sh` fails while anything but `127.0.0.1` listens at 18450 or 18456 |
| 18451 | `cubebi-cube` | HTTP: Cube REST API (JWT required) |
| 18452 | `cubebi-db` | Postgres |
| 18453 | web dev server (`npm run dev` in `web/`) | HTTP |
| 18454 | nothing (reserved) | Cube's SQL API until task 1.4.10; reserved for CubeBI and unused since ([ADR 0029](/decisions/0029-sql-protocol-closed)). The guard scripts keep it in their port tables; `verify.sh` fails while anything listens there (on a copy, at the copy's `18554+10N`) |
| 18455 | optional [offline docs](/guide/getting-started#offline-documentation) or docs dev server | HTTP |
| 18456 | `cubebi-proxy` (its second listener, port 8081) | HTTP: Keycloak's admin console only, `Host: 127.0.0.1:18456` only ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). Keycloak itself publishes no port |
| 18570 | Optional Mailpit | Local HTTP capture page. This port overlaps slot 2. Use a separate host or coordinate a free loopback port before starting the overlay. |
| 1855x | Temporary copy made by `scripts/rehearse-rebuild.sh` in slot 0 | |
| 1856x to 1864x | Temporary copies of the slots 1 to 9, ten ports each: `18550+10N` to `18556+10N` in slot N ([Slots](/reference/testing#slots)) | |

Network `cubebi-net`: `10.246.10.0/24` (the rehearsal uses `10.246.11.0/24` in slot 0 and `10.246.(11+20N).0/24` in slot N, `.31`
in slot 1 to `.191` in slot 9).

## Scripts an operator runs

Check the [script environment variables](/reference/testing#script-environment-variables) for the defaults and restrictions on `CUBEBI_URL`, `CUBEBI_PREFIX`, `CUBEBI_ENV_FILE` and `CUBEBI_ADMIN_URL`.

### Service status mail

Set `CUBEBI_STATUS_ADMIN_SUB` in the operator's shell for [status notifications](/runbooks/service-status#email-changes-to-an-administrator). It has no default and takes one local Keycloak administrator's UUID. It applies only to `scripts/status.sh --notify`. The worker uses the standalone directory and existing delivery settings. `XDG_STATE_HOME`, if set, must be absolute.

### Demo users (`seed-users.sh`)

`./scripts/seed-users.sh` creates the seventeen demo users of realm `cubebi` ([Demo users](/guide/demo-users)) through
`kcadm.sh` in a throwaway container `<prefix>-seed-users` (`--rm`, memory 256 MiB) of the image `<prefix>-realm:local`
on the network `<prefix>-net`, which `<prefix>-keycloak` must be attached to; its script is handed over on stdin, and
`kcadm.sh` keeps its token on a `tmpfs`. One partial import with "skip if it exists" creates the users that are missing
(with country, e-mail `<name>@example.invalid`, group, realm role and the password `DEMO_USERS_PASSWORD`); an existing
user is never changed. Then it reads every demo user back and fails (exit 1, naming the user) when one is missing or
disabled, or has another country, group or role. Before it creates anyone it fails when a client of realm `cubebi`
allows a direct access grant.

| Option | Meaning |
|---|---|
| *(none)* | Forced (the default): every user it creates has the required action "Update password" and a temporary password, so the first sign-in must change it |
| `--live` | Needed for the prefix `cubebi` (the live stack, and the default when `CUBEBI_PREFIX` is unset): without it the seed is refused (exit 2, before any Docker command), and it is refused for any other prefix. Only with the owner's word on the live install; CI's `stack` job passes it for its own throwaway stack (G2 review of epic 1.2, S3) |
| `--unforced` | No forced change (a copy, CI's test containers, the tests of later epics). Refused (exit 2, before any Docker command) for the prefix `cubebi`, whatever else is set (review pass 2 of the 1.2 plan, S9) |
| `--from-environment` | The two passwords from the environment instead of the env file (`scripts/test-realm.sh`) |
| `--self-test` | The refusals with a stand-in `docker` that must never be called, the user list against the sample warehouse's countries, and the request it builds, with a made-up password; no Docker |

Exit 0 when every demo user is as listed; 1 when a step failed or a user differs; 2 when refused before anything was
asked. It prints user names, countries, groups and roles only, and its output is checked to hold neither password
before it is printed. The rehearsal runs it (`--unforced`, twice: the second run must create nothing) before
`verify.sh`, which then checks the users on the copy; CI runs it on its own stack (prefix `cubebi`: no option, `--unforced`
and `--live --unforced` refused, then `--live` twice) and `test-realm.sh` on its throwaway containers. It is not run on the live stack
without the owner's word.

### Demo dashboard (`seed-demo.sh`)

`./scripts/seed-demo.sh` creates the demo dashboard "Sales overview" with seven reports and seven tiles, and does nothing
when any dashboard exists. Since plan 1.3 package 3 (D-1.3-f) it writes the rows with SQL instead of through the API,
whose routes need a session from package 4 on: one transaction on stdin to
`docker exec -i <prefix>-db psql -U bi_app -d bi_app` (the container's local socket; no password), which locks `dashboards` against other writers, checks that no
dashboard exists, and inserts the same rows the API made (reports with an empty description, the dashboard without a
date range, the tiles at positions 0 to 6). Each report's `created_at` and `updated_at` are a `clock_timestamp()` taken
just before its insert (the default `now()` is one value for the whole transaction), so the Reports list, ordered by
`updated_at` newest first, shows them in the order the API seed gave. It never changes or deletes a row. The prefix comes from `CUBEBI_URL` (see
[Script environment variables](/reference/testing#script-environment-variables)); the live stack (`http://127.0.0.1:18450`, the default)
is seeded only from the main checkout, and refused (exit 2, before any Docker command) from a slot worktree or a copy
folder, where only that slot's copy is accepted. Exit 0 created or skipped, 1 the write failed (nothing
kept), 2 refused. The rehearsal (on a copy), CI and the rebuild runbook run it.

### The listener check (`verify.sh --sockets-only`)

`verify.sh` reads the host's listening TCP sockets with `ss -Hltn` (a read of the kernel's table; no file, no
request) and fails while anything but exactly `127.0.0.1` listens at the app's port or the admin port (on the live
stack 18450 and 18456, on a copy 18550 and 18556): each line's local address is split at its last `:`, so `[::1]`,
`[::]`, `*`, `0.0.0.0` and an address with a `%device` suffix all fail. It also fails when `ss` is missing, exits
non-zero or prints nothing, and, as a positive control, when the listing does not show `127.0.0.1` at both ports, so
it also fails while the proxy is down. A failure names the address and port, never a process. `--sockets-only` runs
this one check and nothing else (no request, no Docker command); the orchestrator runs it before every live deploy
from plan 1.3 package 0 on, and does not deploy while it fails. Its "All 1 checks passed" is not a verification of the
stack (merge condition 2 needs the whole `verify.sh`). It sees this host only, at the time it runs: not the machine of
a person who comes in through an SSH tunnel, and not a listener that appears later.

## Web app HTTP API

Served by `cubebi-platform` (the platform service, `platform/`), reached through `cubebi-proxy` at
`http://127.0.0.1:18450`, which forwards `/api/…` and `/cubejs-api/…` only. Since plan 1.3 package 4, every route needs
a session except the four exact pairs below, and every unsafe route except the internal receiver needs CSRF.

### Session and CSRF gate

After the Host guard and before `express.json`: session resolution, default deny, then CSRF. Routing is case-sensitive
and strict. The only public method-and-path pairs are `GET /api/health`, `GET /api/auth/login`, `GET
/api/auth/callback` and `POST /internal/query-log`; the last keeps its own `X-Cubebi-Internal` check and skips CSRF.
Everything else without a valid, unexpired session is `401 {"error":"Not signed in"}`. This includes `/cubejs-api`,
misspellings, trailing slashes and extra segments. With a session those spelling variants are 404. An unauthenticated
malformed or 2 MB body is 401 before the parser, not 400 or 413.

For cookie-authenticated requests other than GET, HEAD and OPTIONS, `X-CSRF-Token` must equal the session's
token, `Origin` must equal `CUBEBI_PUBLIC_URL` exactly, and `Sec-Fetch-Site`, when present, must be `same-origin`;
otherwise `403 {"error":"Request refused"}`. Exactly `POST /api/auth/logout` loads even an overdue row without the
Keycloak refresh check, but still needs the session and CSRF. `POST /api/auth/logout-everywhere` deliberately keeps that
check. A session also needs `last_seen_at` within 30 minutes as well as an unpassed `expires_at`. A Keycloak check failure is 503 `{"error":"Sign-in service
unavailable"}`; a session-store failure is 503 `{"error":"Session store unavailable"}`. After CSRF, the permission
gate decides every request by the person's role ([Roles and permissions](#roles-and-permissions), task 1.5.1).

For [command-line imports](/reference/http-api#portable-dashboard-files), the signed-in browser approves one exact file with CSRF protection. Only the matching cookie-free `POST /api/content/apply?mode=copy` can use that one-use proof in place of browser headers. The server resolves the authorizing session again and checks the current role. Both steps refuse an active view-as context.

The public client files render nothing until `GET /api/me` succeeds. A 401 sends the current hash route through
`/api/auth/login`; 403 is shown as an error (the role refusal as "Your role does not allow this"). Only the exact session-service 503 body keeps the page and retries once
after 10 seconds, with one shared "The sign-in service is not answering" / "Try again" message. Other 503s do not retry.
Two automatic sign-in redirects within a minute without a session stop with browser and cookie recovery guidance. The
account menu (at the foot of the navigation rail since plan 2.0 package 2; before, in the top bar) signs out through the
API and shows a local signed-out view. A 401 from either sign-out route is not sent to
sign-in: the client asks `GET /api/me` once (a sign-in completed in another tab may have replaced the session the request
carried), signs that session out with its CSRF token if there is one, and otherwise shows the plain signed-out view. "Sign out everywhere" asks for confirmation in a
dialog (since plan 2.0 package 1; before, inside the menu) and has the same signed-out result after every session is
ended. The modal dialog makes the banner's "Try again" unreachable, so when its request is answered with the
session-service 503 the dialog offers its own way out: it says that nothing has been signed out yet (and, during the
first wait, that CubeBI will send the request again by itself after the 10 seconds, which signs out everywhere if the
service answers), its confirm button becomes "Try again", which sends that request at once, and Cancel or Escape drops
the waiting request (it is never sent) and closes the dialog, still signed in. A request that is being sent is never
dropped: while it is on its way the dialog is busy and Cancel does nothing. When the account menu goes away (the app
leaves its pages) a waiting "Sign out everywhere" request is dropped and no further request of it is started; a plain
"Sign out" is not dropped then: it ends only this browser's session, which was asked for, so its automatic retry is
still sent and the signed-out view follows when the service answers. On a narrow screen a plain "Sign out" from the
navigation overlay that waits for the sign-in service closes the overlay, so the banner's notice and "Try again" are in
reach. The Vite dev server's Origin is port 18453, so
its state-changing requests are refused by CSRF; use the built app on 18450 for write testing.

### Roles and permissions

Task 1.5.1 ([ADR 0031](/decisions/0031-roles-and-permissions); owner decisions D-1.5-a, D-1.5-b and D-1.5-f). A role decides
which features of CubeBI a person may use; the admin role holds one feature, "view as", that reads CubeBI's own data as
any context, audited (task 1.4.6, [ADR 0036](/decisions/0036-view-as), [View as](#view-as)); which rows a person sees
are otherwise the access policies'. Since task 1.4.5 the role reaches Cube for its API scopes only, as the claim
`cubebi.role` of the token the proxy signs (the role the gate decided for the request; under a view-as context, the
admin's own role, while the gate decides with the context's; [ADR 0034](/decisions/0034-api-scopes-per-role), owner
decision D-1.4-k), which `contextToApiScopes` alone reads; no access policy, model file, `contextToGroups` or
`queryRewrite` reads it.

**The role.** The realm roles of realm `cubebi` reach the platform in the ID token's claim `roles` (the `roles` mapper of
`bi-platform`, the four roles in its scope). The claim rules (`platform/src/roles.ts`, applied in `idClaims` at sign-in
and at every session check, and stored in `sessions.claims.roles`) keep the known roles of a list of strings, sorted;
matching is exact and case-sensitive (`Admin` and `/admin` are not roles), and unknown string entries are ignored. A
claim that is missing, not a list, or holds any entry that is not a string gives no role (`["admin", 7]` is stored as
`[]`). The effective role is the highest role held (roles stack), and a person with no role is a **Viewer** (D-1.5-a).
It is derived on every request from the session row, by the same rules, so a change of role in Keycloak, raised or
lowered, takes effect at the session's next check (at most about 70 seconds); nothing caches it beyond the row. Under a
view-as context the gate compares the context's role instead, except on the two view-as routes (below).

**The permissions** (`platform/src/permissions.ts`), each with the lowest role that holds it:

Content routes also enforce the object-level access rules in [ADR 0041](/decisions/0041-content-permissions). For the current route behavior, see the [HTTP API](/reference/http-api#permissions).

| Permission | Lowest role | What it allows |
|---|---|---|
| `signed-in` | Viewer | `GET /api/me`, sign-out and sign-out everywhere |
| `content.read` | Viewer | Reading reports, dashboards and the folders |
| `cube.query` | Viewer | Cube `load` (running queries) |
| `cube.meta` | Viewer | Cube `meta` without any query string |
| `cube.cancel` | Viewer | `DELETE /cubejs-api/v1/running-query/:id` |
| `content.write` | Explorer | Saving, editing and deleting reports, dashboards, tiles and their order (a report whose query is Semantic SQL also needs `cube.semantic-sql`); creating, renaming, moving and deleting folders, and filing any report or dashboard in one |
| `cube.semantic-sql` | Developer | Cube `cubesql`, `cubesql/params`, `convert-query`, `sql-filters` (semantic SQL; a Developer's by D-1.5-f, since cubesql's `EXPLAIN` of a statement it pushes down shows the generated SQL); saving a report whose query is Semantic SQL (`POST /api/reports`, `PUT /api/reports/:id` with `query_kind` `sql`), decided in the route from the body ([ADR 0039](/decisions/0039-report-object)) |
| `cube.sql` | Developer | Cube `sql` and `dry-run` (the generated SQL, dry runs) |
| `cube.meta-extended` | Developer | Cube `meta` with any query string (`meta?extended`: the model's internals) |
| `query-log.read` | Developer | `GET /api/query-log` |
| `admin` | Admin | Starting and stopping a view-as context (`POST`, `DELETE /api/admin/view-as`, task 1.4.6); `GET /api/audit-log`, the audit search (task 1.7.2); later the admin area (task 1.5.2) |

**The gate.** Mounted after the session middleware, default deny and the CSRF check, before every route. The four
public pairs pass first. Every other request is matched, with the router's own matcher (case-sensitive, strict), against
one table of method and route pattern (`HEAD` listed beside every `GET`, with the same permission; any other method is
unmatched):

| Method and route | Permission |
|---|---|
| `GET`/`HEAD /api/me`, `POST /api/auth/logout`, `POST /api/auth/logout-everywhere` | `signed-in` |
| `GET`/`HEAD` of `/api/reports`, `/api/reports/:id`, `/api/folders`, `/api/dashboards`, `/api/dashboards/:id` | `content.read` |
| `POST /api/reports`; `PUT`, `DELETE /api/reports/:id`; `POST /api/folders`; `PUT`, `DELETE /api/folders/:id`; `POST /api/dashboards`; `PUT`, `DELETE /api/dashboards/:id`; `POST /api/dashboards/:id/items`; `PUT`, `DELETE /api/dashboards/:id/items/:itemId`; `PUT /api/dashboards/:id/order` | `content.write`; for a report with `query_kind` `sql` the `POST` and the `PUT` also need `cube.semantic-sql`, refused with the same 403 and record (a `PUT` of only `folder_id` does not: it files the report and saves no query) |
| `GET`/`HEAD /api/dashboard-links/:slug` | `content.read` with view on the dashboard. Missing and inaccessible targets both return 404 |
| `PUT /api/dashboards/:id/slug` | `content.write` with edit on the dashboard. Changes are audited as `dashboard.update` |
| Dashboard draft, history, publish and restore endpoints | `content.write` with edit on the dashboard. Draft changes, publication and restoration are audited |
| `GET`/`HEAD /api/dashboards/:id/presets` | `content.read` with view on the dashboard |
| `POST /api/dashboards/:id/presets`, `PUT` and `DELETE /api/dashboards/:id/presets/:presetId` | `content.write` with view for the person's own presets or edit for shared ones |
| `GET`/`HEAD` and `PUT` for `/api/reports/:id/grants`, `/api/dashboards/:id/grants`, `/api/folders/:id/grants`; `GET`/`HEAD /api/people` | `content.write`; the grant routes also require full content access |
| `GET`/`HEAD /api/query-log` | `query-log.read` |
| `GET`/`HEAD /api/audit-log` | `admin`, with the effective role: an admin under a lower role's view-as context is refused |
| `POST`, `DELETE /api/admin/view-as` | `admin`, decided with the session's real role, never a view-as context's |
| `DELETE /cubejs-api/v1/running-query/:id` | `cube.cancel` |
| Any method of `/cubejs-api/v1/:a` and `/cubejs-api/v1/:a/:b` | decided in the proxy, below |

The Cube proxy decides its own permission on the **decoded** path it forwards, never the raw URL, so `%73ql` is `sql`
and `cubesql%2Fparams` is `cubesql/params`: `load` `cube.query`; `meta` `cube.meta` when the request has no query string
at all, and `cube.meta-extended` with any (an empty `?` counts; the keys in it are never read, since Cube parses the query
string differently from the platform); `cubesql`, `cubesql/params`, `convert-query`, `sql-filters`
`cube.semantic-sql`; `sql`, `dry-run` `cube.sql`. Each covers every method, as the proxy forwards every method. Nothing
is forwarded without a permission decided for it that the person's role holds.

| Answer | When |
|---|---|
| `404 {"error":"Not found"}` | The method and path match no entry (also `HEAD /api/health`, `OPTIONS`, and a Cube path not listed) |
| `403 {"error":"Not allowed for your role"}`, `Cache-Control: no-store` | A matched entry above the person's role. The same body for every route and role: it never names the role needed or the person's. After it is sent, a `refused` record goes to the [audit log](#audit-log), naming the entry (`<METHOD> <pattern>`, or `cube <path>` for a Cube entry) and the role, at most once per session and entry within 60 seconds |

The order is unchanged: no session is 401, a CSRF refusal 403 `{"error":"Request refused"}`, then the role. The client
keys its message on the body, never on the status alone.

Known limit ([ADR 0031](/decisions/0031-roles-and-permissions)): a Viewer may send any `load` query through the API,
not only those of their dashboards (rows stay the access policies'; the API scopes inside Cube, task 1.4.5, refuse a
Viewer's token on `sql` but not on `load`, see [Cube's API scopes](#cube-s-api-scopes-per-role)). Semantic SQL
needs Developer (D-1.5-f): cubesql's `EXPLAIN` of a statement cubesql pushes down as SQL (a function or a `CASE` on a
member) shows the generated SQL, and the gate decides on the path, never on the SQL text, so the four semantic SQL routes
are refused below Developer on every spelling. The client uses these routes to edit, convert, filter and run Semantic SQL, and
asks nothing for a role without the permission. And `load`'s answer names, under
`usedPreAggregations`, the Cube Store table that served the query, to every role (the Explore page shows the name): a
name, not the generated SQL.

**The client** hides what the role cannot use, from the `permissions` of `GET /api/me` (the server's gate is the
control): the Explore page and the save, edit, delete and "add to dashboard" controls without `content.write`; the
generated SQL under Explore's "Query" tab (the tab itself, with the query JSON, shows for every role that opens Explore,
and sends no `sql` request without `cube.sql`; plan 2.0 package 4) and the Model page without `cube.sql` (the Model page
reads plain `meta`, which every role needs, so it is hidden for display only). Explore's design panel keeps whether it
is collapsed in the browser's `localStorage` (`cubebi-design`, beside the rail's `cubebi-rail`); nothing of it reaches
the server. The navigation rail (`web/client/src/ui/Shell.jsx`, plan 2.0 package 2) applies the same
rules as the top bar it replaced: "Look" holds Home, Dashboards and Reports for every role, "Build" holds Explore (with
`content.write`) and Data model (with `cube.sql`), and a group with no item is left out, so a Viewer sees Home, Dashboards and
Reports, an Explorer also Explore, and a Developer and an Admin also Data model. A report opens in Explore for a role with `content.write`,
else on its own page `#/reports/<id>`; one written in Semantic SQL always on its own page, where a role without
`cube.semantic-sql` sees "Your role does not allow this" (as on a dashboard's tile). `#/charts` and `#/chart/<id>` are gone
since task 1.6.1, with no alias. And a Viewer's dashboard date-range choice is applied to the view without saving, marked by a badge
"Changed for this view" with "Reset to saved" while it differs from the saved range (plan 2.0 package 3). A page the role
cannot use, typed into the address bar, shows "Your role does not allow this". The client reads `GET /api/me` once per
page load: after a change of role, the server follows at the session's next check (above), but an open page keeps the
old role's navigation and controls until it is reloaded (a raised person sees no Explore page, a lowered one still sees
it and gets the role message when saving). Not so for an admin, or while a view-as context is shown: such a page asks
`GET /api/me` again on what the person does and loads again when the role or the context changed ([View as](#view-as)).

`verify.sh` checks that the account the first-administrator marker names holds the realm role `admin` (above, [Realm
`cubebi`](#realm-cubebi)). `tests/api/roles.mjs` checks the whole table as each role ([API tests](/reference/testing#api-tests)).

### View as

Task 1.4.6 (plan 1.4 packages 8 and 9, [ADR 0036](/decisions/0036-view-as); D-1.4-x to D-1.4-ah; how to use it: [View
as](/guide/view-as)). An admin asks
CubeBI to answer one of their own sessions as a chosen **context** would be answered, to test access policies and role
limits without a second account. CubeBI's own data only (O18): no request to governed data ever carries a context.

| Item | Value |
|---|---|
| The context | Exactly `{ "role": …, "groups": […], "country": … }`: `role` one of `viewer`, `explorer`, `developer`, `admin`; `groups` 0 to 20 names, no duplicate, stored sorted; `country` one name or `null` (the key is always there). A name is 1 to 64 characters: ASCII letters and digits, and inside the name also space, `.`, `_`, `:` and `-`; a name that matches `verify.sh`'s scan for token-shaped values (`eyJ`, then two parts ended by dots) is refused too. Anything else, an unknown or missing key, or a wrong type is `400 {"error":"Not a view-as context: role, groups and country of the fixed form"}`; a body over 1 MB `413`, as on every route |
| `POST /api/admin/view-as` | The context as JSON. Needs the session's **real** role `admin` and the CSRF token. `201` with the stored context; `409 {"error":"A view-as context is already active; stop it first"}` when the session holds one; `401` when the session's row went meanwhile. One conditional statement on the caller's own row, in one transaction with its `view-as.start` record: when the record cannot be written the answer is `500` and nothing is stored |
| `DELETE /api/admin/view-as` | Needs the real role `admin` and the CSRF token. `204`; `409 {"error":"No view-as context is active"}` when the session holds none. In one transaction with its `view-as.stop` record (`stopped`): `500` and the context stays when it cannot be written |
| While it is active | Only for a session whose real role is `admin` at that request: every other route of that session is decided with the context's role (`GET /api/me`'s `role` and `permissions` follow it, `realRole` and `viewAs` show the rest); the token for Cube carries the context's groups and country, the session's own subject and the admin's own role (D-1.4-y). Other sessions of the admin and every other person are not touched. A stored value that fails the validator is decided as Viewer with no group and no country |
| It ends | When the admin stops it; when the session ends (sign-out, sign-out everywhere, a check that ends the session, the purge, a sign-in that replaces the row); or at the first session check after the admin role is lost (about a minute); a role that comes back does not bring it back. Each end writes one `view-as.stop` with its reason ([Audit log](#audit-log)). No time limit of its own |
| In the app | "View as…" in an admin's account menu, a banner with "Stop viewing as" on every page while a context is active, and the other open tabs of the browser following ([Interface patterns](/design/ui-patterns#view-as)). A display drawn from `GET /api/me`; this table's routes decide. The client keeps the time a tab last loaded again for this in the browser's `sessionStorage` (`cubebi-loaded-again`) and tells its other tabs with a message that carries nothing (`BroadcastChannel` `cubebi-session`); nothing of either reaches the server |

### Host check

Every request, to any path, must carry a `Host` header whose name (port ignored, case-insensitive) is
`localhost`, `127.0.0.1`, `[::1]` or a name listed in `CUBEBI_ALLOWED_HOSTS`. Anything else gets
`403 {"error":"Host not allowed"}`, first from `cubebi-proxy`, which checks every path, the client's files included,
and passes the `Host` header on unchanged. Of the accepted names only `127.0.0.1:18450`, the one address, gets the
client's files and `/auth`; the others get a 307 to it for a page load and the proxy's 403 under `/auth`, while `/api`
answers on all of them. The platform keeps its own check, which also accepts `platform` (its
service name inside `cubebi-net`, used by Cube's logger hook); through the proxy that name is refused. Binding to
localhost alone does not stop a web page from reaching the app through the user's browser by pointing its own
domain at `127.0.0.1` (DNS rebinding); such requests carry the foreign name.

### Errors

Errors are JSON `{"error": "..."}`. A request that references a report or dashboard that does not exist (a
foreign-key violation) returns 404. Unexpected failures return `500 {"error":"Internal error"}`; the details go
to the container log only, never to the client.

Request bodies: a report needs a `name` (a non-empty string) and a `query`; its `viz` may be left out (it defaults to
a table). `query_kind` is `json` (a Cube query; the default of a `POST`) or `sql`, and a `PUT` must name it, else 400: without
it, an update could turn one kind into the other. For `sql`, `query` must be an object with exactly the key `sql`, a
non-empty text of at most 8192 characters, else 400. `owner_sub` and `version` in a body are ignored. A missing `name` or `query`, a `name` that is not a string, and a `query` or `viz` sent as `null` or an
empty string answer 400. The `query` of a `json` report, and any `viz`, should be a JSON object. As before the platform service, other values
are passed to Postgres as they are: a number or a boolean is stored as that value, a string that holds JSON text is
stored as the value it holds (`"5"` becomes `5`), an empty array is stored as `{}`, and any other array or a string
that is not JSON text answers a generic 500. A dashboard needs a `name` (a non-empty string); a missing, `null` or non-string `name` answers 400. Deleting a report,
dashboard or tile that does not exist answers 204, the same as deleting one that does. Reordering the tiles of a
dashboard that does not exist answers 404.


| Method and path | Purpose |
|---|---|
| `GET /api/auth/login?return_to=<hash route>` | Starts a sign-in: 302 to Keycloak ([Sign-in](#sign-in)) |
| `GET /api/auth/callback` | Keycloak's redirect after the password: creates the session, 302 into the app |
| `GET /api/me` | The signed-in person, their role and permissions, and the session's CSRF token; 401 `{"error":"Not signed in"}` without a session |
| `POST /api/admin/view-as` | Starts a view-as context for this session (an admin's; CSRF required): 201 with the stored context ([View as](#view-as)) |
| `DELETE /api/admin/view-as` | Stops it (an admin's; CSRF required): 204 |
| `POST /api/auth/logout` | Signs out this browser (CSRF required); 200 `{}`. Also records the user's sign-out cut-off, so another browser's next sign-in on an older Keycloak session asks for the password |
| `POST /api/auth/logout-everywhere` | Signs out every session of this user (session, Keycloak check and CSRF required); 200 `{}` |
| `GET /api/health` | Liveness; checks the database |
| `GET, POST /api/reports` | List, create saved reports ([Reports](#reports)). Until task 1.6.1 this was `/api/charts`, which now answers 404 (401 without a session) |
| `GET, PUT, DELETE /api/reports/:id` | Read, replace, delete one. A `PUT` with exactly `folder_id` files it ([Folders](#folders)) |
| `GET, POST /api/folders` | The whole tree; create a folder ([Folders](#folders)) |
| `PUT, DELETE /api/folders/:id` | Rename or move one; delete an empty one |
| `GET /api/dashboard-links/:slug` | Resolve a model link to `{id,name}`. Readers still need access to the dashboard and its reports |
| `PUT /api/dashboards/:id/slug` | Set the unique dashboard `slug` (1–64 lowercase ASCII letters or digits with single internal hyphens) or pass `null` to clear it. Returns `{slug}` or 409 if taken. Existing links to a changed slug stop working |
| `GET /api/dashboards/:id/draft`, `PUT /api/dashboards/:id/draft` | Read the current draft or apply a single editor change with its revision. A stale revision returns 409 |
| `GET /api/dashboards/:id/versions` | Up to 200 published versions, newest first. Only full access reveals publisher names |
| `POST /api/dashboards/:id/publish`, `POST /api/dashboards/:id/restore` | Publish the current draft or restore a numbered snapshot into the draft. Both require its revision |
| `GET, POST /api/dashboards` | List (with tile counts), create |
| `GET, PUT, DELETE /api/dashboards/:id` | Read with tiles (each with its whole `report`), update name/description/date range, delete. A `PUT` with exactly `folder_id` files it ([Folders](#folders)) |
| `POST /api/dashboards/:id/items` | Add a report as a tile (`report_id`, `width` 1 or 2) |
| `PUT, DELETE /api/dashboards/:id/items/:itemId` | Change width, remove |
| `PUT /api/dashboards/:id/order` | Reorder tiles (`itemIds`: an array of at most 1000 ids; anything else returns 400) |
| `GET /api/query-log?limit=&status=` | Recent query-log rows; `status` is `success` or `error`; `limit` up to 1000. Each row carries `username`, the name in the latest `sign-in` record of its `user_sub` ([Audit log](#audit-log)), or `null` when there is none (a subject that never signed in, such as `cubebi-verify`, or rows of people whose sign-ins are older than the audit log). The answer carries `Cache-Control: no-store` |
| `GET /api/audit-log?actor_sub=&actor_name=&action=&outcome=&from=&to=&limit=` | The audit search, for Admins ([The search](#the-search)) |
| `POST /internal/query-log` | Receiver for Cube's logger hook, at `http://platform:8080` inside `cubebi-net` only (the proxy answers 404 and never forwards it); needs the `X-Cubebi-Internal` header (403 without it or with a wrong one); a record whose values cannot be built, or that Postgres refuses, is skipped ([details](#query-log-events)) |

### Sign-in

Plan 1.3 package 2 ([ADR 0025](/decisions/0025-sign-in-and-sessions)): the OpenID Connect authorization-code flow with
PKCE `S256`, `state` and `nonce`, as the confidential client `bi-platform` of realm `cubebi` by default (since task
1.4.8 the provider, the client, the scope, the claim names and the cookies' prefix are settings:
[The identity provider](#the-identity-provider); the names below are the defaults), through the library
`openid-client` 6.9.1 (with `oauth4webapi` 3.8.9 and `jose` 6.3.0, pinned in `platform/package-lock.json`; a unit test
fails on any other version or integrity value). The browser never holds a token. The routes are case-sensitive and
strict (no trailing slash), mounted before the JSON body parser, and every answer is marked `Cache-Control: no-store`.

| Item | Value |
|---|---|
| The library's settings (`platform/src/oidc.ts`) | Server metadata built by hand, not discovered; the ID token's signature checked against the realm's keys (`enableNonRepudiationChecks`), at sign-in and on every refresh; `id_token_signed_response_alg` `RS256`; the `iss` parameter of the authorization response required; `max_age` 36000; the clock tolerance 0 seconds; plain HTTP allowed (`allowInsecureRequests`, until task 6.1.5); every call cut off after 5 seconds; client authentication defaults to HTTP Basic. The platform itself also refuses an ID token whose `azp` is not `bi-platform` (the library compares it only for tokens with several audiences) and compares `sub` on every refresh |
| Endpoints | Issuer and authorization endpoint public (`KEYCLOAK_PUBLIC_URL/realms/cubebi`, the browser reaches them through the proxy); token, certificates and **revocation** internal (`KEYCLOAK_URL/realms/cubebi/protocol/openid-connect/…`), although Keycloak advertises revocation under the public base; end-session, userinfo and introspection not used. `verify.sh` compares Keycloak's discovery document with this table row by row |
| `GET /api/auth/login` | On any `Host` but the one address: 302 to the same path and query on `CUBEBI_PUBLIC_URL`, nothing set. With an unexpired session (no check with Keycloak): 302 to the return address. Otherwise new random `state`, `nonce` and PKCE verifier (32 bytes each), the sign-in cookie, and 302 to the authorization endpoint with `client_id`, `response_type=code`, `redirect_uri`, `scope=openid`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`, `max_age=36000`, and `prompt=login` when a signed-out marker came with the request or a session cookie came without a loadable row (deleted by a plain sign-out still in its revocation window, or idle, expired, ended by a check or emptied by a restore), even if revocation hangs or fails. The committed sign-out cut-off, not a later login-start timestamp, supplies the callback's minimum, so a fresh password entered in the same second as login start is accepted. Earlier sign-in cookies that do not open or are older than 10 minutes are removed, and only the newest three are kept besides the new one. Starting a sign-in writes no session or sign-in row to the database |
| Return address | `return_to` is kept only when it matches `^#/[A-Za-z0-9_/-]{0,200}$`, else `#/dashboards`; after sign-in the redirect is `CUBEBI_PUBLIC_URL/` plus it, never anything from the callback's query |
| `GET /api/auth/callback` | On any `Host` but the one address: 302 to `CUBEBI_PUBLIC_URL/#/sign-in?error=failed`, no cookie read or set. The sign-in cookie named for the query's `state` must be there once, open, hold that same `state` and be younger than 10 minutes. The callback URL is rebuilt from `CUBEBI_PUBLIC_URL` and the query, and the library redeems the code. The ID token must also carry a non-empty, non-blank `sid`; a missing, null, empty or blank one ends at `#/sign-in?error=failed` with no session row. Refresh of a legacy null-sid row remains valid. The earliest acceptable `auth_time` is the later of the sign-in cookie's and the signed-out marker's that comes with the callback (a marker that does not open, or two, count as now); an ID token whose `auth_time` is not later is refused, and one new sign-in with `prompt=login` is started; a second refusal ends at the sign-in page. The transaction also reads the user's latest sign-out `signed_out_everywhere.at` under the same advisory lock as session creation and applies the later of that whole-second cut-off and the marker, with the same single retry. Every plain sign-out writes that cut-off as well as sign-out everywhere. Success: the sign-in cookie removed, the marker expired, the row of a session cookie that came with the request deleted, the session created in that transaction, the session cookie set, 302 to the return address. Failure (a failure of the session store included): no session, the sign-in cookie removed when there was one, the marker left as it is, 302 to `#/sign-in?error=` `state`, `expired`, `denied` or `failed` |
| The sign-in cookie | `<prefix>_signin_<first 8 hexadecimal characters of the SHA-256 of state>` (`cubebi_signin_…` by default), sealed `{state, nonce, verifier, return_to, issued_at, min_auth_time, retried}` with its name as associated data; `HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=600` |
| The signed-out marker | `<prefix>_signed_out` (`cubebi_signed_out` by default), sealed `{signed_out_at}` with its name as associated data, set by every sign-out; `HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=36000`; expired only by a callback that succeeded. At the login route one that does not open (a rotated key, a damaged or planted value) is replaced by one that holds now |
| The check (`platform/src/session.ts`, mounted globally in package 4) | **fresh**: served; **due**: the request that wins the claim refreshes at the internal token endpoint before it is served, the others are served at once; **overdue**: the winner refreshes, every other request waits for the outcome (an in-process promise, or the row re-read every 250 ms, claiming the next check itself once `next_check_at` has passed), at most 7 seconds: served when the session is fresh again, 401 when the row is gone, 503 `{"error":"Sign-in service unavailable"}` otherwise. A refresh answered `invalid_grant`, or an ID token with another `sub`, or none, ends the session (row deleted, 401); any other failure keeps the row, and the next attempt waits 10 seconds. A failure of the database answers 503 `{"error":"Session store unavailable"}` |
| `GET /api/me` | `sub`, `username`, `displayName`, `email`, `groups`, `roles` (the known roles of the claim, by the role claim rules), `role` (the role the session is decided with at this moment: the effective role, or a view-as context's), `realRole` (the session's own effective role), `permissions` (the sorted names of the permissions `role` holds), `viewAs` (the view-as context applied, `{ role, groups, country }` with `country` a name or `null`; the fail-closed context for a stored value that fails the validator; `null` for none), `country` (effective country for profile defaults, or `null`), `linkHosts` (public model link destinations), `timeZones` (dashboard time zone choices), `csrfToken`. `groups` and `roles` stay the person's own under a context |
| `POST /api/auth/logout` | The row found by its cookie (no check with Keycloak, so it works while Keycloak hangs) and the CSRF check. One transaction under the user's advisory lock upserts the sign-out cut-off and deletes the current row plus same-non-null-`sid` replacements whose `auth_time` is at or before it. Other browsers' different `sid` rows survive, but the cut-off is the user's: their next sign-in on a Keycloak session from before it gets `prompt=login` (accepted by the owner, G2 pass 3 S1). After commit, the originally loaded and returned sealed tokens are deduplicated, opened and revoked in parallel (5 seconds at most each); the session cookie is removed, the signed-out marker set, every sign-in cookie that came with the request removed; 200 `{}`, whatever the revocation outcomes. A login carrying the deleted row's cookie gets `prompt=login` even during or after a failed revocation. 401 without a session, 403 on a CSRF refusal. A callback in another tab that commits before this request loads its row leaves the request with no row: 401, nothing recorded, the replacement session valid. The client recovers (one `GET /api/me`, then the sign-out again with that session's CSRF token; see the client paragraph under "Session and CSRF gate" above); another client must retry itself. No URL of Keycloak's, no token, no end-session page |
| `POST /api/auth/logout-everywhere` | The global session middleware keeps its Keycloak check. In one transaction under the user's advisory lock: upsert `signed_out_everywhere.at = now()` and delete every session of that `sub`, returning each sealed refresh token. After commit, open them in memory and revoke each in parallel, each bounded by 5 seconds and logged by outcome code. Then remove this session cookie, set the signed-out marker and answer 200 `{}` like plain sign-out, whatever the revocation outcomes. 401 without a session, 403 on a CSRF refusal |
| Log lines | Only these, by code (`platform/src/authLog.ts`; any other line is replaced by `auth log: a line was withheld`): `session check ok`, `session check ended: <code>`, `session check failed: <code>`, `sign-out revocation ok`, `sign-out revocation failed: <code>`, `sign-out revocation skipped: unreadable`, `sign-in failed: <state, expired, denied or failed> (<code>)`, `sign-in retried: auth_time`, `session store failed: <SQLSTATE, system code, record_refused or not_stored, else unknown>` (also for a connection lost while the sign-in's transaction holds a client of the pool, which is then dropped from the pool; since task 1.7.1 `record_refused` or `not_stored` when the sign-in's audit record was refused or not stored, and the sign-in fails: [Audit log](#audit-log)), since task 1.4.1 `cube identity: groups claim <missing or malformed>, no groups (subject <sub, or not shown>)` (the claim rules under "Cube endpoints forwarded by the proxy"), and since task 1.7.1 `audit write failed: <SQLSTATE, system code, record_refused or not_stored, else unknown>` (a record written after the fact that could not be written: [Audit log](#audit-log)). A code from Keycloak or the callback's query is written only when it matches `^[a-z_]{1,40}$`, else `other` |

### Cube endpoints forwarded by the proxy

Under `/cubejs-api/v1/`, with a token signed for the person of the request's session, a new one for every request
(task 1.4.1, [ADR 0028](/decisions/0028-per-user-cube-tokens)): an HS256 JWT signed with `CUBEJS_API_SECRET`, valid for
five minutes, with exactly these claims:

| Claim | Value |
|---|---|
| `sub` | The session's subject (the ID token's `sub`); Cube's logger hook writes it to `query_log.user_sub` |
| `cubeCloud.groups` | The session's groups (below), or a view-as context's ([View as](#view-as)); `contextToGroups` in `cube/cube.js` hands them to Cube's access policies |
| `cubeCloud.userAttributes` | `{ "country": … }` when the session (or its view-as context) has a country, else `{}` |
| `cubebi.role` | The role the gate decided for this request (`viewer`, `explorer`, `developer` or `admin`; the value it compared, from the same session row; under a view-as context, the admin's own role, while the gate decides with the context's, task 1.4.6), for Cube's API scopes only (task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role)): `contextToApiScopes` in `cube/cube.js` reads it and nothing else in `cube/` does |
| `iat`, `exp` | The signing time, and five minutes later |

No name, user name, e-mail address or ID token. A token for Cube's own port (`127.0.0.1:18451`) signed by anything else
must carry `cubebi.role` too, or Cube refuses every scoped route with `403 {"error":"API scope is missing: …"}`. The proxy writes its own `Authorization` and `x-request-id`
headers and forwards no header of the caller's; without a session it answers 401 and signs nothing. Rows of the query
log written before task 1.4.1 keep the shared subject of before, `cubebi-web`. Anything not listed returns 404.

**The claim rules** (`platform/src/cubeIdentity.ts`; applied by `platform/src/oidc.ts` to the ID token's raw claims at
sign-in and at every session check, and stored in `sessions.claims`; the proxy reads the stored claims through the same
rules, but a row written before task 1.4.1 cannot recover an entry the old code already dropped: a raw `["finance", 7]`
was stored as `["finance"]` and gives `finance` until the row's first session check after the deploy rewrites it). They
fail closed:

| Claim | Kept as |
|---|---|
| `groups` | A list of strings, each without one leading `/`, sorted, duplicates dropped. Missing, not a list, or any entry that is not a non-empty string (`["finance", 7]`, `["finance", ""]`): an empty list, and the log line `cube identity: groups claim missing, no groups (subject <sub>)` (`malformed` in place of `missing` when the claim is there but wrong), the subject shown only when it is word characters and dashes, at most 64 (else `subject not shown`). `malformed` is written at sign-in and at every session check; `missing` at sign-in only, since a person in no group has no `groups` claim from Keycloak (the normal case for such a person) |
| `country` | Only one non-empty string; anything else (an empty string, a list, even of one entry, another type) leaves it out |

Group names match without a path: a subgroup with the same name as a group grants the same.

`load` · `meta` · `sql` · `dry-run` · `cubesql` · `cubesql/params` · `convert-query` · `sql-filters` ·
`DELETE running-query/:id`

- `cubesql`, `cubesql/params`, `convert-query` and `sql-filters` are semantic SQL over REST, with the person's token
  like every other route; they are the only SQL way into CubeBI's Cube since its SQL protocol was closed (task 1.4.10,
  [ADR 0029](/decisions/0029-sql-protocol-closed)). `cubesql` answers with lines of JSON (a schema line, then data
  lines); `cubesql/params` takes `:name` placeholders; a `__user` filter that names another identity is refused. They
  need the permission `cube.semantic-sql`, a Developer's (D-1.5-f, [Roles and permissions](#roles-and-permissions)).
  `tests/api/cube-sql-routes.test.mjs` checks all four through the proxy (as test user 1, a Developer), and 401 without a
  session.
- `DELETE running-query/:id` asks Cube to remove queued work using the caller's id in the same session.
  A malformed id outside `^[\w-]{1,200}$` gives 400. The proxy remembers up to 100 request ids per caller id for ten
  minutes, with 200 caller ids per session and 10,000 total. The oldest entries leave first. These limits are fixed.
  Restarting the platform clears this process-local index. A missed cancellation leaves the database limits in effect.
- The proxy gives every request its own id (a random UUID) in the `x-request-id` header it sends to Cube, so two
  requests never share a query-log row. If the caller sends an `x-request-id` that matches `^[\w-]{1,64}$`, it is
  appended as a suffix (`<uuid>-<caller id>`, and Cube may add `-span-1` for SQL requests), so the caller can find
  its request in the query log by that suffix; an invalid one is ignored. `tests/api/cube-proxy.test.mjs` checks it.
  The client uses it (plan 2.0 package 1): every query a page loads through `useCubeQuery.js` sends a new caller id of
  32 hex characters, and when the query fails its error state shows that id as the **reference**, the suffix shared by
  its polls’ `query_log.request_id` values (none when the call never reached Cube, such as a network failure or the proxy's own 401,
  403, 502 or 503, or when its log batch was dropped; [interface patterns](/design/ui-patterns#errors-and-their-reference)).
- `verify.sh` does not use this proxy for its data checks (plan 1.3 package 3, D-1.3-d): it queries Cube inside the
  network, from `<prefix>-platform` to `http://cube:4000`, with a token signed in that container with its own
  `CUBEJS_API_SECRET` (subject `cubebi-verify`, one hour), so its queries appear in the query log with `user_sub`
  `cubebi-verify`. That token has no groups or attributes until access policies apply (task 1.4.2 signs it with the
  groups those checks need). Since task 1.4.1 `verify.sh` also checks that the platform signs no shared token (the built
  files in `<prefix>-platform` hold no `cubebi-web`, and no query-log row since the platform container started names
  it) and that Cube refuses an expired token signed with the right secret.
- If Cube cannot be reached, the proxy answers `502 {"error":"Cube is unreachable"}`; the underlying error goes to
  the container log only, never to the client.

## Reports

The table `reports` in `bi_app` ([ADR 0039](/decisions/0039-report-object)): the saved query with how it is shown, the
object dashboards are made of. It was `charts` until migration `0007_reports.sql` (plan 1.6 package 1, task 1.6.1), which
renamed the table, its id sequence and its keys in place, so every row kept its id, and `dashboard_items.chart_id` to
`report_id`.

| Column | Type | Meaning |
|---|---|---|
| `id` | `serial`, primary key | Never issued twice, also across the rename |
| `name`, `description` | `text`, not null | Shown; the description is empty by default |
| `query` | `jsonb`, not null | For `json` a Cube query, stored as given; for `sql` `{"sql": "…"}` with optional [parameters](http-api#reports) |
| `viz` | `jsonb`, not null | The visual configuration, `{"type": "table"}` by default. A Semantic SQL report is always shown as a table |
| `created_at`, `updated_at` | `timestamptz` | Creation; the last update |
| `query_kind` | `text`, not null, `CHECK` `json` or `sql`, default `json` | How the query is written. Saving and running `sql` need `cube.semantic-sql` (Developer) |
| `owner_sub` | `text`, or null | The subject of the person who created it (the admin's own under "view as"), without the issuer; null for a report from before 0007. An update leaves it. Recorded, not enforced: until task 1.6.3 every holder of `content.write` may change or delete every report. `GET` returns it to every holder of `content.read` |
| `version` | `int`, not null, default 1 | One more at every update, filing included. A counter only: nothing compares it, and no earlier version is kept |
| `folder_id` | `int`, or null | The folder the report is in; null at Home. A new report starts there ([Folders](#folders)) |

A `json` report runs through Cube's `load`, an `sql` one through `cubesql`, both as the signed-in person, so the access
policies apply to both. A dashboard's date range applies to its `json` tiles only.

## Folders

Reports and dashboards are filed in folders since task 1.6.2 (plan 1.6 package 2, [ADR 0040](/decisions/0040-folders)); the page
Home (`#/home`, `#/home/<id>`) shows one place at a time. Folder grants pass to their contents; a person only sees or changes objects permitted by their effective content access and role. See [Content permissions](/reference/http-api#content-permissions).

The table `folders` in `bi_app` (migration `0008_folders.sql`):

| Column | Type | Meaning |
|---|---|---|
| `id` | `serial`, primary key | |
| `name` | `text`, not null, `CHECK` not blank and at most 200 characters | A label: two folders may have the same one, also side by side |
| `parent_id` | `int`, or null, `CHECK` not its own `id`, foreign key to `folders` | The folder it is in; null at Home. Indexed |
| `owner_sub` | `text`, not null | The subject of the person who created it (the admin's own under "view as"). Owners have full access subject to the role cap; under view-as the admin's own ownership does not count. |
| `created_at`, `updated_at` | `timestamptz` | Creation; the last change |

`reports.folder_id` and `dashboards.folder_id` are nullable, indexed foreign keys to it. All three foreign keys are
`ON DELETE RESTRICT`, so the database itself refuses to delete a folder that holds anything.

| Request | Answers |
|---|---|
| `GET /api/folders` | 200 with the folders at Home, each with its row and `children`, the same again (`[]` for none). By name at every level, see below |
| `POST /api/folders` with `name` and optionally `parent_id` (null or absent: at Home) | 201 with the row |
| `PUT /api/folders/:id` with `name`, `parent_id` or both | 200 with the row. What the body does not name stays; `parent_id` null moves it to Home |
| `DELETE /api/folders/:id` | 204, also when it is gone already; 409 `Folder is not empty` while a folder, report or dashboard is in it |
| `PUT /api/reports/:id`, `PUT /api/dashboards/:id` with exactly `folder_id` | 200 with the row. Of what a person saved it changes the place alone, also for a report in Semantic SQL without `cube.semantic-sql`. It counts as a change: `updated_at` moves (and a report's `version`), so the lists, newest change first, show it at the top |
| The same with the fields of a whole save | As before; `folder_id` moves it, null takes it out, and without it the place stays as stored |
| `POST /api/reports`, `POST /api/dashboards` with `folder_id` | 201 as without it: a `folder_id` in a create is ignored, whatever it holds, and the new report or dashboard is at Home |

**The order by name** is `lower(name)`, then `name`, then `id`. It takes no account of capitals ("apple", "Bob", "Zebra") and follows no
language: characters are compared one by one by their number in Unicode. So digits come before letters and as text ("10" before "9"),
and a letter with an accent after "z" ("Émile" after "Zebra").

| Refusal | When |
|---|---|
| 400 | A name that is no text, blank or over 200 characters, an id or a place that is no positive integer of the database's range (a place may be null), a key other than these two, nothing to change |
| 404 | The folder does not exist (`Not found`), or the place does not (`Referenced item not found`) |
| 409 | `A folder cannot be moved into itself or a folder inside it`; `Folders can be at most 10 levels deep` (a folder at Home is level 1, and a move counts the folders inside the moved one) |

Creating and changing folders happen one after the other (a table lock), so two opposite moves sent at once cannot make a circle.

## Databases

| Database | Role | Tables |
|---|---|---|
| `warehouse` | `cube_reader` (read-only) | Schema `sales`: `customers`, `products`, `orders`, `order_items` |
| `bi_app` | `bi_app` (owner) | `folders`, `reports` (`charts` until migration 0007), `dashboards`, `dashboard_items`, `content_grants` (migration 0009), `dashboard_presets` (migration 0011), `dashboard_versions` (migration 0013), `query_log`, `sessions`, `signed_out_everywhere`, `audit_log`, `schema_migrations` |
| `keycloak` | `keycloak` (owner; created by `cubebi-db-setup`, not by the first-start script) | Keycloak's own tables, created and upgraded by Keycloak. No privilege for `PUBLIC`; `keycloak` has none on `bi_app` or `warehouse`. Backed up with `bi_app` (`backups/keycloak-…dump`, which holds the realms' signing keys and the client secret) and restored by the [runbook](/runbooks/backup-restore#restore-the-keycloak-database); during a restore the previous database is kept as `keycloak_saved_…` until the operator drops it |

**The read role `cubebi_ops`** ([ADR 0038](/decisions/0038-ops-read-role)) is for the scripts' and the runbook's reads of
`bi_app`: `CONNECT`, `USAGE` on schema `public` and `SELECT` on every table and sequence there, the later ones included
(`bi_app`'s default privileges). It has `LOGIN` and no other attribute, belongs to no role, owns nothing, and has no
password: it is reached only over the container's local socket (`docker exec cubebi-db psql -U cubebi_ops -d bi_app`) and
refused on the published port. `cubebi-db-setup` creates it and repeats its grants on every `up`. No script or runbook opens
`bi_app` as `cubebi_admin`: what writes there, or reads a set-aside schema, runs as `bi_app`. Two checks of `verify.sh`
hold both rules.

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
SHA-256 of every applied file (`0001_baseline.sql`: `333b695f…f5d6`; `0002_sessions.sql`: `ad79a7a9…6cd7`; a file is added
once a deploy has applied it, so `0004_audit_log.sql` and `0005_session_issuer.sql` join after their deploys), and `.gitattributes` sets
`platform/migrations/*.sql -text`, so git never converts their line endings.

`./scripts/test-migrations.sh` (run in CI; set `TMPDIR` to the session's scratch folder when you run it) builds the
platform image as `cubebi-migtest-platform:local`, starts a throwaway Postgres `cubebi-migtest-db` from `db/init` on
its own internal network `cubebi-migtest-net` (`10.246.12.0/24`, a subnet of its own so it does not depend on Docker's
address pools), with made-up passwords, and checks: a fresh `bi_app` gets every table,
owned by `bi_app`; a file with invalid SQL leaves no trace; an edited applied file and an unknown higher version are
refused with nothing changed; two runners that wait for the lock at the same moment (a third session holds it until
`pg_locks` shows both waiting) apply each file once; a file with `COMMIT` is reported as not rolled back, and what it
really left (its tables, no row) is checked; `node dist/migrate.js` started directly exits 2 and says to use the entry
file, which still runs the runner; and the real `0002_sessions.sql`, `0003_sign_out_everywhere.sql` and
`0004_audit_log.sql` on a `bi_app` at `0001`, then `0005_session_issuer.sql` on that `bi_app` at `0004` holding session
rows (it applies, leaves no row, adds `issuer` with no default and refuses a row without one), then
`0006_view_as.sql` on a `bi_app` at `0005` holding session and audit rows (it applies, keeps both, adds `view_as` last
with its check refusing a value that is not a JSON object, and its action check accepts `view-as.start` and
`view-as.stop` and still refuses an unknown action), with every statement of
the session store run with the issuer (and, with two rows of one user under two issuers, `load`, `claimCheck`,
`recordCheck`, `touch`, `deleteForPlainSignOut` and `deleteByUser` under one issuer return and change only its row), the 29/31-minute idle boundaries, cut-off upsert/read, plain
sign-out's delete (the current row and same-`sid` rows at or before the cut-off go; another `sid`, a null `sid`, a
same-`sid` row after the cut-off and another user's row stay), the callback/sign-out advisory-lock race (see [Sessions](#sessions)), and
the view-as statements (the conditional start and stop, the held read, `recordCheck` keeping a context for an admin
and clearing it otherwise, reporting only a change it made, also when a start commits while the check waits for the
row's lock, and the deletes and the purge returning each deleted row's person and whether it held a context); and
the audit log ([Audit log](#audit-log)): its columns, `CHECK` constraints, indexes, trigger and function, the writer's one
statement (read from the built module) as `bi_app`, the `CHECK`s refusing an action, outcome or object type outside their
lists, `UPDATE`, `DELETE` and `TRUNCATE` as `bi_app` (the table's owner), with and without `WHERE false`, each failing with
the trigger's text and changing nothing, and the runbook's `ALTER SCHEMA … RENAME` and `DROP SCHEMA … CASCADE` and a
`DROP TABLE` not stopped by it; and `0007_reports.sql` on a `bi_app` at `0006` holding charts, tiles and `chart.*` records (the
content and the records are kept, the names are the new ones, the next id is above a deleted one, the checks take `report.*` and
`chart.*` and refuse what is unknown); and `0008_folders.sql` on a `bi_app` at `0007` holding content and records (it alone runs, both are
kept, everything is at Home, the foreign keys and the checks refuse what they must, a second run does nothing), with the
statements of a move read from the built module: two opposite moves that wait behind a third session's lock end as one
made and one refused, and the same two without the lock statement make the circle, so the case can fail; and the file run while a
transaction adds a tile, as the platform before it does during a deploy: both end, and without the file's `LOCK TABLE` statement one of
the two ends with `deadlock detected`. It refuses to start (exit 2) if any `cubebi-migtest…` object exists, and
removes everything it made. Exit 0 when every check passed, 1 otherwise. The backup and restore runbook is tested by
`test-restore-runbook.sh` ([test and tooling reference](/reference/testing#restore-runbook-test)).

### Sessions

The table `sessions` in `bi_app` (migration `0002_sessions.sql`, plan 1.3 package 1,
[ADR 0025](/decisions/0025-sign-in-and-sessions); `0005_session_issuer.sql`, plan 1.4 package 4,
[ADR 0035](/decisions/0035-identity-provider-settings); `0006_view_as.sql`, plan 1.4 package 8,
[ADR 0036](/decisions/0036-view-as)), owned by `bi_app`, one row per signed-in browser, created by the callback of a
sign-in ([Sign-in](#sign-in)).

| Column | Type | Meaning |
|---|---|---|
| `id_hash` | `bytea`, primary key, 32 bytes | SHA-256 of the cookie's value (the value itself is never stored) |
| `user_sub` | `text`, not empty | The user's `sub` from realm `cubebi`: the identity (indexed) |
| `idp_sid` | `text`, may be null | Keycloak's session id (`sid`), for diagnosis and same-browser replacement deletion. Required and non-blank for every new callback session; null remains only for legacy rows, which can still refresh and be deleted by current `id_hash` |
| `username`, `display_name`, `email` | `text` | Shown only, never used for a decision |
| `claims` | `jsonb` | Groups, roles and country from the latest ID token; groups and country after the claim rules of task 1.4.1 (see "Cube endpoints forwarded by the proxy") |
| `csrf_token` | `text` | The session's CSRF token: 43 base64url characters (32 random bytes) |
| `refresh_enc` | `bytea` | The refresh token, sealed: version byte 1, a 96-bit nonce, AES-256-GCM ciphertext and tag; `id_hash` is the associated data |
| `auth_time` | `timestamptz` | When the password was given (from the ID token, whole seconds) |
| `created_at`, `last_seen_at` | `timestamptz` | Creation; the last request (written at most once a minute) |
| `validated_at` | `timestamptz` | The last successful check with Keycloak |
| `next_check_at` | `timestamptz` | No check is started before this (a claim moves it 10 seconds ahead) |
| `expires_at` | `timestamptz` | `least(created_at, auth_time) + 10 hours` (indexed) |
| `issuer` | `text`, not null, no default | The configured issuer the session was made under (`CUBEBI_OIDC_ISSUER` or its default). Migration 0005 deleted every session that existed (a frozen migration cannot know an install's issuer), so everyone signed in once more; it cannot be rolled back by redeploying an earlier commit, whose platform cannot write the table |
| `view_as` | `jsonb`, may be null, no default, `CHECK` a JSON object | The session's view-as context (`{ role, groups, country }`, [View as](#view-as)), null for none. Set and cleared only by the view-as routes, each in one transaction with its audit record; cleared by a session check whose real role is no longer admin; read only through the platform's validator, and applied only while the real role is admin. Migration 0006 added it to the rows that existed, as null |

| Item | Value |
|---|---|
| States (`load`, in SQL with `now()`) | **fresh**: `validated_at` at most 60 seconds old, served; **due**: 60 to 70 seconds, served and a check claimed; **overdue**: older, never served before a check succeeds; **none**: no row, `expires_at` passed, or `last_seen_at` not later than 30 minutes ago |
| Statements (`platform/src/sessionStore.ts`, `SESSION_SQL`; since task 1.4.6 also the view-as start, stop and held read, and the deletes and the purge return each deleted row's person and whether it held a context) | create (returning `expires_at` and the cookie's `Max-Age`, whole seconds from `now()`), load, touch (at most once a minute), claim a check (one `UPDATE … WHERE next_check_at <= now() AND validated_at <= now() - interval '60 seconds' … RETURNING refresh_enc`: one winner, no lock held while Keycloak is asked), record a check (the new sealed refresh token, the claims and the names), delete one, delete a plain sign-out's current/same-sid pre-cut-off rows while returning sealed
tokens, delete a user's while returning sealed tokens, purge expired or idle, read/upsert the latest sign-out cut-off, and the user's lock (`pg_advisory_xact_lock(<"sess">, hashtext(sub))`, held by the transactions that create a session, sign out this browser or sign out everywhere). Each is one statement; every comparison with the time is made with `now()` |
| The issuer in the statements | Every statement that reads or changes rows for use takes the configured issuer as its last parameter: `load`, `touch`, `claimCheck`, `recordCheck`, `deleteForPlainSignOut` and `deleteByUser`, so a session made under one issuer is never loaded, checked or handed back for revocation under another, and a refresh token is only ever sent to the provider it came from. `create` writes it. `deleteOne` (one row by its exact `id_hash`) and the purge take none. **One database belongs to one issuer**: `sub` is unique per issuer only, and `audit_log` and `signed_out_everywhere` carry no issuer, so changing an install's issuer is a new install as far as people's identities go |
| Housekeeping | The platform purges expired or 30-minute-idle rows when it starts and then every 10 minutes; a failure is logged as `session purge failed: <code>` (the error's code, never its message) |
| Sealing (`platform/src/seal.ts`) | HKDF-SHA256 from `CUBEBI_SESSION_KEY`, one `info` label per use (`cubebi seal v1: refresh token`, `… sign-in cookie`, `… signed-out marker`); AES-256-GCM, a random 96-bit nonce per value, version byte 1, associated data (the row's `id_hash`, or a cookie's name). A wrong key, purpose or associated data, a changed byte, another version or a cut value does not open |
| Cookie (`platform/src/cookies.ts`) | `<prefix>_session` (`cubebi_session` by default, `CUBEBI_COOKIE_PREFIX`) `=<43 base64url characters>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=<seconds to expires_at>`, no `Domain`. Parsed by hand: two `cubebi_session` cookies, or a value of any other shape, mean no session (so a second one with another path, or one marked `Partitioned`, set by another local user's listener on `127.0.0.1`, locks the owner out until the browser's cookies for `127.0.0.1` are deleted, which also signs out of Keycloak and every other app on that address, or until the planted cookie expires; task 6.1.5's `__Host-` prefix closes the other-path route only: [ADR 0025](/decisions/0025-sign-in-and-sessions#consequences), point 3 of the shared-loopback risk) |
| CSRF (`platform/src/csrf.ts`) | Every method but `GET`, `HEAD`, `OPTIONS` needs `X-CSRF-Token` equal to the session's token (constant time), `Origin` equal to `CUBEBI_PUBLIC_URL`, and `Sec-Fetch-Site`, when sent, `same-origin`; otherwise `403 {"error":"Request refused"}`. Mounted on `POST /api/auth/logout` (package 2); package 4 mounts it everywhere |
| Backups and restores | The backup block dumps `bi_app` with `--exclude-table-data=public.sessions` (the table, never a row); the restore block empties `sessions` after the dump is restored and before the stack starts, and the put-back block in its transaction ([runbook](/runbooks/backup-restore)) |
| `verify.sh` | The table's owner and exact columns; its only text or JSON columns are the nine above (with `issuer` and `view_as`), no row holds a JWT-shaped value in them (a view-as name of that shape is refused by the platform, so a hit there is a row changed by hand or a fault), and every `refresh_enc` starts with version byte 1 (only names and a count are read out). It also fails if any row is more than 15 minutes past absolute expiry or 45 minutes idle (the 30-minute limit plus the 10-minute purge interval and a five-minute margin); startup purge keeps a just-deployed stack from failing |

### Sign-out cut-offs

The table `signed_out_everywhere` (migration `0003_sign_out_everywhere.sql`), owned by `bi_app`, has `user_sub text` as
its primary key and `at timestamptz NOT NULL`. Every sign-out upserts `at = now()` under the same per-user advisory lock
as the callback, plain sign-out included (accepted by the owner on 2026-12-10, G2 pass 3 S1; the name is the plan's and
was kept). So the cut-off is per user: after a plain sign-out in one browser, the sessions of the person's other browsers
stay valid, but a sign-in there whose `auth_time` is not later than the cut-off (a Keycloak session from before it) is
answered with one `prompt=login` retry, and the person types the password again. Plain sign-out deletes its current row and same-non-null-`sid` replacements at or before the cut-off;
other browsers' different `sid` rows survive. New callbacks require a non-empty, non-blank `sid`, so no new null-sid
replacement can bypass the predicate; a legacy null-sid row is still deleted by its current `id_hash`. Sign-out everywhere
deletes all of the user's sessions in that transaction. The callback reads the cut-off and inserts the new
session under that lock; it strictly requires the ID token's whole-second `auth_time` to be later, with no clock tolerance,
using the later of this cut-off and the browser's signed-out marker. A refusal gets one `prompt=login` retry, then
`#/sign-in?error=failed`. `verify.sh` checks the table's owner and exact columns.

### Audit log

The table `audit_log` (migration `0004_audit_log.sql`, plan 1.7 package 1, task 1.7.1,
[ADR 0032](/decisions/0032-audit-log)), owned by `bi_app`: CubeBI's own audit trail of what happens in CubeBI (governed
queries are audited by DataMesh, O15). One row per event with a known person. Kept forever (owner decision D-1.7-a) and
append-only.

| Column | Type | Meaning |
|---|---|---|
| `id` | `bigint`, identity (always), primary key | Order of writing |
| `at` | `timestamptz`, default `now()` (indexed) | When (the transaction's time) |
| `actor_sub` | `text` | The person's subject, as the session stores it (indexed with `at`) |
| `actor_name` | `text` | The username at the time, cut to 255 characters (empty when the token had none); never a display name or an e-mail claim (an identity provider whose usernames are e-mail addresses stores those as usernames) |
| `action` | `text`, `CHECK` | One of the actions below (the check of `0008_folders.sql`: 0006, 0007 and 0008 each replaced the one before, to add their actions) |
| `outcome` | `text`, `CHECK` `ok`, `refused`, `failed` | Fixed per action |
| `object_type` | `text`, `CHECK` `chart`, `report`, `folder`, `dashboard`, `dashboard_item`, `dashboard_preset`, `route`, or null | Fixed per action |
| `object_id` | `text`, or null | A numeric id; for a refusal the name of the permission table entry (`POST /api/reports`, `cube sql`), never the raw path |
| `detail` | `jsonb`, default `{}` | Only the keys of the action, each a fixed code or a number; for `view-as.start`, the context's names of the fixed form (task 1.4.6, the one detail taken from a request body) |

| Action | Outcome, object | `detail` | Written |
|---|---|---|---|
| `sign-in` | ok, none | none | In the session store's sign-in transaction (`createExclusive`): a sign-in that cannot be recorded fails, as when the store fails |
| `sign-in-failed` | failed, none | `reason`: `no_sid`, `no_refresh_token`, `auth_time` (after the one retry) or `store` | After the answer, only on those four failures after the code was redeemed, with the redeemed subject. The earlier failures (no state, no cookie, two cookies, an unreadable or other state, expired, denied, the redeem's own errors, `no_id_token`) stay in the auth log only: no person is known for them, and anyone can cause them |
| `sign-out`, `sign-out-everywhere` | ok, none | none | After their transactions have committed |
| `session-ended` | ok, none | `reason`: `invalid_grant`, `sub_changed`, `no_id_token`, `unreadable` | After a session check has deleted the row |
| `report.create`, `report.update` | ok, `report` | none | In the change's transaction |
| `report.delete` | ok, `report` | `cascaded_items`: the tiles the delete removed | In the change's transaction |
| `folder.create`, `folder.update`, `folder.delete` | ok, `folder` | none. A move and a rename are both `folder.update` | In the change's transaction. Filing a report or dashboard is `report.update` or `dashboard.update` |
| `chart.create`, `chart.update`, `chart.delete` | ok, `chart` | as the report's | History: reports were charts until migration `0007_reports.sql`. The records are kept and can be searched; none is written any more |
| `dashboard.create`, `dashboard.update`, `dashboard.publish`, `dashboard.restore` | ok, `dashboard` | none | In the change's transaction |
| `dashboard.delete` | ok, `dashboard` | `cascaded_items` | In the change's transaction |
| `dashboard.item.add`, `dashboard.item.update`, `dashboard.item.remove` | ok, `dashboard_item` | `dashboard_id` | In the change's transaction |
| `dashboard.preset.save`, `dashboard.preset.delete` | ok, `dashboard_preset` | `dashboard_id` | Only shared presets, in the change's transaction |
| `dashboard.order` | ok, `dashboard` | `dashboard_id` | In the change's transaction |
| `view-as.start` | ok, none | `role` (one of the four), `groups` (0 to 20 names, sorted), `country` (a name or null): the context ([View as](#view-as)) | In the start's transaction: no context without its record |
| `view-as.stop` | ok, none | `reason`: `stopped` (the admin, in the stop's transaction), `role-lost` (a session check whose real role is no longer admin), `signed-out`, `session-ended` (a session check ended the session), `expired` (the purge, with its time) or `replaced` (a sign-in that deleted the row whose cookie came with it, in its transaction, for the deleted row's person) | Each only when the statement reports that it removed a context; all but `stopped` and `replaced` after the fact |
| `refused` | refused, `route` | `role`: the role the request was decided with (the effective role, or a view-as context's) | After a 403 by role has been sent, by the permission gate or the Cube proxy; at most once per session and table entry within 60 seconds of that pair's last record (an in-process map of at most 10,000 pairs, the oldest dropped when full) |

| Item | Value |
|---|---|
| Writer | `platform/src/audit.ts`. `auditRecord()` builds a record and checks every field against the lists above (the subject a non-empty string; the username a string; the object id a positive integer, or a table entry's name; `detail` a plain object with exactly the action's keys); anything else is refused. `writeAudit()` inserts only records `auditRecord()` built, with the caller's client (its transaction). Its one statement is an `INSERT`; nothing in the platform updates or deletes an audit row |
| Blocking | A content change and its record commit together or not at all: a failed audit insert, or one that stores no row without an error (`not_stored`: a rule that does `INSTEAD NOTHING`, a `BEFORE INSERT` row trigger that returns null), rolls the change back, and the route answers `500 {"error":"Internal error"}`; a change that changes nothing (an update or delete of something that does not exist) writes no record, and its answer is unchanged (`404`, or `204` for a delete). A sign-out, a sign-out everywhere, a session ended by a check, a failed sign-in and a refusal are written after the fact: never blocking, and their answers are the same whether or not the record could be written |
| Log line | A failed after-the-fact write is logged as `audit write failed: <code>` (a database error code, `record_refused`, or `not_stored` when the insert stored no row without an error), never the error's message; a failed write inside a transaction carries its code only (`AuditWriteFailed`) |
| Unauthenticated requests | Never write a record (no person is known): a callback that fails before the code is redeemed, a request without a session (401), and an unmatched path (404) write nothing, so `verify.sh` writes no audit record |
| Append-only | The statement-level trigger `audit_log_append_only` runs `public.audit_log_append_only()` `BEFORE UPDATE OR DELETE OR TRUNCATE` and raises `audit_log is append-only`. It does not stop `DROP TABLE`, `DROP SCHEMA … CASCADE` or `ALTER SCHEMA … RENAME` (the restore runbook's moves), and `bi_app`, the table's owner, could disable, drop or replace it: `verify.sh` checks for each on every run ([ADR 0032](/decisions/0032-audit-log)), reading the catalogue with a search path of `pg_catalog` only (`PGOPTIONS`; no line, so all four checks fail, when that path is not in force), so it resolves no function or operator of `public`, where `bi_app` can create them. It sees the catalogue at the moment it runs: a change undone between two runs is not found |
| Writes that bypass it | SQL written straight into `bi_app` (`scripts/seed-demo.sh`, a restore, `psql` by hand) leaves no record. A restore puts the log back to the backup's time ([runbook](/runbooks/backup-restore)) |
| Changes made in Keycloak | Not in `audit_log`: CubeBI does not see role, group or attribute changes made in Keycloak's admin console. Since task 1.7.3 Keycloak's own admin events record them in realm `cubebi` (the operation, the resource path with the ids changed, the time, the administrator's user id, client and IP address, for a group-membership change the user's username and e-mail, D-1.7-k, and for a user disabled or enabled the flag's old and new value, D-1.7-l; not which role or attribute value), a second store outside the rules above: it holds an IP address and, in group-membership events, an e-mail address, the master administrator can clear it or turn it off, and it lives in the `keycloak` database ([ADR 0032](/decisions/0032-audit-log); see [known limitations](/guide/limitations)) |
| Backups | In every backup of `bi_app`, rows included; `scripts/test-restore-runbook.sh` checks that a restore of a backup leaves exactly the dump's rows, by their count and the hash of the rows ordered by `id` (only the count and the hash are printed). So that the dump's rows and those from before differ, it writes made-up rows (`actor_sub` and `actor_name` `apitest-restore-<case>-dump` and `-before`) through `psql` in `<prefix>-db`; it can never remove them, so a stack it ran on keeps those not dropped with a set-aside schema ([Restore runbook test](/reference/testing#restore-runbook-test)) |
| `verify.sh` | Four checks of the catalogue (never of the rows, so they hold on an empty table): `audit_log` is owned by `bi_app` with exactly the columns above (type, `NOT NULL`, default, identity); it carries exactly the three `CHECK` constraints, no other; the trigger `audit_log_append_only` is enabled (`O`), `BEFORE`, per statement, for exactly `UPDATE`, `DELETE` and `TRUNCATE`, with no column list and no `WHEN` condition, and calls `public.audit_log_append_only()`, and it is the table's only trigger and the table has no rule (`pg_rewrite`); that function is `plpgsql`, returns `trigger`, and its source (`pg_proc.prosrc`) has the SHA-256 written in `verify.sh` (`83a10454…5148`). `verify.sh --self-test` fails each on a canned change (a disabled trigger, a missing event, a row-level trigger, a second trigger, a rule, another owner, a missing column, a replaced function body, a `WHEN` condition, an extra `CHECK`, and others) and compares the pinned hash with the migration of its tree. The catalogue is read as six lines, one per key, and no catalogue string is printed as it is: the trigger's function is compared in SQL (its `tgfoid` against `to_regprocedure('public.audit_log_append_only()')`) and printed as a fixed word, and every control character (CR and LF among them) of every value becomes `?`; a readout that is not exactly the six keys, once each, in order, fails all four (G1 pass 2 S1: a function name with a line feed could otherwise add or forge a line). The self-test also fails all four on a stray line after the trigger line, a second `others` line before the real one, and a missing, repeated or out-of-order line |
| Who reads it | Admins, through `GET /api/audit-log` (below) and the page [Audit log](/guide/audit-log). Developers read one thing of it: the `username` of `GET /api/query-log` |

#### The search

`GET /api/audit-log` (task 1.7.2, `platform/src/routes/auditLog.ts`; permission `admin`). It only reads, and writes no
record. Every parameter is optional; the filters given must all hold.

| Parameter | Rule |
|---|---|
| `actor_sub` | The subject, exactly; 1 to 255 characters |
| `actor_name` | A part of the username, whatever its case; 1 to 255 characters, each taken literally (`%`, `_` and `\` too) |
| `action`, `outcome` | One of the values of the tables above |
| `from`, `to` | `YYYY-MM-DDTHH:MM`, with seconds and milliseconds or without (`:SS`, `:SS.fff`), and always a zone: `Z` or an offset such as `+05:30` (the `+` sent as `%2B`). `from` is in the window, `to` is not; `from` must not be after `to` |
| `limit` | A whole number, 100 when left out; under 1 is 1, over 200 is 200 |

The answer is `{ "rows": […], "truncated": … }`, with `Cache-Control: no-store`: the newest rows first (by `at`, then
`id`), each with the nine columns above (`id` as a string), and `truncated` `true` when more rows match than the limit let
through. A value that fails its rule, or a parameter given twice, is `400 {"error":"Bad request"}` before the database is
asked; an unknown parameter is ignored. There is no next page: narrow the window.
The search by name reads the whole table (only `at` and `actor_sub` with `at` are indexed).

## Cube configuration hooks in `cube/cube.js`

| Hook | What it does |
|---|---|
| `contextToGroups` | Returns `securityContext.cubeCloud.groups` when it is a list (else no group), so `group:` access policies can match |
| `contextToApiScopes` | The API scopes of each request, from the token's `cubebi.role` alone (task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role); table below). Stands between the marker comments `api-scopes: begin` and `api-scopes: end`, the only place in `cube/` that names the claim (`tests/cube/api-scopes-hook.test.mjs` fails on `cubebi` anywhere else in `cube/cube.js` or under `cube/model/`). Never throws, returns a new list on every call, and never takes a scope from the default list Cube hands it |
| `queryRewrite` | Runs after the access policies (task 1.4.2, G1 fix round; D-1.4-b, [ADR 0030](/decisions/0030-access-policies)). Refuses a query that holds a member expression whose source is a member the query masks (a `PatchMeasure` over it, which cubesql sends for `AVG`, `MIN` or `MAX` of a measure, or a template naming it as `${view.member}`), a query that names no member of a view (`SELECT COUNT(*) FROM sales`), and a query whose join condition (`subqueryJoins[].on`, cubesql's join of a view to a grouped subquery) names a member the query does not also name outside the condition (G1 pass 2, D-1.4-e: Cube collects no member from a join condition, so a masked one would not be masked there). Every other query comes back unchanged, so an ordinary query keeps its masked nulls. Fail closed: a query whose members it cannot read (a join without a condition, or one that is not a member expression, among them) is refused too. The refusal names no member or value; its four texts are in [ADR 0030](/decisions/0030-access-policies) |
| `logger` | Builds one query-log record per request and posts it to the platform service in batches (details below). Also writes warnings and errors to the container log, without `securityContext` or `token` |
| *(no `checkAuth`)* | Deliberately absent: a custom one replaces Cube's JWT verification ([ADR 0004](/decisions/0004-server-side-cube-proxy)) |

### Cube's API scopes per role

Task 1.4.5 ([ADR 0034](/decisions/0034-api-scopes-per-role); owner decisions D-1.4-k and D-1.4-l). Cube asks
`contextToApiScopes` for the scopes of every request on every scope check, with no cache; a route whose scope the
request lacks answers `403 {"error":"API scope is missing: <scope>"}` (the body may also carry a request id in
development mode or for a playground token, neither of which CubeBI uses). The token refusals stay Cube's own:
`403 {"error":"Authorization header isn't set"}` without a token, `403 {"error":"Invalid token"}` for one that is not a
JWT, is signed with another secret or has expired.

| `cubebi.role` in the token | Scopes | Routes that opens in Cube |
|---|---|---|
| `viewer`, `explorer` | `meta`, `data` | `load`, `meta` (both forms), `cubesql` for plain statements only, `cubesql/params`, `dry-run`, `graphql-to-json`, `pre-aggregations/can-use` |
| `developer`, `admin` | `meta`, `data`, `sql` | also `sql`, `convert-query`, `sql-filters`, and the `cubesql` statements Cube pushes down |
| anything else: no `cubebi` claim, a claim that is not an object, a role that is not exactly one of the four strings | none | every scoped route refused |

`graphql` and `jobs` are given to no role (the platform forwards no route of theirs). The cancel route
(`DELETE running-query/:id`) asserts no scope. Scopes cannot separate routes that share one: a plain `cubesql`
statement, `cubesql/params` and `dry-run` share `data` with `load`, and `meta?extended`, `graphql-to-json` and
`pre-aggregations/can-use` share `meta` with plain `meta`; for those the line between roles stays the platform's gate
(above). The route and scope table came from Cube 1.8.35. The route registrations and API scope checks matched on 1.8.36.
These are internal details. Recheck them on every upgrade under item 11 of [What must never change](/guide/security#what-must-never-change).

### Access policies of the views

Defined in `cube/model/views/sales.yml` and `orders_overview.yml` (task 1.4.2, [ADR 0030](/decisions/0030-access-policies)),
with one hook beside them: `queryRewrite` in `cube/cube.js` (above) refuses what the policies alone let through. They
read the token's `cubeCloud.groups` (through `contextToGroups` and, in each policy's `conditions`, directly) and
`cubeCloud.userAttributes.country`:

| Identity (from the token) | Rows of `sales` and `orders_overview` | `sales.cost`, `gross_profit`, `gross_margin` |
|---|---|---|
| a country, not in `finance` | `country` equals the person's | masked (null) |
| a country and `finance` | `country` equals the person's | true values |
| `all-countries`, not in `finance` | every row | masked |
| `all-countries` and `finance` | every row | true values |
| no country (or no usable claims: no `cubeCloud`, a groups claim that is not a list or none) and not `all-countries` | none (a row filter that holds for no row; an empty answer, not an error) | masked |

Filtering on a masked measure gives no rows; ordering by it, ascending or descending, gives the same rows in the same
order with the measure null; a query of the masked measures alone gives one null row per row of the pre-aggregation in
the person's own scope (up to the limit), or an error. Through cubesql, `AVG`, `MIN` or `MAX` of a masked measure
(sent to Cube as a patched measure, which Cube 1.8.35 would render unmasked) and a statement that names no member
(`SUM(1)`, `COUNT(1)` or `COUNT(*)` on `sales`, which Cube would run with no row filter) are refused by `queryRewrite`;
on `orders_overview` the same statements read its measure `count` and give the person's own count, and `SELECT 1 FROM`
a view is answered by cubesql alone with constant rows, reading no data;
`COUNT(DISTINCT …)` and `SUM(…) FILTER (…)` of a measure are refused by cubesql itself. A join of `sales` to a
grouped subquery with `cost` in the condition gives a refusal, never rows, to a person without `finance`: cubesql
1.8.35 refuses it itself or keeps `cost` out of the join and reads it through an expression, which `queryRewrite`
refuses as masked. `queryRewrite` also refuses, for everyone, a join condition that names a member the query names
nowhere else (among its members and filters, which hold the row filter of the person's policy: Cube adds it before the
hook runs). cubesql 1.8.35 sends such a condition for a join to a grouped subquery whose key is named only in `ON`, so
these statements are refused today: a join keyed on `channel` (`SELECT MEASURE(s.revenue) AS r FROM sales s JOIN
(SELECT channel, MEASURE(count) AS n FROM orders_overview GROUP BY 1) t ON s.channel = t.channel`, inner or left), for
everyone; and the same join keyed on `country`, for a person in `all-countries` (with or without `finance`), whose
policy has no row filter naming `country`. A person limited to a country, or with no country, is answered that join on
`country` within their own scope (their country's revenue, or a null row). Naming the key in the query's own `SELECT`
(with `GROUP BY`) lets the join pass for everyone: `SELECT s.country, MEASURE(s.revenue) AS r FROM sales s JOIN (SELECT
country, MEASURE(count) AS n FROM orders_overview GROUP BY 1) t ON s.country = t.country GROUP BY 1` is answered with
the person's own revenue per country (no rows without a country). A query naming a cube instead
of a view is refused (the cubes are `public: false`). `verify.sh` checks all of it (the refusals for the identities
with a country and without `finance`, and for the one without a country, each by its refusal text: any other error
fails; and the joins), that `finance` still gets the true `MIN`, `MAX` and `AVG`, that a join on `country` answers
the person's own revenue, that the running `queryRewrite` in `<prefix>-cube` refuses a join condition naming a member
the query names nowhere else, and that every view `meta` lists gives no rows to a token with no group and no country (rule 6 of the
plan). The authorisation test matrix ([API tests](/reference/testing#api-tests), kind g) pins the join refusals and answers above per
identity, through cubesql.

### Query-log events

Migration 0029 rewrites the history table under an exclusive lock. Allow downtime and disk space for a second copy and
indexes, stop older writers and take a protected backup first. Eight hash partitions preserve unique IDs. The migration
irreversibly removes old query bodies and replaces existing SQL and errors with redaction markers. Older dumps still
contain the original data. The receiver rebuilds new summaries from at most 16 member names per list (measures,
dimensions and segments), counts of filters and time dimensions, or a query count for arrays. It stores no raw SQL,
error text, date ranges or predicate values. The bounds below describe transport to the receiver and container logging.
Protect container logs separately.

The history, performance and admin usage endpoints enforce the configured cutoff immediately. The platform also
deletes up to 5,000 expired rows at startup and every ten minutes, repeating full batches after one second.
Changing retention cannot recover deleted history. Audit records and AI calls have separate lifecycles.

The hook keeps the generated SQL from `Load Request SQL` and writes a record when a request reaches a final event:
`Load Request Success`, or one of the error events `UserError`, `User Error`, `Cube SQL Error`,
`Orchestrator error`, `Internal Server Error` and `Forbidden` (event names as emitted by Cube 1.8.35; they are not
a documented contract, and `scripts/verify.sh` checks that failing REST and SQL requests, which it sends to Cube from
inside `<prefix>-platform`, are recorded once each, with `user_sub` `cubebi-verify`; it reads the rows through `psql`). Records are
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
| `sql` | for a SQL request over REST (`cubesql`; Cube passes `{"sql": "<statement>"}`), a prefix of the statement. It can hold literal values the caller wrote into the SQL |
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
example an invalid timestamp), it
inserts the records one by one and skips each refused one. The rest of the batch is stored either way. It then
answers 204, also when every record was skipped, and writes one line `Query log records skipped` with the counts and
the codes (the SQLSTATE codes, and `unbuildable` for a record whose values could not be built) to the
`cubebi-platform` log, never a record's content. A record that is a number or a boolean is stored as a row of
defaults; one that is a string or an array is refused by Postgres (its `at` becomes the text of a method, SQLSTATE
22007) and skipped. The batch is answered 500, and so dropped by the hook, when the database fails for another
reason (for example no connection); it is answered 413 and dropped if its body is over 1 MB, which the hook's bounds
prevent.

## Moved to the test and tooling reference

- <span id="slots"></span>[Slots](/reference/testing#slots)
- <span id="script-environment-variables"></span>[Script environment variables](/reference/testing#script-environment-variables)
- <span id="guard-script-options"></span>[Guard script options](/reference/testing#guard-script-options)
- <span id="the-quick-copy"></span>[The quick copy](/reference/testing#the-quick-copy)
- <span id="api-tests"></span>[API tests](/reference/testing#api-tests)
- <span id="restore-runbook-test"></span>[Restore runbook test](/reference/testing#restore-runbook-test)
- <span id="the-second-provider-proof-test-realm-sh-idp"></span>[The second-provider proof (`test-realm.sh --idp`)](/reference/testing#the-second-provider-proof-test-realm-sh-idp)
- <span id="proxy-tests-test-proxy-sh"></span>[Proxy tests (`test-proxy.sh`)](/reference/testing#proxy-tests-test-proxy-sh)
- <span id="interface-checks-test-ui-sh"></span>[Interface checks (`test-ui.sh`)](/reference/testing#interface-checks-test-ui-sh)

<span id="kimi-launcher-run-kimi-sh"></span>
The builder launcher described in [ADR 0026](/decisions/0026-kimi-second-builder) was retired on 2026-12-23.
