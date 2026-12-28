// The unpaid eval preflight (task 3.6.2): only the slot-0 copy address is accepted, and paid runs stay
// disabled. Offline, no network, no model and no key: node --test tests/web/evalPreflight.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertCapabilityMatrix, assertCopyUrl, assertUnpaid } from '../operations/evals/preflight.mjs';

const browse = [{ name: 'list_views' }];
const query = [...browse, { name: 'query' }, { name: 'to_chart' }];
const tools = { explorer: browse, developer: query, viewer: browse, admin: query };

test('the preflight verifies query and chart access for each role without a report host', () => {
  const checked = new Set();
  assertCapabilityMatrix((role, reports) => {
    assert.equal(reports, undefined);
    checked.add(role);
    return tools[role].slice().reverse();
  });
  assert.deepEqual(checked, new Set(Object.keys(tools)));
});

test('preflight refuses either query tool for Explorers and requires both for Developers', () => {
  for (const name of ['query', 'to_chart']) {
    const granted = [...browse, { name }];
    const missing = query.filter(tool => tool.name !== name);
    assert.throws(() => assertCapabilityMatrix(role => role === 'explorer' ? granted : tools[role]), /tools for explorer/);
    assert.throws(() => assertCapabilityMatrix(role => role === 'developer' ? missing : tools[role]), /tools for developer/);
  }
});

test('preflight fails closed on missing, broken or ambiguous tool inventories', () => {
  assert.throws(() => assertCapabilityMatrix(undefined), /Cannot verify/);
  assert.throws(() => assertCapabilityMatrix(() => { throw new Error('unavailable'); }), /unavailable/);
  for (const invalid of [undefined, null, [], {}, [null], ['list_views'], [browse[0], browse[0], query[1]]]) {
    assert.throws(() => assertCapabilityMatrix(role => role === 'developer' ? invalid : tools[role]), /tools for developer/);
  }
  assert.throws(() => assertCapabilityMatrix(role => role === 'explorer' ? [] : tools[role]), /tools for explorer/);
});

test('the copy address is accepted and returned', () => {
  assert.equal(assertCopyUrl('http://127.0.0.1:18550'), 'http://127.0.0.1:18550');
});

test('the live app address is refused', () => {
  assert.throws(() => assertCopyUrl('http://127.0.0.1:18450'), /live app is refused/);
});

test('other loopback spellings are refused', () => {
  assert.throws(() => assertCopyUrl('http://localhost:18550'));
  assert.throws(() => assertCopyUrl('http://[::1]:18550'));
});

test('an empty address is refused', () => {
  assert.throws(() => assertCopyUrl(''));
});

test('an address with a path is refused', () => {
  assert.throws(() => assertCopyUrl('http://127.0.0.1:18550/api'));
});

test('unpaid runs are allowed', () => {
  assert.doesNotThrow(() => assertUnpaid(false));
  assert.doesNotThrow(() => assertUnpaid(undefined));
});

test('paid runs are disabled with the exact refusal', () => {
  assert.throws(
    () => assertUnpaid(true),
    (error) => {
      assert.equal(error.message, 'Paid runs disabled pending an isolated provider connection, application credentials and approved spend');
      return true;
    },
  );
});
