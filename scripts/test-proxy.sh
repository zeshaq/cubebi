#!/usr/bin/env bash
# Tests of cubebi-proxy's entry point and the one address (plan 1.3, package 0) on throwaway containers. Run locally
# and in CI (the keycloak job):
#
#   ./scripts/test-proxy.sh
#
# What it does:
#   1. Builds the proxy image from this tree (proxy/Dockerfile, the repository root as context, as docker-compose.yml
#      builds it) under its own tag cubebi-proxytest-proxy:local, and from it cubebi-proxytest-noindex:local, the same
#      image without the client's index.html (for the health check's refusal case).
#   2. Creates its own internal network cubebi-proxytest-net (10.246.14.0/24; no way out, never cubebi-net). No port
#      is published anywhere: every request is sent from a client container on that network
#      (cubebi-proxytest-client, the proxy image started with curl only).
#   3. Case A, the entry point's refusals: the image started with each bad value of CUBEBI_PUBLIC_URL (one per class:
#      localhost, [::1], a path, a trailing slash, https, letters in the port, port 0, a leading zero, a port above
#      65535, no port, a space, a brace, a newline, empty, unset), of KEYCLOAK_ADMIN_URL and of CUBEBI_ALLOWED_HOSTS
#      exits non-zero with a message naming the variable, and Caddy never starts.
#   4. With good values, a stub upstream (the pinned Node image, answering as keycloak and platform through network
#      aliases, echoing the request's method, path, Host and Cookie header lines, and logging each request line):
#        B. a page load on another accepted name (localhost with the port, LOCALHOST, [::1], 127.0.0.1 without the port
#           or with another one, a listed name) gets 307, Cache-Control: no-store, the security headers, and Location
#           on the public address with the same path and query; on the public Host, 200 and the client's files;
#        C. /api and /cubejs-api are not redirected on another accepted name (they reach the stub);
#        D. /auth on any Host but the public one is the proxy's 403 and never reaches the stub; on the public Host it
#           does;
#        E. the app's cookies (cubebi_session and cubebi_signin_x) never reach Keycloak, on both listeners, whether they
#           come first, in the middle, last, mixed in, alone or on a Cookie line of their own; a Keycloak cookie whose
#           value contains cubebi_ is kept whole; /api still receives them;
#        F. the image's own health check (read from the image, run in the container) passes on the proxy and fails on
#           the proxy without index.html (where the same request without the public Host would pass on the 307).
#   5. Removes everything it created (containers with their volumes, the network, the two images), also on failure.
#
# Every Docker object it creates is named cubebi-proxytest-... (in slot N, cubebi-proxytestN-... on 10.246.(14+20N).0/24;
# CUBEBI_SLOT and the slot binding of scripts/slots.sh, plan 1.1 package 8); it refuses to start (exit 2) if any such
# object of its own slot exists already, and its cleanup touches only its own slot's names. --cleanup-only (the
# self-test of scripts/slots.sh, in test-prefix mode only) lists and removes its slot's objects and exits. No secret exists in the proxy; the values here are made up. It writes no file: outputs stay in shell
# variables.
#
# Exit status: 0 every case passed; 1 a case failed; 2 the test could not be set up.
# Needs: bash, docker, python3. Takes two to four minutes (most of it the image's build).
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
slot_bind "$ROOT" test-proxy.sh || exit 2
cd "$ROOT"
PFX="$(slot_family "$SLOT" proxytest)"
NET="$PFX-net"
SUBNET="$(slot_test_subnet "$SLOT" 14)"
IMG="$PFX-proxy:local"; IMG_NOINDEX="$PFX-noindex:local"
PROXY="$PFX-proxy"; NOINDEX="$PFX-noindex"; STUB="$PFX-stub"; CLIENT="$PFX-client"
NODE_IMAGE="$(sed -n 's/^NODE_IMAGE="\(node:[^"]*@sha256:[0-9a-f]\{64\}\)"$/\1/p' scripts/test-api.sh | head -n 1)"
# Made-up good values: the live stack's shape, the same ports as the live stack (nothing is published).
PUB_PORT=18450; ADM_PORT=18456
GOOD_PUBLIC="http://127.0.0.1:$PUB_PORT"; GOOD_ADMIN="http://127.0.0.1:$ADM_PORT/auth"
GOOD_HOSTS="alpha.proxytest.example,Beta.ProxyTest.example"

die() { echo "test-proxy: $*" >&2; exit 2; }
[ -n "$NODE_IMAGE" ] || die "could not read the pinned Node image from scripts/test-api.sh"
command -v python3 >/dev/null || die "python3 not found"

leftovers() {
  {
    docker ps -a --filter "name=^$PFX-" --format 'container {{.Names}}'
    docker network ls --filter "name=^$PFX-" --format 'network {{.Name}}'
    docker volume ls --filter "name=^$PFX-" --format 'volume {{.Name}}'
    docker images --format 'image {{.Repository}}:{{.Tag}}' | grep -E "^image $PFX-" || true
  } | grep -E "^(container|network|volume|image) $PFX-" || true
}
remove_objects() {
  local c
  for c in $(docker ps -a --filter "name=^$PFX-" --format '{{.Names}}'); do
    case "$c" in "$PFX"-*) docker rm -fv "$c" >/dev/null 2>&1 || true ;; esac
  done
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker image rm "$IMG_NOINDEX" "$IMG" >/dev/null 2>&1 || true
}
if [ "${1:-}" = --cleanup-only ]; then
  [ -n "$SLOT_TEST_PREFIX" ] || die "--cleanup-only is for the self-test of scripts/slots.sh (test-prefix mode) only"
  echo "objects of slot $SLOT: $(leftovers | paste -sd, -)"; remove_objects; echo "left: $(leftovers | paste -sd, -)"; exit 0
fi
left="$(leftovers)"
[ -z "$left" ] || die "objects of an earlier run exist; remove them first: $(printf '%s' "$left" | paste -sd, -)"

cleanup() {
  local rc=$?
  trap - EXIT
  remove_objects
  left="$(leftovers)"
  if [ -n "$left" ]; then
    echo "test-proxy: could not remove: $(printf '%s' "$left" | paste -sd, -)" >&2
    [ "$rc" -ne 0 ] || rc=2
  else
    echo "Removed the throwaway containers, volumes, network and images."
  fi
  exit "$rc"
}
trap cleanup EXIT

passes=0; failures=0
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; passes=$((passes + 1)); else echo "  FAIL  $1 (wanted '$3', got '$2')"; failures=$((failures + 1)); fi; }
has() { case "$1" in *"$2"*) echo yes ;; *) echo no ;; esac; }

echo "== Build the proxy image from this tree, and the same without index.html"
docker build -q -f proxy/Dockerfile -t "$IMG" . >/dev/null || die "the build of $IMG failed"
printf 'FROM %s\nUSER root\nRUN rm /srv/index.html\nUSER 65534:65534\n' "$IMG" |
  docker build -q -t "$IMG_NOINDEX" - >/dev/null || die "the build of $IMG_NOINDEX failed"
docker network create --internal --subnet "$SUBNET" "$NET" >/dev/null || die "could not create $NET"

# start_proxy <name> <image> [VAR=value...]: a proxy container on the test network, as docker-compose.yml starts it
# (its tmpfs folders, no published port), with the good values unless an argument replaces one. The values are passed
# by name from this script's environment, so a newline or a space reaches the container as it is.
start_proxy() {
  local name="$1" image="$2" kv; shift 2
  local -A v=([CUBEBI_PUBLIC_URL]="$GOOD_PUBLIC" [KEYCLOAK_ADMIN_URL]="$GOOD_ADMIN" [CUBEBI_ALLOWED_HOSTS]="$GOOD_HOSTS")
  local unset_var=""
  for kv in "$@"; do
    case "$kv" in -*) unset_var="${kv#-}" ;; *) v[${kv%%=*}]="${kv#*=}" ;; esac
  done
  local args=(-d --name "$name" --network "$NET" --memory 256m
    --tmpfs /data:uid=65534,gid=65534,mode=0700 --tmpfs /config:uid=65534,gid=65534,mode=0700)
  local k
  for k in CUBEBI_PUBLIC_URL KEYCLOAK_ADMIN_URL CUBEBI_ALLOWED_HOSTS; do [ "$k" = "$unset_var" ] || args+=(-e "$k"); done
  CUBEBI_PUBLIC_URL="${v[CUBEBI_PUBLIC_URL]}" KEYCLOAK_ADMIN_URL="${v[KEYCLOAK_ADMIN_URL]}" \
    CUBEBI_ALLOWED_HOSTS="${v[CUBEBI_ALLOWED_HOSTS]}" docker run "${args[@]}" "$image" >/dev/null
}

# refused <label> <VAR=value | -VAR>: the image started with one bad value must exit non-zero within 20 s, with a
# message naming the variable, and Caddy must never have started (no line of Caddy's own log).
refused() {
  local label="$1" var st code logs
  case "$2" in -*) var="${2#-}" ;; *) var="${2%%=*}" ;; esac
  docker rm -fv "$PFX-bad" >/dev/null 2>&1 || true
  if ! start_proxy "$PFX-bad" "$IMG" "$2"; then check "$label: the container started" no yes; return; fi
  st=""
  for _ in $(seq 1 40); do
    st="$(docker inspect -f '{{.State.Status}}' "$PFX-bad" 2>/dev/null)"; [ "$st" = exited ] && break; sleep 0.5
  done
  code="$(docker inspect -f '{{.State.ExitCode}}' "$PFX-bad" 2>/dev/null)"
  logs="$(docker logs "$PFX-bad" 2>&1)"
  docker rm -fv "$PFX-bad" >/dev/null 2>&1 || true
  check "$label: exits non-zero, names $var, Caddy never started" \
    "$st $([ "${code:-0}" != 0 ] && echo nonzero || echo "exit ${code:-?}") $(has "$logs" "cubebi-proxy: $var ") $(has "$logs" '"level":')/$(has "$logs" 'serving initial configuration')" \
    "exited nonzero yes no/no"
}

echo "Case A: the entry point refuses a bad value before Caddy starts (one value per class)"
nl=$'\n'
for spec in "a localhost URL|http://localhost:$PUB_PORT" "[::1]|http://[::1]:$PUB_PORT" "a path|$GOOD_PUBLIC/app" \
  "a trailing slash|$GOOD_PUBLIC/" "https|https://127.0.0.1:$PUB_PORT" "letters in the port|http://127.0.0.1:18a50" \
  "port 0|http://127.0.0.1:0" "port 80 (a browser drops :80 from Host: a redirect loop)|http://127.0.0.1:80" "a leading zero|http://127.0.0.1:0$PUB_PORT" "a port above 65535|http://127.0.0.1:65536" \
  "no port|http://127.0.0.1" "another IPv4 address|http://127.0.0.2:$PUB_PORT" "user info|http://u@127.0.0.1:$PUB_PORT" \
  "a space|http://127.0.0.1:$PUB_PORT x" "a brace|http://127.0.0.1:$PUB_PORT}" "a newline|$GOOD_PUBLIC${nl}x" "empty|"; do
  refused "CUBEBI_PUBLIC_URL, ${spec%%|*}" "CUBEBI_PUBLIC_URL=${spec#*|}"
done
refused "CUBEBI_PUBLIC_URL, unset" "-CUBEBI_PUBLIC_URL"
for spec in "localhost|http://localhost:$ADM_PORT/auth" "no /auth|http://127.0.0.1:$ADM_PORT" \
  "a trailing slash|$GOOD_ADMIN/" "https|https://127.0.0.1:$ADM_PORT/auth" "letters in the port|http://127.0.0.1:18a56/auth" \
  "port 0|http://127.0.0.1:0/auth" "a port above 65535|http://127.0.0.1:99999/auth" "a brace|http://127.0.0.1:$ADM_PORT}/auth" \
  "a space|http://127.0.0.1:$ADM_PORT /auth" "a newline|$GOOD_ADMIN${nl}x" "empty|"; do
  refused "KEYCLOAK_ADMIN_URL, ${spec%%|*}" "KEYCLOAK_ADMIN_URL=${spec#*|}"
done
for spec in "a wildcard|*.example" "a port|alpha.example:80" "a space inside a name|alpha example" "a brace|alpha{x}" \
  "a leading dot|.example" "a trailing dot|alpha.example." "two dots|alpha..example" "a leading hyphen|-alpha" \
  "a slash|alpha/x" "a newline inside a name|alpha${nl}beta"; do
  refused "CUBEBI_ALLOWED_HOSTS, ${spec%%|*}" "CUBEBI_ALLOWED_HOSTS=${spec#*|}"
done
# The Caddy start line, seen on a good start, so the refusals' "never started" above is a test that can fail.
start_proxy "$PFX-good" "$IMG" || die "could not start $PFX-good"
ok=""
for _ in $(seq 1 40); do
  logs="$(docker logs "$PFX-good" 2>&1)"; case "$logs" in *'serving initial configuration'*) ok=yes; break ;; esac; sleep 0.5
done
check "control: with the good values Caddy starts and logs 'serving initial configuration'" "${ok:-no} $(docker inspect -f '{{.State.Status}}' "$PFX-good" 2>/dev/null)" "yes running"
docker rm -fv "$PFX-good" >/dev/null 2>&1 || true

echo "== The stub upstream (keycloak and platform), the proxy and the client"
STUB_JS='
const http = require("http");
http.createServer((req, res) => {
  console.log("REQ " + req.method + " " + req.url);
  const cookie = [];
  for (let i = 0; i < req.rawHeaders.length; i += 2) if (req.rawHeaders[i].toLowerCase() === "cookie") cookie.push(req.rawHeaders[i + 1]);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ stub: true, method: req.method, url: req.url, host: req.headers.host, cookie }));
}).listen(8080);'
docker run -d --name "$STUB" --network "$NET" --network-alias keycloak --network-alias platform --memory 128m \
  "$NODE_IMAGE" node -e "$STUB_JS" >/dev/null || die "could not start $STUB"
docker run -d --name "$PROXY" --network "$NET" --network-alias proxy --memory 256m \
  --tmpfs /data:uid=65534,gid=65534,mode=0700 --tmpfs /config:uid=65534,gid=65534,mode=0700 \
  -e CUBEBI_PUBLIC_URL="$GOOD_PUBLIC" -e KEYCLOAK_ADMIN_URL="$GOOD_ADMIN" -e CUBEBI_ALLOWED_HOSTS="$GOOD_HOSTS" \
  "$IMG" >/dev/null || die "could not start $PROXY"
docker run -d --name "$NOINDEX" --network "$NET" --memory 256m \
  --tmpfs /data:uid=65534,gid=65534,mode=0700 --tmpfs /config:uid=65534,gid=65534,mode=0700 \
  -e CUBEBI_PUBLIC_URL="$GOOD_PUBLIC" -e KEYCLOAK_ADMIN_URL="$GOOD_ADMIN" -e CUBEBI_ALLOWED_HOSTS="$GOOD_HOSTS" \
  "$IMG_NOINDEX" >/dev/null || die "could not start $NOINDEX"
docker run -d --name "$CLIENT" --network "$NET" --memory 64m --entrypoint sleep "$IMG" 900 >/dev/null ||
  die "could not start $CLIENT"
# req <curl arguments...>: a request from the client container; prints the response's headers and body.
req() { docker exec "$CLIENT" curl -s --max-time 10 -D - "$@" 2>/dev/null; }
ready=""
for _ in $(seq 1 60); do
  [ "$(req -o /dev/null -H "Host: 127.0.0.1:$PUB_PORT" http://proxy:8080/api/x | head -n 1 | cut -d' ' -f2)" = 200 ] &&
    [ "$(req -o /dev/null -H "Host: 127.0.0.1:$PUB_PORT" http://"$NOINDEX":8080/api/x | head -n 1 | cut -d' ' -f2)" = 200 ] &&
    { ready=yes; break; }
  sleep 1
done
[ -n "$ready" ] || die "the proxy, the stub or the client did not become ready"
check "no port is published by any container of the test, and the network is internal" \
  "$(for c in "$STUB" "$PROXY" "$NOINDEX" "$CLIENT"; do docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{$p}} {{end}}' "$c"; done | tr -d ' \n')/$(docker network inspect -f '{{.Internal}}' "$NET")" "/true"

# PY_RESP: from a response (headers and body) prints "<status>|<Cache-Control>|<Location>|<CSP present>|<stub?>".
PY_RESP='
import json, sys
raw = sys.stdin.read()
head, _, body = raw.partition("\r\n\r\n")
lines = head.split("\r\n")
status = lines[0].split(" ")[1] if lines and lines[0].startswith("HTTP/") else "none"
h = {}
for l in lines[1:]:
    if ":" in l:
        k, v = l.split(":", 1); h.setdefault(k.strip().lower(), []).append(v.strip())
try:
    stub = "stub" if json.loads(body).get("stub") else "other"
except Exception:
    stub = "other"
print("|".join([status, ",".join(h.get("cache-control", [])), ",".join(h.get("location", [])),
                "csp" if h.get("content-security-policy") else "nocsp", stub]))
'
resp() { req "$@" | python3 -I -c "$PY_RESP"; }
# PY_COOKIES: from a stub answer, the cookies it received, "name=value" joined with "|" (every Cookie line, split at
# semicolons, empty pieces dropped), then ";lines=<number of Cookie lines>".
PY_COOKIES='
import json, sys
raw = sys.stdin.read()
body = raw.partition("\r\n\r\n")[2]
try:
    lines = json.loads(body)["cookie"]
except Exception:
    print("not the stub"); sys.exit()
print("|".join(p.strip() for l in lines for p in l.split(";") if p.strip()))
'
cookies() { req "$@" | python3 -I -c "$PY_COOKIES"; }

echo "Case B: a page load on another accepted name is redirected to the one address (307, no-store)"
P="http://proxy:8080"
for h in "localhost:$PUB_PORT" LOCALHOST "[::1]:$PUB_PORT" 127.0.0.1 "127.0.0.1:9000" "localhost:9000" alpha.proxytest.example \
  "BETA.proxytest.example:$PUB_PORT"; do
  check "Host $h: / is 307, no-store, the security headers, Location the public address" \
    "$(resp -H "Host: $h" "$P/")" "307|no-store|$GOOD_PUBLIC/|csp|other"
done
check "the path and query are kept (/x/y?a=1&b=%2F)" "$(resp -H "Host: localhost:$PUB_PORT" "$P/x/y?a=1&b=%2F")" \
  "307|no-store|$GOOD_PUBLIC/x/y?a=1&b=%2F|csp|other"
check "an asset path and a POST are redirected too (307 keeps the method)" \
  "$(resp -H "Host: localhost:$PUB_PORT" "$P/assets/x.js" | cut -d'|' -f1,3)/$(resp -X POST -H "Host: localhost:$PUB_PORT" "$P/" | cut -d'|' -f1)" \
  "307|$GOOD_PUBLIC/assets/x.js/307"
check "a path starting with two slashes stays a path on the public host (the Location names no other host)" \
  "$(resp -H "Host: localhost:$PUB_PORT" --path-as-is "$P//evil.example/x" | cut -d'|' -f1,3)" "307|$GOOD_PUBLIC//evil.example/x"
check "on the public Host, / is the client's index.html (200, no-cache), not a redirect" \
  "$(resp -H "Host: 127.0.0.1:$PUB_PORT" "$P/")/$(req -H "Host: 127.0.0.1:$PUB_PORT" "$P/" | grep -c '<div id="root">')" \
  "200|no-cache||csp|other/1"
check "a foreign Host is still refused first (403)" "$(resp -H "Host: attacker.example:$PUB_PORT" "$P/" | cut -d'|' -f1)" 403

echo "Case C: /api and /cubejs-api are not redirected on another accepted name"
for h in "localhost:$PUB_PORT" "[::1]:$PUB_PORT" alpha.proxytest.example; do
  check "Host $h: /api/health and /cubejs-api/v1/meta reach the platform (the stub)" \
    "$(resp -H "Host: $h" "$P/api/health" | cut -d'|' -f1,5) $(resp -H "Host: $h" "$P/cubejs-api/v1/meta" | cut -d'|' -f1,5)" \
    "200|stub 200|stub"
done

echo "Case D: /auth only on the public Host"
AUTH="/auth/realms/cubebi/protocol/openid-connect/auth"
for h in "localhost:$PUB_PORT" LOCALHOST "[::1]:$PUB_PORT" 127.0.0.1 "127.0.0.1:9000" alpha.proxytest.example; do
  marker="proxytest-marker-$RANDOM$RANDOM"
  out="$(req -H "Host: $h" "$P$AUTH?client_id=$marker")"
  sleep 0.2
  check "Host $h: $AUTH is the proxy's 403 {\"error\":\"Host not allowed\"} and never reaches the stub" \
    "$(printf '%s' "$out" | head -n 1 | cut -d' ' -f2) $(has "$out" '{"error":"Host not allowed"}') $(has "$(docker logs "$STUB" 2>&1)" "$marker")" \
    "403 yes no"
done
marker="proxytest-marker-$RANDOM$RANDOM"
out="$(resp -H "Host: 127.0.0.1:$PUB_PORT" "$P$AUTH?client_id=$marker")"; sleep 0.2
check "on the public Host the same request reaches Keycloak (the stub) with its query" \
  "$(printf '%s' "$out" | cut -d'|' -f1,5) $(has "$(docker logs "$STUB" 2>&1)" "$marker")" "200|stub yes"
check "  ... and the path guard still runs after it (a dot segment is the proxy's 404)" \
  "$(resp -H "Host: 127.0.0.1:$PUB_PORT" --path-as-is "$P/auth/realms/cubebi/login-actions/../../master/x" | cut -d'|' -f1,5)" "404|other"
check "the admin listener is unchanged: localhost is its 403, its own Host reaches Keycloak" \
  "$(resp -H "Host: localhost:$ADM_PORT" "http://proxy:8081/auth/admin/" | cut -d'|' -f1)/$(resp -H "Host: 127.0.0.1:$ADM_PORT" "http://proxy:8081/auth/admin/" | cut -d'|' -f1,5)" \
  "403/200|stub"

echo "Case E: the app's cookies never reach Keycloak (both listeners)"
KC="AUTH_SESSION_ID=k1.node|KC_RESTART=eyJ.k2"
for spec in \
  "first|cubebi_session=s1; cubebi_signin_x=s2; AUTH_SESSION_ID=k1.node; KC_RESTART=eyJ.k2|$KC" \
  "in the middle|AUTH_SESSION_ID=k1.node; cubebi_session=s1; cubebi_signin_x=s2; KC_RESTART=eyJ.k2|$KC" \
  "last|AUTH_SESSION_ID=k1.node; KC_RESTART=eyJ.k2; cubebi_session=s1; cubebi_signin_x=s2|$KC" \
  "mixed in, no spaces|cubebi_session=s1;AUTH_SESSION_ID=k1.node;cubebi_signin_x=s2;KC_RESTART=eyJ.k2|$KC" \
  "alone|cubebi_session=s1; cubebi_signin_x=s2|" \
  "a Keycloak value containing cubebi_|KC_RESTART=abc.cubebi_session=zz; cubebi_session=s1; KEYCLOAK_IDENTITY=cubebi_x|KC_RESTART=abc.cubebi_session=zz|KEYCLOAK_IDENTITY=cubebi_x"; do
  label="${spec%%|*}"; rest="${spec#*|}"; sent="${rest%%|*}"; want="${rest#*|}"
  check "app listener, $label" "$(cookies -H "Host: 127.0.0.1:$PUB_PORT" -H "Cookie: $sent" "$P$AUTH")" "$want"
  check "admin listener, $label" \
    "$(cookies -H "Host: 127.0.0.1:$ADM_PORT" -H "Cookie: $sent" "http://proxy:8081/auth/realms/master/protocol/openid-connect/auth")" "$want"
done
check "the app's cookies on a Cookie line of their own (two lines) are removed too" \
  "$(cookies -H "Host: 127.0.0.1:$PUB_PORT" -H "Cookie: cubebi_session=s1" -H "Cookie: AUTH_SESSION_ID=k1.node" "$P$AUTH")" \
  "AUTH_SESSION_ID=k1.node"
check "/api still receives the app's cookies (only Keycloak's requests are changed)" \
  "$(cookies -H "Host: 127.0.0.1:$PUB_PORT" -H "Cookie: AUTH_SESSION_ID=k1.node; cubebi_session=s1" "$P/api/health")" \
  "AUTH_SESSION_ID=k1.node|cubebi_session=s1"

echo "Case G: a request target that does not start with / is refused first, on both listeners (G1 review, S1)"
for lst in "8080|localhost:$PUB_PORT" "8080|127.0.0.1:$PUB_PORT" "8081|127.0.0.1:$ADM_PORT"; do
  port="${lst%%|*}"; host="${lst#*|}"
  for t in 'http:@evil.example/x' 'x:.evil.example/y'; do
    out="$(req --request-target "$t" -H "Host: $host" "http://proxy:$port/")"
    check "listener $port, Host $host, target '$t': the proxy's 400 {\"error\":\"Bad request\"} with the security headers, no Location" \
      "$(printf '%s' "$out" | python3 -I -c "$PY_RESP") $(has "$out" '{"error":"Bad request"}') $(has "$(printf '%s' "$out" | tr 'A-Z' 'a-z')" 'location:')" \
      "400|||csp|other yes no"
  done
done
marker="proxytest-marker-$RANDOM$RANDOM"
req --request-target "http:@evil.example/auth/realms/cubebi/protocol/openid-connect/auth?$marker" \
  -H "Host: 127.0.0.1:$PUB_PORT" "http://proxy:8080/" >/dev/null; sleep 0.2
check "  ... and such a target never reaches Keycloak or the platform (the stub)" "$(has "$(docker logs "$STUB" 2>&1)" "$marker")" no
for port in 8080 8081; do
  out="$(req -X OPTIONS --request-target '*' "http://proxy:$port/")"
  check "listener $port: OPTIONS * is answered by Go's server itself (200, empty body, no Location), before Caddy" \
    "$(printf '%s' "$out" | python3 -I -c "$PY_RESP") $(printf '%s' "$out" | sed -n '/^\r$/,$p' | tr -d '\r\n' | wc -c)" "200|||nocsp|other 0"
done
check "absolute form on the public authority: its {uri} is its path, so / is served (200, index.html)" \
  "$(resp --request-target "http://127.0.0.1:$PUB_PORT/" -H "Host: localhost:$PUB_PORT" "$P/" | cut -d'|' -f1,3)" "200|"
check "absolute form on localhost: the 307 to the public address with its path and query" \
  "$(resp --request-target "http://localhost:$PUB_PORT/x?a=1" "$P/" | cut -d'|' -f1-3)" "307|no-store|$GOOD_PUBLIC/x?a=1"
check "absolute form on the admin listener reaches Keycloak (the stub)" \
  "$(resp --request-target "http://127.0.0.1:$ADM_PORT/auth/admin/" "http://proxy:8081/" | cut -d'|' -f1,5)" "200|stub"

echo "Case F: the image's health check sends the public Host"
HC="$(docker inspect -f '{{json .Config.Healthcheck.Test}}' "$IMG" | python3 -I -c 'import json,sys; t=json.load(sys.stdin); print(t[1] if t and t[0] == "CMD-SHELL" and len(t) == 2 else "")')"
check "the image's health check is one shell command that names CUBEBI_PUBLIC_URL" "$(has "$HC" 'CUBEBI_PUBLIC_URL')" yes
rc=0; docker exec "$PROXY" sh -c "$HC" >/dev/null 2>&1 || rc=$?
check "it passes on the proxy" "$rc" 0
rc=0; docker exec "$NOINDEX" sh -c "$HC" >/dev/null 2>&1 || rc=$?
check "it fails on the proxy without index.html (/ is the file server's 404)" "$([ "$rc" -ne 0 ] && echo failed || echo passed)" failed
rc=0; docker exec "$NOINDEX" curl -fsS -o /dev/null http://127.0.0.1:8080/ >/dev/null 2>&1 || rc=$?
check "control: the old check (no Host header set, so 127.0.0.1:8080) would pass there on the 307" "$rc" 0
rc=0; docker exec -e CUBEBI_PUBLIC_URL= "$PROXY" sh -c "$HC" >/dev/null 2>&1 || rc=$?
check "with CUBEBI_PUBLIC_URL empty in the check's environment it fails (no Host to send)" "$([ "$rc" -ne 0 ] && echo failed || echo passed)" failed
st=""
for _ in $(seq 1 40); do st="$(docker inspect -f '{{.State.Health.Status}}' "$PROXY" 2>/dev/null)"; [ "$st" = healthy ] && break; sleep 1; done
check "Docker reports the proxy healthy" "$st" healthy

echo
echo "test-proxy: $passes passed, $failures failed."
[ "$failures" -eq 0 ] || exit 1
exit 0
