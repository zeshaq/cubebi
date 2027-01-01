# Releases and upgrades

The [changelog](https://github.com/zeshaq/cubebi/blob/main/CHANGELOG.md) records changes since the last tag and the release notes for each tag. For a release, record the exact commit, migration range, operator actions and verified recovery path. Keep the release notes with the offline bundle.

## Upgrade an existing installation

**For standalone HTTPS with a delivery worker**, follow the [isolated upgrade procedure](/runbooks/version-upgrade#verify-the-isolated-https-profile) before taking a backup or starting any services. Keep the exact overlay list and use the verified archive. Keep the entry and worker stopped until [receipt reconciliation](/runbooks/version-upgrade#reconcile-delivery-receipts) is complete. Starting all services together can resend a message that was delivered after the backup.

The steps below apply to the **base development stack**. If you use extra services, rehearse the exact configuration separately.

1. Record the running commit and image digests. Review changes between that commit and the target in `.env.example`, `platform/migrations`, `keycloak/realm`, Compose and the model. Use the [image upgrade policy](image-upgrades) for pin changes.
2. Run the [upgrade rehearsal](image-upgrades#proving-it-on-a-copy) from the installed revision to the target on an isolated copy. Check permissions, sign-in and existing reports on the copy. A seeded test cannot check the data unique to your installation.
3. Schedule downtime, pause writes and follow [Backup and restore](/runbooks/backup-restore). Keep matching application and Keycloak dumps with the private environment file, model and previous commit. Back up the warehouse separately if it contains data beyond the reproducible sample.
4. Check out the reviewed target commit in a clean deployment checkout. Keep the existing `.env`. Run `./scripts/init-env.sh --add-missing` and review changed settings privately. Follow the [rebuild runbook](/runbooks/rebuild) for changes to service names or ports. Retain the previous images, settings and volumes for rollback.
5. Run `docker compose up -d --build --wait`, then `./scripts/verify.sh`. Inspect migration and realm job exit codes, sign in, check grants and compare a representative dashboard with its pre-upgrade state before resuming writes.

## Recovery

For standalone HTTPS, follow the [staged restart](/runbooks/version-upgrade#stage-the-isolated-restart) with the preserved images on separate clean volumes. Keep dispatch and entry stopped while any delivery is uncertain. The linked database restore procedures can restart services. Use those commands only on the base development stack.

If the base stack’s schemas, storage and realm state are unchanged, restore its previous checkout and configuration, rebuild and verify.
If a new migration ran, the old migration runner may refuse the newer database. Restore the matching pre-upgrade dumps
using the [application restore](/runbooks/backup-restore#restore) and [Keycloak restore](/runbooks/backup-restore#restore-the-keycloak-database) procedures on compatible database versions. Account for lost writes and audit events since the backup. Sessions are cleared. Verify sign-in and authorisation again.

## Build a pinned commit

For a fresh development installation, clone the project, check out the full SHA with `git checkout --detach <sha>`, and verify the output of `git rev-parse HEAD`. Follow the prerequisites and first-run steps in [Getting started](getting-started). On a fresh checkout run `./scripts/init-env.sh` and review local settings. Run `docker compose build` to build the application images, then start the stack with `docker compose up -d --wait`. Run the demo seeding steps only on a new demo installation.

### What is pinned, and what is downloaded

| Input | Pin | Downloaded from |
|---|---|---|
| `cubebi-db`, `cubebi-db-setup` | `postgres:16-alpine` by digest | Docker Hub, via `docker compose` (`docker-compose.yml`, `db/setup/Dockerfile`) |
| `cubebi-cube`, `cubebi-cube-refresh` | `cubejs/cube:v1.8.36` by digest | Docker Hub (`cube/Dockerfile`) |
| `cubebi-cubestore` | `cubejs/cubestore:v1.8.36` by digest | Docker Hub (`docker-compose.yml`) |
| `cubebi-platform`, `cubebi-proxy` (client stage) | `node:22-alpine` by digest | Docker Hub (`platform/Dockerfile`, `proxy/Dockerfile`) |
| `cubebi-proxy` (runtime) | `caddy:2.11.9-alpine` by digest | Docker Hub (`proxy/Dockerfile`) |
| `cubebi-keycloak`, `cubebi-realm` | `quay.io/keycloak/keycloak:26.8.2` by digest | quay.io (`keycloak/Dockerfile`) |
| Optional AI agent and relay | `node:22-alpine` by digest | Docker Hub (`agent/Dockerfile`, `egress/Dockerfile`) |
| Platform, client and optional AI packages | `platform/package-lock.json`, `web/package-lock.json`, `agent/package-lock.json` | The `resolved` URLs recorded in each lockfile (npm registry) |
| Docs site packages | `docs/package-lock.json` | The `resolved` URLs recorded in the lockfile (docs build only) |

The [bill of materials](/reference/versions) lists image digests. The optional docs service reuses the proxy's Node and Caddy pins. The Node stages run `npm ci`. For a complete list of package URLs for a checkout, including optional platform packages, run

```sh
node -e 'for (const dir of ["platform","web","docs","agent"]) for (const pkg of Object.values(require("./"+dir+"/package-lock.json").packages)) if (pkg.resolved) console.log(pkg.resolved)' | sort -u
```

The Compose pull and build logs show the images selected for the host architecture. Retain these with the commit and lockfiles. The [offline docs instructions](getting-started#offline-documentation) cover transferring the built documentation image.

## Distribution checks

Keep `LICENSE`, `THIRD-PARTY.md` and the notices in each image with the release. The browser build serves dependency notices at `/third-party-licenses.txt`. The offline archive includes the pilot, worker, delivery, standalone HTTPS and optional network isolation Compose files, which use the base images. Provision SMTP separately. The nine-image base archive omits AI. [Build with `--with-ai`](/runbooks/offline-bundle#include-the-optional-ai-services) to include the agent and relay. Both profiles omit the optional renderer and Mailpit test mailbox.

Generate a [local CycloneDX inventory](/runbooks/offline-bundle#generate-a-local-software-bill-of-materials) from the saved images using the separately retained manifest digest. Keep this evidence with the build record.

After any dependency change, compare the declared licenses with the exact installed manifests. Record any declarations missing from the lockfiles in `scripts/package-licenses.json` by package name and exact version. Regenerate with `node scripts/third-party.mjs > THIRD-PARTY.md`. Inspect any unknown terms and the individual image contents before redistribution.

Run `node scripts/third-party.mjs --check` to check the inventory and the Apache 2.0 license hash. After `npm --prefix web run build`, run `node scripts/check-client-distribution.mjs`. It checks the browser notices, known upstream branding and documentation links, asset names and tracked research snapshot paths. Review new graphics and content manually for anything these pattern checks cannot identify.
