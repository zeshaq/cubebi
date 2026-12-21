// GET /api/health, the Host check that guards every path, and the 404 for an unknown /api path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, rawRequest, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

test('GET /api/health answers ok', async () => {
  const res = await api('GET', '/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
});

test('an allowed Host name is accepted with any port and in any case', async () => {
  for (const host of ['localhost:1', 'LOCALHOST', '127.0.0.1', '[::1]:8080']) {
    const res = await rawRequest('GET', '/api/health', { Host: host });
    assert.equal(res.status, 200, `Host: ${host}`);
  }
});

test('a foreign Host header is refused with 403 on every path', async () => {
  for (const [method, path] of [['GET', '/api/health'], ['GET', '/api/reports'], ['GET', '/'],
    ['POST', '/internal/query-log'], ['GET', '/cubejs-api/v1/meta']]) {
    const res = await rawRequest(method, path, { Host: 'attacker.example:18450' });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.deepEqual(res.body, { error: 'Host not allowed' });
  }
});

test('a Host that only starts with an allowed name is refused', async () => {
  for (const host of ['localhost.attacker.example', '127.0.0.1.nip.io', 'web.attacker.example']) {
    const res = await rawRequest('GET', '/api/health', { Host: host });
    assert.equal(res.status, 403, `Host: ${host}`);
  }
});

test('an unknown /api path answers 404', async () => {
  const res = await api('GET', '/api/no-such-route');
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Not found' });
});

test('a malformed JSON body answers 400', async () => {
  const res = await api('POST', '/api/reports', '{"name": ');
  assert.equal(res.status, 400);
  assert.equal(typeof res.body.error, 'string');
});
