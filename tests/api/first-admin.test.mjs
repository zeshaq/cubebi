// The once-only owner's first sign-in on a copy or CI's own stack (plan 1.3 package 4, revision 11 S5): the password
// from that stack's own .env is passed by name. Stop at the required password update, leaving it valid for a rerun.
// scripts/test-api.sh passes the password only while UPDATE_PASSWORD is still pending on the enabled owner account and no
// failed sign-in is counted against it; for a state it read that rules this out it passes CUBEBI_FIRST_ADMIN_SKIP, the
// reason, and this test is skipped, so a dead password is never typed for the real administrator (G2 pass 3 of epic
// 1.3, S3). A state it could not read is no reason to skip: test-api.sh refuses the run (exit 2) before this file runs
// (G2 pass 4, S1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Jar, browse, loginForm, startLogin } from './lib.mjs';

const skip = process.env.CUBEBI_FIRST_ADMIN_SKIP;

test('owner signs in through the standard flow with the copy env password and stops at UPDATE_PASSWORD', {
  skip: skip ? `no password sent for owner: ${skip}` : false,
}, async () => {
  const password = process.env.CUBEBI_FIRST_ADMIN_PASSWORD;
  assert.ok(password, 'CUBEBI_FIRST_ADMIN_PASSWORD is passed by name');
  const jar = new Jar();
  const login = await startLogin(jar);
  assert.equal(login.status, 302);
  let page = await browse(jar, login.location);
  const form = loginForm(page.body);
  assert.ok(form?.action && form.asksUsername, 'Keycloak shows its full sign-in form');
  page = await browse(jar, form.action, {
    method: 'POST',
    form: { username: 'owner', password, credentialId: '' },
  });
  for (let i = 0; i < 6 && (page.status === 302 || page.status === 303); i++) {
    const location = new URL(page.location, login.location);
    assert.notEqual(location.pathname, '/api/auth/callback', 'the first sign-in must not complete before the password update');
    page = await browse(jar, location.href);
  }
  assert.equal(page.status, 200);
  assert.match(page.body, /id="kc-passwd-update-form"/, 'Keycloak requires UPDATE_PASSWORD');
  assert.equal(jar.get('cubebi_session') === undefined, true, 'no platform session is created');
});
