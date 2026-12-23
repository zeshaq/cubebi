#!/usr/bin/env bash
# Run the copy at the root of a verified offline bundle on a clean host.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
refuse() { echo "Install refused: $*" >&2; exit 1; }
[[ $# == 0 ]] || refuse 'no arguments expected'
[[ ! -e .env && ! -L .env && ! -e .git ]] || refuse 'existing checkout or settings'
[[ -s SHA256SUMS && -s VERSION && -s REVISION && -s IMAGES && -s images.tar ]] || refuse 'incomplete bundle'
[[ -z $(find . -type l -print -quit) ]] || refuse 'unexpected symbolic link'
sha256sum --strict --quiet --check SHA256SUMS
# Avoid unlisted source files and implicit Docker Compose overrides.
diff -q <(cut -c67- SHA256SUMS) <(find . -type f ! -path ./SHA256SUMS | LC_ALL=C sort)
for command in docker git python3 openssl curl ss; do command -v "$command" >/dev/null || refuse "missing $command"; done
docker compose version
docker info >/dev/null
containers=$(docker ps -a --format '{{.Names}}')
volumes=$(docker volume ls --format '{{.Name}}')
networks=$(docker network ls --format '{{.Name}}')
if grep -Eq '^cubebi([-_]|$)' <<<"$containers
$volumes
$networks"; then refuse 'existing CubeBI resources'; fi
while read -r tag target; do
  for name in "$tag" "$target"; do
    if docker image inspect "$name" >/dev/null 2>&1; then refuse "existing image $name"; fi
  done
done < IMAGES
trap 'echo "Partial install. Preserve settings and logs. Retry on a clean VM as described in docs/runbooks/offline-bundle.md." >&2' ERR
docker image load -i images.tar
while read -r tag target; do docker image tag "$tag" "$target"; done < IMAGES
# Install as a standalone checkout so the normal slot guards apply unchanged.
git init -q
./scripts/init-env.sh
export CUBEBI_SLOT=0
docker compose -f docker-compose.yml -f docker-compose.docs.yml up -d --no-build --pull never --wait --wait-timeout 420
./scripts/seed-demo.sh
./scripts/verify.sh
trap - ERR
echo "Installed CubeBI $(cat VERSION). Open http://127.0.0.1:18450 and follow the first administrator steps at http://127.0.0.1:18455/guide/getting-started."
