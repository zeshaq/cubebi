import assert from 'node:assert/strict';
import { test } from 'vitest';
import { HttpError } from '../src/errors.js';
import { canReceiveFile, fileApproval } from '../src/jobs/fileApproval.js';
import { renderProfile, renderRead } from '../src/jobs/renderDashboard.js';

const owner = { userSub: 'subscriber', claims: { roles: ['explorer'] }, email: 'owner@example.test', viewAs: null };
const first = { itemId: 3, reportId: 1, version: 6 };
const second = { itemId: 4, reportId: 1, version: 6 };
const file = { format: 'pdf', sources: [second, first] };

test('the server binds file approval to a person and the account address they approved', () => {
  const value = fileApproval(file, owner, false);
  assert.deepEqual(value.sources, [first, second]);
  assert.match(value.recipient, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(value), /subscriber|owner|example/);
  assert.deepEqual(fileApproval(value, owner, true), value);
  assert.throws(() => fileApproval(value, { ...owner, userSub: 'other' }, true), HttpError);
  assert.throws(() => fileApproval(value, { ...owner, email: 'new@example.test' }, true), HttpError);
  assert.throws(() => fileApproval(file, owner, true), HttpError);
  assert.throws(() => fileApproval(value, owner, false), HttpError);
  assert.equal(canReceiveFile({ ...owner, email: null }), false);
  assert.equal(canReceiveFile({ ...owner, claims: { roles: ['viewer'] } }), false);
  assert.equal(
    canReceiveFile({ ...owner, claims: { roles: ['admin'] }, viewAs: { role: 'explorer', groups: [], country: null } }),
    false,
  );
});

test('an approval cannot add a recipient, unsupported format or incomplete report revisions', () => {
  for (const value of [
    [],
    null,
    1,
    'png',
    { ...file, format: 'PDF' },
    { ...file, format: 'csv' },
    { ...file, cc: 'other@example.test' },
    { ...file, query: {} },
    { ...file, sources: [] },
    { ...file, sources: [first, first] },
    { ...file, sources: [{ ...first, version: 0 }] },
    { ...file, sources: [{ ...first, fields: ['extra'] }] },
    { ...file, sources: Array.from({ length: 41 }, (_, i) => ({ ...first, itemId: i + 1 })) },
  ])
    assert.throws(() => fileApproval(value, owner, false), HttpError);
});

const load = '/cubejs-api/v1/load';
const query = { measures: ['sales.revenue'] };
const params = { query, queryType: 'multi' };
const get = (path: string) => renderRead(7, { path, method: 'GET', body: null });

test('a scheduled render can fetch one published dashboard, basic metadata and JSON loads', () => {
  assert.equal(get('/api/me').kind, 'me');
  assert.equal(get('/api/dashboards/7').kind, 'dashboard');
  assert.equal(get('/cubejs-api/v1/meta').kind, 'meta');
  const result = { kind: 'load', body: JSON.stringify(params) };
  assert.deepEqual(get(load + '?query=' + encodeURIComponent(JSON.stringify(query)) + '&queryType=multi'), result);
  assert.deepEqual(renderRead(7, { path: load, method: 'POST', body: JSON.stringify(params) }), result);
});

test('no other objects, writes, credentials, SQL, duplicate query keys or onward URLs', () => {
  for (const path of [
    'https://example.test/api/me',
    '//example.test/api/me',
    '/api/me?',
    '/api/me#private',
    '/api/dashboards/8',
    '/api/dashboards/7?draft=1',
    '/api/dashboards/7/delivery',
    '/api/dashboards/07',
    '/api/reports/7',
    '/api/inbox',
    '/cubejs-api/v1/meta?extended',
    '/cubejs-api/v1/cubesql',
    '/cubejs-api/v1/sql-filters',
    load + '?query={}&query={}&queryType=multi',
    load + '?query=null&queryType=multi',
    load + '?query=%7B%7D&token=private',
  ])
    assert.throws(() => get(path));
  for (const body of [
    null,
    {},
    'bad JSON',
    JSON.stringify({ ...params, headers: {} }),
    JSON.stringify({ ...params, query: { sql: 'SELECT 1' } }),
    JSON.stringify({ ...params, queryType: 'other' }),
  ])
    assert.throws(() => renderRead(7, { path: load, method: 'POST', body }));
  assert.throws(() => renderRead(7, { path: load, method: 'POST', body: JSON.stringify(params), cookie: 'none' }));
  assert.throws(() => renderRead(7, { path: '/api/me', method: 'DELETE' }));
});

test('worker print controls apply the current profile country without exposing an address', () => {
  const profile = renderProfile({ ...owner, claims: { ...owner.claims, country: 'Qatar' } });
  assert.equal(profile.country, 'Qatar');
  assert.equal(renderProfile(owner).country, null);
  assert.doesNotMatch(JSON.stringify(profile), /subscriber|owner@example|email|csrfToken|userSub/);
});

test('CSV approval pins the exact visible tiles within the complete revision list', () => {
  const input = { ...file, format: 'csv', tiles: [4, 3] };
  const approved = fileApproval(input, owner, false);
  assert.equal(approved.format, 'csv');
  assert.deepEqual(approved.tiles, [3, 4]);
  assert.deepEqual(fileApproval(approved, owner, true), approved);
  assert.deepEqual(fileApproval({ ...input, tiles: [3] }, owner, false), { ...approved, tiles: [3] });
  assert.throws(() => fileApproval({ ...approved, tiles: [2] }, owner, true), HttpError);
  assert.throws(() => fileApproval(approved, { ...owner, email: 'other@example.test' }, true), HttpError);
  for (const tiles of [null, 4, '3', [], [3, 3], [5], [0], [3.5], ['3'], [3, 4, 5], [{ itemId: 3 }]]) {
    assert.throws(() => fileApproval({ ...input, tiles }, owner, false), HttpError);
  }
  for (const format of ['png', 'pdf']) assert.throws(() => fileApproval({ ...input, format }, owner, false), HttpError);
});
