"""Check the active private HTTPS deployment. Called after slot binding."""
import argparse
import json
import subprocess
import sys


def require(condition, message):
    if not condition:
        raise ValueError(message)


def docker(*args):
    return subprocess.check_output(['docker', *args], text=True, stderr=subprocess.DEVNULL).strip()


def inspect(prefix):
    project_label = '{{index .Config.Labels "com.docker.compose.project"}}'
    require(docker('inspect', '-f', project_label, prefix + '-db') == prefix, 'unexpected project')
    rows = docker('ps', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + prefix,
                  '--format', '{{.ID}} {{.Label "com.docker.compose.service"}}')
    services, networks = {}, {}
    # Do not collect container environments, mounts or health logs.
    fmt = '{{json .NetworkSettings.Networks}}\n{{json .HostConfig.PortBindings}}\n{{json .NetworkSettings.Ports}}'
    for line in rows.splitlines():
        cid, service = line.split()
        require(service not in services, 'duplicate running service')
        links, bindings, ports = map(json.loads, docker('inspect', '-f', fmt, cid).splitlines())
        services[service] = (cid, set(links), bindings or {}, {k: v for k, v in (ports or {}).items() if v})
        for name in links:
            if name not in networks:
                data = json.loads(docker('network', 'inspect', name))[0]
                require(data['Driver'] == 'bridge', 'expected bridge networks only')
                networks[name] = (data['Internal'], set(data['Containers'] or {}))
    return services, networks


def verify(prefix, services, networks, *, smtp, directory_smtp, ai):
    base = {'db', 'cubestore', 'cube', 'cube-refresh', 'platform', 'keycloak', 'worker', 'proxy'}
    groups = {prefix + '-net': (True, base)}

    def link(name, *members, internal=True):
        groups[prefix + '_' + name] = (internal, set(members))

    link('front-link', 'https-entry', 'proxy')
    link('front-port', 'https-entry', internal=False)
    if smtp:
        link('smtp-link', 'worker', 'smtp-egress')
        link('smtp-uplink', 'smtp-egress', internal=False)
    if directory_smtp:
        link('directory-mail', 'keycloak', 'directory-egress')
        link('directory-uplink', 'directory-egress', internal=False)
    if ai:
        link('agent-local', 'agent', 'worker', 'platform', 'cube')
        link('agent-link', 'agent', 'egress')
        link('uplink', 'egress', internal=False)

    require(set(services) == set().union(*(members for _, members in groups.values())),
            'running services differ from the requested profile')
    require(set(networks) == set(groups), 'unexpected network set')
    for name, (internal, members) in groups.items():
        require(networks[name] == (internal, {services[member][0] for member in members}),
                'unexpected isolation or members on ' + name)
    for service, (_, attached, bindings, ports) in services.items():
        expected = {name for name, (_, members) in groups.items() if service in members}
        require(attached == expected, 'unexpected networks on ' + service)
        wanted = {'8443/tcp': [{'HostIp': '127.0.0.1', 'HostPort': '18450'}]} if service == 'https-entry' else {}
        require(bindings == wanted and ports == wanted, 'unexpected port bindings on ' + service)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('prefix')
    parser.add_argument('--smtp', action='store_true')
    parser.add_argument('--directory-smtp', action='store_true')
    parser.add_argument('--ai', action='store_true')
    args = vars(parser.parse_args())
    prefix = args.pop('prefix')
    try:
        verify(prefix, *inspect(prefix), **args)
    except (OSError, subprocess.CalledProcessError, TypeError, KeyError, IndexError, ValueError):
        sys.exit('Standalone network check failed. Check running services, bridge membership and published ports.')
    print('Standalone network membership, internal bridges and single HTTPS loopback binding passed.')
