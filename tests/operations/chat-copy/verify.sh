# Sourced only by scripts/verify.sh --ai-copy after slot and address checks.
# This extra test writes synthetic threads and usage only on a disposable copy.
# Docker can return from stop before --rm finishes releasing the image.
# Wait only for the container we launched. Never force an image removal.
remove_chat_fixture() {
  local fixture_id=$1 image=$2
  if [[ -n $fixture_id ]]; then
    if ! docker container stop -t 3 "$fixture_id" >/dev/null 2>&1 &&
      docker container inspect "$fixture_id" >/dev/null 2>&1; then
      echo 'Could not stop the Chat fixture.' >&2
      return 1
    fi
    for _ in {1..50}; do
      docker container inspect "$fixture_id" >/dev/null 2>&1 || break
      sleep 0.1
    done
  fi
  if [[ -n $image ]]; then docker image rm "$image" >/dev/null; fi
}

verify_chat_copy() (
  set -euo pipefail
  [[ $P == "$(slot_copy_project "$SLOT")" && $P != cubebi ]] || {
    echo 'Chat verification requires the designated rehearsal copy.' >&2
    exit 2
  }
  local root=tests/operations/chat-copy service details platform_id="" fixture_id="" image="" line
  for service in platform cube db; do
    details=$(docker container inspect --format '{{.Id}} {{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}} {{.State.Health.Status}}' "$P-$service")
    [[ $details == *" $P $service healthy" ]] || { echo "Expected the healthy copy's $service" >&2; exit 2; }
    if [[ $service == platform ]]; then platform_id=${details%% *}; fi
  done
  [[ $platform_id =~ ^[a-f0-9]{64}$ && $(sample_fingerprint) == "$REFERENCE_FP" ]] || {
    echo 'Chat verification requires the reference sample on the copy.' >&2
    exit 2
  }
  docker exec "$platform_id" node -e '
    if (process.env.AI_ENABLED === "true" || process.env.CUBEBI_MEASURES_URL || process.env.CUBEBI_OIDC_ISSUER ||
        process.env.CUBE_URL !== "http://cube:4000") process.exit(1);
  ' || { echo 'Use a standalone AI-off rehearsal copy.' >&2; exit 2; }
  docker exec -i "$platform_id" node --input-type=module < tests/operations/ai-disabled.mjs

  # Only the test processes share this random channel. Neither one receives
  # provider credentials. There is no new network, published port or volume.
  local CUBEBI_TEST_CHANNEL CUBEBI_TEST_PORT tag
  CUBEBI_TEST_CHANNEL=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
  export CUBEBI_TEST_CHANNEL
  tag="$P-test-chat-$(python3 -c 'import secrets; print(secrets.token_hex(8))'):local"
  finish_chat_copy() {
    local rc=$?
    remove_chat_fixture "$fixture_id" "$image" || rc=1
    exit "$rc"
  }
  trap finish_chat_copy EXIT
  docker build --quiet --provenance=false -t "$tag" agent >/dev/null
  image=$tag
  fixture_id=$(docker run --rm --detach --init --read-only --cap-drop ALL --security-opt=no-new-privileges \
    --network "container:$platform_id" --user node --pids-limit 64 --memory 256m --cpus 1 \
    -e CUBEBI_TEST_CHANNEL -v "$PWD/$root/agent.mjs:/app/fixture.mjs:ro" -v "$PWD/$root/play.mjs:/app/play.mjs:ro" \
    "$image" node fixture.mjs)
  CUBEBI_TEST_PORT=""
  for _ in {1..30}; do
    line=$(docker logs "$fixture_id" 2>/dev/null | head -n 1) || break
    if [[ $line =~ ^ready\ ([1-9][0-9]{3,4})$ ]]; then CUBEBI_TEST_PORT=${BASH_REMATCH[1]}; break; fi
    sleep 1
  done
  [[ -n $CUBEBI_TEST_PORT ]] || { echo 'Chat fixture did not start.' >&2; exit 1; }
  export CUBEBI_TEST_PORT
  docker exec -i -e CUBEBI_TEST_CHANNEL -e CUBEBI_TEST_PORT "$platform_id" node --input-type=module < "$root/platform.mjs"
)
