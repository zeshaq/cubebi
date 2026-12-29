#!/usr/bin/env bash
# Fresh PostgreSQL and local Keycloak only. No live env, schedules or mail.
# --isolated publishes a random loopback port on a keyless entry point.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
# --browsers uses the private proxy, no published ports and an ephemeral trust store.
overlays=()
if [[ $# == 1 && $1 == --isolated ]]; then
  overlays=(-f docker-compose.isolated.yml -f docker-compose.isolated-smtp.yml -f docker-compose.isolated-keycloak-smtp.yml)
elif [[ $# != 0 && ( $# != 1 || $1 != --browsers ) ]]; then
  echo 'Usage: scripts/test-standalone-https.sh [--isolated | --browsers]' >&2
  exit 2
fi
# Each real-time idle test holds its own private network for over half an hour.
# Keep the short rehearsal available while the three engines wait independently.
test_subnet=10.246.215.0/25
if [[ -v CUBEBI_TEST_IDLE_BROWSER ]]; then
  if [[ ${1:-} != --browsers ]]; then
    echo 'CUBEBI_TEST_IDLE_BROWSER requires --browsers' >&2
    exit 2
  fi
  case "$CUBEBI_TEST_IDLE_BROWSER" in
    chromium) test_subnet=10.246.216.0/27 ;;
    firefox)  test_subnet=10.246.216.32/27 ;;
    webkit)   test_subnet=10.246.216.64/27 ;;
    *) echo 'CUBEBI_TEST_IDLE_BROWSER must be chromium, firefox or webkit' >&2; exit 2 ;;
  esac
fi
tmp=$(mktemp -d)
project=cubebi-https-$(openssl rand -hex 8)
compose=(env -i PATH="$PATH" HOME="$HOME" docker compose --env-file "$tmp/.env" -p "$project")
copy=("${compose[@]}" -f "$tmp/copy.json")
network=
cleanup() {
  if [[ -f "$tmp/copy.json" ]]; then
    "${copy[@]}" down --timeout 5 >/dev/null 2>&1 || echo 'Check isolated test cleanup' >&2
    for image in platform proxy keycloak realm db-setup renderer browser; do
      docker image rm "$project-$image:local" >/dev/null 2>&1 || :
    done
  fi
  if [[ -n "$network" ]]; then
    docker network rm "$network" >/dev/null || echo "Check isolated network cleanup for $project" >&2
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
mkdir "$tmp/scripts"
cp scripts/init-env.sh "$tmp/scripts/"
cp .env.example "$tmp/"
env -i PATH="$PATH" "$tmp/scripts/init-env.sh" >/dev/null
printf 'CUBEBI_PUBLIC_URL=https://reports.example.test:18450\nCUBEBI_TLS_DIR=%s\n' "$tmp" >> "$tmp/.env"
pairs=(front:reports.example.test keycloak:keycloak)
if (( ${#overlays[@]} )); then
  printf 'CUBEBI_SMTP_HOST=smtp.example.test\nCUBEBI_SMTP_PORT=465\n' >> "$tmp/.env"
  pairs+=(smtp:smtp.example.test)
fi
for pair in "${pairs[@]}"; do
  dir=$tmp/${pair%:*}
  name=${pair#*:}
  mkdir -m 755 "$dir"
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$name" \
    -addext "subjectAltName=DNS:$name" -keyout "$dir/key.pem" -out "$dir/cert.pem" 2>/dev/null
  chmod 444 "$dir/cert.pem"
  # The 0700 parent stays private. Only the service mounting this
  # subdirectory receives its key's group in the disposable copy.
  chmod 440 "$dir/key.pem"
done
if [[ ${1:-} == --browsers ]]; then
  # Only the public issuer goes to the browsers. No private key leaves the test host.
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=CubeBI disposable test CA' \
    -addext 'basicConstraints=critical,CA:TRUE' -keyout "$tmp/issuer.key" -out "$tmp/issuer.crt" 2>/dev/null
  openssl req -new -key "$tmp/front/key.pem" -subj '/CN=reports.example.test' -out "$tmp/front.csr"
  openssl x509 -req -in "$tmp/front.csr" -days 1 -CA "$tmp/issuer.crt" -CAkey "$tmp/issuer.key" \
    -extfile <(printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'subjectAltName=DNS:reports.example.test' 'extendedKeyUsage=serverAuth') \
    -out "$tmp/leaf.crt"
  cat "$tmp/leaf.crt" "$tmp/issuer.crt" > "$tmp/front/chain.pem"
  chmod 444 "$tmp/front/chain.pem" "$tmp/issuer.crt"
  mv "$tmp/front/chain.pem" "$tmp/front/cert.pem"
  openssl verify -CAfile "$tmp/issuer.crt" -verify_hostname reports.example.test "$tmp/leaf.crt" >/dev/null
  # The container user can read these two test modules even under a private checkout umask.
  install -m 0444 tests/ui/driver.mjs tests/operations/browser-session.mjs "$tmp/"
fi
cp "$tmp/keycloak/cert.pem" "$tmp/ca.pem"
chmod 444 "$tmp/ca.pem"
network=$(docker network create --internal --subnet "$test_subnet" "$project")
subnet=$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' "$network")
"${compose[@]}" -f docker-compose.yml -f docker-compose.worker.yml -f docker-compose.deliveries.yml \
  -f docker-compose.standalone-https.yml "${overlays[@]}" config --format json > "$tmp/rendered.json"

# Only the rewritten file can be started. Replace all fixed names and use memory for PostgreSQL.
python3 - "$tmp" "$project" "$subnet" <<'PY'
import ipaddress, json, pathlib, sys
root, project, subnet = sys.argv[1:]
data = json.loads((pathlib.Path(root) / 'rendered.json').read_text())
services = data['services']
address = str(ipaddress.ip_network(subnet)[-2])
networks = {'cubebi-net': {'external': True, 'name': project}}
isolated = 'https-entry' in services
entry = services['https-entry' if isolated else 'proxy']
ports = entry.pop('ports')
if len(ports) != 1 or ports[0]['host_ip'] != '127.0.0.1' or ports[0]['target'] != 8443:
    sys.exit('Expected only the HTTPS loopback listener')
for service in ('cube', 'cube-refresh', 'cubestore'):
    del services[service]
del services['platform']['depends_on']['cube']
services['keycloak']['environment']['KC_PROXY_TRUSTED_ADDRESSES'] = address
services['proxy']['networks']['cubebi-net']['ipv4_address'] = address
services['db']['tmpfs'].append('/var/lib/postgresql/data:rw,uid=70,gid=70,mode=0700,size=1g')
services['db']['volumes'] = [v for v in services['db']['volumes'] if v['type'] == 'bind']
for name, service in services.items():
    if service.get('ports') or any(v['type'] != 'bind' or not v['read_only'] for v in service.get('volumes', [])):
        sys.exit('Unexpected host port or persistent storage')
    service['container_name'] = project + '-' + name
    service['restart'] = 'no'
    if name != 'db':
        if not service['image'].startswith('cubebi-'):
            sys.exit('Unexpected image')
        service['image'] = project + service['image'][6:]
if isolated:
    # Allocate the other half of the test range to the copy's four small bridges.
    # Even the simulated SMTP provider is on a private network. It only speaks TLS.
    for i, name in enumerate(('front-link', 'front-port', 'smtp-link', 'smtp-uplink')):
        networks[name] = {'internal': name != 'front-port', 'ipam': {
            'config': [{'subnet': f'10.246.215.{128 + 16 * i}/28'}]}}
    services['proxy']['networks']['front-link']['ipv4_address'] = '10.246.215.130'
    entry['networks']['front-link']['ipv4_address'] = '10.246.215.131'
    entry['extra_hosts'] = ['proxy=10.246.215.130']
    entry['ports'] = [{'target': 8443, 'host_ip': '127.0.0.1'}]
    services['worker']['networks']['smtp-link']['ipv4_address'] = '10.246.215.162'
    services['smtp-egress']['networks']['smtp-link']['ipv4_address'] = '10.246.215.163'
    services['smtp-egress']['environment']['CUBEBI_SMTP_PEER'] = '10.246.215.162'
    for i, name in enumerate(('directory-mail', 'directory-uplink')):
        networks[name] = {'internal': True, 'ipam': {
            'config': [{'subnet': f'10.246.215.{240 + 8 * i}/29'}]}}
    services['keycloak']['networks']['directory-mail']['ipv4_address'] = '10.246.215.242'
    services['directory-egress']['networks']['directory-mail']['ipv4_address'] = '10.246.215.243'
    services['directory-egress']['environment']['CUBEBI_SMTP_PEER'] = '10.246.215.242'
    services['keycloak']['extra_hosts'] = ['smtp.example.test=10.246.215.243']
    tls = pathlib.Path(root) / 'smtp'
    services['tls-fixture'] = {
        'image': entry['image'], 'read_only': True, 'cap_drop': ['ALL'],
        'security_opt': ['no-new-privileges:true'],
        'healthcheck': {
            'test': ['CMD', 'node', '-e', '''
                const socket = require('node:tls').connect({
                  host:'127.0.0.1', port:465, servername:'smtp.example.test',
                  ca:require('node:fs').readFileSync('/tls/cert.pem'), rejectUnauthorized:true
                }, () => socket.end());
            '''],
            'interval': '10s', 'timeout': '5s', 'retries': 3,
        },
        'networks': {n: {'aliases': ['smtp.example.test']} for n in ('smtp-uplink', 'directory-uplink')},
        'volumes': [f'{tls}:/tls:ro'],
        'command': ['node', '-e', '''
            const read = name => require('node:fs').readFileSync('/tls/' + name + '.pem');
            require('node:tls').createServer({key:read('key'), cert:read('cert')},
              socket => socket.end()).listen(465, '0.0.0.0');
        '''],
    }
# Alpine sh tests mode bits for -r and can reject a valid named-user ACL.
for service, folder in [('proxy', 'front'), ('keycloak', 'keycloak'), ('tls-fixture', 'smtp')]:
    if service in services:
        key = pathlib.Path(root) / folder / 'key.pem'
        services[service]['group_add'] = [str(key.stat().st_gid)]
if services['worker']['environment']['CUBEBI_MAIL_ENABLED'] != 'false':
    sys.exit('Expected mail off')
(pathlib.Path(root) / 'copy.json').write_text(json.dumps({
    'name': project, 'services': services, 'networks': networks
}))
PY
"${copy[@]}" build -q platform proxy keycloak realm db-setup
if [[ ${1:-} == --browsers ]]; then
  # Keep NSS tools in a disposable child of the pinned browser image. The
  # runner's NSS can produce databases unreadable by the browser's NSS.
  docker build -q -f renderer/Dockerfile -t "$project-renderer:local" .
  docker build -q --pull=false -t "$project-browser:local" - <<EOF
FROM $project-renderer:local
USER root
RUN apt-get update -qq && apt-get install -qq -y --no-install-recommends libnss3-tools && apt-get clean
USER 1000:1000
EOF
fi
"${copy[@]}" up --no-build --pull never --wait --wait-timeout 600
if (( ${#overlays[@]} )); then
  addr=$("${copy[@]}" port https-entry 8443)
  [[ "$addr" =~ ^127\.0\.0\.1:[0-9]+$ ]]
  # Only a public unauthenticated request crosses the temporary host listener.
  curl -q --silent --show-error --fail --max-time 10 --noproxy '*' --cacert "$tmp/front/cert.pem" \
    --connect-to "::$addr" 'https://reports.example.test:18450/' -o /dev/null
  echo 'Isolated loopback HTTPS passed'
  "${copy[@]}" exec -T worker node -e '
    const ca = require("node:fs").readFileSync(0);
    const socket = require("node:tls").connect({
      host:"smtp-egress", port:2525, servername:"smtp.example.test", ca, rejectUnauthorized:true
    }, () => socket.end());
    socket.setTimeout(5000, () => process.exit(1));
    socket.on("close", () => { if (!socket.authorized) process.exit(1); });
  ' < "$tmp/smtp/cert.pem"
  echo 'Worker verified the synthetic TLS endpoint through the SMTP forwarder'
  # Use the directory's network and hosts file. The probe has no credentials.
  docker run --rm -i --network "container:$project-keycloak" --pull never --read-only \
    --cap-drop ALL --security-opt no-new-privileges "$project-platform:local" node -e '
      const socket = require("node:tls").connect({
        host:"smtp.example.test", port:465, servername:"smtp.example.test",
        ca:require("node:fs").readFileSync(0), rejectUnauthorized:true
      }, () => {
        if (socket.remoteAddress !== "10.246.215.243") process.exit(1);
        socket.end();
      });
      socket.setTimeout(5000, () => process.exit(1));
      socket.on("close", () => { if (!socket.authorized) process.exit(1); });
    ' < "$tmp/smtp/cert.pem"
  echo 'Keycloak network verified the synthetic TLS endpoint through its own SMTP forwarder'
fi
python3 tests/operations/standalone-https.py "$project" "$tmp" "$@"
