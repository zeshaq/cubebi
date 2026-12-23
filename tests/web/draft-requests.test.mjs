import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url);
const { draftRequest, publishRequest, restoreRequest } = await import(
  new URL('web/client/src/components/dashboard/draftRequests.js', root).href
);

const request = { method: 'PUT', path: '/api/dashboards/7', body: { name: 'Sales' } };

test('draftRequest puts the original change request under change', () => {
  const result = draftRequest(7, 3, request);
  assert.deepEqual(result, {
    method: 'PUT',
    path: '/api/dashboards/7/draft',
    body: { revision: 3, change: request },
  });
  assert.equal(result.body.change, request, 'the original request is passed through, not rebuilt');
});

test('publishRequest posts only the revision', () => {
  assert.deepEqual(publishRequest(7, 3), {
    method: 'POST',
    path: '/api/dashboards/7/publish',
    body: { revision: 3 },
  });
});

test('restoreRequest posts the revision and the number', () => {
  assert.deepEqual(restoreRequest(7, 3, 2), {
    method: 'POST',
    path: '/api/dashboards/7/restore',
    body: { revision: 3, number: 2 },
  });
});

test('each call returns a fresh object and does not mutate its inputs', () => {
  const before = structuredClone(request);
  const first = draftRequest(7, 3, request);
  const second = draftRequest(7, 3, request);
  assert.notEqual(first, second);
  assert.notEqual(first.body, second.body);
  first.body.revision = 99;
  assert.equal(second.body.revision, 3);
  assert.deepEqual(request, before);
  assert.notEqual(publishRequest(7, 3), publishRequest(7, 3));
  assert.notEqual(restoreRequest(7, 3, 2), restoreRequest(7, 3, 2));
});

test('non-positive, fractional and non-numeric ids and revisions throw', () => {
  const invalid = [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '7', '1', null, undefined, true, {}, []];
  for (const value of invalid) {
    assert.throws(() => draftRequest(value, 3, request), TypeError, `draftRequest id=${String(value)}`);
    assert.throws(() => draftRequest(7, value, request), TypeError, `draftRequest revision=${String(value)}`);
    assert.throws(() => publishRequest(value, 3), TypeError, `publishRequest id=${String(value)}`);
    assert.throws(() => publishRequest(7, value), TypeError, `publishRequest revision=${String(value)}`);
    assert.throws(() => restoreRequest(value, 3, 2), TypeError, `restoreRequest id=${String(value)}`);
    assert.throws(() => restoreRequest(7, value, 2), TypeError, `restoreRequest revision=${String(value)}`);
    assert.throws(() => restoreRequest(7, 3, value), TypeError, `restoreRequest number=${String(value)}`);
  }
});

test('the smallest positive integers are accepted', () => {
  assert.deepEqual(draftRequest(1, 1, request).path, '/api/dashboards/1/draft');
  assert.deepEqual(publishRequest(1, 1).body, { revision: 1 });
  assert.deepEqual(restoreRequest(1, 1, 1).body, { revision: 1, number: 1 });
});
