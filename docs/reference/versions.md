# Bill of materials

Exact versions of everything the stack is built from, as of **2026-12-02**. Update this page in the same pull
request as any version change.

## Container images

Pinned by digest in `docker-compose.yml`, `cube/Dockerfile`, `platform/Dockerfile`, `proxy/Dockerfile`,
`keycloak/Dockerfile`, `db/setup/Dockerfile` and `kimi/Dockerfile`.

| Used for | Image and tag | Digest |
|---|---|---|
| `cubebi-db` | `postgres:16-alpine` (PostgreSQL 16.16) | `sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` |
| `cubebi-cube`, `cubebi-cube-refresh` (base of `cubebi-cube:local`, in `cube/Dockerfile`) | `cubejs/cube:v1.8.35` (bundles Node 24.22) | `sha256:00e19f87245dc1936f4bccbeac4827f82fb0b55904536370f21ebc7bbccabb4f` |
| `cubebi-cubestore` | `cubejs/cubestore:v1.8.35` | `sha256:d8ace7adce38e70180f057dafca510f112be7df5328a517de45ab9aedb3b10b9` |
| `cubebi-platform` (build and runtime base) | `node:22-alpine` (Node 22.23.5) | `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a` |
| `cubebi-proxy` (runtime base, task 1.1.5) | `caddy:2.11.9-alpine` (Caddy 2.11.9) | `sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0` |
| `cubebi-proxy` (first stage: builds the client from `web/`) | `node:22-alpine` (Node 22.23.5), the platform's image | `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a` |
| `cubebi-apitest` (the API tests, `scripts/test-api.sh`) | `node:22-alpine` (Node 22.23.5), the same image | `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a` |
| `cubebi-uitest:local` (the browser of the interface checks, `tests/ui/Dockerfile`; `scripts/test-ui.sh`, ADR 0037) | `node:22-alpine` (Node 22.23.5), the same image, with Alpine's packages `chromium` and `font-dejavu` | `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a` |
| `cubebi-migrate` (the migrations of `bi_app`) | `cubebi-platform:local`, the platform image | built on the host, as above |
| `cubebi-keycloak` and `cubebi-realm` (base of `cubebi-keycloak:local` and `cubebi-realm:local`, in `keycloak/Dockerfile`) | `quay.io/keycloak/keycloak:26.8.2` (Keycloak 26.8.2 on OpenJDK 21.0.13; the tag's rebuild `26.8.2-3`, image created 2026-11-19, source revision `26018f2a4c61`) | `sha256:7e66a96e4739239070aeaf72e4c5decf0f7f682cfc725b9f7ea2b336eaba38b3` |
| `cubebi-db-setup` (base of `cubebi-db-setup:local`, in `db/setup/Dockerfile`) | `postgres:16-alpine`, the image of `cubebi-db` | as `cubebi-db` |
| `cubebi-kctest-…` (`scripts/test-keycloak.sh`) | `postgres:16-alpine` as `cubebi-db` (read from `docker-compose.yml`), and the three images above built as `cubebi-kctest-…:local` | as above |
| `cubebi-kimi:local` (Kimi's container, `kimi/Dockerfile`; `scripts/run-kimi.sh`, ADR 0026), and `cubebi-kimitest-image:local` (its self-test) | `node:22.23.5-bookworm-slim` (Node 22.23.5, the platform's Node, on Debian bookworm with glibc 2.36; the Kimi binary needs glibc 2.28 or later), plus Debian's `git`, `ca-certificates` and `python3` (3.11) | `sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb` |
| `cubebi-migtest-…` (`scripts/test-migrations.sh`) | `postgres:16-alpine` as `cubebi-db` (read from `docker-compose.yml`), and the platform image built as `cubebi-migtest-platform:local` | as above |

`cubebi-platform:local` and `cubebi-proxy:local` are built on the host from `platform/Dockerfile` and
`proxy/Dockerfile`, with the repository root as their build context (filtered by the root `.dockerignore`, an
allow-list that admits only `platform/`, `web/` and `proxy/`); they are not pulled from a registry.
`cubebi-keycloak:local` and `cubebi-realm:local` are built on the host from `keycloak/Dockerfile` (targets `server` and
`realm`), with `keycloak/` as the build context (filtered by `keycloak/.dockerignore`, an allow-list that admits only
`realm/`), and `cubebi-db-setup:local` from `db/setup/Dockerfile` with `db/setup/` as its context (allow-list: only
`setup.sh`) ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). The Keycloak tag `26.8.2` has been rebuilt
several times on quay.io (`26.8.2-0` to `26.8.2-3` on 2026-12-04); the digest above is the index of the multi-platform
image, the same as `26.8.2-3`. A rebuild of the tag changes its digest, never this pin.
`cubebi-cube:local` is built on the host from `cube/Dockerfile`, with `cube/` as its build context (filtered by
`cube/.dockerignore`, an allow-list that admits only `cube.js` and `model/`): the pinned Cube image, unmodified, with
the configuration and the model copied into `/cube/conf` ([ADR 0024](/decisions/0024-cube-configuration-in-an-image)). The Caddy digest
is that of the multi-platform image `caddy:2-alpine` as pulled on 2026-12-03 (Caddy 2.11.9). The API tests' image is
pinned in `scripts/test-api.sh` (`NODE_IMAGE`); it is the platform service's base image, so upgrading Node changes
`platform/Dockerfile`, `proxy/Dockerfile`, `scripts/test-api.sh`, `tests/ui/Dockerfile` (`test-ui.sh` refuses one that
names another image than `scripts/test-api.sh`), the docs-build command in `CLAUDE.md` ("Build docs
locally the way CI does", which names the image by digest) and the `node-version` of the static-checks job in
`.github/workflows/ci.yml` together. Chromium in `cubebi-uitest:local` is not pinned: Alpine serves the current one of its
branch (158.0.8127.107 on 2026-12-20), each run of `test-ui.sh` prints it, and no check may depend on it. The build
after `./scripts/test-ui.sh --clean` takes a newer one.

### Upgrading an image

1. Pull the new tag and read its digest:

   ```sh
   docker pull <image>:<tag>
   docker image inspect <image>:<tag> --format '{{json .RepoDigests}}'
   ```

2. Change tag and digest together in `docker-compose.yml` (for Cube, in `cube/Dockerfile`, and Cube Store, which
   stays on the same version, in `docker-compose.yml`; for Node, in `platform/Dockerfile`, `proxy/Dockerfile`,
   `scripts/test-api.sh`, `tests/ui/Dockerfile`, the docs-build command in `CLAUDE.md` and the `node-version` in `.github/workflows/ci.yml`,
   and the same Node version's `bookworm-slim` image in `kimi/Dockerfile` (a security-tier change);
   for Caddy, in `proxy/Dockerfile`; for
   Keycloak, the three `FROM` lines of `keycloak/Dockerfile`; for Postgres, also `db/setup/Dockerfile`).
3. `docker compose up -d --build`, then `./scripts/verify.sh` and `./scripts/rehearse-rebuild.sh`.
4. Update the table above and add a build-log entry.

Upgrading **Cube** needs extra care: the project relies on Core behaviour that is not a documented contract (see
[ADR 0001](/decisions/0001-cube-core-as-engine)). Re-check the items in section 2 of the
[research overview](/cloud-vs-core/). Upgrading **Postgres** across a major version changes the sample-data
fingerprint and needs a dump and restore of `bi_app` and `keycloak`. Upgrading **Keycloak** migrates its database
on the first start; a `keycloak` dump taken after that is refused by the restore of an older Keycloak
([Backup and restore](/runbooks/backup-restore)), so take the backup before the upgrade. At every Keycloak upgrade,
check again the name under which the new release keeps the admin events expiration (task 1.7.3,
[ADR 0032](/decisions/0032-audit-log)): in 26.8.2 it is the realm attribute `adminEventsExpiration`, which the admin
console writes (realm settings, "Events", "Admin events settings", "Expiration") and the scheduled clean-up
(`ClearExpiredAdminEvents`, through `JpaEventStoreProvider`) reads. `verify.sh` and the realm script `0006_admin_events.sh`
fail on that attribute and on any attribute or top-level realm field whose name holds both "admin" and "expir"; a
release that keeps the expiration under another name would pass them unnoticed. Read the new release's admin console
source (`EventsTab.tsx`) or set an expiration on a copy and read where it lands, and change both if it moved.

## Kimi Code (the second builder)

The `kimi` CLI that `scripts/run-kimi.sh` runs inside `cubebi-kimi-run` ([ADR 0026](/decisions/0026-kimi-second-builder)).
It is not in the image: the launcher mounts the binary (`KIMI_BIN`, default `~/.kimi-code/bin/kimi`) read-only and
refuses a run when its SHA-256 or the version `kimi --version` prints is not the one pinned in `kimi/kimi-version.txt`
at `HEAD`. This row mirrors that file; `./scripts/run-kimi.sh --self-test` fails when the two differ.

| Item | Version | SHA-256 of the binary |
|---|---|---|
| Kimi Code CLI (model `kimi-code/k3.1-pro`, Kimi K3.1 Pro) | 2.9.1 | `238682d3febac908feba6777c2fc393fdbba7d7df173c532d2acc8e4d6d87aee` |

To pin a new version: install it, change both lines of `kimi/kimi-version.txt` and this row together, and run
`./scripts/run-kimi.sh --build` and `--smoke` on it before any package is built with it. A change under `kimi/` is a
security-tier package. The image's Node base is upgraded with the platform's (see above), in `kimi/Dockerfile`.

## Platform service dependencies

Locked in `platform/package-lock.json`; installed with `npm ci` (the image installs the runtime dependencies only,
`npm ci --omit=dev`). The first three runtime dependencies and the 90 packages they pull in are the versions the web
server's lock resolved before the move to `platform/` (task 1.1.4); `openid-client` came with sign-in (plan 1.3) and
`undici` with the identity provider as settings (plan 1.4 package 4, D-1.4-u), each pinned with its integrity value in
a unit test (`platform/test/oidc.test.ts`).

| Package | Version | Role |
|---|---|---|
| express | 5.3.0 | HTTP server (runtime) |
| pg | 8.23.1 | Postgres client (runtime) |
| jsonwebtoken | 9.0.3 | Signs Cube tokens (runtime) |
| openid-client | 6.9.1 | The OpenID Connect client of sign-in (runtime), with `oauth4webapi` 3.8.9 and `jose` 6.3.0 ([ADR 0025](/decisions/0025-sign-in-and-sessions)) |
| undici | 8.14.1 | The back channel's transport, only when `CUBEBI_OIDC_CA_FILE` is set: loaded then only, on demand, with Node's own global dispatcher put back, so every other `fetch` of the platform stays on Node's own (runtime; from the Node.js project, no dependencies of its own; integrity `sha512-mZ8eZekRw1Cv94xAigmXNwZJqvLz8VSt4w61TYkf61twqjTMog818vNzOIbnnuUeyWE5VrKQHG3607WVwRHEGQ==`; its line 8 needs Node 22.19 or later, which `platform/package.json`'s `engines` requires (`>=22.19.0`), the image has 22.23.5; [ADR 0035](/decisions/0035-identity-provider-settings)) |
| typescript | 6.0.3 | Compiler and type-check (`npm run build`, `npm run typecheck`), `strict` on. TypeScript 7 is not used yet: `typescript-eslint` 8.74 supports TypeScript below 6.1 |
| vitest | 5.1.2 | Unit tests (`npm test`) |
| eslint | 10.16.0 | Lint (`npm run lint`) |
| @eslint/js | 10.0.1 | ESLint's recommended rules |
| typescript-eslint | 8.74.0 | ESLint for TypeScript, type-checked recommended rules |
| prettier | 3.10.1 | Format check (`npm run format:check`) |
| @types/node | 22.20.7 | Types for Node 22 |
| @types/express | 5.0.6 | Types |
| @types/pg | 8.23.1 | Types |
| @types/jsonwebtoken | 9.0.10 | Types |

## Client dependencies

Locked in `web/package-lock.json`; installed with `npm ci` in the first stage of `proxy/Dockerfile`. The client's
packages are build-time only: the proxy image holds the built files, not these packages.

| Package | Version | Role |
|---|---|---|
| react, react-dom | 19.3.1 | UI |
| vite | 8.4.1 | Client build |
| @vitejs/plugin-react | 6.3.1 | Client build |
| echarts | 6.1.0 | Charts |
| @cubejs-client/core | 1.8.36 | Cube query client |

## Docs site dependencies

Locked in `docs/package-lock.json`.

| Package | Version |
|---|---|
| vitepress | 1.6.4 |
| vue | 3.5.46 |
| vite | 5.4.21 |

## Continuous integration

| Item | Version | Note |
|---|---|---|
| `actions/checkout` | v4.4.0 | Pinned by commit `11d5960a326750d5838078e36cf38b85af677262` (the commit tag `v4` pointed at on 2026-12-03). Used by both workflows |
| `actions/setup-node` | v4.4.0 | Pinned by commit `49933ea5288caeca8642d1e84afbd3f7d6820020` (tag `v4` on 2026-12-03). Used by the docs workflow (Node 22) and by the static-checks job of `ci.yml` (Node 22.23.5, the version of the platform image) |
| `cloudflare/wrangler-action` | v3.15.0 | Pinned by commit `9acf94ace14e7dc412b076f2c5c20b8ce93c79cd` (tag `v3` on 2026-12-03) |
| Runner | `ubuntu-latest` | Docker and Compose come with the runner image; `ci.yml` prints their versions, which may differ from the host's |
| Node for the API tests in CI | `node:22-alpine` by digest | The same pinned image as on the host (`scripts/test-api.sh`); no `setup-node` step |
| Node for the static checks in CI | 22.23.5 through `actions/setup-node` | The platform image's Node version; the job runs `npm ci` and the four static commands in `platform/`, `node --test` over `tests/cube/`, and `node --test` over `tests/web/` with a count of the test files that ran |

The three actions run in the docs workflow, which holds the Cloudflare token, so they are pinned by full commit
SHA with the release in a trailing comment. To upgrade one, change the SHA and the comment together. The CI
workflow (`ci.yml`) uses `actions/checkout` and `actions/setup-node`, at the same pins, and has no repository
secrets.

## Host used for development

| Item | Version |
|---|---|
| OS | Ubuntu 24.04.4 LTS, kernel 7.0.0 |
| Docker Engine | 29.3.1 |
| Docker Compose | 5.1.1 |
| git | 2.43.0 |
| GitHub CLI | 2.96.0 |
| Python (scripts) | 3.12.3 |

## Reference data fingerprint

Seeding with `SEED_ANCHOR_DATE=2026-12-02` on the pinned Postgres image gives:

| Customers | Products | Orders | Order lines | Revenue | MD5 of all orders |
|---|---|---|---|---|---|
| 6,000 | 240 | 71,480 | 179,308 | 29,432,231.17 | `47b02cc75b56ce712340532b3e8ae846` |

`scripts/verify.sh` compares a running stack against this.
