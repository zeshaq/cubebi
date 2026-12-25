// Package self-check. No sign-in, session, application write or external HTTP request.
// Only the fixed labels below may reach acceptance records, even on a driver error.
import { lstatSync } from 'node:fs';
import { get } from 'node:http';
import pg from 'pg';
import { loadConfig } from './config.js';
import { inSnapshot } from './db.js';
import { MIGRATIONS_DIR, plan, readMigrations, startedAs, type AppliedRow } from './migrate.js';

// Match verify.sh's append-only function pin and trigger shape. The tgtype bits
// are BEFORE (2), DELETE (8), UPDATE (16), TRUNCATE (32), statement (0).
const catalogue = `
  SELECT
    (SELECT NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb
     FROM pg_roles WHERE rolname = current_user)
    AND (SELECT count(*) = 8 FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
      AND pg_get_userbyid(relowner) = current_user
      AND relname IN ('reports','dashboards','folders','content_grants','sessions',
                      'audit_log','dashboard_items','schema_migrations'))
    AND (SELECT count(*) = 3 FROM pg_constraint
      WHERE conrelid = 'public.content_grants'::regclass AND contype = 'f'
      AND convalidated AND confdeltype = 'c')
    AND EXISTS (SELECT FROM pg_trigger t JOIN pg_proc p ON t.tgfoid = p.oid
      WHERE t.tgrelid = 'public.audit_log'::regclass AND t.tgname = 'audit_log_append_only'
      AND t.tgenabled = 'O' AND t.tgtype = 58 AND t.tgattr::text = '' AND t.tgqual IS NULL
      AND p.oid = 'public.audit_log_append_only()'::regprocedure
      AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'plpgsql')
      AND encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') =
        '83a10454a2c9d10ffdd28c6ccda8372ad7af15397f0e4144ce83fac4ebb75148')
    AS ok`;

export async function databaseReady(pool: Pick<pg.Pool, 'connect'>): Promise<boolean> {
  const files = readMigrations(MIGRATIONS_DIR);
  return inSnapshot(pool, async (db) => {
    await db.query('SET LOCAL search_path = pg_catalog');
    const applied = await db.query<AppliedRow>('SELECT version, name, checksum FROM public.schema_migrations');
    if (applied.rows.length !== files.length || plan(files, applied.rows).pending.length) return false;
    const result = await db.query<{ ok: boolean }>(catalogue);
    return result.rows[0]?.ok === true;
  });
}

export function probe(port: number, host: string, path: string, status: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    // Connect only to this container. The public authority is a header, never the connection target.
    const req = get(
      { hostname: '127.0.0.1', port, path, headers: { host }, agent: false, signal: AbortSignal.timeout(5000) },
      (res) => {
        const ok =
          res.statusCode === status &&
          !res.headers['set-cookie'] &&
          (status !== 401 || res.headers['cache-control'] === 'no-store');
        res.resume();
        res.on('error', reject);
        res.on('end', () => resolve(ok));
      },
    );
    req.on('error', reject);
  });
}

async function check(): Promise<boolean> {
  let ok = true;
  async function report(label: string, test: () => boolean | Promise<boolean>) {
    let passed = false;
    try {
      passed = await test();
    } catch {
      // Never include configuration values, network errors, response bodies or SQL.
    }
    console.log(`${passed ? 'PASS' : 'FAIL'}  ${label}`);
    if (!passed) ok = false;
  }

  const env = process.env;
  const config = loadConfig(env);
  const host = new URL(config.publicUrl).host;
  await report(
    'HTTPS and external sign-in with a dedicated CA and group mapping',
    () =>
      config.publicUrl.startsWith('https:') &&
      config.provider.external &&
      !!config.provider.caCertificates &&
      config.provider.claims.roles === config.provider.claims.groups &&
      !!env.CUBEBI_OIDC_ROLE_NAMES &&
      !!env.CUBEBI_OIDC_CLIENT_ID &&
      config.provider.clientAuth === 'client_secret_post',
  );
  await report('Governed measures configured', () => !!config.governed);
  await report('AI disabled', () => env.AI_ENABLED !== 'true');
  await report('Platform health', () => probe(config.port, host, '/api/health', 200));
  await report('Foreign Host refused', () => probe(config.port, 'invalid', '/api/health', 403));
  for (const path of ['/api/me', '/api/reports', '/api/dashboards', '/cubejs-api/v1/meta']) {
    await report(`Anonymous GET ${path} refused`, () => probe(config.port, host, path, 401));
  }
  await report(
    'Renderer and ticket sockets',
    () =>
      env.CUBEBI_RENDERER === '1' &&
      lstatSync('/run/cubebi-renderer/renderer.sock').isSocket() &&
      lstatSync('/run/cubebi-tickets/read.sock').isSocket(),
  );
  await report('Migration checksums, table ownership, grant references and audit protection', async () => {
    const pool = new pg.Pool({
      connectionString: config.appDbUrl,
      max: 1,
      connectionTimeoutMillis: 5000,
      query_timeout: 5000,
    });
    pool.on('error', () => {
      ok = false;
    });
    try {
      return await databaseReady(pool);
    } finally {
      await pool.end();
    }
  });
  return ok;
}

if (startedAs(process.argv[1], import.meta.url)) {
  try {
    process.exitCode = (await check()) ? 0 : 1;
  } catch {
    console.log('FAIL  Platform configuration');
    process.exitCode = 1;
  }
}
