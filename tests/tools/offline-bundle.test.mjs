import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Black-box tests for scripts/install.sh as shipped in an offline bundle: the script copied to the
// bundle root as install.sh, beside SHA256SUMS, VERSION, images.tar and the Compose/scripts trees.
// Only fake docker / seed / verify / init-env / openssl run: no real Docker, network or host env.

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const sha256 = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const write = (p, text, mode = 0o644) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); fs.chmodSync(p, mode); };

const FAKE_DOCKER = `#!/usr/bin/env bash
printf 'docker %s\\n' "$*" >> "$FAKE_LOG"
case "$1" in
  image) [ "$2" = inspect ] && exit 1; [ "$2" = load ] && [ "\${FAKE_FAIL_LOAD:-}" = 1 ] && exit 1 ;;
  compose) for a in "$@"; do [ "$a" = up ] && [ "\${FAKE_FAIL_UP:-}" = 1 ] && exit 1; done ;;
esac
exit 0
`;
const FAKE_OPENSSL = `#!/usr/bin/env bash
[ "$1" = rand ] && [ "$2" = -hex ] || exit 1
for _ in $(seq 1 $((2 * $3))); do printf a; done; printf '\\n'
`;
const FAKE_INIT_ENV = `#!/usr/bin/env bash
printf 'init-env %s\\n' "$*" >> "$FAKE_LOG"
[ ! -e .env ] || { echo 'init-env: .env already exists' >&2; exit 1; }
umask 077
grep -oE '^[A-Z][A-Z0-9_]*=' .env.example | tr -d '=' | while read -r k; do printf '%s=fake-secret-%s\\n' "$k" "$k"; done > .env
chmod 600 .env
`;
const fakeStep = (name, failVar) => `#!/usr/bin/env bash
printf '%s\\n' '${name}' >> "$FAKE_LOG"
[ "\${${failVar}:-}" = 1 ] && exit 1
exit 0
`;

function makeBundle(t, { mutate } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cubebi-offline-bundle-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bundle = path.join(root, 'bundle'), bin = path.join(root, 'bin');
  const log = path.join(root, 'calls.log');
  fs.mkdirSync(bundle);
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(path.join(root, 'home'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
  fs.writeFileSync(log, '');

  write(path.join(bin, 'docker'), FAKE_DOCKER, 0o755);
  write(path.join(bin, 'docker-compose'), FAKE_DOCKER, 0o755);
  write(path.join(bin, 'openssl'), FAKE_OPENSSL, 0o755);
  fs.copyFileSync(path.join(repo, 'scripts', 'install.sh'), path.join(bundle, 'install.sh'));
  fs.chmodSync(path.join(bundle, 'install.sh'), 0o755);
  fs.copyFileSync(path.join(repo, '.env.example'), path.join(bundle, '.env.example'));
  write(path.join(bundle, 'VERSION'), '1.0.0-test\n');
  write(path.join(bundle, 'images.tar'), 'fake images\n');
  write(path.join(bundle, 'docker-compose.yml'), 'services: {}\n');
  write(path.join(bundle, 'scripts', 'init-env.sh'), FAKE_INIT_ENV, 0o755);
  write(path.join(bundle, 'scripts', 'seed-users.sh'), fakeStep('seed', 'FAKE_SEED_FAIL'), 0o755);
  write(path.join(bundle, 'scripts', 'seed-demo.sh'), fakeStep('seed', 'FAKE_SEED_FAIL'), 0o755);
  write(path.join(bundle, 'scripts', 'verify.sh'), fakeStep('verify', 'FAKE_VERIFY_FAIL'), 0o755);

  write(path.join(bundle, 'REVISION'), 'a'.repeat(40) + '\n');
  write(path.join(bundle, 'IMAGES'), 'cubebi-build-abc-platform:local cubebi-platform:local\n');
  write(path.join(bundle, 'docker-compose.docs.yml'), 'services: {}\n');
  const entries = ['REVISION','IMAGES','docker-compose.docs.yml','install.sh', 'VERSION', 'images.tar', 'docker-compose.yml', '.env.example',
    'scripts/init-env.sh', 'scripts/seed-users.sh', 'scripts/seed-demo.sh', 'scripts/verify.sh'];
  write(path.join(bundle, 'SHA256SUMS'),
    entries.sort().map((e) => `${sha256(path.join(bundle, e))}  ./${e}\n`).join(''));
  if (mutate) mutate(bundle);
  const run = (extra = {}) => {
    const env = { PATH: `${bin}${path.delimiter}${process.env.PATH}`, HOME: path.join(root, 'home'),
      TMPDIR: path.join(root, 'tmp'), FAKE_LOG: log, LC_ALL: 'C', ...extra };
    const r = spawnSync(path.join(bundle, 'install.sh'), [], { cwd: bundle, env, encoding: 'utf8' });
    return { ...r, calls: fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) };
  };
  return { root, bundle, log, run };
}
const at = (calls, re) => calls.findIndex((c) => re.test(c));
const noSeedOrVerify = (calls) => assert.equal(at(calls, /^(seed|verify)\b/), -1, `no seed/verify in ${calls}`);

test('happy path: checksums, loads images, starts, seeds then verifies, writes a private .env', (t) => {
  const { bundle, run } = makeBundle(t);
  const r = run();
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const load = at(r.calls, /^docker image load\b/), up = at(r.calls, /^docker compose\b.*\bup\b/);
  const seed = at(r.calls, /^seed\b/), verify = at(r.calls, /^verify\b/);
  assert.ok(load >= 0 && load < up && up < seed && seed < verify, `order in ${r.calls}`);
  assert.match(r.calls[up], /--no-build --pull never/);
  const envFile = path.join(bundle, '.env');
  assert.equal(fs.statSync(envFile).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(envFile, 'utf8'), /^[A-Z][A-Z0-9_]*=.+\n/m);
});

test('tampered images.tar is refused before docker, .env or seeding', (t) => {
  const { bundle, run } = makeBundle(t, { mutate: (b) => fs.appendFileSync(path.join(b, 'images.tar'), 'tampered') });
  const r = run();
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}\n${r.stderr}`, /sha256|checksum|FAILED/i);
  assert.deepEqual(r.calls, []);
  assert.equal(fs.existsSync(path.join(bundle, '.env')), false);
});

test('tampered VERSION is refused before docker, .env or seeding', (t) => {
  const { bundle, run } = makeBundle(t, { mutate: (b) => fs.writeFileSync(path.join(b, 'VERSION'), '9.9.9\n') });
  const r = run();
  assert.notEqual(r.status, 0);
  assert.deepEqual(r.calls, []);
  assert.equal(fs.existsSync(path.join(bundle, '.env')), false);
});

test('an existing .env is refused unchanged, before docker or seeding', (t) => {
  const { bundle, run } = makeBundle(t);
  const envFile = path.join(bundle, '.env');
  write(envFile, 'SENTINEL=keep-me\n', 0o600);
  const r = run();
  assert.notEqual(r.status, 0);
  assert.equal(fs.readFileSync(envFile, 'utf8'), 'SENTINEL=keep-me\n');
  assert.deepEqual(r.calls, []);
});

test('a failed image load stops before start, seeding and verification', (t) => {
  const { run } = makeBundle(t);
  const r = run({ FAKE_FAIL_LOAD: '1' });
  assert.notEqual(r.status, 0);
  assert.ok(at(r.calls, /^docker image load\b/) >= 0);
  assert.equal(at(r.calls, /^docker compose\b.*\bup\b/), -1);
  noSeedOrVerify(r.calls);
});

test('a failed start stops before seeding and verification', (t) => {
  const { run } = makeBundle(t);
  const r = run({ FAKE_FAIL_UP: '1' });
  assert.notEqual(r.status, 0);
  assert.ok(at(r.calls, /^docker compose\b.*\bup\b/) >= 0);
  noSeedOrVerify(r.calls);
});

test('a failed seed stops before verification', (t) => {
  const { run } = makeBundle(t);
  const r = run({ FAKE_SEED_FAIL: '1' });
  assert.notEqual(r.status, 0);
  assert.ok(at(r.calls, /^seed\b/) >= 0);
  assert.equal(at(r.calls, /^verify\b/), -1);
});

test('a failed verification fails the install', (t) => {
  const { run } = makeBundle(t);
  const r = run({ FAKE_VERIFY_FAIL: '1' });
  assert.notEqual(r.status, 0);
  assert.ok(at(r.calls, /^seed\b/) < at(r.calls, /^verify\b/));
});
