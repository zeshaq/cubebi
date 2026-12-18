// Tests of the contextToApiScopes hook in cube/cube.js without Cube (plan 1.4 package 7, task 1.4.5, ADR 0034): the
// scopes of each of the four roles in the token's cubebi.role claim, no scope for anything else, never a scope from the
// default list Cube hands over, a new list on every call, and never a throw. And that the claim is read nowhere else:
// the hook stands between the two marker comments "api-scopes: begin" and "api-scopes: end", and the name cubebi
// (case-sensitive) appears nowhere in cube/cube.js outside that block and nowhere under cube/model/, so that no access
// policy, model file, contextToGroups or queryRewrite can read the role (item 12 of "What must never change" in
// docs/guide/security.md). Run with the other hook tests in a throwaway container on the pinned Node image (no
// network), as tests/cube/logger-hook.test.mjs shows:
//
//   docker run --rm --name cubebi-hooktest --network none --user "$(id -u):$(id -g)" \
//     -v "$PWD/cube:/w/cube:ro" -v "$PWD/tests/cube:/w/tests/cube:ro" -w /w <pinned node image> \
//     node --test 'tests/cube/*.test.mjs'
//
// What Cube does with the scopes (the refusal on each route, by role) is checked on a running stack by
// scripts/verify.sh and by tests/api/roles.mjs through test-api.sh's "scope" operation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

delete process.env.CUBEBI_QUERY_LOG_URL;
const cubeDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cube');
const cubeJs = path.join(cubeDir, 'cube.js');
const config = createRequire(import.meta.url)(cubeJs);
const scopes = (ctx, defaults) => config.contextToApiScopes(ctx, defaults);
const as = (role) => ({ sub: 'apitest-hook', cubeCloud: { groups: [], userAttributes: {} }, cubebi: { role } });

// The table of step 2 of the plan.
const TABLE = {
  viewer: ['meta', 'data'],
  explorer: ['meta', 'data'],
  developer: ['meta', 'data', 'sql'],
  admin: ['meta', 'data', 'sql'],
};
// Cube's own default list (gateway.js contextToApiScopesDefFn), the compose value, and one with every scope.
const DEFAULTS = [undefined, ['graphql', 'meta', 'data', 'sql'], ['meta', 'data'], ['graphql', 'meta', 'data', 'sql', 'jobs'], []];

test('contextToApiScopes is defined and checkAuth is not (hard rule 3)', () => {
  assert.equal(typeof config.contextToApiScopes, 'function');
  assert.equal(Object.prototype.hasOwnProperty.call(config, 'checkAuth'), false);
});

test('each of the four roles gets exactly the scopes of the table, whatever the default list', () => {
  for (const [role, want] of Object.entries(TABLE)) {
    for (const defaults of DEFAULTS) {
      assert.deepEqual(scopes(as(role), defaults), want, `${role} with defaults ${JSON.stringify(defaults)}`);
    }
  }
});

test('graphql and jobs are given to no role', () => {
  for (const role of Object.keys(TABLE)) {
    const got = scopes(as(role), ['graphql', 'meta', 'data', 'sql', 'jobs']);
    assert.equal(got.includes('graphql'), false, role);
    assert.equal(got.includes('jobs'), false, role);
  }
});

test('no claim, a claim that is not an object, or a role that is not exactly one of the four: no scopes', () => {
  const contexts = [
    { sub: 'apitest-hook' }, // no cubebi claim
    { sub: 'apitest-hook', cubeCloud: { groups: ['finance'], userAttributes: { country: 'Germany' } } },
    { sub: 'apitest-hook', cubebi: null },
    { sub: 'apitest-hook', cubebi: 'admin' },
    { sub: 'apitest-hook', cubebi: ['admin'] },
    { sub: 'apitest-hook', cubebi: 7 },
    { sub: 'apitest-hook', cubebi: true },
    { sub: 'apitest-hook', cubebi: {} },
    { sub: 'apitest-hook', role: 'admin' }, // a role elsewhere in the token
    { sub: 'apitest-hook', cubeCloud: { role: 'admin' } },
    { sub: 'apitest-hook', cubebi: { roles: ['admin'] } },
    as(7),
    as(null),
    as(undefined),
    as(true),
    as({ role: 'admin' }),
    as(['admin']), // a list of roles
    as(['viewer', 'admin']),
    as('Admin'), // other case
    as('ADMIN'),
    as(' admin'), // spaces
    as('admin '),
    as('viewer\n'),
    as(''),
    as('owner'), // a fifth name
    as('superuser'),
    as('apitest-unknown-role'),
    as('__proto__'), // inherited keys of a plain object
    as('constructor'),
    as('toString'),
    as('hasOwnProperty'),
    as('valueOf'),
  ];
  for (const ctx of contexts) {
    for (const defaults of DEFAULTS) {
      assert.deepEqual(scopes(ctx, defaults), [], `${JSON.stringify(ctx)} with defaults ${JSON.stringify(defaults)}`);
    }
  }
});

test('a context that is undefined, null or not an object (the SQL interface hands it over as it is): no scopes', () => {
  for (const ctx of [undefined, null, 'admin', 7, true, [], [as('admin')], () => as('admin')]) {
    assert.deepEqual(scopes(ctx, ['graphql', 'meta', 'data', 'sql']), [], String(typeof ctx));
  }
  assert.deepEqual(config.contextToApiScopes(), []);
});

test('the default list given to the hook never adds a scope, and is not changed', () => {
  const defaults = ['graphql', 'meta', 'data', 'sql', 'jobs'];
  const copy = [...defaults];
  assert.deepEqual(scopes(as('viewer'), defaults), ['meta', 'data']);
  assert.deepEqual(scopes({ sub: 'apitest-hook' }, defaults), []);
  assert.deepEqual(defaults, copy);
});

test('a new list on every call: changing one answer changes neither the table nor the next answer', () => {
  const a = scopes(as('viewer'));
  const b = scopes(as('viewer'));
  assert.notEqual(a, b);
  a.push('sql');
  a.length = 0;
  assert.deepEqual(scopes(as('viewer')), ['meta', 'data']);
  const c = scopes(as('admin'));
  c.push('jobs');
  assert.deepEqual(scopes(as('admin')), ['meta', 'data', 'sql']);
  assert.equal(Array.isArray(scopes({})), true);
  assert.notEqual(scopes({}), scopes({}));
});

test('the hook throws on none of these, a context whose claim cannot be read included', () => {
  const throwing = {};
  Object.defineProperty(throwing, 'cubebi', { get() { throw new Error('made-up getter failure'); }, enumerable: true });
  const roleThrows = { cubebi: {} };
  Object.defineProperty(roleThrows.cubebi, 'role', { get() { throw new Error('made-up getter failure'); } });
  const proxy = new Proxy({}, { get() { throw new Error('made-up proxy failure'); } });
  for (const ctx of [throwing, roleThrows, proxy, Object.create(null), Object.create({ cubebi: { role: 'admin' } })]) {
    let got;
    assert.doesNotThrow(() => { got = scopes(ctx, ['meta', 'data']); });
    assert.equal(Array.isArray(got), true);
  }
  assert.deepEqual(scopes(throwing), []);
  assert.deepEqual(scopes(roleThrows), []);
  assert.deepEqual(scopes(proxy), []);
});

test('only the claim cubebi.role is read: other claims change nothing', () => {
  const plain = scopes(as('explorer'));
  const crowded = scopes({
    sub: 'apitest-hook',
    cubeCloud: { groups: ['finance', 'all-countries'], userAttributes: { country: 'Germany' } },
    cubebi: { role: 'explorer', scopes: ['sql', 'jobs', 'graphql'], admin: true },
    scopes: ['sql'],
    scope: 'sql jobs',
  });
  assert.deepEqual(crowded, plain);
});

// ---- The claim is read nowhere else (step 6 of the plan) --------------------------------------------------------------
const BEGIN = '// api-scopes: begin';
const END = '// api-scopes: end';

function modelFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...modelFiles(full));
    else out.push(full);
  }
  return out;
}

test('cube/cube.js has exactly one marked block, and names cubebi nowhere outside it', () => {
  const lines = fs.readFileSync(cubeJs, 'utf8').split('\n');
  const begins = lines.flatMap((l, i) => (l.trim() === BEGIN ? [i] : []));
  const ends = lines.flatMap((l, i) => (l.trim() === END ? [i] : []));
  assert.equal(begins.length, 1, `exactly one "${BEGIN}" line (found ${begins.length})`);
  assert.equal(ends.length, 1, `exactly one "${END}" line (found ${ends.length})`);
  assert.ok(begins[0] < ends[0], 'the block begins before it ends');
  const inside = lines.slice(begins[0] + 1, ends[0]);
  assert.ok(inside.some((l) => l.includes('cubebi')), 'the marked block reads the claim (it is the hook)');
  assert.ok(inside.some((l) => /function contextToApiScopes\b/.test(l)), 'the marked block holds the hook');
  const outside = lines
    .map((l, i) => ({ l, n: i + 1 }))
    .filter(({ n }) => n - 1 < begins[0] || n - 1 > ends[0])
    .filter(({ l }) => l.includes('cubebi'));
  assert.deepEqual(outside.map(({ n }) => `cube/cube.js:${n}`), [], 'cubebi outside the marked block');
});

test('no file under cube/model/ names cubebi, and there are model files to read', () => {
  const files = modelFiles(path.join(cubeDir, 'model'));
  assert.ok(files.length > 0, 'no model file found under cube/model/');
  const views = files.filter((f) => f.includes(`${path.sep}views${path.sep}`));
  assert.ok(views.length > 0, 'no view file found under cube/model/views/');
  const hits = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(text.length > 0, `${path.relative(cubeDir, f)} is empty`);
    if (text.includes('cubebi')) hits.push(path.relative(cubeDir, f));
  }
  assert.deepEqual(hits, [], 'cubebi under cube/model/');
});
