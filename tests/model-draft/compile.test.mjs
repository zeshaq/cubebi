// Integration test. Run after building platform, with the pinned images available to Docker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateModelDraft } from '../../platform/dist/modelDraft.js';

test('compile an actual editor export with new measure, date and product names against the sample warehouse', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'compile-draft-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'Sales draft.yml');
  const original = readFileSync('cube/model/views/sales.yml', 'utf8');
  const edit = original
    .replace(
      'includes: [ordered_at, revenue, units,',
      'includes: [{name: ordered_at, alias: order_time}, revenue, {name: units, alias: volume},',
    )
    .replace('alias: product', 'alias: item');
  const { exportYaml } = validateModelDraft(original, edit);
  writeFileSync(file, exportYaml);
  const result = spawnSync('scripts/check-model-draft.sh', ['sales', file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  for (const name of ['sales.order_time', 'sales.volume', 'sales.item']) {
    assert.ok(result.stdout.includes('Queried ' + name + '.'), 'Missing check for ' + name);
  }
  assert.match(result.stdout, /Verified orders-by-channel\.md for 7 sample identities/);
  assert.match(result.stdout, /Verified revenue-by-city\.md for 7 sample identities/);
  assert.match(result.stdout, /restricted rows and cost masking/);
  assert.equal(readFileSync(file, 'utf8'), exportYaml);
  assert.equal(readFileSync('cube/model/views/sales.yml', 'utf8'), original);
});
