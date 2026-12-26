#!/usr/bin/env bash
# Run the copy at the root of a verified offline bundle on a clean host.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
refuse() { echo "Install refused: $*" >&2; exit 1; }
recover=
if [[ $# == 2 && $1 == --recover && -n $2 ]]; then
  recover=$2
elif (( $# )); then
  refuse 'usage: ./install.sh [--recover STAMP]'
fi
for name in "${!COMPOSE_@}" "${!DOCKER_@}" "${!GIT_@}" "${!CUBEBI_@}"; do
  [[ ! -v $name || ( $name == CUBEBI_SLOT && ${CUBEBI_SLOT} == 0 ) ]] || refuse "unset $name first"
done
[[ ! -e .env && ! -L .env && ! -e .git && ! -L .git && ! -e backups && ! -L backups ]] || refuse 'existing checkout or settings'
[[ -s SHA256SUMS && -s VERSION && -s REVISION && -s IMAGES && -s images.tar ]] || refuse 'incomplete bundle'
[[ -z $(find . -type l -print -quit) ]] || refuse 'unexpected symbolic link'
sha256sum --strict --quiet --check SHA256SUMS
# Avoid unlisted source files and implicit Docker Compose overrides.
diff -q <(cut -c67- SHA256SUMS) <(find . -type f ! -path ./SHA256SUMS | LC_ALL=C sort)
for command in docker git python3 openssl curl ss; do command -v "$command" >/dev/null || refuse "missing $command"; done
# A standalone install needs a committed source snapshot for backup.sh.
# Build it only from the verified bundle, before copying any private files.
snapshot() {
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  export GIT_AUTHOR_DATE=2000-01-01T00:00:00Z GIT_COMMITTER_DATE=2000-01-01T00:00:00Z
  git init -q --template= --object-format=sha1
  mkdir -p .git/info
  printf '%s\n' '/.env' '/backups/' '/images.tar' '/IMAGES' '/SHA256SUMS' > .git/info/exclude
  git add -f -- . ':!images.tar' ':!IMAGES' ':!SHA256SUMS'
  git -c user.name=CubeBI -c user.email=offline@localhost commit -qm "Offline snapshot $(cat REVISION)"
}
stage_recovery() {
  # The operator authenticates the bundle and the private set out of band.
  # Never unpack source from the backup or execute a path from its manifest.
  source scripts/backup-common.sh
  backup_paths "$recover"
  [[ -d ../backups && ! -L ../backups && -O ../backups && $(stat -c %a ../backups) == 700 ]] ||
    refuse 'expected a private sibling backups directory'
  mkdir -m 700 backups
  for file in "${files[@]}" "$manifest"; do
    backup_private "../$file"
    install -m 600 "../$file" "$file"
  done
  sha256sum -- "${files[@]}" | cmp -s - "$manifest" || refuse 'backup integrity check failed'
  [[ $(git rev-parse HEAD) == "${stamp#*-}"* ]] || refuse 'use the matching offline release'
  gzip -dc -- "$archive" | cmp -s - <(git archive HEAD) || refuse 'source snapshot mismatch'
  install -m 600 "backups/env-$stamp" .env
}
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
(snapshot)
if [[ -n $recover ]]; then stage_recovery; fi
docker image load -i images.tar
while read -r tag target; do docker image tag "$tag" "$target"; done < IMAGES
if [[ -z $recover ]]; then ./scripts/init-env.sh; fi
export CUBEBI_SLOT=0
docker compose -f docker-compose.yml -f docker-compose.docs.yml up -d --no-build --pull never --wait --wait-timeout 420
if [[ -n $recover ]]; then
  ./scripts/restore.sh --live --confirm bi_app "$recover"
  ./scripts/restore.sh --live --confirm keycloak "$recover"
else
  ./scripts/seed-demo.sh
fi
./scripts/verify.sh
trap - ERR
echo "Installed CubeBI $(cat VERSION). Open http://127.0.0.1:18450 and follow the first administrator steps at http://127.0.0.1:18455/guide/getting-started."
