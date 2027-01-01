// Integration test. Run after building platform, with the pinned images available to Docker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateModelDraft } from '../../platform/dist/modelDraft.js';

function checkExport(t, view, edit, expectedNames) {
  const dir = mkdtempSync(join(tmpdir(), 'compile-draft-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, view + ' draft.yml');
  const installed = 'cube/model/views/' + view + '.yml';
  const original = readFileSync(installed, 'utf8');
  const { exportYaml, added } = validateModelDraft(original, edit(original));
  assert.deepEqual(
    added,
    expectedNames.map((name) => view + '.' + name),
  );
  writeFileSync(file, exportYaml);
  const result = spawnSync('scripts/check-model-draft.sh', [view, file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  for (const name of added) {
    assert.ok(result.stdout.includes('Queried ' + name + '.'), 'Missing check for ' + name);
  }
  assert.match(result.stdout, /Verified 3 aliases for 7 sample identities\./);
  assert.match(result.stdout, /Verified orders-by-channel\.md for 7 sample identities/);
  assert.match(result.stdout, /Verified revenue-by-city\.md for 7 sample identities/);
  assert.match(result.stdout, /restricted rows and cost masking/);
  assert.equal(readFileSync(file, 'utf8'), exportYaml);
  assert.equal(readFileSync(installed, 'utf8'), original);
}

test('compile a Sales export with renamed date, measure and product against the sample warehouse', (t) => {
  checkExport(
    t,
    'sales',
    (original) =>
      original
        .replace(
          'includes: [ordered_at, revenue, units,',
          'includes: [{name: ordered_at, alias: order_time}, revenue, {name: units, alias: volume},',
        )
        .replace('alias: product', 'alias: item'),
    ['order_time', 'volume', 'item'],
  );
});

test('compile an Orders export with renamed date, status and measure against the sample warehouse', (t) => {
  checkExport(
    t,
    'orders_overview',
    (original) =>
      original
        .replace(
          'created_at, status, channel',
          '{name: created_at, alias: placed_at}, {name: status, alias: order_status}, channel',
        )
        .replace('count, completed_count,', 'count, {name: completed_count, alias: completions},'),
    ['placed_at', 'order_status', 'completions'],
  );
});
