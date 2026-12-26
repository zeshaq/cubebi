import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/backup-retention.py', import.meta.url));
const [old, middle, fresh, later] = [1, 2, 3, 4].map(day => `2026120${day}T120000Z-nogit`);

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'backup-retention-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'backups');
  mkdirSync(dir, { mode: 0o700 });
  const path = name => join(dir, name);
  const write = (name, data) => writeFileSync(path(name), data, { mode: 0o600 });
  function backup(stamp) {
    const names = [`bi_app-${stamp}.dump`, `keycloak-${stamp}.dump`, `env-${stamp}`, `source-${stamp}.tar.gz`];
    const manifest = names.map(name => {
      write(name, name);
      return `${createHash('sha256').update(name).digest('hex')}  backups/${name}\n`;
    }).join('');
    write(`SHA256SUMS-${stamp}`, manifest);
    return [...names, `SHA256SUMS-${stamp}`];
  }
  function run(stamp, keep = '2', success = true) {
    const result = spawnSync('/bin/bash', ['-c', 'exec 9<backups && flock -n 9 && exec python3 -I "$@"', 'test', script, stamp, keep], { cwd, encoding: 'utf8' });
    assert.ifError(result.error);
    if (success) assert.equal(result.status, 0, result.stderr);
    else assert.ok(result.status > 0, result.stderr);
  }
  function snapshot(names = readdirSync(dir)) {
    return Object.fromEntries(names.map(name => {
      const file = path(name);
      return [name, lstatSync(file).isSymbolicLink() ? readlinkSync(file) : readFileSync(file)];
    }));
  }
  return { backup, path, write, run, snapshot };
}

test('prunes only the oldest scheduled set and preserves manual and partial backups', t => {
  const { backup, write, run, snapshot } = fixture(t);
  backup(old);
  run(old);
  const manual = backup('20261129T120000Z-nogit');
  const partial = 'bi_app-20261130T120000Z-nogit.dump';
  write(partial, 'partial');
  const retained = backup(middle);
  run(middle);
  const newest = backup(fresh);
  const before = snapshot([...manual, partial, ...retained, `scheduled-${middle}`, ...newest]);
  run(fresh);
  const after = snapshot();
  assert.ok(after[`scheduled-${fresh}`]);
  delete after[`scheduled-${fresh}`];
  assert.deepEqual(after, before);
});

for (const [reason, damage] of [
  ['damaged older dump', ({ write }) => write(`bi_app-${old}.dump`, 'changed')],
  ['non-private fresh artifact', ({ path }) => chmodSync(path(`env-${fresh}`), 0o644)],
  ['reordered fresh manifest', ({ path, write }) => {
    const name = `SHA256SUMS-${fresh}`;
    write(name, readFileSync(path(name), 'utf8').trimEnd().split('\n').reverse().join('\n') + '\n');
  }],
  ['symlink to matching content', ({ path }) => {
    const file = path(`env-${old}`);
    renameSync(file, path('target'));
    symlinkSync('target', file);
  }],
]) {
  test(`no deletion with ${reason}`, t => {
    const f = fixture(t);
    for (const stamp of ['20261130T120000Z-nogit', old, middle]) {
      f.backup(stamp);
      f.run(stamp, '3');
    }
    f.backup(fresh);
    damage(f);
    const before = f.snapshot();
    f.run(fresh, '2', false);
    assert.deepEqual(f.snapshot(Object.keys(before)), before);
  });
}

test('rejects invalid counts and a backwards clock before registration or pruning', t => {
  const { backup, run, snapshot } = fixture(t);
  for (const stamp of [old, fresh]) {
    backup(stamp);
    run(stamp, '365');
  }
  backup(middle);
  backup(later);
  const before = snapshot();
  for (const keep of ['1', '366', '02', '+2', '2 ']) {
    run(later, keep, false);
    assert.deepEqual(snapshot(), before);
  }
  run(middle, '2', false);
  assert.deepEqual(snapshot(), before);
});
