// Capture the fixture's opaque token for direct service tests. The HTTP integration uses the sealed session instead.
import { randomBytes } from 'node:crypto';
import { Oidc, pkceChallenge } from '../../platform/dist/oidc.js';

const value = () => randomBytes(32).toString('base64url');

export async function signInRequest(idp) {
  const oidc = new Oidc(idp.provider, idp.clientSecret, { fetch: idp.fetch });
  const checks = { verifier: value(), nonce: value(), state: value() };
  const url = new URL(oidc.authorizationUrl({
    state: checks.state, nonce: checks.nonce, codeChallenge: await pkceChallenge(checks.verifier), promptLogin: false,
  }));
  return { oidc, checks, url };
}

export async function signIn(idp, subject) {
  let tokens;
  const { oidc, checks, url } = await signInRequest({
    ...idp,
    async fetch(endpoint, options) {
      const response = await idp.fetch(endpoint, options);
      if (String(endpoint) === idp.provider.tokenUrl && response.ok) tokens = await response.clone().json();
      return response;
    },
  });
  const { claims } = await oidc.redeem(idp.authorize(url, subject), checks);
  return { tokens, claims };
}

export function exchange(idp, accessToken, overrides = {}) {
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    client_id: idp.provider.clientId, client_secret: idp.clientSecret,
    subject_token: accessToken, requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    audience: 'demo-service', scope: 'demo.read',
    ...overrides,
  });
  return idp.fetch(idp.provider.tokenUrl, {
    method: 'POST', body,
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
  });
}
