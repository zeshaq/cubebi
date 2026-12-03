import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMigrateConfig, ConfigError } from '../src/config.js';
import {
  checksum,
  LOCK_KEY,
  main,
  migrate,
  MigrationFailure,
  MigrationRefusal,
  MIGRATIONS_DIR,
  plan,
  readMigrations,
  redact,
  type AppliedRow,
  type MigrationFile,
  type Queryable,
} from '../src/migrate.js';

// Made-up values only; none of them is a real secret.
const DB_URL = 'postgres://bi_app:made-up-db-password-0123@db:5432/bi_app';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'cubebi-migrate-test-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function file(version: string, name: string, sql: string): MigrationFile {
  return { version, name, sql, checksum: checksum(Buffer.from(sql)) };
}
const applied = (f: MigrationFile): AppliedRow => ({ version: f.version, name: f.name, checksum: f.checksum });

describe('checksum', () => {
  it('is the SHA-256 of the bytes', () => {
    expect(checksum(Buffer.from(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('changes when only the line endings change', () => {
    expect(checksum(Buffer.from('SELECT 1;\r\n'))).not.toBe(checksum(Buffer.from('SELECT 1;\n')));
  });
});

describe('readMigrations', () => {
  it('reads the files in version order, with the checksum of their bytes', () => {
    writeFileSync(path.join(dir, '0002_second.sql'), 'SELECT 2;\r\n');
    writeFileSync(path.join(dir, '0001_first.sql'), 'SELECT 1;\n');
    const files = readMigrations(dir);
    expect(files.map((f) => [f.version, f.name, f.sql])).toEqual([
      ['0001', 'first', 'SELECT 1;\n'],
      ['0002', 'second', 'SELECT 2;\r\n'],
    ]);
    expect(files[1]?.checksum).toBe(checksum(Buffer.from('SELECT 2;\r\n')));
  });

  it.each([
    ['1_short.sql'],
    ['0001-dash.sql'],
    ['0001_Upper.sql'],
    ['0001_baseline.SQL'],
    ['0001_baseline.sql.bak'],
    ['README.md'],
  ])('refuses a file that is not named like a migration: %s', (name) => {
    writeFileSync(path.join(dir, '0001_ok.sql'), 'SELECT 1;');
    writeFileSync(path.join(dir, name), 'SELECT 1;');
    expect(() => readMigrations(dir)).toThrow(MigrationRefusal);
  });

  it('refuses a folder named like a migration', () => {
    mkdirSync(path.join(dir, '0001_folder.sql'));
    expect(() => readMigrations(dir)).toThrow(/not a migration file/);
  });

  it('refuses version 0000, two files with one version, invalid UTF-8, an empty or missing folder', () => {
    writeFileSync(path.join(dir, '0000_zero.sql'), 'SELECT 0;');
    expect(() => readMigrations(dir)).toThrow(/start at 0001/);
    rmSync(path.join(dir, '0000_zero.sql'));
    writeFileSync(path.join(dir, '0002_a.sql'), 'SELECT 1;');
    writeFileSync(path.join(dir, '0002_b.sql'), 'SELECT 2;');
    expect(() => readMigrations(dir)).toThrow(/two migration files have version 0002/);
    rmSync(path.join(dir, '0002_b.sql'));
    writeFileSync(path.join(dir, '0003_latin1.sql'), Buffer.from([0x2d, 0x2d, 0x20, 0xe9, 0x0a]));
    expect(() => readMigrations(dir)).toThrow(/not valid UTF-8/);
    rmSync(path.join(dir, '0003_latin1.sql'));
    rmSync(path.join(dir, '0002_a.sql'));
    expect(() => readMigrations(dir)).toThrow(/holds no migration file/);
    expect(() => readMigrations(path.join(dir, 'missing'))).toThrow(/cannot be read/);
  });

  it('reads the real migrations folder: 0001_baseline first, every CREATE written with IF NOT EXISTS', () => {
    const files = readMigrations(MIGRATIONS_DIR);
    expect(files[0]?.version).toBe('0001');
    expect(files[0]?.name).toBe('baseline');
    const sql = readFileSync(path.join(MIGRATIONS_DIR, '0001_baseline.sql'), 'utf8').replace(/--.*$/gm, '');
    const creates = sql.match(/CREATE\s+(TABLE|INDEX)[^;]*/gi) ?? [];
    expect(creates.length).toBe(7);
    for (const c of creates) expect(c).toMatch(/^CREATE\s+(TABLE|INDEX)\s+IF NOT EXISTS\s/i);
    // The index names are exactly those of an existing install, so the baseline adds no second index there.
    for (const name of ['dashboard_items_dashboard_id_position_idx', 'query_log_at_idx', 'query_log_status_idx']) {
      expect(sql).toContain(`CREATE INDEX IF NOT EXISTS ${name} ON`);
    }
  });
});

describe('plan', () => {
  const f1 = file('0001', 'baseline', 'CREATE TABLE IF NOT EXISTS a (x int);');
  const f2 = file('0002', 'next', 'CREATE TABLE b (x int);');

  it('applies every file to a fresh database', () => {
    expect(plan([f1, f2], [])).toEqual({ pending: [f1, f2], current: null });
  });

  it('applies only the new files, and nothing when the database is up to date', () => {
    expect(plan([f1, f2], [applied(f1)])).toEqual({ pending: [f2], current: '0001' });
    expect(plan([f1, f2], [applied(f1), applied(f2)])).toEqual({ pending: [], current: '0002' });
  });

  it('refuses an applied file whose bytes changed', () => {
    const edited = file('0001', 'baseline', 'CREATE TABLE IF NOT EXISTS a (x int);\r\n');
    expect(() => plan([edited, f2], [applied(f1)])).toThrow(/0001_baseline.sql was changed after it was applied/);
  });

  it('refuses an applied file that was renamed', () => {
    const renamed = { ...f1, name: 'other' };
    expect(() => plan([renamed], [applied(f1)])).toThrow(MigrationRefusal);
  });

  it('refuses a database that holds a version the code does not know', () => {
    expect(() => plan([f1], [applied(f1), applied(f2)])).toThrow(/holds migration 0002_next.sql, which this version/);
  });

  it('refuses a new file numbered below the newest applied version', () => {
    const f3 = file('0003', 'later', 'SELECT 3;');
    expect(() => plan([f1, f2, f3], [applied(f1), applied(f3)])).toThrow(/0002_next.sql was never applied/);
  });
});

/** A stand-in for the connection: records every statement, answers from a script. */
class FakeClient implements Queryable {
  calls: string[] = [];
  constructor(
    private applied: AppliedRow[],
    private failOn?: string,
    private txids: string[] = [],
  ) {}
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }> {
    this.calls.push(values ? `${text.split('\n')[0]} ${JSON.stringify(values)}` : (text.split('\n')[0] ?? ''));
    if (this.failOn && text === this.failOn) return Promise.reject(new Error('syntax error at or near "nonsense"'));
    if (text.startsWith('SELECT version, name, checksum')) return Promise.resolve({ rows: this.applied });
    if (text.startsWith('SELECT txid_current()')) return Promise.resolve({ rows: [{ x: this.txids.shift() ?? '7' }] });
    return Promise.resolve({ rows: [] });
  }
}

describe('migrate', () => {
  const f1 = file('0001', 'baseline', 'CREATE TABLE IF NOT EXISTS a (x int);');
  const f2 = file('0002', 'next', 'CREATE TABLE b (x int);');
  const lines: string[] = [];
  const log = (l: string) => lines.push(l);
  beforeEach(() => (lines.length = 0));

  it('takes the lock, then applies each file in its own transaction with its row, then unlocks', async () => {
    const c = new FakeClient([]);
    await expect(migrate(c, [f1, f2], log)).resolves.toBe('0002');
    expect(c.calls).toEqual([
      `SELECT pg_advisory_lock($1::bigint) ["${LOCK_KEY}"]`,
      'CREATE TABLE IF NOT EXISTS public.schema_migrations (',
      'SELECT version, name, checksum FROM public.schema_migrations ORDER BY version',
      'BEGIN',
      'SELECT txid_current()::text AS x',
      f1.sql,
      'SELECT txid_current()::text AS x',
      `INSERT INTO public.schema_migrations (version, name, checksum) VALUES ($1, $2, $3) ["0001","baseline","${f1.checksum}"]`,
      'COMMIT',
      'BEGIN',
      'SELECT txid_current()::text AS x',
      f2.sql,
      'SELECT txid_current()::text AS x',
      `INSERT INTO public.schema_migrations (version, name, checksum) VALUES ($1, $2, $3) ["0002","next","${f2.checksum}"]`,
      'COMMIT',
      `SELECT pg_advisory_unlock($1::bigint) ["${LOCK_KEY}"]`,
    ]);
    expect(lines.at(-1)).toBe('bi_app is at version 0002.');
  });

  it('does nothing but read when the database is up to date', async () => {
    const c = new FakeClient([applied(f1)]);
    await expect(migrate(c, [f1], log)).resolves.toBe('0001');
    expect(c.calls.some((q) => q === 'BEGIN' || q.startsWith('INSERT'))).toBe(false);
    expect(lines).toEqual(['bi_app is at version 0001; nothing to apply.']);
  });

  it('rolls back a failing file, applies nothing after it, and still unlocks', async () => {
    const c = new FakeClient([applied(f1)], f2.sql);
    const f3 = file('0003', 'after', 'SELECT 3;');
    const e = await migrate(c, [f1, f2, f3], log).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MigrationFailure);
    expect((e as MigrationFailure).file).toBe('0002_next.sql');
    expect(c.calls.slice(-2)).toEqual(['ROLLBACK', `SELECT pg_advisory_unlock($1::bigint) ["${LOCK_KEY}"]`]);
    expect(c.calls).not.toContain(f3.sql);
    expect(c.calls.some((q) => q.startsWith('INSERT'))).toBe(false);
  });

  it('refuses before any transaction when an applied file changed, and still unlocks', async () => {
    const c = new FakeClient([{ ...applied(f1), checksum: 'f'.repeat(64) }]);
    await expect(migrate(c, [f1, f2], log)).rejects.toThrow(MigrationRefusal);
    expect(c.calls).not.toContain('BEGIN');
    expect(c.calls.at(-1)).toBe(`SELECT pg_advisory_unlock($1::bigint) ["${LOCK_KEY}"]`);
  });

  it('fails a file that ends the transaction itself, before writing its row', async () => {
    const c = new FakeClient([], undefined, ['10', '11']);
    await expect(migrate(c, [f1], log)).rejects.toThrow(/must not contain COMMIT or ROLLBACK/);
    expect(c.calls.some((q) => q.startsWith('INSERT'))).toBe(false);
  });
});

describe('redact', () => {
  it('removes the URL and its password, plain and decoded', () => {
    const url = 'postgres://bi_app:made%2Dup%40pw@db:5432/bi_app';
    expect(redact(`at ${url} with made%2Dup%40pw or made-up@pw`, url)).toBe('at [hidden] with [hidden] or [hidden]');
    expect(redact('no secret here', DB_URL)).toBe('no secret here');
  });
});

describe('loadMigrateConfig', () => {
  it('needs APP_DB_URL only', () => {
    expect(loadMigrateConfig({ APP_DB_URL: DB_URL })).toEqual({ appDbUrl: DB_URL });
  });

  it.each([{}, { APP_DB_URL: '' }, { APP_DB_URL: 'mysql://u:made-up@h/d' }])(
    'refuses %j and names APP_DB_URL',
    (env) => {
      try {
        loadMigrateConfig(env);
        throw new Error('accepted');
      } catch (e) {
        expect(e).toBeInstanceOf(ConfigError);
        expect((e as Error).message).toContain('APP_DB_URL');
        expect((e as Error).message).not.toContain('made-up');
      }
    },
  );
});

describe('main', () => {
  it('stops with status 1 and names the variable, not its value, when APP_DB_URL is malformed', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(main({ APP_DB_URL: 'not a url made-up-db-password-0123' }, MIGRATIONS_DIR)).resolves.toBe(1);
    const text = err.mock.calls.flat().join('\n');
    expect(text).toContain('APP_DB_URL is malformed');
    expect(text).not.toContain('made-up-db-password-0123');
  });

  it('stops with status 1 before connecting when the folder holds a file that is not a migration', async () => {
    writeFileSync(path.join(dir, 'notes.txt'), 'x');
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(main({ APP_DB_URL: DB_URL }, dir)).resolves.toBe(1);
    expect(err.mock.calls.flat().join('\n')).toMatch(/refused: notes.txt .* Nothing was changed/);
  });
});
