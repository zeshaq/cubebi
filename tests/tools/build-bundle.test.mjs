import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const read = path => readFileSync(path, 'utf8');
const pins = {
  postgres: 'postgres:17@sha256:' + 'a'.repeat(64),
  store: 'cubejs/cubestore:v1.2.3@sha256:' + 'b'.repeat(64),
};
const local = name => `cubebi-${name}:local`;
const yaml = names => 'services:\n' + names.map(name =>
  `  ${name}:\n    image: ${pins[name] ?? local(name)}\n`).join('');

// Read the actual temporary Compose inputs. Record every call, including cleanup.
const docker = `#!/usr/bin/env bash
set -eu
echo "$*" >> "$LOG"
case "$1 $2" in
  "compose -p")
    prefix=$3
    shift 3
    while [[ $1 == -f ]]; do
      while read -r field image; do
        [[ $field == image: ]] || continue
        if [[ $image == cubejs/cubestore:* ]]; then
          case "$MODE" in
            mismatched) image=\${image/v1.2.3/v1.2.4} ;;
            floating) image=\${image/v1.2.3/latest} ;;
          esac
        fi
        if [[ $MODE == wrongbase && $image == "$prefix-proxy:local" ]]; then
          image="$prefix-other:local"
        elif [[ $image == "$prefix-agent:local" ]]; then
          case "$MODE" in
            missing) continue ;;
            replacement) image="$prefix-other:local" ;;
          esac
        fi
        if [[ $image == "$prefix-platform:local" || $image == "$prefix-cube:local" ]]; then echo "$image"; fi
        echo "$image"
      done < "$2"
      shift 2
    done
    if [[ $MODE == extra ]]; then echo "$prefix-other:local"; fi
    [[ "$*" == "config --images" || "$*" == build ]] ;;
  "image inspect") [[ $MODE == occupied && $3 == *-egress:local ]] ;;
  "image save") file=$4; shift 4; printf '%s\\n' "$@" > "$file" ;;
  "image rm"|"pull "*|"tag "*) ;;
  *) exit 1 ;;
esac
`;

test('bundle profiles build committed sources with isolated image tags', t => {
  const root = mkdtempSync(join(tmpdir(), 'bundle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  const log = join(root, 'calls');
  const env = {
    PATH: root + ':' + process.env.PATH, HOME: root, TMPDIR: join(root, 'tmp'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', LOG: log,
  };
  mkdirSync(env.TMPDIR);
  writeFileSync(join(root, 'docker'), docker, { mode: 0o700 });
  function put(path, content = 'committed\n') {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), content, { mode: 0o700 });
  }
  writeFileSync(join(root, 'cosign'), `#!/bin/bash
echo "cosign $*" >> "$LOG"
[[ "$MODE" != badcube && ( "$MODE" != badstore || "$*" != *cubestore* ) ]]
`, { mode: 0o700 });
  const cube = 'cubejs/cube:v1.2.3@sha256:' + 'c'.repeat(64);
  put('cube/Dockerfile', 'FROM ' + cube + '\n');
  const base = ['postgres', 'store', 'db-setup', 'cube', 'keycloak', 'platform', 'proxy', 'realm', 'docs'];
  const ai = ['agent', 'egress'];
  for (const name of [...base.slice(2), ...ai, 'web', 'db']) put(name + '/source');
  for (const name of ['CHANGELOG.md', 'VERSION', 'LICENSE', 'THIRD-PARTY.md', '.env.example',
    'scripts/install.sh', 'agents/default.yml']) put(name);
  for (const name of ['pilot', 'worker', 'deliveries', 'alerts', 'standalone-https', 'isolated', 'isolated-smtp', 'isolated-keycloak-smtp', 'delivery-ai'])
    put(`docker-compose.${name}.yml`, 'services: {}\n');
  put('docker-compose.yml', yaml(base.slice(0, -1)));
  put('docker-compose.docs.yml', yaml(['docs']));
  const overlay = yaml(ai).replace('  egress:', '    environment:\n      AI_ENABLED: ${AI_ENABLED:-false}\n  egress:');
  put('docker-compose.ai.yml', overlay);
  put('scripts/init-env.sh', '#!/bin/bash\necho generated > .env\n');
  copyFileSync(new URL('../../scripts/build-bundle.sh', import.meta.url), join(repo, 'scripts/build-bundle.sh'));
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=Test', '-c',
    'user.email=test@example.invalid', 'commit', '-qm', 'fixture']]) {
    const result = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
  for (const path of ['.env', 'agents/.env', 'agents/default.yml', 'docker-compose.ai.yml'])
    put(path, 'workstation\n');

  function build(mode, withAI, flags = [], expected = ['base', 'ai'].includes(mode) ? 0 : 1) {
    const out = join(root, mode);
    writeFileSync(log, '');
    const result = spawnSync('bash', ['scripts/build-bundle.sh', ...(withAI ? ['--with-ai'] : []), ...flags, out],
      { cwd: repo, env: { ...env, MODE: mode }, encoding: 'utf8' });
    assert.equal(result.status, expected, result.stderr);
    assert.deepEqual(readdirSync(env.TMPDIR), []);
    assert.ok(!readdirSync(root).some(name => name.startsWith('.bundle.')));
    return { out, calls: read(log).trim().split('\n') };
  }

  const prefixes = new Set();
  for (const withAI of [false, true]) {
    const { out, calls } = build(withAI ? 'ai' : 'base', withAI);
    const names = withAI ? [...base, ...ai] : base;
    assert.equal(read(join(out, 'docker-compose.alerts.yml')), 'services: {}\n');
    const prefix = calls[0].split(' ')[2];
    assert.match(prefix, /^cubebi-build-[a-f0-9]{12}-[a-z0-9]+$/);
    assert.ok(!prefixes.has(prefix));
    prefixes.add(prefix);
    const tag = name => `${prefix}-${name}:local`;
    const compose = `compose -p ${prefix} -f docker-compose.yml -f docker-compose.docs.yml` +
      (withAI ? ' -f docker-compose.ai.yml' : '');
    assert.deepEqual(calls.filter(c => c.startsWith('compose ')), [compose + ' config --images', compose + ' build']);
    const lines = file => read(join(out, file)).trim().split('\n').sort();
    assert.deepEqual(lines('IMAGES'), names.map(n => `${tag(n)} ${local(n)}`).sort());
    assert.deepEqual(lines('images.tar'), names.map(tag).sort());
    assert.deepEqual(calls.filter(c => c.startsWith('image rm ')).sort(), names.map(n => 'image rm ' + tag(n)).sort());
    assert.deepEqual(calls.filter(c => c.startsWith('tag ')).sort(),
      Object.keys(pins).map(n => `tag ${pins[n]} ${tag(n)}`).sort());
    assert.equal(read(join(out, 'docker-compose.yml')), yaml(base.slice(0, -1))
      .replace(pins.postgres, local('postgres')).replace(pins.store, local('store')));
    assert.equal(read(join(out, 'docker-compose.docs.yml')), yaml(['docs']));
    for (const file of ['.env', 'agents/.env', 'agent', 'egress']) assert.ok(!existsSync(join(out, file)));
    for (const file of ['docker-compose.isolated.yml', 'docker-compose.isolated-smtp.yml', 'docker-compose.isolated-keycloak-smtp.yml'])
      assert.equal(read(join(out, file)), 'services: {}\n');
    for (const file of ['docker-compose.ai.yml', 'docker-compose.delivery-ai.yml', 'agents'])
      assert.equal(existsSync(join(out, file)), withAI);
    if (withAI) {
      assert.equal(read(join(out, 'docker-compose.ai.yml')), overlay);
      assert.equal(read(join(out, 'agents/default.yml')), 'committed\n');
      assert.match(read(join(out, 'SHA256SUMS')), /  \.\/agents\/default\.yml\n/);
    }
  }
  for (const mode of ['wrongbase', 'missing', 'extra', 'replacement', 'occupied']) {
    const { out, calls } = build(mode, mode !== 'wrongbase');
    assert.ok(!existsSync(out), mode);
    if (mode !== 'occupied') assert.equal(calls.length, 1, mode);
    else {
      const inspected = calls.filter(c => c.startsWith('image inspect cubebi-build-'));
      assert.match(inspected.at(-1), /-egress:local$/);
      assert.deepEqual(calls.filter(c => c.startsWith('image rm ')),
        inspected.slice(0, -1).map(c => c.replace('inspect', 'rm')));
    }
  }
  const key = join(root, 'vendor.pem');
  writeFileSync(key, 'test fixture');
  const keyFlags = ['--release', '--cube-key', key];
  const idFlags = ['--release', '--cube-identity', 'https://issuer.example', 'vendor@example.test'];
  for (const [mode, flags, trust] of [
    ['key', keyFlags, '--key ' + key],
    ['identity', idFlags, '--certificate-oidc-issuer https://issuer.example --certificate-identity vendor@example.test'],
  ]) {
    const { calls, out } = build(mode, true, flags, 0);
    assert.deepEqual(calls.slice(1, 3), [cube, pins.store].map(ref =>
      'cosign verify ' + trust + ' docker.io/' + ref.replace(/:[^@]+@/, '@')));
    assert.ok(!existsSync(join(out, 'vendor.pem')));
  }
  const signed = ['--release', '--cube-provenance'];
  const proof = build('provenance', true, signed, 0);
  const policy = 'cosign verify-attestation --type https://slsa.dev/provenance/v1' +
    ' --certificate-oidc-issuer https://token.actions.githubusercontent.com' +
    ' --certificate-identity https://github.com/cube-js/cube/.github/workflows/publish.yml@refs/tags/v1.2.3';
  assert.deepEqual(proof.calls.slice(1, 3), [cube, pins.store].map(ref =>
    policy + ' docker.io/' + ref.replace(/:[^@]+@/, '@')));
  for (const [mode, flags, status] of [
    ['badcube', signed, 1], ['badstore', signed, 1],
    ['mismatched', signed, 1], ['floating', signed, 1],
    ['extra-identity', [...signed, 'unexpected'], 2],
    ['badcube', keyFlags, 1], ['badstore', idFlags, 1], ['untrusted', ['--release'], 2],
    ['unknown-key', ['--release', '--cube-key', key + '.absent'], 2],
  ]) {
    const { calls, out } = build(mode, true, flags, status);
    assert.ok(!existsSync(out));
    if (mode === "mismatched" || mode === "floating") assert.ok(!calls.some(c => c.startsWith("cosign ")));
    assert.ok(!calls.some(c => /^(image |tag |pull )| build$/.test(c)));
  }
});
