// Tests of the sign-in hooks in cube/cube.js without Cube (plan 1.4 package 3, task 1.4.10, ADR 0029): checkSqlAuth
// refuses every sign-in to Cube's SQL protocol, whatever the user and password, and checkAuth is not defined (hard
// rule 3: a custom checkAuth replaces Cube's own JWT check, ADR 0004). Run with the other hook tests in a throwaway
// container on the pinned Node image (no network), as tests/cube/logger-hook.test.mjs shows:
//
//   docker run --rm --name cubebi-hooktest --network none --user "$(id -u):$(id -g)" \
//     -v "$PWD/cube:/w/cube:ro" -v "$PWD/tests/cube:/w/tests/cube:ro" -w /w <pinned node image> \
//     node --test 'tests/cube/*.test.mjs'
//
// What Cube does with the refusal (the client sees only 28P01 "password authentication failed", the hook's text goes to
// Cube's log, no generated password is printed) is checked on a running stack by scripts/verify.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// No receiver: the logger is never called here, so the query-log settings stay unset.
delete process.env.CUBEBI_QUERY_LOG_URL;
const cubeJs = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cube', 'cube.js');
const config = createRequire(import.meta.url)(cubeJs);

test('checkAuth is not defined (hard rule 3, ADR 0004)', () => {
  assert.equal(Object.prototype.hasOwnProperty.call(config, 'checkAuth'), false);
  assert.equal(config.checkAuth, undefined);
});

test('canSwitchSqlUser and the SQL user settings are not defined (Cube keeps its default, which refuses a __user switch)', () => {
  for (const key of ['canSwitchSqlUser', 'sqlUser', 'sqlPassword', 'sqlSuperUser']) {
    assert.equal(Object.prototype.hasOwnProperty.call(config, key), false, key);
  }
});

test('checkSqlAuth is defined, so Cube never builds its default check (which would generate and print a password)', () => {
  assert.equal(typeof config.checkSqlAuth, 'function');
});

test('checkSqlAuth refuses every user and password, and never returns a password or a security context', async () => {
  const cases = [
    ['cubebi', 'made-up-old-password'], // the shared login before task 1.4.10
    ['cube', 'made-up-password'], // Cube's default user name
    ['cube', ''], // an empty password
    ['cube', null], // what Cube passes for a __user switch
    ['', ''],
    ['apitest-someone', 'made-up-password'],
    [undefined, undefined],
  ];
  for (const [user, password] of cases) {
    for (const request of [{ protocol: 'postgres', method: 'password' }, {}, undefined]) {
      await assert.rejects(
        Promise.resolve().then(() => config.checkSqlAuth(request, user, password)),
        (e) => e instanceof Error && /SQL protocol is closed/.test(e.message),
        `user ${JSON.stringify(user)}`,
      );
    }
  }
});

test("checkSqlAuth's refusal names neither the user nor the password", async () => {
  try {
    await config.checkSqlAuth({}, 'apitest-user-name-in-message', 'apitest-password-in-message');
    assert.fail('accepted');
  } catch (e) {
    assert.doesNotMatch(String(e.message), /apitest-user-name-in-message|apitest-password-in-message/);
  }
});
