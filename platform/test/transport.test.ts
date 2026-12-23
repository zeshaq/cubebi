// The transport of the platform's outbound calls (plan 1.4 package 4, D-1.4-u; ADR 0035; G1 pass 1, B1): Node's own
// fetch, exactly as before the package, in every case but the provider's back channel with CUBEBI_OIDC_CA_FILE set.
// Without the key the package undici is never loaded; with it, loading and using undici leaves what the global fetch
// dispatches through as it was (Node 22's fetch reads its dispatcher from Symbol.for('undici.globalDispatcher.1'),
// which undici 8 overwrites when it loads). The platform's real modules are loaded in three ways: in this test file's
// own process (vitest runs every test file in a fresh worker, whose fetch already has Node's dispatcher in place), and
// in a plain Node process each, as the platform starts (nothing has used fetch yet, so Node has not installed its
// dispatcher when the configuration is built), without and with the file. transportPlanted.test.ts loads undici with a
// planted dispatcher in place. Every value is made up.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { rootCertificates } from 'node:tls';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const NODE_DISPATCHER = Symbol.for('undici.globalDispatcher.1');
const UNDICI8_DISPATCHER = Symbol.for('undici.globalDispatcher.2');
const g = globalThis as unknown as Record<symbol, unknown>;

/** Whether the package undici has been loaded into this process (its files in the shared module cache). */
function undiciLoaded(): boolean {
  return Object.keys(require.cache).some((k) => k.includes(`${path.sep}node_modules${path.sep}undici${path.sep}`));
}

/** What the global fetch dispatches through, and undici 8's own slot, as they are now. */
function dispatchers(): [unknown, unknown] {
  return [g[NODE_DISPATCHER], g[UNDICI8_DISPATCHER]];
}

/**
 * A plain Node process that loads the platform's real modules from src/ (Node's own type stripping, the imports' .js
 * names resolved to the .ts files), builds the configuration from env and the application as server.ts does, reports
 * the two global slots, then fetches target with the global fetch and reports what it dispatched through.
 */
const CHILD = `
import { createRequire, register } from 'node:module';
register('data:text/javascript,' + encodeURIComponent(
  'export async function resolve(s, c, next) {' +
  '  if (s.startsWith(".") && s.endsWith(".js") && c.parentURL?.endsWith(".ts")) {' +
  '    try { return await next(s.slice(0, -3) + ".ts", c); } catch {}' +
  '  }' +
  '  return next(s, c);' +
  '}'));
const [srcUrl, envJson, target] = process.argv.slice(1);
const require = createRequire(srcUrl);
const keys = [Symbol.for('undici.globalDispatcher.1'), Symbol.for('undici.globalDispatcher.2')];
const loaded = () => Object.keys(require.cache).some((k) => k.includes('/node_modules/undici/'));
const out = { loadedBefore: loaded(), before: keys.map((k) => typeof globalThis[k]) };
const { loadConfig } = await import(new URL('config.ts', srcUrl).href);
const { createApp } = await import(new URL('app.ts', srcUrl).href);
const config = loadConfig(JSON.parse(envJson));
out.ca = config.provider.caCertificates !== null;
const slots = keys.map((k) => globalThis[k]);
createApp(config, {}, { log: () => {} });
out.loaded = loaded();
out.slotsKept = keys.map((k, i) => globalThis[k] === slots[i]);
out.body = await (await fetch(target)).text();
const used = globalThis[keys[0]];
out.used = typeof used;
out.undiciSlot = typeof globalThis[keys[1]];
if (out.loaded) {
  const u = require('undici');
  out.usedIsUndici = [u.Agent, u.Dispatcher, u.Dispatcher1Wrapper].some((c) => used instanceof c);
}
console.log(JSON.stringify(out));
`;

interface ChildReport {
  loadedBefore: boolean;
  before: string[];
  ca: boolean;
  loaded: boolean;
  slotsKept: boolean[];
  body: string;
  used: string;
  undiciSlot: string;
  usedIsUndici?: boolean;
}

async function platformProcess(env: Record<string, string>): Promise<ChildReport> {
  const srcUrl = new URL('../src/', import.meta.url).href;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    ['--input-type=module', '--no-warnings', '-e', CHILD, srcUrl, JSON.stringify(env), target],
    { timeout: 30_000 },
  );
  return JSON.parse(stdout.trim().split('\n').pop() ?? '') as ChildReport;
}

const base = {
  CUBEJS_API_SECRET: 'made-up-cube-secret-for-unit-tests',
  APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
  CUBEBI_PUBLIC_URL: 'http://127.0.0.1:18550',
  CUBEBI_SESSION_KEY: 'ab'.repeat(32),
  KEYCLOAK_PUBLIC_URL: 'http://127.0.0.1:18550/auth',
  KEYCLOAK_URL: 'http://keycloak:8080/auth',
  KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
  KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-keycloak-secret-for-unit-tests',
};
const IDP = {
  CUBEBI_OIDC_ISSUER: 'https://idp.example.invalid/realms/made-up',
  CUBEBI_OIDC_AUTHORIZATION_URL: 'https://idp.example.invalid/realms/made-up/authorize',
  CUBEBI_OIDC_TOKEN_URL: 'https://idp-back.example.invalid/token',
  CUBEBI_OIDC_JWKS_URL: 'https://idp-back.example.invalid/keys',
  CUBEBI_OIDC_REVOCATION_URL: 'https://idp-back.example.invalid/revoke',
  CUBEBI_OIDC_CLIENT_SECRET: 'made-up-idp-secret-for-unit-tests',
};
const dir = mkdtempSync(path.join(tmpdir(), 'apitest-transport-'));
const caFile = path.join(dir, 'ca.pem');
writeFileSync(caFile, `${rootCertificates[0]}\n`);
const log = (): void => {};
/** A plain HTTP server on a loopback port the system picks, standing for any outbound address. */
const server = http.createServer((_req, res) => res.end('ok'));
let target = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  target = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the transport of outbound calls (D-1.4-u): Node fetch as before, undici only for the CA file', () => {
  it('without CUBEBI_OIDC_CA_FILE the platform never loads undici and the global fetch is untouched', async () => {
    // The precondition: nothing has loaded undici 8 in this process yet.
    expect(undiciLoaded()).toBe(false);
    expect(g[UNDICI8_DISPATCHER]).toBeUndefined();
    const before = dispatchers();
    const { loadConfig } = await import('../src/config.js');
    const { createApp } = await import('../src/app.js');
    const { Oidc } = await import('../src/oidc.js');
    await import('../src/cubeProxy.js');
    // CubeBI's own Keycloak (the defaults), another provider on plain http, and another on https with Node's trust.
    const plain = {
      CUBEBI_OIDC_ISSUER: 'http://127.0.0.1:18951/realms/made-up',
      CUBEBI_OIDC_AUTHORIZATION_URL: 'http://127.0.0.1:18951/realms/made-up/authorize',
      CUBEBI_OIDC_TOKEN_URL: 'http://made-up-idp:8080/token',
      CUBEBI_OIDC_JWKS_URL: 'http://made-up-idp:8080/keys',
      CUBEBI_OIDC_REVOCATION_URL: 'http://made-up-idp:8080/revoke',
      CUBEBI_OIDC_CLIENT_SECRET: 'made-up-idp-secret-for-unit-tests',
    };
    for (const env of [base, { ...base, ...plain }, { ...base, ...IDP }]) {
      const config = loadConfig(env);
      expect(config.provider.caCertificates).toBeNull();
      createApp(config, {} as pg.Pool, { log });
      new Oidc(config.provider, config.oidcClientSecret, { log });
    }
    expect(undiciLoaded()).toBe(false);
    expect(dispatchers()).toEqual(before);
    expect(dispatchers()[0]).toBe(before[0]);
    expect(dispatchers()[1]).toBe(before[1]);
  });

  it('with CUBEBI_OIDC_CA_FILE and the dispatcher of Node in place, the global fetch keeps it', async () => {
    // Vitest's worker has already used Node's fetch: Node's own Agent (of the undici bundled in Node) is in place.
    const before = dispatchers();
    const nodeOwn = before[0];
    expect(nodeOwn).toBeDefined();
    expect(before[1]).toBeUndefined();
    const { loadConfig } = await import('../src/config.js');
    const { createApp } = await import('../src/app.js');
    const config = loadConfig({ ...base, ...IDP, CUBEBI_OIDC_CA_FILE: caFile });
    expect(config.provider.caCertificates).not.toBeNull();
    createApp(config, {} as pg.Pool, { log });
    // undici was loaded (else the case would prove nothing), and both global slots are as they were.
    expect(undiciLoaded()).toBe(true);
    expect(dispatchers()[0]).toBe(nodeOwn);
    expect(dispatchers()[1]).toBe(before[1]);
    // The global fetch still goes through Node's own Agent, not undici 8's Agent or its wrapper.
    const undici = require('undici') as typeof import('undici');
    expect(nodeOwn).not.toBeInstanceOf(undici.Dispatcher);
    expect(nodeOwn).not.toBeInstanceOf(undici.Dispatcher1Wrapper);
    expect(await (await fetch(target)).text()).toBe('ok');
    expect(g[NODE_DISPATCHER]).toBe(nodeOwn);
    // A second configuration with the file (undici already loaded) changes nothing either.
    createApp(config, {} as pg.Pool, { log });
    expect(dispatchers()).toEqual([nodeOwn, undefined]);
    expect(g[NODE_DISPATCHER]).toBe(nodeOwn);
  });

  it('a platform process without CUBEBI_OIDC_CA_FILE never loads undici; its fetch uses the dispatcher Node installs', async () => {
    for (const env of [base, { ...base, ...IDP }]) {
      const r = await platformProcess(env);
      expect(r.loadedBefore).toBe(false);
      expect(r.ca).toBe(false);
      expect(r.before).toEqual(['undefined', 'undefined']);
      expect(r.loaded).toBe(false);
      expect(r.slotsKept).toEqual([true, true]);
      expect(r.body).toBe('ok');
      expect(r.used).toBe('object');
      expect(r.undiciSlot).toBe('undefined');
    }
  });

  it('a platform process with CUBEBI_OIDC_CA_FILE loads undici at start; its fetch still uses the dispatcher Node installs', async () => {
    const r = await platformProcess({ ...base, ...IDP, CUBEBI_OIDC_CA_FILE: caFile });
    expect(r.loadedBefore).toBe(false);
    expect(r.ca).toBe(true);
    // Nothing had used fetch when the configuration was built: both slots were empty, and stay so through the load.
    expect(r.before).toEqual(['undefined', 'undefined']);
    expect(r.loaded).toBe(true);
    expect(r.slotsKept).toEqual([true, true]);
    // The global fetch then installs and uses Node's own dispatcher, not undici 8's Agent or its wrapper.
    expect(r.body).toBe('ok');
    expect(r.used).toBe('object');
    expect(r.usedIsUndici).toBe(false);
    expect(r.undiciSlot).toBe('undefined');
  });
});
