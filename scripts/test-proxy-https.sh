#!/usr/bin/env bash
# Standalone test. No host listeners or stack resources. All keys and names are synthetic.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
tmp=$(mktemp -d)
tag=cubebi-https-test-$(openssl rand -hex 8)
image="$tag:local"
node_image=$(awk '$1=="FROM" && $2 ~ /^node:/ { print $2; exit }' proxy/Dockerfile)
cleanup() {
  docker rm -f "$tag-backend" "$tag" "$tag-default" >/dev/null 2>&1 || :
  docker image rm "$image" >/dev/null 2>&1 || :
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
docker build --quiet -f proxy/Dockerfile -t "$image" . >/dev/null
# Only the ephemeral certificate directory is mounted. Its parent stays private.
mkdir "$tmp/tls"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=example.test \
  -addext subjectAltName=DNS:example.test -keyout "$tmp/tls/key.pem" -out "$tmp/tls/cert.pem" 2>/dev/null
chmod 755 "$tmp/tls"
chmod 444 "$tmp/tls/"*.pem
limits=(--cap-drop ALL --security-opt no-new-privileges --read-only --memory 256m --pids-limit 128)
proxy=(--network none "${limits[@]}" --add-host platform:127.0.0.1
  --tmpfs /config:uid=65534,gid=65534,mode=0700 --tmpfs /data:uid=65534,gid=65534,mode=0700 -e CUBEBI_PROXY_TLS=1)
cert=(-v "$tmp/tls:/run/tls:ro")
url=https://example.test:9443

echo 'Invalid HTTPS settings stop before Caddy'
docker run --rm -i --name "$tag-invalid" "${proxy[@]}" -e CUBEBI_PUBLIC_URL="$url" --entrypoint sh "$image" -eu <<'CHECK'
refuse() {
  key=$1
  shift
  if reply=$(env "$@" sh /usr/local/share/cubebi/entrypoint.sh 2>&1); then exit 1; fi
  case "$reply" in
    "cubebi-proxy: $key is invalid for the HTTPS front") ;;
    *) echo "Unexpected startup outcome for $key: $reply" >&2; exit 1 ;;
  esac
}
refuse /run/tls/cert.pem
refuse CUBEBI_PROXY_TLS CUBEBI_PROXY_TLS=yes
refuse CUBEBI_LOCAL_KEYCLOAK_TLS CUBEBI_LOCAL_KEYCLOAK_TLS=true
refuse CUBEBI_LOCAL_KEYCLOAK_TLS CUBEBI_LOCAL_KEYCLOAK_TLS=1 CUBEBI_PROXY_TLS=0
refuse CUBEBI_ALLOWED_HOSTS CUBEBI_ALLOWED_HOSTS=other.test
for value in http://example.test https://example.test:443 https://example.test:01 https://example.test:0 \
  https://example.test:65536 https://example.test/path https://example.test/ https://example.test? \
  https://user@example.test https://EXAMPLE.test https://127.0.0.1 https://a..test https://-bad.test \
  https://x.localhost 'https://*.example.test' 'https://example.test{host}' 'https://bad name.test'; do
  refuse CUBEBI_PUBLIC_URL "CUBEBI_PUBLIC_URL=$value"
done
CHECK

start() {
  local name=$1 origin=$2
  docker run -d --name "$name" "${proxy[@]}" "${cert[@]}" -e CUBEBI_PUBLIC_URL="$origin" "$image" >/dev/null
  local health
  health=$(docker inspect -f '{{index .Config.Healthcheck.Test 1}}' "$name")
  for i in {1..40}; do
    if docker exec "$name" sh -ec "$health" >/dev/null 2>&1; then return; fi
    sleep 0.2
  done
  docker logs --tail 12 "$name" >&2
  exit 1
}
req() {
  local name=$1 origin=$2
  shift 2
  docker exec "$name" curl --noproxy '*' --connect-to ::127.0.0.1:8443 --cacert /run/tls/cert.pem \
    -sS --max-time 5 -D - -o /dev/null "$origin" "$@" | tr -d '\r'
}
check() {
  local status=$1 response=$2
  if ! grep -q "^HTTP/1.1 $status " <<<"$response"; then echo "Expected $status, got $response" >&2; exit 1; fi
  grep -qi '^X-Frame-Options: DENY$' <<<"$response"
  grep -qi '^Content-Security-Policy: ' <<<"$response"
  if [[ $status == 403 ]]; then
    if grep -qi '^Strict-Transport-Security:' <<<"$response"; then exit 1; fi
  else
    grep -qi '^Strict-Transport-Security: max-age=31536000$' <<<"$response"
  fi
}

docker run --rm "${proxy[@]}" "${cert[@]}" -e CUBEBI_PUBLIC_URL="$url" -e CUBEBI_LOCAL_KEYCLOAK_TLS=1 \
  --entrypoint sh "$image" -ec '
    if reply=$(sh /usr/local/share/cubebi/entrypoint.sh 2>&1); then exit 1; fi
    test "$reply" = "cubebi-proxy: /run/keycloak/ca.pem is invalid for the HTTPS front"
  '

echo 'Static content and canonical ports'
start "$tag-default" https://example.test
check 200 "$(req "$tag-default" https://example.test/)"
check 403 "$(req "$tag-default" https://example.test/ -H 'Host: example.test:443')"
start "$tag" "$url"
check 200 "$(req "$tag" "$url/")"
check 404 "$(req "$tag" "$url/no-asset")"
for host in example.test example.test:8443 other.test:9443 127.0.0.1:9443; do
  check 403 "$(req "$tag" "$url/api/health" -H "Host: $host")"
done
for path in /internal/query-log /auth/ /auth/admin/ /auth/realms/cubebi/protocol/openid-connect/auth /api/internal/query-log; do
  check 404 "$(req "$tag" "$url$path")"
done

echo 'Synthetic API inside the same isolated network namespace'
check 502 "$(req "$tag" "$url/api/health")"
docker run -d --name "$tag-backend" --network "container:$tag" "${limits[@]}" --user node \
  "$node_image" node -e '
  require("node:http").createServer((req,res)=>{
    req.resume()
    req.on("end",()=>{
      res.statusCode = req.headers.host === "example.test:9443" &&
        req.headers["x-cubebi-client-ip"] === "127.0.0.1" &&
        req.headers["x-forwarded-proto"] === "https" && !req.headers.forwarded ? 200 : 400
      res.end()
    })
  }).listen(8080,"127.0.0.1")' >/dev/null
for i in {1..40}; do
  response=$(req "$tag" "$url/api/health")
  if grep -q '^HTTP/1.1 200 ' <<<"$response"; then break; fi
  sleep 0.2
done
check 200 "$response"
check 200 "$(req "$tag" "$url/cubejs-api/v1/meta" -H 'X-CubeBI-Client-IP: 192.0.2.1' -H 'Forwarded: for=192.0.2.1')"
check 403 "$(req "$tag" "$url/api/health" -H 'Host: example.test:8443')"
echo 'HTTPS front checks passed'
