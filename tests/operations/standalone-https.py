"""Browser flow on the synthetic copy made by scripts/test-standalone-https.sh."""
import html
import json
import os
import re
import secrets
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlencode, urljoin, urlsplit

project, root = sys.argv[1:3]
entry = 'https-entry' if sys.argv[3:] == ['--isolated'] else '127.0.0.1'
origin = 'https://reports.example.test:18450'
if not re.fullmatch(r'cubebi-https-[0-9a-f]{16}', project):
    sys.exit('Expected an isolated test project')


def check(ok, message):
    if not ok:
        sys.exit(message)


idle_browser = os.environ.get('CUBEBI_TEST_IDLE_BROWSER') if sys.argv[3:] == ['--browsers'] else None
if idle_browser is not None:
    check(idle_browser in ('chromium', 'firefox', 'webkit'),
          'CUBEBI_TEST_IDLE_BROWSER must be chromium, firefox or webkit')


if entry == 'https-entry':
    # Project labels and network metadata only. Never inspect container environments.
    def inspect(*args):
        return subprocess.check_output(['docker', *args], text=True).strip()

    for name in ('db', 'platform', 'keycloak', 'worker', 'proxy', 'https-entry', 'smtp-egress', 'directory-egress'):
        attached = inspect('inspect', '-f', '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}',
                           project + '-' + name).split()
        check(attached, 'No networks on ' + name)
        outside = [net for net in attached if inspect('network', 'inspect', '-f', '{{.Internal}}', net) != 'true']
        # The SMTP uplink in this rehearsal only reaches the internal TLS fixture.
        check(outside == ([project + '_front-port'] if name == entry else []), 'Unexpected route on ' + name)
    print('Only the loopback entry has an external bridge on the test copy', flush=True)


def request(url, form=None, csrf=None):
    url = urljoin(origin, url)
    check(urlsplit(url).scheme == 'https' and urlsplit(url).netloc == urlsplit(origin).netloc,
          'Sign-in left its origin')
    # No form values, session cookies or callback parameters in process arguments or diagnostics.
    options = ['url = ' + json.dumps(url)]
    if form is not None:
        options += ['data = ' + json.dumps(urlencode(form)), 'header = "Origin: ' + origin + '"']
    if csrf:
        options.append('header = ' + json.dumps('X-CSRF-Token: ' + csrf))
    result = subprocess.run([
        'docker', 'exec', '-i', project + '-proxy', 'curl', '-s', '--max-time', '10',
        '--connect-to', f'::{entry}:8443', '--cacert', '/run/tls/cert.pem',
        '-b', '/data/test.jar', '-c', '/data/test.jar', '-D', '-', '-K', '-',
    ], input='\n'.join(options) + '\n', text=True, capture_output=True)
    check(result.returncode == 0, 'HTTPS request failed')
    headers, _, body = result.stdout.partition('\n\n')
    status = int(headers.split()[1])
    check('strict-transport-security: max-age=31536000' in headers.lower(), 'Missing HSTS')
    return status, headers, body


for path in ('/auth/admin/', '/auth/realms/master/', '/auth/realms/cubebi/protocol/openid-connect/token'):
    check(request(path)[0] == 404, 'Unexpected public Keycloak route')
check(request('/api/admin/people')[0] == 401, 'Anonymous directory access')
password = next(line.split('=', 1)[1] for line in (Path(root) / '.env').read_text().splitlines()
                if line.startswith('CUBEBI_FIRST_ADMIN_PASSWORD='))
new = secrets.token_hex(20) + 'Pass1!'
page = request('/api/auth/login')
for expected, form in [('kc-form-login', {'username': 'owner', 'password': password, 'credentialId': ''}),
                       ('kc-passwd-update-form', {'password-new': new, 'password-confirm': new}),
                       ('kc-update-profile-form', {'username': 'owner', 'email': 'owner@example.invalid', 'firstName': 'CubeBI', 'lastName': 'Owner'}),
                       (None, None)]:
    for _ in range(8):
        status, headers, body = page
        if status not in (302, 303) or '__Host-cubebi_session=' in headers:
            break
        location = re.search(r'(?im)^location: (.+)$', headers)
        check(location, 'Missing redirect')
        page = request(location[1])
    if expected:
        tag = next((s for s in re.findall(r'<form\b[^>]*>', body) if f'id="{expected}"' in s), '')
        action = re.search(r'action="([^"]+)"', tag)
        check(status == 200 and action, f'Expected {expected} form (status {status})')
        page = request(html.unescape(action[1]), form)
check(status == 302 and '__Host-cubebi_session=' in headers, 'Expected HTTPS session at callback')
status, _, body = request('/api/me')
check(status == 200, 'Missing session')
me = json.loads(body)
check(me['role'] == 'admin' and me['username'] == 'owner', 'Wrong identity')
status, _, body = request('/api/admin/people/' + me['sub'])
check(status == 200 and 'consoleUrl' not in json.loads(body), 'Local directory read failed')
print('HTTPS login, required password change, callback and private directory passed', flush=True)

# Use the worker image and its actual settings without adding or dispatching any schedules.
probe = """
import { rootCertificates } from 'node:tls';
import { loadProvider } from './dist/config.js';
import { directoryFetch } from './dist/directoryTransport.js';
import { resolveOwner } from './dist/jobs/owner.js';
const { CUBEBI_PUBLIC_URL: publicUrl, KEYCLOAK_PUBLIC_URL: keycloakPublicUrl, KEYCLOAK_URL: keycloakUrl } = process.env;
const { provider } = loadProvider(process.env, {publicUrl, keycloakPublicUrl, keycloakUrl}, '');
const config = {keycloakUrl, directoryClientSecret: process.env.KEYCLOAK_DIRECTORY_CLIENT_SECRET};
const unrelated = directoryFetch({...provider, caCertificates: rootCertificates[0]});
let refused = false;
try {
  await resolveOwner(config, process.argv[2], AbortSignal.timeout(10000), unrelated);
} catch (error) {
  refused = error.message === 'Owner unavailable';
}
if (!refused) process.exit(1);
const owner = await resolveOwner(config, process.argv[2], AbortSignal.timeout(10000), directoryFetch(provider));
if (owner.userSub !== process.argv[2] || provider.issuer !== publicUrl + '/auth/realms/cubebi') process.exit(1);
"""
result = subprocess.run(['docker', 'exec', '-i', project + '-worker', 'node', '--input-type=module', '-', me['sub']],
                        input=probe, text=True, capture_output=True)
check(result.returncode == 0, 'Worker directory lookup failed')
check(request('/api/auth/logout', {})[0] == 403, 'Missing CSRF should fail')
check(request('/api/me')[0] == 200, 'Refused logout changed session')
check(request('/api/auth/logout', {}, me['csrfToken'])[0] == 200, 'Sign-out failed')
check(request('/api/me')[0] == 401, 'Session survived sign-out')
print('Worker identity, CSRF refusal and sign-out passed')

if sys.argv[3:] == ['--browsers']:
    # Only provision an additional identity inside the disposable internal network.
    internal = subprocess.check_output(
        ['docker', 'network', 'inspect', project, '-f', '{{.Internal}}'], text=True).strip()
    check(internal == 'true', 'Expected a private test network')
    viewer = secrets.token_hex(20) + 'Pass1!'
    account = {'username': 'viewer', 'enabled': True, 'email': 'viewer@example.invalid',
               'emailVerified': True, 'firstName': 'Test', 'lastName': 'Viewer',
               'attributes': {'country': ['Germany']}, 'realmRoles': ['viewer', 'default-roles-cubebi'],
               'credentials': [{'type': 'password', 'temporary': False, 'value': viewer}]}
    admin = next(line.split('=', 1)[1] for line in (Path(root) / '.env').read_text().splitlines()
                 if line.startswith('KEYCLOAK_ADMIN_PASSWORD='))
    seed = """
set -eu
umask 077
cli=/opt/keycloak/bin/kcadm.sh
"$cli" config credentials --config /tmp/fixture.config --server http://keycloak:8080/auth \
  --realm master --user admin </dev/null
unset KC_CLI_PASSWORD
"$cli" create partialImport -r cubebi -f - --config /tmp/fixture.config
"""
    seeded = subprocess.run([
        'docker', 'run', '--rm', '-i', '--pull', 'never', '--network', project, '--read-only',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,mode=1777,size=64m',
        '-e', 'KC_CLI_PASSWORD', '--entrypoint', '/bin/bash', project + '-realm:local', '-c', seed,
    ], input=json.dumps({'ifResourceExists': 'FAIL', 'users': [account]}), text=True, capture_output=True,
        env={**os.environ, 'KC_CLI_PASSWORD': admin}, timeout=75)
    check(seeded.returncode == 0, 'Could not provision browser viewer')
    # No mount of the settings, trust-store directory or private keys. The browser
    # uses two temporary identities, passed only over stdin.
    mounts = {
        Path(root) / 'issuer.crt': '/etc/ssl/certs/ca-certificates.crt',
        Path(root) / 'driver.mjs': '/app/driver.mjs',
        Path(root) / 'browser-session.mjs': '/app/browser-session.mjs',
    }
    browser = subprocess.run([
        'docker', 'run', '--rm', '-i', '--init', '--pull', 'never', '--network', project,
        '--add-host', 'reports.example.test:127.0.0.1', '--read-only', '--cap-drop', 'ALL',
        '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,mode=1777,size=1g',
        '--shm-size', '512m', '--memory', '2g', '--pids-limit', '512',
        *(arg for path, target in mounts.items() for arg in ('-v', f'{path}:{target}:ro')),
        project + '-browser:local', 'timeout', '2150' if idle_browser else '180', 'node', 'browser-session.mjs',
        *([idle_browser] if idle_browser else []),
    ], input=json.dumps({'owner': new, 'viewer': viewer}), text=True)
    check(browser.returncode == 0, 'Browser sign-in checks failed')
