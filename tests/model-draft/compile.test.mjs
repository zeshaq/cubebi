// Integration test. Run after building platform, with the pinned images available to Docker.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateModelDraft } from '../../platform/dist/modelDraft.js';
import { modelPatch } from '../../web/client/src/pages/modelPatch.js';

const { parse, stringify } = createRequire(new URL('../../platform/package.json', import.meta.url))('yaml');

function editView(original, candidates, certified) {
  const model = parse(original);
  const [view] = model.views;
  const policy = JSON.stringify(view.access_policy ?? []);
  const locked = new Set([...certified, ...(policy.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [])]);
  const reserved = new Set(locked);
  for (const cube of view.cubes) {
    for (const member of cube.includes) {
      reserved.add(member.name ?? member);
      if (member.alias) reserved.add(member.alias);
    }
  }

  // Prefer the shipped examples, matching by cube and underlying name even after a rename.
  const expected = [];
  for (const [path, name, preferred] of candidates) {
    const cube = view.cubes.find((entry) => entry.join_path === path);
    if (!cube) continue;
    const index = cube.includes.findIndex((member) => (member.name ?? member) === name);
    if (index < 0 || locked.has(name) || locked.has(cube.includes[index].alias)) continue;
    let alias = preferred;
    for (let suffix = 2; reserved.has(alias); suffix++) alias = preferred + '_' + suffix;
    reserved.add(alias);
    cube.includes[index] = { name, alias };
    expected.push(view.name + '.' + alias);
    if (expected.length === 3) break;
  }
  if (!expected.length) view.title = view.title === 'Draft preview' ? 'Model preview' : 'Draft preview';
  return { proposed: stringify(model, { lineWidth: 0 }), expected };
}

function checkExport(t, view, candidates, certified) {
  const dir = mkdtempSync(join(tmpdir(), 'compile-draft-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, view + ' draft.patch');
  const installed = 'cube/model/views/' + view + '.yml';
  const original = readFileSync(installed, 'utf8');
  const { proposed, expected } = editView(original, candidates, certified);
  const { exportYaml, added } = validateModelDraft(original, proposed);
  assert.deepEqual([...added].sort(), expected.sort());
  const patch = modelPatch(view, original, exportYaml);
  assert.ok(patch);
  writeFileSync(file, patch);
  const result = spawnSync(process.execPath, ['scripts/check-model-patch.mjs', file], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  for (const name of added) {
    assert.ok(result.stdout.includes('Queried ' + name + '.'), 'Missing check for ' + name);
  }
  if (added.length) {
    const noun = added.length === 1 ? 'alias' : 'aliases';
    assert.ok(result.stdout.includes(`Verified ${added.length} ${noun} for 7 sample identities.`));
  }
  assert.match(result.stdout, /Verified orders-by-channel\.md for 7 sample identities/);
  assert.match(result.stdout, /Verified revenue-by-city\.md for 7 sample identities/);
  assert.match(result.stdout, /restricted rows and cost masking/);
  assert.equal(readFileSync(file, 'utf8'), patch);
  assert.equal(readFileSync(installed, 'utf8'), original);
}

test('compile a downloaded Sales patch against the sample warehouse', (t) => {
  checkExport(
    t,
    'sales',
    [
      ['line_items', 'ordered_at', 'order_time'],
      ['line_items', 'units', 'volume'],
      ['line_items.products', 'name', 'item'],
      ['line_items.products', 'category', 'item_category'],
      ['line_items.products', 'brand', 'item_brand'],
      ['line_items', 'line_count', 'lines'],
      ['line_items', 'discount_rate', 'discount'],
      ['line_items.orders', 'status', 'order_status'],
      ['line_items.orders', 'channel', 'order_channel'],
      ['line_items.orders', 'id', 'order_key'],
      ['line_items.orders.customers', 'segment', 'customer_segment'],
    ],
    ['revenue', 'city', 'country', 'cost', 'gross_profit', 'gross_margin'],
  );
});

test('compile a downloaded Orders patch against the sample warehouse', (t) => {
  checkExport(
    t,
    'orders_overview',
    [
      ['orders', 'created_at', 'placed_at'],
      ['orders', 'status', 'order_status'],
      ['orders', 'completed_count', 'completions'],
      ['orders', 'returned_count', 'returns'],
      ['orders', 'return_rate', 'return_ratio'],
      ['orders', 'customers_count', 'buyers'],
      ['orders', 'id', 'order_key'],
      ['orders.customers', 'segment', 'customer_segment'],
      ['orders.customers', 'city', 'customer_city'],
    ],
    ['count', 'channel', 'country'],
  );
});
