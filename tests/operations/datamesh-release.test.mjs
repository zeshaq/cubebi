// Run from the repository after npm --prefix platform run build.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { inventory } from '../../scripts/datamesh-inventory.mjs';
import { databaseReady, probe } from '../../platform/dist/release-check.js';
import { MIGRATIONS_DIR, readMigrations } from '../../platform/dist/migrate.js';

const root = new URL('../../', import.meta.url);
const git = (...args) => execFileSync('git', args, { cwd: root });

test('download review uses only pinned inputs, including the renderer browser and DB', () => {
  const commit = git('rev-parse', 'HEAD').toString().trim();
  const report = inventory(commit);
  assert.equal(report.commit, commit);
  assert.match(report.database, /^postgres:.+@sha256:[a-f0-9]{64}$/);
  assert.deepEqual(report.builds.map(b => b.part), ['platform', 'proxy', 'renderer']);
  assert.ok(report.builds[2].images.some(i => i.startsWith('mcr.microsoft.com/playwright:')));
  for (const build of report.builds) {
    for (const image of build.images) assert.match(image, /@sha256:[a-f0-9]{64}$/);
  }
  assert.deepEqual(Object.keys(report.locks).sort(), ['platform', 'renderer', 'web']);
  for (const { file, downloads, sha256 } of Object.values(report.locks)) {
    const bytes = git('show', commit + ':' + file);
    assert.equal(sha256, createHash('sha256').update(bytes).digest('hex'));
    const { packages } = JSON.parse(bytes);
    assert.equal(downloads.length, Object.keys(packages).length - 1);
    for (const entry of downloads) {
      assert.equal(entry.resolved, packages[entry.path].resolved);
      assert.equal(entry.integrity, packages[entry.path].integrity);
    }
  }
  for (const ref of ['main', 'HEAD', commit.slice(0, 8), git('rev-parse', 'HEAD^{tree}').toString().trim()]) {
    assert.throws(() => inventory(ref));
  }
});

test('the declaration requests interactive BI only and carries no installer decisions', () => {
  const product = JSON.parse(readFileSync(new URL('packaging/datamesh/product.json', root)));
  assert.deepEqual(product, {
    title: 'CubeBI', kind: 'bi', model: 'no-model', asks_as: 'token', own_schema: 'none',
    runs: false, calls_doors: ['measures'], sign_in: { pkce: 'S256' },
  });
});

test('release check fails without configuration and never prints environment values', () => {
  const run = spawnSync(process.execPath, ['platform/dist/release-check.js'], {
    cwd: root, env: { CUBEJS_API_SECRET: 'synthetic', APP_DB_URL: 'invalid-private-setting' }, encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  assert.equal(run.stdout, 'FAIL  Platform configuration\n');
  assert.equal(run.stderr, '');
});

test('the HTTP probe only uses loopback GET, never follows redirects, and rejects cacheable refusals and cookies', async t => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push([req.method, req.headers.host, req.url, req.headers.cookie, req.headers.authorization]);
    if (req.url === '/redirect') return res.writeHead(302, { location: '/health' }).end();
    if (req.url === '/health') return res.writeHead(200).end();
    if (req.url === '/cookie') res.setHeader('Set-Cookie', 'synthetic');
    if (req.url !== '/cacheable') res.setHeader('Cache-Control', 'no-store');
    res.writeHead(401).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const check = (path, status) => probe(server.address().port, 'reports.example.test', path, status);
  assert.equal(await check('/health', 200), true);
  assert.equal(await check('/redirect', 200), false);
  assert.equal(await check('/cookie', 401), false);
  assert.equal(await check('/cacheable', 401), false);
  assert.equal(await check('/private', 401), true);
  assert.equal(await check('/private', 200), false);
  assert.equal(seen.length, 6);
  for (const [method, host, , cookie, auth] of seen) {
    assert.deepEqual([method, host, cookie, auth], ['GET', 'reports.example.test', undefined, undefined]);
  }
});

test('the DB check holds one read-only snapshot and refuses missing, changed and unprotected schemas', async () => {
  const files = readMigrations(MIGRATIONS_DIR);
  const inspect = async (rows, ok, rollback = false) => {
    const statements = [];
    const db = {
      on() {}, off() {}, release() {},
      async query(sql) {
        statements.push(sql);
        return { rows: sql.includes('FROM public.schema_migrations') ? rows : [{ ok }] };
      },
    };
    try {
      return await databaseReady({ connect: async () => db });
    } finally {
      assert.equal(statements[0], 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      assert.equal(statements.at(-1), rollback ? 'ROLLBACK' : 'COMMIT');
      for (const sql of statements.slice(1, -1)) assert.match(sql.trim(), /^(SELECT |SET LOCAL search_path = pg_catalog|SELECT\n)/);
    }
  };
  assert.equal(await inspect(files, true), true);
  assert.equal(await inspect(files.slice(1), true), false);
  assert.equal(await inspect(files, false), false);
  await assert.rejects(inspect([{ ...files[0], checksum: 'changed' }, ...files.slice(1)], true, true), /changed/);
});

test('packaged probes accept the real platform health and anonymous responses without reading sessions', async t => {
  const { createApp } = await import('../../platform/dist/app.js');
  const { loadConfig } = await import('../../platform/dist/config.js');
  const { randomBytes } = await import('node:crypto');
  const secret = () => randomBytes(32).toString('hex');
  const config = loadConfig({
    CUBEBI_PROXY_TLS: '1', CUBEBI_PUBLIC_URL: 'https://reports.example.test',
    CUBEBI_SESSION_KEY: secret(), APP_DB_URL: 'postgres://db.invalid/bi_app',
    KEYCLOAK_PUBLIC_URL: 'https://reports.example.test/auth',
    KEYCLOAK_URL: 'http://keycloak:8080/auth', KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
    CUBEJS_API_SECRET: secret(), KEYCLOAK_DIRECTORY_CLIENT_SECRET: secret(), KEYCLOAK_PLATFORM_CLIENT_SECRET: secret(),
    CUBEBI_OIDC_ISSUER: 'https://idp.example.test', CUBEBI_OIDC_AUTHORIZATION_URL: 'https://idp.example.test/authorize',
    CUBEBI_OIDC_TOKEN_URL: 'https://idp.example.test/token', CUBEBI_OIDC_JWKS_URL: 'https://idp.example.test/keys',
    CUBEBI_OIDC_REVOCATION_URL: 'https://idp.example.test/revoke', CUBEBI_OIDC_CLIENT_SECRET: secret(),
    CUBEBI_OIDC_CLIENT_AUTH: 'client_secret_post',
  });
  const queries = [];
  const server = createApp(config, { async query(sql) { queries.push(sql); return { rows: [] }; } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address();
  const host = new URL(config.publicUrl).host;
  assert.equal(await probe(port, host, '/api/health', 200), true);
  assert.equal(await probe(port, 'invalid', '/api/health', 403), true);
  for (const path of ['/api/me', '/api/reports', '/api/dashboards', '/cubejs-api/v1/meta']) {
    assert.equal(await probe(port, host, path, 401), true);
  }
  assert.deepEqual(queries, ['SELECT 1']);
});
