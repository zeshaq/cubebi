import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateModelDraft } from '../../platform/dist/modelDraft.js';
import { readReviewPatch } from '../../scripts/check-model-patch.mjs';
import { modelPatch } from '../../web/client/src/pages/modelPatch.js';

function fixture(t, view = 'sales') {
  const dir = mkdtempSync(join(tmpdir(), 'patch-input-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'review download.patch');
  const original = readFileSync(new URL('../../cube/model/views/' + view + '.yml', import.meta.url), 'utf8');
  const edit = view === 'sales'
    ? original.replace('alias: product', 'alias: item')
    : original.replace('created_at, status, channel', 'created_at, {name: status, alias: order_status}, channel');
  const { exportYaml } = validateModelDraft(original, edit);
  const patch = modelPatch(view, original, exportYaml);
  assert.ok(patch);
  return { dir, file, original, exportYaml, patch };
}

function refuse(file, contents) {
  writeFileSync(file, contents);
  assert.throws(() => readReviewPatch(file), /^Error: Cannot read or validate the model patch\./);
}

for (const view of ['sales', 'orders_overview']) {
  test('accept the exact editor patch for ' + view, (t) => {
    const { file, original, exportYaml, patch } = fixture(t, view);
    writeFileSync(file, patch);
    assert.deepEqual(readReviewPatch(file), { view, original, exportYaml });
    assert.equal(readFileSync(file, 'utf8'), patch);
  });
}

test('refuse stale, partial, multi-file and noncanonical patches', (t) => {
  const { file, original, exportYaml, patch } = fixture(t);
  const stale = modelPatch('sales', '# earlier version\n' + original, exportYaml);
  for (const changed of [
    stale,
    patch.replaceAll('sales.yml', 'unknown.yml'),
    patch.replace('+++ b/cube/', '+++ b/../'),
    patch.replace('--- a/', 'old mode 100644\nnew mode 100755\n--- a/'),
    patch.replace('@@ -1,', '@@ -2,'),
    patch.replace(/@@ -1,\d+/, '@@ -1,0'),
    patch.replace(/^-([^-])/m, '+$1'),
    patch.replace(/^-[^-].*\n/m, ''),
    patch + '@@ -1,1 +1,1 @@\n+extra\n',
    patch + patch,
    patch.slice(0, -1),
    patch + '\\ No newline at end of file\n',
    patch.replaceAll('\n', '\r\n'),
    '\uFEFF' + patch,
  ]) {
    assert.notEqual(changed, patch);
    refuse(file, changed);
  }
});

test('refuse an unchanged full hunk even when its counts match', (t) => {
  const { file, original, patch } = fixture(t);
  const lines = original.split('\n');
  const terminated = lines.at(-1) === '';
  if (terminated) lines.pop();
  const range = '1,' + lines.length;
  const body = lines.map((line) => ' ' + line);
  if (!terminated) body.push('\\ No newline at end of file');
  refuse(file, [...patch.split('\n', 3), '@@ -' + range + ' +' + range + ' @@', ...body, ''].join('\n'));
});

test('require approved edits and exact export bytes including CRs and final LF', (t) => {
  const { file, original, exportYaml } = fixture(t);
  const changedEnd = exportYaml.endsWith('\n') ? exportYaml.slice(0, -1) : exportYaml + '\n';
  const changedLines = exportYaml.includes('\r\n')
    ? exportYaml.replaceAll('\r\n', '\n')
    : exportYaml.replaceAll('\n', '\r\n');
  for (const proposed of [
    exportYaml + '\n# private note\n',
    changedLines,
    changedEnd,
    exportYaml + '\nprivate_field: private_value\n',
    'views: [private_value',
  ]) {
    const patch = modelPatch('sales', original, proposed);
    assert.ok(patch);
    refuse(file, patch);
  }
});

test('refuse missing paths, directories and symlinks to valid downloads', (t) => {
  const { dir, file, patch } = fixture(t);
  assert.throws(() => readReviewPatch(file));
  assert.throws(() => readReviewPatch(dir));
  writeFileSync(file, patch);
  const link = join(dir, 'link.patch');
  symlinkSync(file, link);
  assert.throws(() => readReviewPatch(link));
});

test('refuse empty, malformed, oversized and excessively expanded input', (t) => {
  const { file, patch } = fixture(t);
  refuse(file, '');
  refuse(file, Buffer.concat([Buffer.from(patch), Buffer.from([0xc0, 0xaf])]));
  refuse(file, patch + '\0');
  refuse(file, Buffer.alloc(400 * 1024 + 1, 32));
  refuse(file, patch + '+\n'.repeat(65537));
  refuse(file, patch + '+' + 'é'.repeat(32769) + '\n');
});
