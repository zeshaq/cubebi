# Bill of materials

Exact versions of everything the stack is built from, as of **2026-12-02**. Update this page in the same pull
request as any version change.

## Container images

Pinned by digest in `docker-compose.yml` and `web/Dockerfile`.

| Used for | Image and tag | Digest |
|---|---|---|
| `cubebi-db` | `postgres:16-alpine` (PostgreSQL 16.16) | `sha256:f2f98726820d0342055351c6e9d36e705f5bfffb3dd53ff556325114b08afb6d` |
| `cubebi-cube`, `cubebi-cube-refresh` | `cubejs/cube:v1.8.35` (bundles Node 24.22) | `sha256:00e19f87245dc1936f4bccbeac4827f82fb0b55904536370f21ebc7bbccabb4f` |
| `cubebi-cubestore` | `cubejs/cubestore:v1.8.35` | `sha256:d8ace7adce38e70180f057dafca510f112be7df5328a517de45ab9aedb3b10b9` |
| `cubebi-web` (build and runtime base) | `node:22-alpine` (Node 22.23.5) | `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a` |
| `cubebi-apitest` (the API tests, `scripts/test-api.sh`) | `node:22-alpine` (Node 22.23.5), the same image | `sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a` |

`cubebi-web:local` is built from `web/` on the host; it is not pulled from a registry. The API tests' image is
pinned in `scripts/test-api.sh` (`NODE_IMAGE`); it is the web app's base image, so upgrading Node changes
`web/Dockerfile` and `scripts/test-api.sh` together.

### Upgrading an image

1. Pull the new tag and read its digest:

   ```sh
   docker pull <image>:<tag>
   docker image inspect <image>:<tag> --format '{{json .RepoDigests}}'
   ```

2. Change tag and digest together in `docker-compose.yml` (and `web/Dockerfile` and `scripts/test-api.sh` for
   Node).
3. `docker compose up -d --build`, then `./scripts/verify.sh` and `./scripts/rehearse-rebuild.sh`.
4. Update the table above and add a build-log entry.

Upgrading **Cube** needs extra care: the project relies on Core behaviour that is not a documented contract (see
[ADR 0001](/decisions/0001-cube-core-as-engine)). Re-check the items in section 2 of the
[research overview](/cloud-vs-core/). Upgrading **Postgres** across a major version changes the sample-data
fingerprint and needs a dump and restore of `bi_app`.

## Web app dependencies

Locked in `web/package-lock.json`; installed with `npm ci`.

| Package | Version | Role |
|---|---|---|
| express | 5.3.0 | HTTP server |
| pg | 8.23.1 | Postgres client |
| jsonwebtoken | 9.0.3 | Signs Cube tokens |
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
| `actions/setup-node` | v4.4.0, Node 22 | Pinned by commit `49933ea5288caeca8642d1e84afbd3f7d6820020` (tag `v4` on 2026-12-03) |
| `cloudflare/wrangler-action` | v3.15.0 | Pinned by commit `9acf94ace14e7dc412b076f2c5c20b8ce93c79cd` (tag `v3` on 2026-12-03) |
| Runner | `ubuntu-latest` | Docker and Compose come with the runner image; `ci.yml` prints their versions, which may differ from the host's |
| Node for the API tests in CI | `node:22-alpine` by digest | The same pinned image as on the host (`scripts/test-api.sh`); no `setup-node` step |

The three actions run in the docs workflow, which holds the Cloudflare token, so they are pinned by full commit
SHA with the release in a trailing comment. To upgrade one, change the SHA and the comment together. The CI
workflow (`ci.yml`) uses only `actions/checkout`, at the same pin, and has no repository secrets.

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
