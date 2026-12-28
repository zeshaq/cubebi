"""Check the active private HTTPS deployment. Called after slot binding."""
import argparse
import hashlib
import json
from pathlib import Path
import re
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


def verify(prefix, services, networks, *, smtp, directory_smtp, ai, port):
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
        wanted = {'8443/tcp': [{'HostIp': '127.0.0.1', 'HostPort': port}]} if service == 'https-entry' else {}
        require(bindings == wanted and ports == wanted, 'unexpected port bindings on ' + service)


def expected_migrations(folder):
    expected = {}
    for path in folder.iterdir():
        match = re.fullmatch(r'([0-9]{4})_([a-z0-9][a-z0-9_]*)[.]sql', path.name)
        require(match and match[1] != '0000' and match[1] not in expected and
                not path.is_symlink() and path.is_file(), 'invalid migration folder')
        expected[match[1]] = (match[2], hashlib.sha256(path.read_bytes()).hexdigest())
    require(expected, 'no migrations')
    return '\n'.join('|'.join((v, *expected[v])) for v in sorted(expected))


def expected_images(prefix, *, smtp, directory_smtp, ai):
    # Read the references from this installation, independently of running
    # containers. Compose can merge the overlays without resolving any secrets.
    files = ['docker-compose.yml', 'docker-compose.worker.yml', 'docker-compose.deliveries.yml']
    if ai:
        files += ['docker-compose.ai.yml', 'docker-compose.delivery-ai.yml']
    files += ['docker-compose.standalone-https.yml', 'docker-compose.isolated.yml']
    if smtp:
        files.append('docker-compose.isolated-smtp.yml')
    if directory_smtp:
        files.append('docker-compose.isolated-keycloak-smtp.yml')
    flags = [flag for name in files for flag in ('-f', name)]
    config = json.loads(docker('compose', '--env-file', '/dev/null', '-p', prefix, *flags,
                               'config', '--no-interpolate', '--no-path-resolution',
                               '--no-env-resolution', '--format', 'json'))
    return {name: service['image'] for name, service in config['services'].items()}


def verify_state(prefix, services, folder, images):
    """Read-only checks for an upgrade. Never load the installation environment."""
    once = {'realm', 'migrate', 'db-setup'}
    fmt = '{{.ID}} {{.Label "com.docker.compose.service"}}'
    probes = {'db', 'cube', 'platform', 'proxy', 'keycloak', 'worker',
              'https-entry', 'smtp-egress', 'directory-egress'}
    require(set(images) == set(services) | once, 'unexpected image inventory')
    rows = docker('ps', '-a', '--no-trunc', '--filter', 'label=com.docker.compose.project=' + prefix,
                  '--format', fmt)
    seen = set()
    for line in rows.splitlines():
        cid, service = line.split()
        require(service not in seen and (service in once or
                (service in services and services[service][0] == cid)), 'unexpected container')
        seen.add(service)
        fmt = ('{{.State.Status}} {{.State.ExitCode}} '
               '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} '
               '{{.Image}} {{.Config.Image}}')
        state, code, health, image, ref = docker('inspect', '-f', fmt, cid).split()
        if service in once:
            require((state, code) == ('exited', '0'), 'setup did not finish')
        else:
            require(state == 'running' and health in ('none', 'healthy'), 'service unavailable')
            require(service not in probes or health == 'healthy', 'missing health check')
        require(ref == images[service] and
                docker('image', 'inspect', '-f', '{{.Id}}', ref) == image, 'image drift')
    require(seen == set(services) | once, 'missing container')
    ledger = docker('exec', prefix + '-db', 'psql', '-X', '-w', '-U', 'cubebi_ops', '-d', 'bi_app',
                    '-At', '-v', 'ON_ERROR_STOP=1', '-c',
                    'SELECT version, name, checksum FROM public.schema_migrations ORDER BY version')
    require(ledger == expected_migrations(folder), 'migration drift')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('prefix')
    parser.add_argument('port')
    parser.add_argument('--smtp', action='store_true')
    parser.add_argument('--directory-smtp', action='store_true')
    parser.add_argument('--ai', action='store_true')
    parser.add_argument('--check-state', action='store_true')
    args = vars(parser.parse_args())
    prefix = args.pop('prefix')
    check_state = args.pop('check_state')
    try:
        services, networks = inspect(prefix)
        verify(prefix, services, networks, **args)
    except (OSError, subprocess.CalledProcessError, TypeError, KeyError, IndexError, ValueError):
        sys.exit('Standalone network check failed. Check running services, bridge membership and published ports.')
    print('Standalone network membership, internal bridges and single HTTPS loopback binding passed.')
    if check_state:
        try:
            verify_state(prefix, services, Path(__file__).resolve().parents[1] / 'platform/migrations',
                         expected_images(prefix, smtp=args['smtp'], directory_smtp=args['directory_smtp'], ai=args['ai']))
        except (OSError, subprocess.CalledProcessError, TypeError, KeyError, IndexError, ValueError):
            sys.exit('Standalone state check failed. Check setup exits, health, local images and migrations.')
        print('Setup exits, container states, local image IDs and application migration checksums passed.')
