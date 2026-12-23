// allowInsecureRequests (plan 1.4 package 4, step 2): the library's permission for plain http is given only when an
// address it is handed is http (by default every address of CubeBI's own Keycloak but the issuer is), never when every
// address is https. The library is wrapped in this file only, to count the calls; it behaves as itself.
import * as real from 'openid-client';
import { describe, expect, it, vi } from 'vitest';

vi.mock('openid-client', async (importOriginal) => {
  const m = await importOriginal<typeof real>();
  return { ...m, allowInsecureRequests: vi.fn(m.allowInsecureRequests) };
});

const { allowInsecureRequests } = await import('openid-client');
const { loadConfig } = await import('../src/config.js');
const { buildConfiguration } = await import('../src/oidc.js');

const base = {
  CUBEJS_API_SECRET: 'made-up-cube-secret-for-unit-tests',
  APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
  CUBEBI_PUBLIC_URL: 'http://127.0.0.1:18550',
  CUBEBI_SESSION_KEY: 'a'.repeat(64),
  KEYCLOAK_PUBLIC_URL: 'http://127.0.0.1:18550/auth',
  KEYCLOAK_URL: 'http://keycloak:8080/auth',
  KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
  KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-keycloak-secret-0123456789abcdef',
};
const https = {
  CUBEBI_OIDC_ISSUER: 'https://idp.example.invalid/realms/made-up',
  CUBEBI_OIDC_AUTHORIZATION_URL: 'https://idp.example.invalid/realms/made-up/authorize',
  CUBEBI_OIDC_TOKEN_URL: 'https://idp-back.example.invalid/token',
  CUBEBI_OIDC_JWKS_URL: 'https://idp-back.example.invalid/keys',
  CUBEBI_OIDC_REVOCATION_URL: 'https://idp-back.example.invalid/revoke',
  CUBEBI_OIDC_CLIENT_SECRET: 'made-up-idp-secret-0123456789abcdefghij',
};
const calls = (): number => vi.mocked(allowInsecureRequests).mock.calls.length;

describe('allowInsecureRequests', () => {
  it('is not given when every address is https', () => {
    const before = calls();
    const c = loadConfig({ ...base, ...https });
    buildConfiguration(c.provider, c.oidcClientSecret);
    expect(calls() - before).toBe(0);
  });

  it('is given for the defaults (plain http inside the network, ADR 0021)', () => {
    const before = calls();
    const c = loadConfig(base);
    buildConfiguration(c.provider, c.oidcClientSecret);
    expect(calls() - before).toBe(1);
  });

  it('is given when only the authorization address is http (on 127.0.0.1), or only a back-channel one', () => {
    for (const over of [
      {
        CUBEBI_OIDC_ISSUER: 'http://127.0.0.1:18951/realms/made-up',
        CUBEBI_OIDC_AUTHORIZATION_URL: 'http://127.0.0.1:18951/realms/made-up/authorize',
      },
      { CUBEBI_OIDC_JWKS_URL: 'http://made-up-idp:8080/keys' },
    ]) {
      const before = calls();
      const c = loadConfig({ ...base, ...https, ...over });
      buildConfiguration(c.provider, c.oidcClientSecret);
      expect(calls() - before).toBe(1);
    }
  });
});
