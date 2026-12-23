# Install CubeBI offline

Use a clean Linux host with Docker Engine and Compose v2, Bash, GNU coreutils and findutils, diff, Git, Python 3, OpenSSL, curl and iproute2. Prepare them before disconnecting the machine. Use the same architecture as the build host. Leave the [development ports](/guide/getting-started) free. Use a local Docker daemon and a clean shell without Compose, CubeBI or database environment overrides.

## Build and transfer

From a trusted checkout on the connected host, run the following with a new output directory.

```sh
bundle="../cubebi-$(cat VERSION)-$(git rev-parse --short HEAD)"
./scripts/build-bundle.sh "$bundle"
(cd "$bundle" && sha256sum SHA256SUMS)
```

The builder reads the committed revision. It packages the standalone stack and docs, including nine images, migrations and the sample model. Optional renderer and external AI services are outside this profile. Retain the manifest digest separately through a trusted channel. Checksums detect damage but cannot authenticate a substituted bundle. Signing remains open under 6.3.2.

Transfer the **entire directory**, including hidden files, preserving modes. Keep the destination private. Compare the manifest digest with the trusted value before executing anything. Inside the new directory run

```sh
sha256sum SHA256SUMS
sha256sum --strict --quiet --check SHA256SUMS
./install.sh
```

The installer loads the images, creates local settings and starts Compose without builds or pulls. It seeds Sales overview and runs verification. Keep this directory and protect its generated `.env`. Open http://127.0.0.1:18450 and follow the [first administrator instructions](/guide/getting-started). The local guide is on port 18455.

## Failed installation

Take a clean VM snapshot before starting. After image loading begins, failures may leave tags, settings, containers or volumes. Inspect `docker compose -f docker-compose.yml -f docker-compose.docs.yml ps -a` and service logs privately. Do not remove refusal checks or regenerate credentials for an existing database. To repeat a fresh install, correct the cause and use another empty host or revert the disposable VM to its clean snapshot. For an existing system use the [upgrade procedure](version-upgrade).

## Offline test record

On 24 December 2026, a clean Ubuntu 24.04.5 amd64 guest ran the standalone bundle from `8b6fba3` with Docker 29.3.1, Compose 5.1.1 and zero cached images. QEMU provided 10 virtual CPUs, 20 GiB of memory, a 55 GiB disk and no network adapter. Docker networking inside the guest was available. Prerequisites and the bundle arrived on read-only disks. AI stayed off. The install loaded nine images, seeded the demo and passed 205 checks. Repeat this test with the exact release bundle before distribution.
