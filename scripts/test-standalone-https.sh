#!/usr/bin/env bash
# Fresh PostgreSQL and local Keycloak only. No host listeners, live env, schedules or mail.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
tmp=$(mktemp -d)
project=cubebi-https-$(openssl rand -hex 8)
compose=(env -i PATH="$PATH" HOME="$HOME" docker compose --env-file "$tmp/.env" -p "$project")
copy=("${compose[@]}" -f "$tmp/copy.json")
network=
cleanup() {
  if [[ -f "$tmp/copy.json" ]]; then
    "${copy[@]}" down --timeout 5 >/dev/null 2>&1 || echo 'Check isolated test cleanup' >&2
    for image in platform proxy keycloak realm db-setup; do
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
for pair in front:reports.example.test keycloak:keycloak; do
  dir=$tmp/${pair%:*}
  name=${pair#*:}
  mkdir -m 755 "$dir"
  openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=$name" \
    -addext "subjectAltName=DNS:$name" -keyout "$dir/key.pem" -out "$dir/cert.pem" 2>/dev/null
  chmod 444 "$dir/"*.pem
done
cp "$tmp/keycloak/cert.pem" "$tmp/ca.pem"
chmod 444 "$tmp/ca.pem"
network=$(docker network create --internal --subnet 10.246.215.0/24 "$project")
subnet=$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' "$network")
"${compose[@]}" -f docker-compose.yml -f docker-compose.worker.yml -f docker-compose.deliveries.yml \
  -f docker-compose.standalone-https.yml config --format json > "$tmp/rendered.json"

# Only the rewritten file can be started. Replace all fixed names and use memory for PostgreSQL.
python3 - "$tmp" "$project" "$subnet" <<'PY'
import ipaddress, json, pathlib, sys
root, project, subnet = sys.argv[1:]
data = json.loads((pathlib.Path(root) / 'rendered.json').read_text())
services = data['services']
address = str(ipaddress.ip_network(subnet)[-2])
ports = services['proxy'].pop('ports')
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
if services['worker']['environment']['CUBEBI_MAIL_ENABLED'] != 'false':
    sys.exit('Expected mail off')
(pathlib.Path(root) / 'copy.json').write_text(json.dumps({
    'name': project, 'services': services, 'networks': {'cubebi-net': {'external': True, 'name': project}}
}))
PY
"${copy[@]}" build -q platform proxy keycloak realm db-setup
"${copy[@]}" up --no-build --pull never --wait --wait-timeout 600
python3 tests/operations/standalone-https.py "$project" "$tmp"
