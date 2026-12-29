import assert from 'node:assert/strict';
import { test, vi, afterEach } from 'vitest';
afterEach(() => {
  vi.unstubAllGlobals();
});
import { DisabledOwnerError, resolveOwner } from '../src/jobs/owner.js';

const config = { keycloakUrl: 'http://keycloak:8080/auth', directoryClientSecret: 'test-only' };
const sub = 'acbca101-3142-4123-8123-123456789abc';
const token = { access_token: 'directory-token', expires_in: 60 };
const user = {
  id: sub,
  username: 'owner',
  enabled: true,
  attributes: { country: ['BD'], other: ['private'] },
  emailVerified: true,
  email: 'owner@example.test',
};
const groups = [{ name: 'finance', path: '/team/finance' }, { path: '/analysts' }, { path: '/analysts' }];
const roles = [{ name: 'explorer', clientRole: false }, { name: 'Admin' }, { name: 'offline_access' }];
function unavailable(error: unknown) {
  assert.ok(error instanceof Error);
  assert.equal(error.message, 'Owner unavailable');
  assert.ok(!(error instanceof DisabledOwnerError));
  return true;
}

function directory(...answers: unknown[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', (input: unknown, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer instanceof Response ? answer : Response.json(answer);
  });
  return calls;
}

test('reads only the exact owner and effective realm mappings with the directory service grant', async () => {
  const calls = directory(token, user, groups, roles);
  const owner = await resolveOwner(config, sub, new AbortController().signal);
  assert.deepEqual(owner, {
    userSub: sub,
    claims: { groups: ['analysts', 'team/finance'], country: 'BD', roles: ['explorer'] },
    viewAs: null,
    email: user.email,
  });

  const root = config.keycloakUrl + '/admin/realms/cubebi/users/' + sub;
  assert.deepEqual(
    calls.map(({ url, init }) => [init.method, url]),
    [
      ['POST', config.keycloakUrl + '/realms/cubebi/protocol/openid-connect/token'],
      ['GET', root],
      ['GET', root + '/groups?first=0&max=101&briefRepresentation=false'],
      ['GET', root + '/role-mappings/realm/composite'],
    ],
  );
  assert.ok(calls[0]);
  const grant = calls[0].init;
  assert.equal((grant.body as URLSearchParams).toString(), 'grant_type=client_credentials');
  assert.equal(
    new Headers(grant.headers).get('authorization'),
    'Basic ' + Buffer.from('bi-directory:test-only').toString('base64'),
  );
  for (const { init } of calls) {
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
  }
  for (const { init } of calls.slice(1)) {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer directory-token');
    assert.equal(init.body, undefined);
  }
});

test('rereads the owner on each run and drops removed claims and unverified mail', async () => {
  const changed = { id: sub, enabled: true, username: 'owner', email: user.email, emailVerified: false };
  const calls = directory(token, user, groups, roles, token, changed, [], []);
  const signal = new AbortController().signal;
  await resolveOwner(config, sub, signal);
  assert.deepEqual(await resolveOwner(config, sub, signal), {
    userSub: sub,
    claims: { groups: [], country: null, roles: [] },
    viewAs: null,
    email: null,
  });
  assert.equal(calls.length, 8);
});

test('only a boolean verification flag permits returning an address', async () => {
  directory(token, { ...user, emailVerified: 'true' }, groups, roles);
  assert.equal((await resolveOwner(config, sub, new AbortController().signal)).email, null);
});

test('rejects invalid subjects, missing service configuration and cancellation before fetch', async () => {
  const calls = directory();
  const signal = new AbortController().signal;
  await assert.rejects(resolveOwner(config, '../users', signal), unavailable);
  await assert.rejects(resolveOwner({ ...config, directoryClientSecret: '' }, sub, signal), unavailable);
  await assert.rejects(resolveOwner(config, sub, AbortSignal.abort(new Error('private reason'))), unavailable);
  assert.equal(calls.length, 0);
});

test('only a confirmed disabled owner gives the worker a distinct, sanitized failure', async () => {
  const calls = directory(token, { ...user, enabled: false }, groups, roles);
  await assert.rejects(resolveOwner(config, sub, new AbortController().signal), (error: unknown) => {
    assert.ok(error instanceof DisabledOwnerError);
    assert.equal(String(error), 'Error: Owner unavailable');
    assert.deepEqual(Object.keys(error), []);
    return true;
  });
  assert.equal(calls.length, 2);
});

test('cancellation during the owner read takes precedence over a disabled response', async () => {
  const controller = new AbortController();
  vi.stubGlobal('fetch', (url: string) => {
    if (url.endsWith('/token')) return Response.json(token);
    controller.abort(new Error('private reason'));
    return Response.json({ ...user, enabled: false });
  });
  await assert.rejects(resolveOwner(config, sub, controller.signal), unavailable);
});

for (const [reason, answer] of [
  ['missing', new Response('private', { status: 404 })],
  ['temporary failure', Response.json({ ...user, enabled: false }, { status: 503 })],
  ['timeout', new DOMException('private reason', 'TimeoutError')],
  ['missing enabled flag', { id: sub }],
  ['string false', { ...user, enabled: 'false' }],
  ['missing subject', { enabled: false }],
  ['different disabled subject', { ...user, enabled: false, id: sub.toUpperCase() }],
  ['disabled service account', { ...user, enabled: false, serviceAccountClientId: 'bi-directory' }],
  ['disabled with malformed attributes', { ...user, enabled: false, attributes: [] }],
  ['disabled with malformed verified mail', { ...user, enabled: false, email: 'invalid' }],
  ['different exact subject', { ...user, id: sub.toUpperCase() }],
  ['invalid enabled flag', { ...user, enabled: 'true' }],
  ['service account', { ...user, serviceAccountClientId: 'bi-directory' }],
  ['ambiguous country', { ...user, attributes: { country: ['BD', 'US'] } }],
  ['malformed country', { ...user, attributes: { country: 'BD' } }],
  ['invalid verified mail', { ...user, email: 'first@example.test,second@example.test' }],
] as const) {
  test('refuses owner before reading memberships when ' + reason, async () => {
    const calls = directory(token, answer, groups, roles);
    await assert.rejects(resolveOwner(config, sub, new AbortController().signal), unavailable);
    assert.equal(calls.length, 2);
  });
}

for (const [reason, memberships, mappings] of [
  ['missing path', [...groups, { name: 'finance' }], roles],
  ['relative path', [{ path: 'finance' }], roles],
  ['empty path segment', [{ path: '//finance' }], roles],
  ['truncated group page', Array.from({ length: 101 }, (_, i) => ({ path: '/g' + i })), roles],
  ['invalid roles response', groups, {}],
  ['malformed role', groups, [{ name: 'admin' }, { name: 42 }]],
  ['client role', groups, [{ name: 'admin', clientRole: true }]],
  ['forbidden mappings', groups, new Response('private', { status: 403 })],
] as const) {
  test('never returns a partial identity for ' + reason, async () => {
    directory(token, user, memberships, mappings);
    await assert.rejects(resolveOwner(config, sub, new AbortController().signal), unavailable);
  });
}

const headers = { 'Content-Type': 'application/json' };
for (const [reason, answer] of [
  ['network error', new Error('private network detail')],
  ['refused grant', new Response('private body', { status: 401 })],
  ['redirect', Response.redirect('https://example.test/', 302)],
  ['empty token', { ...token, access_token: '' }],
  ['expired token', { ...token, expires_in: 0 }],
  ['wrong media type', new Response(JSON.stringify(token))],
  ['malformed JSON', new Response('private body', { headers })],
  ['oversized body without content length', new Response(' '.repeat(256 * 1024) + JSON.stringify(token), { headers })],
] as const) {
  test('sanitizes directory failure and stops at the grant for ' + reason, async () => {
    const calls = directory(answer, user, groups, roles);
    await assert.rejects(resolveOwner(config, sub, new AbortController().signal), unavailable);
    assert.equal(calls.length, 1);
  });
}

test('propagates cancellation to an in-flight directory request and hides the reason', async () => {
  const controller = new AbortController();
  const calls = directory(token, user, groups, roles);
  const pending = resolveOwner(config, sub, controller.signal);
  controller.abort(new Error('private reason'));
  await assert.rejects(pending, unavailable);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.init.signal?.aborted, true);
});
