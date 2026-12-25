// The unpaid eval preflight (task 3.6.2): only the slot-0 copy address is accepted, and paid runs stay
// disabled. Offline, no network, no model and no key: node --test tests/web/evalPreflight.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertCopyUrl, assertUnpaid } from '../operations/evals/preflight.mjs';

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
