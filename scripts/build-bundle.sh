#!/usr/bin/env bash
# Build only committed files. The build daemon may also host a live CubeBI.
set -euo pipefail
umask 077
usage() {
  echo 'Usage: scripts/build-bundle.sh [--with-ai] [--release (--cube-provenance | --cube-key PUBLIC_PEM | --cube-identity ISSUER SUBJECT)] NEW_DIRECTORY' >&2
  exit 2
}
with_ai=false
if [[ ${1-} == --with-ai ]]; then with_ai=true; shift; fi
trust=()
provenance=false
if [[ ${1-} == --release ]]; then
  shift
  case "${1-}" in
    --cube-provenance)
      [[ $# == 2 ]] || usage
      provenance=true
      shift ;;
    --cube-key)
      [[ $# == 3 && -f $2 ]] || usage
      trust=(--key "$(realpath -- "$2")")
      shift 2 ;;
    --cube-identity)
      [[ $# == 4 && $2 == https://?* && -n $3 ]] || usage
      trust=(--certificate-oidc-issuer "$2" --certificate-identity "$3")
      shift 3 ;;
    *) usage ;;
  esac
fi
[[ $# == 1 && -n $1 && $1 != -* ]] || usage
out=$(realpath -m -- "$1")
[[ ! -e "$out" && ! -L "$out" ]] || { echo 'Output must be a new directory.' >&2; exit 2; }
cd "$(dirname "$0")/.."
sha=$(git rev-parse --verify HEAD)
tmp=$(mktemp -d)
stage=
tags=()
cleanup() {
  for tag in "${tags[@]}"; do docker image rm "$tag" >/dev/null 2>&1 || true; done
  rm -rf -- "$tmp"
  if [[ -n "$stage" ]]; then rm -rf -- "$stage"; fi
}
trap cleanup EXIT
stage=$(mktemp -d "$(dirname "$out")/.bundle.XXXXXXXX")
git archive "$sha" | (umask 022; tar -xf - -C "$tmp")
cd "$tmp"
# No workstation .env, credentials, or generated Compose config enter the bundle.
cp -a CHANGELOG.md VERSION LICENSE THIRD-PARTY.md .env.example docker-compose{,.docs,.pilot,.worker,.deliveries,.alerts,.standalone-https,.isolated,.isolated-smtp,.isolated-keycloak-smtp}.yml db cube keycloak platform proxy web scripts docs "$stage/"
files=(docker-compose.yml docker-compose.docs.yml)
if $with_ai; then
  cp -a docker-compose.ai.yml docker-compose.delivery-ai.yml agents "$stage/"
  files+=(docker-compose.ai.yml)
fi
cp scripts/install.sh "$stage/install.sh"
printf '%s\n' "$sha" > "$stage/REVISION"
./scripts/init-env.sh >/dev/null
prefix="cubebi-build-${sha:0:12}-${tmp##*.}"
prefix=${prefix,,}
inventory_error() { echo 'Check the runtime image inventory.' >&2; exit 1; }
# Keep this exact set aligned with the offline inventory and transfer checks.
local_images=(cube db-setup docs keycloak platform proxy realm)
if $with_ai; then local_images+=(agent egress); fi
declare -A expected=([postgres]=cubebi-postgres:local [store]=cubebi-store:local)
for name in "${local_images[@]}"; do expected["$prefix-$name:local"]="cubebi-$name:local"; done
sed -i "s/image: cubebi-/image: $prefix-/g" "${files[@]}"
compose=(docker compose -p "$prefix")
for file in "${files[@]}"; do compose+=(-f "$file"); done
# Compose lists an image per service. Cube refresh and migrations reuse images.
images=$("${compose[@]}" config --images | LC_ALL=C sort -u)
declare -A sources=()
targets=()
while IFS= read -r image; do
  case "$image" in
    "$prefix"-*:local) key=$image ;;
    postgres:*@sha256:*) key=postgres ;;
    cubejs/cubestore:*@sha256:*) key=store ;;
    *) echo "Unexpected image: $image" >&2; exit 1 ;;
  esac
  target=${expected[$key]-}
  [[ -n $target ]] || inventory_error
  [[ ! ${sources[$target]+present} ]] || inventory_error
  sources[$target]=$image
  targets+=("$target")
done <<< "$images"
[[ ${#sources[@]} == ${#expected[@]} ]] || inventory_error
# Only the vendor's independently trusted identity can authenticate upstreams.
# Check the very digests consumed by this archive before pulling or building.
if $provenance || (( ${#trust[@]} )); then
  cube=$(awk 'toupper($1) == "FROM" { print $2 }' cube/Dockerfile)
  store=${sources[cubebi-store:local]}
  if $provenance; then
    # Cube signs SLSA statements with the tag-specific release workflow.
    # Reject mixed versions and moving tags before contacting the registry.
    [[ $cube =~ ^cubejs/cube:(v[0-9]+\.[0-9]+\.[0-9]+)@sha256:[0-9a-f]{64}$ ]] || inventory_error
    version=${BASH_REMATCH[1]}
    [[ $store =~ ^cubejs/cubestore:"$version"@sha256:[0-9a-f]{64}$ ]] || inventory_error
    trust=(--type https://slsa.dev/provenance/v1
      --certificate-oidc-issuer https://token.actions.githubusercontent.com
      --certificate-identity "https://github.com/cube-js/cube/.github/workflows/publish.yml@refs/tags/$version")
  fi
  for name in cube cubestore; do
    ref=$cube
    if [[ $name == cubestore ]]; then ref=$store; fi
    [[ $ref =~ ^cubejs/$name:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || inventory_error
    subject="docker.io/cubejs/$name@${ref##*@}"
    if $provenance; then
      cosign verify-attestation "${trust[@]}" "$subject" >/dev/null
    else
      cosign verify "${trust[@]}" "$subject" >/dev/null
    fi
    echo "Verified vendor signature for $ref"
  done
else
  echo 'Development bundle only. Cube image signatures have not been verified.' >&2
fi
# Do not resolve images through the registry on the receiving host. Docker
# save/load does not guarantee retention of the source manifest's RepoDigest.
for target in "${targets[@]}"; do
  image=${sources[$target]}
  tag="$prefix-${target#cubebi-}"
  if docker image inspect "$tag" >/dev/null 2>&1; then echo 'Build tag occupied.' >&2; exit 1; fi
  tags+=("$tag")
  if [[ "$image" != "$tag" ]]; then
    docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image"
    docker tag "$image" "$tag"
    sed -i "s|image: $image$|image: $target|" "$stage/docker-compose.yml"
  fi
  printf '%s %s\n' "$tag" "$target" >>"$stage/IMAGES"
done
"${compose[@]}" build
docker image save -o "$stage/images.tar" "${tags[@]}"
(
  cd "$stage"
  find . -type f ! -path ./SHA256SUMS -print0 | LC_ALL=C sort -z | xargs -0 sha256sum >SHA256SUMS
)
mv -T -- "$stage" "$out"
stage=
echo "Built $(cat VERSION) at $sha in $out"
