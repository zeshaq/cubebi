import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, symlinkSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DraftError, verifyAliasRows, verifyGroups } from './results.mjs';

const sales = readFileSync('cube/model/views/sales.yml', 'utf8');
const orders = readFileSync('cube/model/views/orders_overview.yml', 'utf8');

function prepare(t, name, text, { symlink = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'draft-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'download with spaces.yml');
  writeFileSync(input, text);
  if (symlink) symlinkSync(input, input + '.link');
  const result = spawnSync(
    process.execPath,
    ['tests/model-draft/prepare.mjs', name, input + (symlink ? '.link' : ''), dir],
    { encoding: 'utf8' },
  );
  assert.equal(result.signal, null);
  assert.equal(result.error, undefined);
  const staged = join(dir, 'model/views/' + name + '.yml');
  if (result.status !== 0) {
    assert.ok(!existsSync(staged));
    assert.ok(!existsSync(join(dir, 'plan.json')));
    return { error: result.stderr };
  }
  return { plan: JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')), yaml: readFileSync(staged, 'utf8') };
}

test('prepares a checked view, keeping the checkout intact and excluding draft comments', (t) => {
  const { plan, yaml } = prepare(t, 'sales', '# local annotation\n' + sales.replace('alias: product', 'alias: item'));
  assert.ok(plan);
  assert.deepEqual(plan.added, ['sales.item']);
  assert.deepEqual(plan.removed, ['sales.product']);
  assert.equal(plan.examples.length, 2);
  assert.match(yaml, /alias: item/);
  assert.doesNotMatch(yaml, /local annotation/);
  assert.equal(readFileSync('cube/model/views/sales.yml', 'utf8'), sales);
  assert.equal(prepare(t, 'orders_overview', orders).plan.view, 'orders_overview');
});

test('stops before starting Cube if a draft removes or renames a certified field', (t) => {
  assert.match(
    prepare(t, 'sales', sales.replace('country, city, segment', 'country, segment')).error,
    /sales\.city required by revenue-by-city\.md/,
  );
  assert.match(
    prepare(
      t,
      'orders_overview',
      orders.replace('status, channel, count', 'status, {name: channel, alias: origin}, count'),
    ).error,
    /orders_overview\.channel required by orders-by-channel\.md/,
  );
});

test('refuses changes to policies, another view, invalid bytes, links and excess size without printing input', (t) => {
  for (const text of [
    sales.replace('group: "*"', 'group: private-marker'),
    orders,
    'private-marker: [',
    Buffer.from([255]),
    'x'.repeat(65537),
  ]) {
    const { error } = prepare(t, 'sales', text);
    assert.ok(error);
    assert.doesNotMatch(error, /private-marker/);
  }
  assert.match(prepare(t, 'sales', sales, { symlink: true }).error, /regular UTF-8/);
});

const alias = { key: 'sales.item', countryKey: 'sales.country', country: 'Germany' };
const german = { 'sales.item': 'Sample', 'sales.country': 'Germany', 'sales.city': 'Berlin' };
const foreign = { 'sales.item': 'Sample', 'sales.country': 'France', 'sales.city': 'Paris' };

test('alias samples require grouped data for permitted scopes and no rows for no-country identities', () => {
  verifyAliasRows([german], { ...alias, scope: 'own' });
  verifyAliasRows([german, foreign], { ...alias, scope: 'all' });
  verifyAliasRows([], { ...alias, scope: 'none' });
  assert.throws(() => verifyAliasRows([german], { ...alias, scope: 'none' }), DraftError);
  for (const scope of ['own', 'all']) {
    assert.throws(() => verifyAliasRows([], { ...alias, scope }), DraftError);
  }
  assert.throws(() => verifyAliasRows([german, foreign], { ...alias, scope: 'own' }), DraftError);
});

test('excluding Germany must yield other countries for all-countries and no groups for own scope', () => {
  const own = { ...alias, scope: 'own', excludeCountry: true };
  const all = { ...alias, scope: 'all', excludeCountry: true };
  const none = { ...alias, scope: 'none', excludeCountry: true };
  verifyAliasRows([], none);
  assert.throws(() => verifyAliasRows([foreign], none), DraftError);
  verifyAliasRows([], own);
  verifyAliasRows([foreign], all);
  assert.throws(() => verifyAliasRows([foreign], own), DraftError);
  assert.throws(() => verifyAliasRows([german], own), DraftError);
  assert.throws(() => verifyAliasRows([], all), DraftError);
  assert.throws(() => verifyAliasRows([foreign, german], all), DraftError);
});

test('alias samples check the exact time key and allow an explicitly null measure', () => {
  const sample = { countryKey: 'orders_overview.country', country: 'Germany', scope: 'own' };
  const row = { 'orders_overview.country': 'Germany', 'orders_overview.placed.day': '2025-01-01T00:00:00.000' };
  verifyAliasRows([row], { ...sample, key: 'orders_overview.placed.day' });
  assert.throws(() => verifyAliasRows([row], { ...sample, key: 'orders_overview.placed' }), DraftError);
  verifyAliasRows([{ ...german, 'sales.amount': null }], { ...alias, key: 'sales.amount', scope: 'own' });
});

test('malformed alias results fail without printing sample values', () => {
  const sample = { ...alias, scope: 'all' };
  assert.throws(() => verifyAliasRows([german], { ...alias, scope: 'unknown' }), DraftError);
  for (const data of [undefined, null, {}, 'private-marker']) {
    assert.throws(() => verifyAliasRows(data, sample), DraftError);
    assert.throws(() => verifyAliasRows(data, { ...sample, scope: 'none' }), DraftError);
  }
  for (const row of [
    null,
    [],
    'private-marker',
    { 'sales.country': 'private-marker' },
    { 'sales.item': 'private-marker' },
    { ...german, 'sales.country': null },
    { ...german, 'sales.country': 1 },
    { ...german, 'sales.country': '  ' },
  ]) {
    assert.throws(
      () => verifyAliasRows([german, row], sample),
      (error) => {
        assert.ok(error instanceof DraftError);
        assert.doesNotMatch(error.message, /private-marker/);
        return true;
      },
    );
  }
});

test('compares exact groups and order counts regardless of row order, including empty scopes', () => {
  const example = { view: 'orders_overview', dimension: 'channel', measure: 'count' };
  const ref = [
    { channel: 'Web', count: '4' },
    { channel: 'Store', count: '6' },
  ];
  const row = (label, amount) => ({ 'orders_overview.channel': label, 'orders_overview.count': amount });
  const a = row('Web', 4),
    b = row('Store', '6');
  verifyGroups([b, a], ref, example, false);
  verifyGroups([], [], example, false);
  for (const result of [
    [a],
    [a, a],
    [a, { ...b, extra: 5 }],
    [a, null],
    [a, row('Store', 6.01)],
    [a, row('Other', 6)],
    [a, row('Store', null)],
    [a, row('Store', '')],
  ]) {
    assert.throws(() => verifyGroups(result, ref, example, false));
  }
  assert.throws(() => verifyGroups([a], [], example, false));
});

test('cost masking requires an explicit null, with independent totals for finance', () => {
  const example = { view: 'sales', dimension: 'city', measure: 'cost' };
  const ref = [{ city: 'Paris', cost: '18.40' }];
  const row = { 'sales.city': 'Paris', 'sales.cost': null };
  verifyGroups([row], ref, example, true);
  assert.throws(() => verifyGroups([row], ref, example, false));
  assert.throws(() => verifyGroups([{ 'sales.city': 'Paris' }], ref, example, true));
  for (const value of [0, 18.4, undefined, 'null']) {
    assert.throws(() => verifyGroups([{ ...row, 'sales.cost': value }], ref, example, true));
  }
  verifyGroups([{ ...row, 'sales.cost': '18.42' }], ref, example, false);
  assert.throws(() => verifyGroups([{ ...row, 'sales.cost': '18.55' }], ref, example, false));
});
