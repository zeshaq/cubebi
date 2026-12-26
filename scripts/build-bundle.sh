#!/usr/bin/env bash
# Build only committed files. The build daemon may also host a live CubeBI.
set -euo pipefail
umask 077
[[ $# == 1 ]] || { echo 'Usage: scripts/build-bundle.sh NEW_DIRECTORY' >&2; exit 2; }
out=$(realpath -m -- "$1")
[[ ! -e "$out" && ! -L "$out" ]] || { echo 'Output must be a new directory.' >&2; exit 2; }
cd "$(dirname "$0")/.."
sha=$(git rev-parse --verify HEAD)
tmp=$(mktemp -d)
stage=$(mktemp -d "$(dirname "$out")/.bundle.XXXXXXXX")
tags=()
cleanup() {
  for tag in "${tags[@]}"; do docker image rm "$tag" >/dev/null 2>&1 || true; done
  rm -rf -- "$tmp" "$stage"
}
trap cleanup EXIT
git archive "$sha" | (umask 022; tar -xf - -C "$tmp")
cd "$tmp"
# No workstation .env, credentials, or generated Compose config enter the bundle.
cp -a CHANGELOG.md VERSION LICENSE THIRD-PARTY.md .env.example docker-compose{,.docs,.pilot,.worker,.deliveries,.standalone-https}.yml db cube keycloak platform proxy web scripts docs "$stage/"
cp scripts/install.sh "$stage/install.sh"
printf '%s\n' "$sha" > "$stage/REVISION"
./scripts/init-env.sh >/dev/null
prefix="cubebi-build-${sha:0:12}-${tmp##*.}"
prefix=${prefix,,}
sed -i "s/image: cubebi-/image: $prefix-/g" docker-compose{,.docs}.yml
compose=(docker compose -p "$prefix" -f docker-compose.yml -f docker-compose.docs.yml)
# Do not resolve images through the registry on the receiving host. Docker
# save/load does not guarantee retention of the source manifest's RepoDigest.
while read -r image; do
  case "$image" in
    "$prefix"-*:local) target="cubebi-${image#"$prefix"-}" ;;
    postgres:*@sha256:*) target=cubebi-postgres:local ;;
    cubejs/cubestore:*@sha256:*) target=cubebi-store:local ;;
    *) echo "Unexpected image: $image" >&2; exit 1 ;;
  esac
  tag="$prefix-${target#cubebi-}"
  if docker image inspect "$tag" >/dev/null 2>&1; then echo 'Build tag occupied.' >&2; exit 1; fi
  tags+=("$tag")
  if [[ "$image" != "$tag" ]]; then
    docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
    docker tag "$image" "$tag"
    sed -i "s|image: $image$|image: $target|" "$stage/docker-compose.yml"
  fi
  printf '%s %s\n' "$tag" "$target" >>"$stage/IMAGES"
done < <("${compose[@]}" config --images | sort -u)
[[ ${#tags[@]} == 9 ]] || { echo 'Check the runtime image inventory.' >&2; exit 1; }
"${compose[@]}" build
docker image save -o "$stage/images.tar" "${tags[@]}"
(
  cd "$stage"
  find . -type f ! -path ./SHA256SUMS -print0 | LC_ALL=C sort -z | xargs -0 sha256sum >SHA256SUMS
)
mv -T -- "$stage" "$out"
echo "Built $(cat VERSION) at $sha in $out"
