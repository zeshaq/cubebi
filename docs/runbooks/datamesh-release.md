# Prepare a CubeBI release for DataMesh

This is the handoff for a pinned source commit. DataMesh owns the installation files, image names,
registration and lab run. Keep the development Compose stack, sample warehouse, Cube, Cube Store,
local Keycloak and AI services out of the package. The governed measures client is tracked separately
in [5.10.3](/roadmap/phase-5-ops-modeling-lakes#_5-10-cubebi-on-datamesh). A successful build or check
does not establish that governed queries work.

## Identify the inputs before building

Use a reviewed commit from the CubeBI repository. In a checkout of that commit, set `CUBEBI_COMMIT`
to its full 40-character Git ID. Run this with Node 22 from the root, with no installation secrets.

```sh
set -eu
test "$(git rev-parse HEAD)" = "$CUBEBI_COMMIT"
node scripts/datamesh-inventory.mjs "$CUBEBI_COMMIT" > "downloads-$CUBEBI_COMMIT.json"
```

Give the owner the JSON for approval before fetching new dependencies. It lists the PostgreSQL image,
the Node, Caddy and Playwright browser images with their digests, the SHA-256 of each lock file,
and every locked npm tarball with its registry URL and integrity value. This is an upper bound that
includes development dependencies and platform-specific optional packages. A null licence means
the lock file has no licence entry. Review those entries, installation scripts and base-image licences
separately. The index does not estimate transfer sizes or inspect what third-party scripts do at install time.
The inventory command reads Git objects locally and makes no network requests.

## Build the images

DataMesh can follow these steps in its build system after approval. Use a clean directory exported
from the same commit. The commands below build images only. They require Docker BuildKit and
installer-supplied image names with the commit as their tag.

```sh
set -eu
test "$(git rev-parse HEAD)" = "$CUBEBI_COMMIT"
src=$(mktemp -d)
git archive --format=tar --output="$src/source.tar" "$CUBEBI_COMMIT"
mkdir "$src/tree"
tar -xf "$src/source.tar" -C "$src/tree"
cd "$src/tree"
docker build -f platform/Dockerfile -t "${PLATFORM_IMAGE:?}:$CUBEBI_COMMIT" .
docker build -f proxy/Dockerfile -t "${PROXY_IMAGE:?}:$CUBEBI_COMMIT" .
docker build -f renderer/Dockerfile -t "${RENDERER_IMAGE:?}:$CUBEBI_COMMIT" .
```

The platform builds TypeScript with `platform/package-lock.json` and installs runtime dependencies
with `npm ci --omit=dev`. Both client builds use `web/package-lock.json`. The renderer also installs
`renderer/package-lock.json` against its pinned Playwright image. No browser download step is needed.
Record the three resulting image IDs, source ID, target architecture and approved inventory together.

## Register the product

Use `packaging/datamesh/product.json` as the product declaration for package 1.0. It covers interactive BI
with PKCE S256 and the measures service. It requests no AI model, lake schema or unattended identity.
For sign-in 1.1, register `/api/auth/callback` and the return path `/` after sign-out at the public origin.
Request read-only access for the measures the installer permits. Grant no API changes, elevated roles
or writes. Confirm supported interface versions and the registration with the installer before testing.

## Assemble the six components

| Component | Image and command | Requirements |
|---|---|---|
| Database | PostgreSQL digest from the inventory | Persistent storage. Create an empty `bi_app` database owned by an unprivileged login of the same name. Omit development init scripts. |
| Migration | Platform, `node dist/migrate-main.js` | Run once per start after DB readiness, with `APP_DB_URL` only. Require exit 0 before starting the platform and worker. |
| Platform | Platform, `node dist/server.js` | Private port 8080. The proxy resolves it as `platform`. |
| HTTPS front | Proxy, image entry point | Publish only the TLS listener on 8443 via the installer-assigned web port. |
| Worker | Platform, `node dist/worker-main.js` | No published port. Give it only `APP_DB_URL`, a writable 64 MiB temporary directory and the health command `node dist/worker-main.js --health`. |
| Renderer | Renderer, `node server.mjs` | No network, no published port and no secrets. Use the isolation settings below. |

Keep platform, worker and renderer on one host. Run the renderer as 1000:1000 with an init process,
a read-only root, all capabilities dropped, no new privileges, 1536 MiB of memory, two CPUs, at most
512 processes and a private 512 MiB tmpfs at `/tmp`. Use two separate 1 MiB tmpfs volumes, each owned
by 1000:1000 with mode 0700, as in `docker-compose.renderer.yml`.

| Mount | Writer | Read-only peer |
|---|---|---|
| `/run/cubebi-renderer` | Renderer creates `renderer.sock` | Platform |
| `/run/cubebi-tickets` | Platform creates `read.sock` | Renderer |

The current worker has no rendering handler. Keep the ticket directory private to its caller.
A future worker caller needs its own ticket volume and read-only access to the renderer socket.
Unattended governed queries remain disabled.

## Supply settings by name

Keep values in the installation. The installer supplies these settings and maps its own secret names
to the container variables. See the [HTTPS front](/guide/security#https-front) and
[provider configuration](/reference/configuration) for validation rules.

| Recipient | Names and use |
|---|---|
| Proxy and platform | `CUBEBI_PROXY_TLS=1`, `CUBEBI_PUBLIC_URL` (canonical HTTPS DNS origin), `CUBEBI_ALLOWED_HOSTS` (empty or its exact hostname). Agree a supported DNS name before the lab run. |
| Proxy | Read-only certificate chain `/run/tls/cert.pem` and secret private key `/run/tls/key.pem` accessible to UID 65534. |
| Platform | `PORT=8080`, `CUBEBI_RENDERER=1`, `CUBEBI_COOKIE_PREFIX`, `CUBEBI_TIME_ZONES`, `CUBEBI_LINK_HOSTS`. Leave `AI_ENABLED` off. |
| Sign-in | `CUBEBI_OIDC_ISSUER`, `CUBEBI_OIDC_AUTHORIZATION_URL`, `CUBEBI_OIDC_TOKEN_URL`, `CUBEBI_OIDC_JWKS_URL`, `CUBEBI_OIDC_REVOCATION_URL`, `CUBEBI_OIDC_CA_FILE` (read-only PEM), `CUBEBI_OIDC_CLIENT_ID`, `CUBEBI_OIDC_CLIENT_AUTH=client_secret_post`, `CUBEBI_OIDC_SCOPES=openid`. |
| Claims | Set `CUBEBI_OIDC_ROLES_CLAIM` to the same claim as `CUBEBI_OIDC_GROUPS_CLAIM`. Set `CUBEBI_OIDC_ROLE_NAMES` to the four agreed group mappings. Use `CUBEBI_OIDC_COUNTRY_CLAIM=-` when absent. |
| Platform secrets | `CUBEBI_SESSION_KEY`, `CUBEBI_OIDC_CLIENT_SECRET`, `APP_DB_URL` (includes the application database password). |
| Database | `POSTGRES_PASSWORD` for database provisioning only. Supply a separate `APP_DB_PASSWORD` for the application login and its connection URL. |

### Connect governed measures

Supply `CUBEBI_MEASURES_URL`, `CUBEBI_MEASURES_AUDIENCE`, `CUBEBI_MEASURES_SCOPE` and
`CUBEBI_MEASURES_PER_PERSON` from the approved registration. Mount `CUBEBI_MEASURES_CA_FILE`
if the service needs private trust. See [governed measures](/reference/configuration#governed-measures).
Keep local Cube, Keycloak and development query-log credentials out of the package.
Use a single platform process for the per-person queue and cancellation registry. Before scaling out,
coordinate those limits and request routing across processes.

In the lab, check two different users with the same dashboard, a user without measures access,
a session refresh, sign-out, view-as refusal, cancellation and service throttling. Check that the
service sees a separate exchange per request. Retain only sanitized outcomes and timing counts.

## Record the governed load run

For [5.10.6](/roadmap/phase-5-ops-modeling-lakes#_5-10-cubebi-on-datamesh), agree on the test window,
load limits and acceptable latency and error rates with DataMesh before starting. Use the approved
lab and distinct test accounts with different access. Start with one dashboard view per account.
Check each result and visible member list against the expected policy. Stop on any unexpected access.

Repeat the same dashboard concurrently across accounts for the agreed duration. Include overlapping
sessions for one person and cancellation during a queued load. Confirm that metadata and tiles share
the configured per-person limit, cancelled requests stop, and other users can still complete queries.
Check the service counts for token exchanges and retry attempts. Check each account's results again
after the run. The development replay in `scripts/dashboard-load.mjs` uses local demo users and cannot
establish governed capacity.

Record the commit, platform process count, configured limit, duration, number of distinct users and
sessions, completed views, latency percentiles, errors, throttles, retries, cancellations and the
pass or fail result against each agreed limit. Include the isolation verdict. Keep identities, queries,
tokens, returned rows and deployment details private. A missing run leaves 5.10.6 open.

## Run the read-only check

From `/app` inside the running platform container, with its existing process environment, run:

```sh
node dist/release-check.js
```

Record the exit status and the fixed PASS or FAIL lines. Exit 0 means all checks passed. A configuration
failure stops the check before it opens any connections. The command checks governed configuration, external sign-in settings,
AI state, platform health, Host rejection, anonymous access refusals, the renderer sockets, migration
names and checksums, database ownership, grant references and the audit trigger. It uses unauthenticated
loopback GET requests and one read-only database snapshot. It never signs in, renders a file or submits
a data query. It does not validate the public certificate or network isolation.

DataMesh verifies the installed package, sign-in and per-person access in its own lab. Record the exact
commit and the check results for [release review and acceptance](/roadmap/phase-5-ops-modeling-lakes#_5-10-cubebi-on-datamesh).
Keep the report free of addresses, credentials, identities and data.
