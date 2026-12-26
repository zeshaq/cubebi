import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('backup binds the copy, keeps files private and refuses unsafe restores before running commands', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cubebi-rehearsal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['bin', 'scripts', 'docs/runbooks', 'cube']) mkdirSync(join(root, dir), { recursive: true });
  for (const file of ['scripts/backup-retention.py', 'scripts/backup.sh', 'scripts/restore.sh', 'scripts/backup-common.sh', 'scripts/slots.sh',
    'docs/runbooks/backup-restore.md']) copyFileSync(new URL('../../' + file, import.meta.url), join(root, file));
  for (const file of ['.env', 'scripts/verify.sh', 'docker-compose.yml', 'cube/model']) writeFileSync(join(root, file), 'fixture');
  // No fallback to a host Docker client even if the stub cannot execute.
  const bin = join(root, 'bin');
  for (const command of 'bash dirname basename env awk git tar gzip stat find flock mkdir chmod cat cmp sha256sum python3'.split(' ')) {
    symlinkSync(execFileSync('/bin/sh', ['-c', 'command -v ' + command], { encoding: 'utf8' }).trim(), join(bin, command));
  }
  const setDay = day => writeFileSync(join(bin, 'date'), '#!/bin/bash\necho 2026120' + day + 'T020000Z\n', { mode: 0o700 });
  setDay(1);
  writeFileSync(join(bin, 'docker'), `#!/bin/bash
case "$*" in
  "container inspect "*cubebi-rb-db) echo "cubebi-rb|$PWD";;
  "ps "*) if [[ -f worker ]]; then echo 'cubebi-rb-worker|cubebi-rb|worker'; fi;;
  "exec cubebi-rb-db pg_dump "*) echo fixture;;
  "exec -i cubebi-rb-db pg_restore --list") cat >/dev/null;;
  *) exit 42;;
esac
`, { mode: 0o700 });
  function run(name, args, overrides = {}) {
    return spawnSync('/bin/bash', ['scripts/' + name + '.sh', ...args], { cwd: root, encoding: 'utf8',
      env: { HOME: root, PATH: bin, CUBEBI_SLOT: '0', ...overrides } });
  }
  assert.match(run('backup', ['--live']).stderr, /rehearsal export/);
  assert.match(run('backup', [], { CUBEBI_SLOT: '7' }).stderr, /slot: refused/);
  assert.match(run('backup', [], { COMPOSE_FILE: 'other' }).stderr, /unset COMPOSE_FILE/);
  const backup = run('backup', []);
  assert.equal(backup.status, 0, backup.stderr);
  const stamp = backup.stdout.match(/Stamp: (\S+)/)[1];
  const file = (name) => join(root, 'backups', name);
  for (const name of ['bi_app-' + stamp + '.dump', 'keycloak-' + stamp + '.dump', 'env-' + stamp,
    'source-' + stamp + '.tar.gz', 'SHA256SUMS-' + stamp]) assert.equal(statSync(file(name)).mode & 0o777, 0o600);
  assert.match(run('backup', ['--scheduled', '1']).stderr, /usage/);
  for (const day of [2, 3, 4]) {
    setDay(day);
    const result = run('backup', ['--scheduled', '2']);
    assert.equal(result.status, 0, result.stderr);
  }
  assert.ok(existsSync(file('SHA256SUMS-' + stamp)), 'manual backup survives rotation');
  assert.ok(!existsSync(file('scheduled-' + stamp)));
  assert.ok(!existsSync(file('SHA256SUMS-20261202T020000Z-nogit')));
  assert.ok(existsSync(file('scheduled-20261203T020000Z-nogit')));
  assert.ok(existsSync(file('scheduled-20261204T020000Z-nogit')));
  assert.match(run('restore', ['bi_app', stamp]).stderr, /usage/);
  assert.match(run('restore', ['--confirm', 'bi_app', '../other']).stderr, /invalid backup stamp/);
  const args = ['--confirm', 'bi_app', stamp];
  writeFileSync(join(root, 'worker'), 'running');
  assert.match(run('restore', args).stderr, /stop the optional worker/);
  writeFileSync(file('env-' + stamp), 'changed');
  assert.match(run('restore', args).stderr, /integrity check failed/);
  rmSync(file('env-' + stamp));
  symlinkSync('../.env', file('env-' + stamp));
  assert.match(run('restore', args).stderr, /regular file/);
});
