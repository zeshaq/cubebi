#!/usr/bin/env bash
# Read-only check for an internal base network. Not called from verify.sh.
# Use --standalone for the isolated HTTPS profile. The default development
# bridge has an outside route and must still fail the internal-network check.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/slots.sh
. scripts/slots.sh
slot_bind "$PWD" verify-base-isolation.sh || exit 2
prefix="${CUBEBI_PREFIX:-cubebi}"
if [[ "$prefix" != "$(slot_copy_project "$SLOT")" && ( "$prefix" != cubebi || "$SLOT_KIND" == copy ) ]]; then
  echo "verify-base-isolation: refused prefix for this slot" >&2
  exit 2
fi
if [[ ${1:-} == --standalone ]]; then
  shift
  # Only the bound slot determines a copy's listener. A deployment still
  # requires the standard port, even when the caller has another URL set.
  port=18450
  if [[ "$prefix" != cubebi ]]; then port=$(slot_port "$SLOT" 18550); fi
  exec python3 -I scripts/verify-standalone-network.py "$prefix" "$port" "$@"
fi
if (( $# )); then
  echo "Usage: verify-base-isolation.sh [--standalone [--smtp] [--directory-smtp] [--ai] [--check-state]]" >&2
  exit 2
fi
python3 -I - "$prefix" <<'PY'
import json
import subprocess
import sys

def docker(*args):
    return subprocess.check_output(['docker', *args], text=True, stderr=subprocess.DEVNULL).strip()

def require(condition, message):
    if not condition:
        sys.exit('verify-base-isolation: ' + message)

def network(name):
    try:
        parsed = json.loads(docker('network', 'inspect', name))
    except (OSError, subprocess.CalledProcessError, ValueError):
        return None
    if not isinstance(parsed, list) or not parsed or not isinstance(parsed[0], dict):
        return None
    return parsed[0]

def check_bindings(entries, service):
    if not entries:
        return
    require(isinstance(entries, list), 'unreadable port bindings on ' + service)
    for entry in entries:
        require(isinstance(entry, dict) and entry.get('HostIp') == '127.0.0.1',
                'published port on ' + service + ' is not loopback only')

def verify(prefix):
    project = docker('inspect', '-f', '{{index .Config.Labels "com.docker.compose.project"}}', prefix + '-db')
    require(project == prefix, 'unexpected Compose project')
    listing = docker('ps', '-a', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + project,
                     '--format', '{{.ID}} {{.Label "com.docker.compose.service"}}')
    containers = []
    for line in listing.splitlines():
        if line:
            cid, service = line.split()
            containers.append((cid, service))
    require(containers, 'no containers in project')
    base = None
    for candidate in (project + '_cubebi-net', prefix + '-net', 'cubebi-net'):
        base = network(candidate)
        if base is not None:
            break
    require(base is not None, 'missing cubebi-net network')
    require(base['Driver'] == 'bridge' and base['Internal'] == True,
            'cubebi-net is not an internal bridge network')
    internal = {}
    for cid, service in containers:
        data = json.loads(docker('inspect', cid))[0]
        if service != 'egress':
            for name in (data['NetworkSettings']['Networks'] or {}):
                if name not in internal:
                    inspected = network(name)
                    require(inspected is not None, 'unreadable network ' + name)
                    internal[name] = inspected['Internal'] == True
                require(internal[name], 'non-internal network ' + name + ' on ' + service)
        for entries in (data['HostConfig'].get('PortBindings') or {}).values():
            check_bindings(entries, service)
        for entries in (data['NetworkSettings'].get('Ports') or {}).values():
            check_bindings(entries, service)
    print('Base network internal; published ports are loopback')

try:
    verify(sys.argv[1])
except (OSError, subprocess.CalledProcessError, ValueError, KeyError, TypeError, IndexError):
    sys.exit('verify-base-isolation: failed to inspect base networking')
PY
