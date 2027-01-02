#!/usr/bin/env bash
# Read-only check of the optional AI overlay. Never contact a provider.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/slots.sh
. scripts/slots.sh
slot_bind "$PWD" verify-egress.sh || exit 2
prefix="${CUBEBI_PREFIX:-cubebi}"
if [[ "$prefix" != "$(slot_copy_project "$SLOT")" && ( "$prefix" != cubebi || "$SLOT_KIND" == copy ) ]]; then
  echo "verify-egress: refused prefix for this slot" >&2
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
        sys.exit('verify-egress: ' + message)

def verify(prefix):
    project = docker('inspect', '-f', '{{index .Config.Labels "com.docker.compose.project"}}', prefix + '-db')
    require(project == prefix, 'unexpected Compose project')
    listing = docker('ps', '-a', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + project,
                     '--format', '{{.ID}} {{.Label "com.docker.compose.service"}}')
    ids = {}
    for line in listing.splitlines():
        cid, service = line.split()
        if service in ('platform', 'cube', 'agent', 'egress', 'worker'):
            require(service not in ids, 'duplicate service ' + service)
            ids[service] = cid
    require({'cube', 'platform'} <= ids.keys(), 'missing base services')
    if not {'agent', 'egress'} & ids.keys():
        print('AI overlay absent')
        return
    require({'agent', 'egress'} <= ids.keys(), 'incomplete AI overlay')
    # With the overlay installed but disabled the agent exits 0. Inspect
    # just the boolean flag, never the rest of the container environment.
    disabled = docker('inspect', '-f', '{{.State.Status}} {{.State.ExitCode}}', ids['agent']) == 'exited 0'
    if disabled:
        flag = '{{range .Config.Env}}{{if eq . "AI_ENABLED=false"}}off{{end}}{{end}}'
        for service in ('agent', 'platform'):
            require(docker('inspect', '-f', flag, ids[service]) == 'off', 'unexpected agent exit')
    networks = {
        'agent-local': ['platform', 'cube', 'agent'],
        'agent-link': ['agent', 'egress'],
        'uplink': ['egress'],
    }
    # An AI delivery worker joins only the internal agent network. Ordinary
    # workers must stay off it. Read just the feature flag, never the credentials.
    callers = ['platform', 'agent', 'egress']
    if 'worker' in ids:
        scheduled = '{{range .Config.Env}}{{if eq . "CUBEBI_SCHEDULED_AI=true"}}on{{end}}{{end}}'
        if docker('inspect', '-f', scheduled, ids['worker']) == 'on':
            networks['agent-local'].append('worker')
            callers.append('worker')
    selector = ('{{range .Config.Env}}{{if eq . "CUBEBI_AI_PROVIDER=deepseek"}}D'
                '{{else if eq . "CUBEBI_AI_PROVIDER=anthropic"}}A'
                '{{else if eq . "CUBEBI_AI_PROVIDER=openai"}}O{{end}}{{end}}')
    providers = {docker('inspect', '-f', selector, ids[service]) for service in callers}
    require(providers in ({'D'}, {'A'}, {'O'}), 'missing or mismatched AI provider')
    for name, services in networks.items():
        actual = json.loads(docker('network', 'inspect', project + '_' + name))[0]
        require(actual['Driver'] == 'bridge' and actual['Internal'] == (name != 'uplink'),
                'unexpected network isolation for ' + name)
        expected = {ids[s] for s in services if not (disabled and s == 'agent')}
        require(set(actual['Containers'] or {}) == expected, 'unexpected members of ' + name)
    for service in ['agent', 'egress']:
        attached = docker('inspect', '-f', '{{range $key, $_ := .NetworkSettings.Networks}}{{$key}} {{end}}', ids[service])
        require(set(attached.split()) == {project + '_' + n for n, members in networks.items() if service in members},
                'unexpected network on ' + service)
        require(docker('inspect', '-f', '{{len .HostConfig.PortBindings}}', ids[service]) == '0',
                'published port on ' + service)
    if disabled:
        print('AI overlay isolated, agent disabled')
        return
    # Check the configured proxy from the agent against a reserved
    # invalid name. Even a broken proxy cannot send it to a real service.
    docker('exec', ids['agent'], 'node', '-e', """
      const net = require('node:net');
      if (process.env.NODE_USE_ENV_PROXY !== '1' || process.env.HTTPS_PROXY !== 'http://egress:8080') process.exit(1);
      const socket = net.connect(8080, 'egress', () =>
        socket.write('CONNECT example.invalid:443 HTTP/1.1\\r\\nHost: example.invalid\\r\\n\\r\\n'));
      const timeout = setTimeout(() => process.exit(1), 5000);
      let response = '';
      socket.on('data', chunk => { response += chunk; });
      socket.on('end', () => { clearTimeout(timeout); process.exit(response.startsWith('HTTP/1.1 403 ') ? 0 : 1); });
    """)
    print('AI overlay isolated and foreign CONNECT refused')

try:
    verify(sys.argv[1])
except (OSError, subprocess.CalledProcessError, ValueError, KeyError, TypeError, IndexError):
    sys.exit('verify-egress: failed to inspect AI networking or confirm proxy refusal')
PY
