// The transport of outbound calls with a planted dispatcher (plan 1.4 package 4, D-1.4-u; ADR 0035; G1 pass 1, B1): a
// recording dispatcher stands where Node's fetch reads its dispatcher (Symbol.for('undici.globalDispatcher.1')) before
// the platform's real modules are imported here and a configuration with CUBEBI_OIDC_CA_FILE loads undici. The global
// fetch must still dispatch through it afterwards, and the back channel's fetch must not. This file runs in a process
// of its own (vitest runs every test file in a fresh worker), so the first load of undici is the one this file makes.
// Every value is made up.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { rootCertificates } from 'node:tls';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const NODE_DISPATCHER = Symbol.for('undici.globalDispatcher.1');
const g = globalThis as unknown as Record<symbol, unknown>;

/** A dispatcher that records every call and fails it at once (no connection is made). */
class PlantedDispatcher {
  calls: string[] = [];
  dispatch(opts: { origin?: unknown; path?: string }, handler: { onError?: (e: Error) => void }): boolean {
    this.calls.push(`${String(opts.origin)}${opts.path ?? ''}`);
    queueMicrotask(() => handler.onError?.(new Error('planted dispatcher: no connection')));
    return true;
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  destroy(): Promise<void> {
    return Promise.resolve();
  }
}

const dir = mkdtempSync(path.join(tmpdir(), 'apitest-transport-planted-'));
const caFile = path.join(dir, 'ca.pem');
writeFileSync(caFile, `${rootCertificates[0]}\n`);
/** A plain HTTP server on a loopback port the system picks: any dispatcher but the planted one would reach it. */
let requests = 0;
const server = http.createServer((_req, res) => {
  requests += 1;
  res.end('ok');
});
let port = 0;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the transport of outbound calls (D-1.4-u), with a planted dispatcher', () => {
  it('after undici is loaded for the CA file, the global fetch still dispatches through the planted one', async () => {
    expect(
      Object.keys(require.cache).some((k) => k.includes(`${path.sep}node_modules${path.sep}undici${path.sep}`)),
    ).toBe(false);
    const planted = new PlantedDispatcher();
    g[NODE_DISPATCHER] = planted;
    // The control before the load: the global fetch reaches the planted dispatcher.
    await expect(fetch(`http://127.0.0.1:${port}/before`)).rejects.toThrow();
    expect(planted.calls).toEqual([`http://127.0.0.1:${port}/before`]);

    const { loadConfig } = await import('../src/config.js');
    const { createApp } = await import('../src/app.js');
    const { buildConfiguration } = await import('../src/oidc.js');
    const config = loadConfig({
      CUBEJS_API_SECRET: 'made-up-cube-secret-for-unit-tests',
      APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
      CUBEBI_PUBLIC_URL: 'http://127.0.0.1:18550',
      CUBEBI_SESSION_KEY: 'cd'.repeat(32),
      KEYCLOAK_PUBLIC_URL: 'http://127.0.0.1:18550/auth',
      KEYCLOAK_URL: 'http://keycloak:8080/auth',
      KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
      KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
      KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-keycloak-secret-for-unit-tests',
      CUBEBI_OIDC_ISSUER: 'https://idp.example.invalid/realms/made-up',
      CUBEBI_OIDC_AUTHORIZATION_URL: 'https://idp.example.invalid/realms/made-up/authorize',
      CUBEBI_OIDC_TOKEN_URL: `https://127.0.0.1:${port}/token`,
      CUBEBI_OIDC_JWKS_URL: `https://127.0.0.1:${port}/keys`,
      CUBEBI_OIDC_REVOCATION_URL: `https://127.0.0.1:${port}/revoke`,
      CUBEBI_OIDC_CLIENT_SECRET: 'made-up-idp-secret-for-unit-tests',
      CUBEBI_OIDC_CA_FILE: caFile,
    });
    createApp(config, {} as pg.Pool, { log: () => {} });
    expect(
      Object.keys(require.cache).some((k) => k.includes(`${path.sep}node_modules${path.sep}undici${path.sep}`)),
    ).toBe(true);
    expect(g[NODE_DISPATCHER]).toBe(planted);

    // The global fetch (the Cube proxy's, and any other) still goes through the planted dispatcher.
    await expect(fetch(`http://127.0.0.1:${port}/after`)).rejects.toThrow();
    expect(planted.calls).toEqual([`http://127.0.0.1:${port}/before`, `http://127.0.0.1:${port}/after`]);
    expect(requests).toBe(0);

    // The back channel's fetch goes through undici's own dispatcher, never the planted one.
    const client = await import('openid-client');
    const backChannel = buildConfiguration(config.provider, config.oidcClientSecret)[client.customFetch];
    expect(typeof backChannel).toBe('function');
    // The server speaks plain HTTP, so undici's TLS handshake fails there; the planted dispatcher is not asked.
    await expect(
      backChannel?.(`https://127.0.0.1:${port}/token`, {
        method: 'POST',
        headers: {},
        body: undefined,
        redirect: 'manual',
      }),
    ).rejects.toThrow();
    expect(planted.calls).toHaveLength(2);
    expect(g[NODE_DISPATCHER]).toBe(planted);
  });
});
