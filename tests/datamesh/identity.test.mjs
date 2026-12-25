// Use the same OIDC client, PKCE generation, JWKS checks and claim mapping as platform sign-in.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { Oidc, classifyCallError } from '../../platform/dist/oidc.js';
import { createIdentity } from './identity.mjs';
import { signInRequest, signIn, exchange } from './client.mjs';

const value = () => randomBytes(32).toString('base64url');
const invalidGrant = error => classifyCallError(error).kind === 'invalid_grant';

test('the platform maps plain groups, verifies the signed ID token and rotates and revokes refresh tokens', async () => {
  const idp = createIdentity();
  const { oidc, checks, url } = await signInRequest(idp);
  const callback = idp.authorize(url, 'reader-a');
  const { claims, refreshToken } = await oidc.redeem(callback, checks);
  assert.equal(claims.sub, 'reader-a');
  assert.ok(claims.sid);
  assert.deepEqual(claims.groups, ['demo-analysts']);
  assert.deepEqual(claims.roles, ['explorer']);
  assert.equal(claims.country, null);
  assert.ok(refreshToken);
  await assert.rejects(oidc.redeem(callback, checks), invalidGrant);
  const rotated = await oidc.refresh(refreshToken);
  assert.equal(rotated.claims.sub, claims.sub);
  assert.equal(rotated.claims.sid, claims.sid);
  assert.ok(rotated.refreshToken);
  assert.notEqual(rotated.refreshToken, refreshToken);
  await assert.rejects(oidc.refresh(refreshToken), invalidGrant);
  await oidc.revoke(rotated.refreshToken);
  await assert.rejects(oidc.refresh(rotated.refreshToken), invalidGrant);
});

test('the provider refuses unsupported authorization requests before issuing a code', async () => {
  const idp = createIdentity();
  const { url } = await signInRequest(idp);
  const duplicate = new URL(url);
  duplicate.searchParams.append('scope', 'offline_access');
  assert.throws(() => idp.authorize(duplicate, 'reader-a'), /invalid_request/);
  for (const [param, value] of [
    ['scope', 'openid offline_access'], ['response_type', 'token'], ['client_id', 'unknown'],
    ['redirect_uri', 'https://other.invalid/callback'], ['code_challenge_method', 'plain'],
    ['code_challenge', ''], ['nonce', ''], ['state', ''],
  ]) {
    const bad = new URL(url);
    bad.searchParams.set(param, value);
    assert.throws(() => idp.authorize(bad, 'reader-a'), /invalid_request/, param);
  }
});

test('redeeming a code requires the configured client and the original verifier', async () => {
  const idp = createIdentity();
  const { oidc, checks, url } = await signInRequest(idp);
  const unauthenticated = new Oidc(idp.provider, value(), { fetch: idp.fetch });
  await assert.rejects(unauthenticated.redeem(idp.authorize(url, 'reader-a'), checks),
    error => classifyCallError(error).code === 'invalid_client');
  const callback = idp.authorize(url, 'reader-a');
  await assert.rejects(oidc.redeem(callback, { ...checks, verifier: value() }), invalidGrant);
  await assert.rejects(oidc.redeem(callback, checks), invalidGrant);
});

test('only a current user access token can be exchanged for the configured audience and scope', async () => {
  const idp = createIdentity();
  const { tokens } = await signIn(idp, 'reader-a');
  for (const overrides of [
    { audience: 'other-demo-service' }, { scope: 'demo.write' }, { scope: 'demo.read offline_access' },
    { subject_token: tokens.refresh_token }, { subject_token_type: 'invalid' }, { requested_subject: 'reader-b' },
  ]) {
    assert.equal((await exchange(idp, tokens.access_token, overrides)).status, 400);
  }
  const issued = await exchange(idp, tokens.access_token);
  assert.equal(issued.status, 200);
  assert.equal(issued.headers.get('cache-control'), 'no-store');
  const scoped = await issued.json();
  assert.ok(scoped.access_token);
  assert.equal(scoped.scope, 'demo.read');
  assert.equal(scoped.refresh_token, undefined);
  assert.equal((await exchange(idp, scoped.access_token)).status, 400);
});

test('provider logout ends only the selected session, including further exchanges and refresh', async () => {
  const idp = createIdentity();
  const { oidc } = await signInRequest(idp);
  const a = (await signIn(idp, 'reader-a')).tokens;
  const b = (await signIn(idp, 'reader-b')).tokens;
  const logout = new URL(idp.logoutUrl);
  logout.searchParams.set('id_token_hint', a.id_token);
  assert.equal((await idp.fetch(logout)).status, 200);
  await assert.rejects(oidc.refresh(a.refresh_token), invalidGrant);
  assert.equal((await exchange(idp, a.access_token)).status, 400);
  assert.equal((await exchange(idp, b.access_token)).status, 200);
  assert.equal((await oidc.refresh(b.refresh_token)).claims.sub, 'reader-b');
});
