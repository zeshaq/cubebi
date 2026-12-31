# Install CubeBI offline

Use a clean Linux host with Docker Engine and Compose v2, Bash, GNU coreutils and findutils, diff, Git, Python 3, OpenSSL, curl and iproute2. Prepare them before disconnecting the machine. Use the same architecture as the build host. Leave the [development ports](/guide/getting-started) free. Use a local Docker daemon and a clean shell without Compose, CubeBI or database environment overrides.

## Build and transfer

From a trusted checkout on the connected host, run the following with a new output directory.

```sh
bundle="../cubebi-$(cat VERSION)-$(git rev-parse --short HEAD)"
./scripts/build-bundle.sh "$bundle"
(cd "$bundle" && sha256sum SHA256SUMS)
```

The builder reads the committed revision. It packages the standalone stack and docs, including nine images, migrations and the sample model. This base profile omits the optional renderer and AI services. Retain the manifest digest separately through a trusted channel. Checksums detect damage but cannot authenticate a substituted bundle. Production signing remains open under 6.3.2.

### Include the optional AI services

Add `--with-ai` before the output directory to package eleven images. This includes the agent, its keyless relay, the two AI overlays and the committed `agents/` configuration. Review these tracked files for distribution. Workstation settings and provider keys stay outside the archive. The installer still starts the base stack with AI off.

```sh
./scripts/build-bundle.sh --with-ai "$bundle"
```

To enable AI after installation, follow [AI setup](/guide/ai-check#development-setup) in the private installation directory. Keep the same overlays and use `up -d --no-build --pull never` in place of a source build. Include the docs overlay if serving the bundled documentation. Model calls require access to the selected provider even when the software was installed offline. Scheduled summaries also require the [worker and delivery overlays](/runbooks/standalone#enable-scheduled-ai-on-a-development-copy).

### Verify Cube images before a release build

For the pinned images, install Cosign 3 or later on the connected build host. Use [Cube’s documented signing policy](https://github.com/cube-js/cube/blob/d3600045fa941a29c5c03dccdde987b49781f661/docs-mintlify/cube-core/verifying-images.mdx) with a new output directory. Ordinary development builds skip publisher verification.

```sh
./scripts/build-bundle.sh --with-ai --release --cube-provenance "$bundle"
```

Both image references must name the same full release tag. For v1.8.36 the required OIDC issuer is `https://token.actions.githubusercontent.com` and the exact certificate subject is `https://github.com/cube-js/cube/.github/workflows/publish.yml@refs/tags/v1.8.36`. Cosign verifies the signed SLSA v1 provenance for **each committed index digest**. A missing attestation, a different tag or a failed check stops the build before any pull or build. Keep the log with the [verification record](standalone-v1-assessment#signed-cube-images). This option checks vendor signatures. It does not sign, publish or deploy a CubeBI release.

The older commands below apply only to plain image signatures with a separately trusted public key or certificate identity. Never switch to them to bypass a failed provenance check.

```sh
./scripts/build-bundle.sh --with-ai --release --cube-key "$CUBE_VENDOR_PUBLIC_KEY" "$bundle"
./scripts/build-bundle.sh --with-ai --release --cube-identity "$CUBE_VENDOR_ISSUER" "$CUBE_VENDOR_SUBJECT" "$bundle"
```

If verification fails, keep the candidate private. A local CubeBI signature authenticates the transfer only. See [Cosign verification](https://docs.sigstore.dev/cosign/verifying/verify/) for identity checks.

### Transfer and install

Transfer the **entire directory**, including hidden files, preserving modes. Keep the destination private. Compare the manifest digest with the trusted value before executing anything. Inside the new directory run

```sh
sha256sum SHA256SUMS
sha256sum --strict --quiet --check SHA256SUMS
./install.sh
```

The installer loads the images, creates local settings and starts Compose without builds or pulls. It seeds Sales overview and runs verification. Keep this directory and protect its generated `.env`. Open http://127.0.0.1:18450 and follow the [first administrator instructions](/guide/getting-started). The local guide is on port 18455.

## Generate a local software bill of materials

Run this check on the build host from a trusted source checkout. Use Python 3.9 or later, Syft (tested with 1.54.1) and a private working directory with room for a copy of the image archive and its largest image. Supply the SHA-256 of `SHA256SUMS` retained at build time through a trusted channel. Do not use a digest supplied with an untrusted transfer.

```sh
./scripts/bundle-sbom.py "$bundle" "$manifest_digest" "$bundle.inventory"
```

The output must be a new directory outside the bundle. The script checks the manifest digest and the three inputs it uses, `REVISION`, `IMAGES` and `images.tar`. It makes one temporary Docker archive per image and runs Syft with update checks and remote lookups disabled. It does not start or load the images. The inventory covers the nine base images and both additional images when built with `--with-ai`. A partial AI pair is refused. Optional services outside that archive and build-only packages are outside the scan.

Check `inventory.json` for the revision and manifest digest. Each entry identifies the local tag, image configuration blob, CycloneDX file, component count and report SHA-256. A missing image, failed scan or empty component list stops generation before the output directory is created. Keep the reports separate from the bundle so they do not invalidate the installer’s file list. Review the reports before any distribution. This check does not authenticate the source of vendor images or replace the full bundle check, release signing or publication.

## Verify a signed test candidate

Use this check only for a private test transfer containing `bundle/`, `inventory/`, the test public key, review, instructions and detached signatures. A plain build from the steps above has no signatures. Keep the original unchanged. Work with a private, stationary copy on Linux and run the verifier from a **separate trusted checkout** with Python 3.9 or later and OpenSSL 3. Nothing in the transfer needs to run.

Obtain the expected full Git commit and test key fingerprint through a trusted channel separate from the transfer. The fingerprint is the lowercase SHA-256 of the DER public key (SubjectPublicKeyInfo). Stop if either value is unavailable. Do not derive the expected fingerprint from the supplied key.

```sh
./scripts/verify-test-candidate.py "${candidate:?set the copy directory}" \
  "${EXPECTED_KEY_SHA256:?supply the trusted fingerprint}" \
  "${EXPECTED_REVISION:?supply the expected commit}"
```

Reject the copy on any error. The verifier checks the signatures on `RELEASE.sha256`, `bundle/SHA256SUMS` and `inventory/inventory.json`. It compares the two file lists and hashes the files once, including the image archive. It checks the inventory against the revision, bundle manifest, the complete set of nine or eleven image tags and the report digests. It rejects symbolic links, special files and unlisted files. The checks cover file contents. Preserve permissions separately. They do not rerun Syft or establish vendor identity.

Only after success, use a separate disposable copy of `bundle/` for the isolated installation. Keep the review, reports and signatures outside that directory. Neither a one-time test key nor a persistent private distribution key grants production approval. See the [standalone acceptance record](/runbooks/standalone#test-candidate-and-release-acceptance).

### Private installation check, 26 December 2026

The [60be023 candidate](https://github.com/zeshaq/cubebi/commit/60be0235469600c9d4d6ea0958b5721ac2a09e49) used `--with-ai` in development mode. On a clean Ubuntu 24.04 guest with no cached Docker images or default internet route, the operator checked the manifest against a separately retained digest. The installer loaded all eleven images, started the base profile with AI off and passed all 207 checks.

The operator then started the optional agent, relay and delivery worker with `--no-build --pull never`, synthetic settings and mail disabled. The internal agent connection and isolation checks passed, the proxy returned HTTP 200 for `/api/health` and the database contained zero schedules.

A dedicated private signing key signed the file list, bundle manifest and inventory. The verifier checked all three signatures, 1,085 files and eleven CycloneDX reports on the build host and on a separate transfer to the guest. Neither pinned Cube image had a verified publisher signature. Keep release mode blocked until both checks pass.

### Private installation check, 27 December 2026

A second clean Ubuntu 24.04 guest verified [6cb65a3](https://github.com/zeshaq/cubebi/commit/6cb65a3464c9b4ee4fedc740cfeb9cc631b12613) with a separately transferred verifier, signer fingerprint and revision. It checked all three private signatures, 1,092 files and eleven CycloneDX reports. Docker had no cached images or volumes. The guest had no IPv4 or IPv6 default route.

The installer loaded all eleven images from the archive and passed **207 startup checks** with Docker Compose 2.40.3.

A disposable copy reused the packaged images with builds and pulls disabled. Both mail routes reached a local TLS fixture. The worker reached the offline agent. Sign-in, password change, directory lookup, authenticated Cube metadata and sign-out passed. The app refused anonymous access and logout without a CSRF token. No email or model request left the guest.

The publisher signatures for the pinned Cube and Cube Store images remain unverified. Keep this development build private.

## Recover on a clean host

This procedure is for a backup made by an installation of the same offline bundle with snapshot support.
Keep the original bundle alongside a protected, separately authenticated backup. A Git checkout or an
older release without a source snapshot needs the [database runbook](/runbooks/backup-restore) on its
matching checkout. Rehearsal sets ending in `-nogit` cannot be installed this way.

1. Disconnect a fresh guest from the network and prepare the prerequisites above, plus gzip, tar and flock.
   Keep clients, workers, schedulers and external integrations disconnected throughout validation. Use a
   fresh copy of the trusted bundle. Check its manifest digest against the trusted release record.
2. Create a sibling directory named `backups` beside the bundle. Set its mode to 700. Transfer the two
   dumps, environment file, source archive and SHA256SUMS-STAMP for one stamp with mode 600. Use regular
   files owned by the installer. Check provenance before proceeding. Anyone who can replace a manifest
   and its files can supply different data. The environment file contains private keys.
3. From the bundle directory, replace STAMP below with the complete original stamp.

```sh
./install.sh --recover STAMP
```

The installer recreates a local Git snapshot of the verified release before handling secrets. Its commit
ID differs from the build revision in `REVISION`. The installer checks all four files and compares the
archived source with the local snapshot without extracting it. It copies the matching settings, loads
the images, starts a fresh stack, restores application and Keycloak data in order and runs
`scripts/verify.sh`. It skips demo seeding and credential generation. Cube Store starts empty.

Check a known dashboard, its access grants and a known realm identity against records kept with the backup.
Review the sign-out cut-offs, audit coverage, schedules and any credentials rotated since that backup.
Follow the [set-aside cleanup and put-back procedures](/runbooks/backup-restore) before reconnecting
clients. On any failure keep the redacted diagnostics and the original set. Retry with a clean guest.
A partial stack must remain isolated. Never enable the backup timer on a drill guest.

## Failed installation

Take a clean VM snapshot before starting. After image loading begins, failures may leave tags, settings, containers or volumes. Inspect `docker compose -f docker-compose.yml -f docker-compose.docs.yml ps -a` and service logs privately. Do not remove refusal checks or regenerate credentials for an existing database. To repeat a fresh install, correct the cause and use another empty host or revert the disposable VM to its clean snapshot. For an existing system use the [upgrade procedure](version-upgrade).

## Offline test record

On 24 December 2026, a clean Ubuntu 24.04.5 amd64 guest ran the standalone bundle from `8b6fba3` with Docker 29.3.1, Compose 5.1.1 and zero cached images. QEMU provided 10 virtual CPUs, 20 GiB of memory, a 55 GiB disk and no network adapter. Docker networking inside the guest was available. Prerequisites and the bundle arrived on read-only disks. AI stayed off. The install loaded nine images, seeded the demo and passed 205 checks. Repeat this test with the exact release bundle before distribution.

### Clean-host recovery drill, 26 December 2026

Two separate Ubuntu 24.04.5 amd64 guests booted with no network adapter, fresh 55 GiB disk overlays,
10 virtual CPUs, 20 GiB RAM, Docker 29.3.1, Compose 5.1.1 and zero cached images. Both used the
standalone bundle built from `2c78793`. No running database or container volume was transferred.

On the source guest, verification passed after installation. The drill added a random application
database value and recorded comparison hashes for that value, the Keycloak realm ID and the settings
file. It made one manual backup and started the systemd service three times with a two-set limit.
The newest two scheduled sets and the manual set remained. The service ran on demand with a temporary
working-directory override. The drill did not wait for the calendar trigger.

The second guest received the backup sets on a separate private disk. Recovery selected the newest
scheduled stamp. All 207 verification checks passed after each database restore and again at the end.
All three comparison hashes matched. This verifies the standalone path with synthetic data. Repeat
the drill for each deployment's actual content, external dependencies and release configuration.
