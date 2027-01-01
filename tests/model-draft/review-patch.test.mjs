// Real Git on a temporary copy. No user configuration, hooks, commits or remotes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { validateModelDraft } from '../../platform/dist/modelDraft.js';
import { modelPatch } from '../../web/client/src/pages/modelPatch.js';

function checkout(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'model review '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', args, {
      cwd, encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', LC_ALL: 'C' },
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  };
  const run = (...args) => {
    const result = git(...args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  run('init', '-q', '--template=');
  mkdirSync(join(cwd, 'cube/model/views'), { recursive: true });
  return { cwd, git, run };
}

for (const [view, name, alias] of [['sales','product','item'],['orders_overview','order_id','order_key']]) {
  test(`${view} review patch applies only to the intended file and preserves untouched metadata`, t => {
    const { cwd, git, run } = checkout(t);
    const file = `cube/model/views/${view}.yml`;
    const original = readFileSync(file, 'utf8');
    const proposed = original.replace('alias: ' + name, 'alias: ' + alias);
    const saved = validateModelDraft(original, proposed);
    const { exportYaml } = validateModelDraft(original, saved.yaml);
    assert.equal(exportYaml, proposed);
    assert.equal(validateModelDraft(original, original).exportYaml, original);
    assert.equal(modelPatch(view, original, original), null);
    const patch = modelPatch(view, original, exportYaml);
    assert.equal(patch.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).length, 1);

    const path = join(cwd, file);
    const download = view + '-r7.patch';
    writeFileSync(join(cwd, download), patch);
    writeFileSync(path, original);
    run('add', '--', file);
    run('apply', '--check', download);
    assert.equal(readFileSync(path, 'utf8'), original);
    run('apply', download);
    assert.equal(readFileSync(path, 'utf8'), exportYaml);
    assert.equal(run('diff', '--name-only'), file + '\n');
    run('diff', '--check');
    run('apply', '--reverse', download);
    assert.equal(readFileSync(path, 'utf8'), original);
    const drifted = original.replace('# Access policies', '# Changed comment');
    assert.notEqual(drifted, original);
    writeFileSync(path, drifted);
    assert.notEqual(git('apply', '--check', download).status, 0);
    assert.equal(readFileSync(path, 'utf8'), drifted);
  });
}

test('patches preserve Unicode, literal headers, blank lines and newline styles in Git', t => {
  const { cwd, run } = checkout(t);
  const path = join(cwd, 'cube/model/views/sales.yml');
  for (const [old, next] of [
    ['start\r\nend\r\n', 'start\r\nবাংলা\r\nend\r\n'],
    ['a\n\nx', 'a\nx'],
    ['a\n', 'a'],
    ['old', 'new\n'],
    ['name: sales\n', 'name: sales\n--- a/other\n+++ b/other\n@@ -1 +1 @@\n'],
  ]) {
    writeFileSync(path, old);
    writeFileSync(join(cwd, 'change.patch'), modelPatch('sales', old, next));
    run('apply', '--check', 'change.patch');
    run('apply', 'change.patch');
    assert.equal(readFileSync(path, 'utf8'), next);
  }
});
