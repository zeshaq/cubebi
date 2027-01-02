import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMigrateConfig, ConfigError } from '../src/config.js';
import {
  checksum,
  LOCK_KEY,
  main,
  migrate,
  MigrationEndedTransaction,
  MigrationFailure,
  MigrationRefusal,
  MIGRATIONS_DIR,
  plan,
  readMigrations,
  redact,
  startedAs,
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

  // An applied migration is never edited (ADR 0020): the runner refuses a changed file at the next deploy. These are
  // the SHA-256 values of every file that has been applied to an install, so CI fails on a change of even one byte
  // (an editor, a tidy-up, a checkout that rewrote the line endings) before a deploy meets it. A new file is added
  // here once it has been applied anywhere; a value here is never changed.
  const APPLIED: Record<string, string> = {
    '0001_baseline.sql': '333b695f9eb587e9efb4d5d6bb5a5d4a10eab7d45d0ac54db0a09a11acadf5d6',
    '0002_sessions.sql': 'ad79a7a92e1ca04f7a9719ad72a463af1519be4b5537801a7c8e759e84896cd7',
    '0003_sign_out_everywhere.sql': 'd99f0b848757d30c40124d347bf9ec1128796976eb59364dd9acd8aaa098463c',
    '0004_audit_log.sql': '9cdfcc347bb1c458037f3f8ea113f7ee3f3f59e3c5f8f7a4d54595c2051518e3',
    '0005_session_issuer.sql': 'd57cf187cc54a1916758adcf7fb3cf64126a715cc64b2d6e7e8a7c8b39eb0792',
    '0006_view_as.sql': 'f18b791432d0c6992b4a321d4df38b1c82f648e0e246b4e35ab1360498545d48',
    '0007_reports.sql': 'c8a4f811197dc1acc8262b035514e96b818c11551b45d2987a1ac439c8ead0fd',
    '0008_folders.sql': '28b543d63c0659cdfe10c53ade3cf38e31f3818f52abae620e4d5d087c9b84c9',
    '0009_content_permissions.sql': '9ab16fabbc98c2115139b790b5a1cb733aa39d65e7d41ba70931743a619509c1',
  };

  it.each(Object.entries(APPLIED))('keeps the bytes of the applied file %s (SHA-256 pinned)', (name, sum) => {
    expect(checksum(readFileSync(path.join(MIGRATIONS_DIR, name)))).toBe(sum);
    const f = readMigrations(MIGRATIONS_DIR).find((m) => `${m.version}_${m.name}.sql` === name);
    expect(f?.checksum).toBe(sum);
  });

  it('reads the real migrations folder: baseline, sessions, sign_out_everywhere, audit_log, session_issuer, view_as, reports, folders and content_permissions, in that order', () => {
    expect(readMigrations(MIGRATIONS_DIR).map((m) => `${m.version}_${m.name}.sql`)).toEqual([
      '0001_baseline.sql',
      '0002_sessions.sql',
      '0003_sign_out_everywhere.sql',
      '0004_audit_log.sql',
      '0005_session_issuer.sql',
      '0006_view_as.sql',
      '0007_reports.sql',
      '0008_folders.sql',
      '0009_content_permissions.sql',
      '0010_dashboard_documents.sql',
      '0011_dashboard_presets.sql',
      '0012_dashboard_slugs.sql',
      '0013_dashboard_versions.sql',
      '0014_download_audit.sql',
      '0015_job_queue.sql',
      '0016_job_runs.sql',
      '0017_notices.sql',
      '0018_query_metrics.sql',
      '0019_job_notices.sql',
      '0020_report_alerts.sql',
      '0021_workbooks.sql',
      '0022_alert_checks.sql',
      '0023_ai_check.sql',
      '0024_chat_threads.sql',
      '0025_model_calls.sql',
      '0026_spend.sql',
      '0027_chat_controls.sql',
      '0028_chat_feedback.sql',
      '0029_query_history.sql',
      '0030_standalone.sql',
      '0031_request_ids.sql',
      '0032_delivery_provider.sql',
      '0033_manual_delivery.sql',
      '0034_alert_schedules.sql',
      '0035_dashboard_deliveries.sql',
      '0036_report_answers.sql',
      '0037_prompt_conditions.sql',
      '0038_inbox_reminder.sql',
      '0039_chat_schedule.sql',
      '0040_dashboard_summary.sql',
      '0041_dashboard_file.sql',
      '0042_dashboard_csv.sql',
      '0043_dashboard_readers.sql',
      '0044_model_draft_audit.sql',
      '0045_model_reviews.sql',
      '0046_openai_delivery.sql',
    ]);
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

/**
 * A stand-in for the connection: records every statement, answers from a script. After the statement failOn fails,
 * the transaction is in the failed state and refuses every statement until ROLLBACK, unless endedBefore says that
 * the failing file had ended the transaction before it failed (then the session is outside any transaction).
 * txid_status answers txStatus.
 */
class FakeClient implements Queryable {
  calls: string[] = [];
  private failed = false;
  constructor(
    private applied: AppliedRow[],
    private failOn?: string,
    private txids: string[] = [],
    private opts: { endedBefore?: boolean; txStatus?: string } = {},
  ) {}
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }> {
    this.calls.push(values ? `${text.split('\n')[0]} ${JSON.stringify(values)}` : (text.split('\n')[0] ?? ''));
    if (text === 'ROLLBACK') this.failed = false;
    if (this.failed) return Promise.reject(new Error('current transaction is aborted'));
    if (this.failOn && text === this.failOn) {
      this.failed = !this.opts.endedBefore;
      return Promise.reject(new Error('syntax error at or near "nonsense"'));
    }
    if (text.startsWith('SELECT version, name, checksum')) return Promise.resolve({ rows: this.applied });
    if (text.startsWith('SELECT txid_current()')) return Promise.resolve({ rows: [{ x: this.txids.shift() ?? '7' }] });
    if (text.startsWith('SELECT txid_status'))
      return Promise.resolve({ rows: [{ s: this.opts.txStatus ?? 'aborted' }] });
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
    // The probe is refused (the runner's transaction is still open, in the failed state), then the rollback, then
    // the status of the runner's transaction (aborted), then the unlock.
    expect(c.calls.slice(c.calls.indexOf(f2.sql) + 1)).toEqual([
      'SELECT 1',
      'ROLLBACK',
      'SELECT txid_status($1::bigint) AS s ["7"]',
      `SELECT pg_advisory_unlock($1::bigint) ["${LOCK_KEY}"]`,
    ]);
    expect(c.calls).not.toContain(f3.sql);
    expect(c.calls.some((q) => q.startsWith('INSERT'))).toBe(false);
  });

  it('refuses before any transaction when an applied file changed, and still unlocks', async () => {
    const c = new FakeClient([{ ...applied(f1), checksum: 'f'.repeat(64) }]);
    await expect(migrate(c, [f1, f2], log)).rejects.toThrow(MigrationRefusal);
    expect(c.calls).not.toContain('BEGIN');
    expect(c.calls.at(-1)).toBe(`SELECT pg_advisory_unlock($1::bigint) ["${LOCK_KEY}"]`);
  });

  it('reports a file that ends the transaction itself as not rolled back, and writes no row', async () => {
    const c = new FakeClient([], undefined, ['10', '11']);
    const e = await migrate(c, [f1], log).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MigrationEndedTransaction);
    expect(e).not.toBeInstanceOf(MigrationFailure);
    expect((e as MigrationEndedTransaction).file).toBe('0001_baseline.sql');
    expect((e as Error).message).toMatch(/ended the transaction itself/);
    expect(c.calls.some((q) => q.startsWith('INSERT'))).toBe(false);
  });

  it('reports a file that committed and then failed as not rolled back (the session was outside any transaction)', async () => {
    const c = new FakeClient([applied(f1)], f2.sql, [], { endedBefore: true });
    const e = await migrate(c, [f1, f2], log).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MigrationEndedTransaction);
    expect((e as Error).message).toMatch(/ended the transaction itself .* and then failed: syntax error/);
    expect(c.calls.some((q) => q.startsWith('INSERT'))).toBe(false);
  });

  it('reports a file that committed, opened a new transaction and failed in it as not rolled back', async () => {
    const c = new FakeClient([applied(f1)], f2.sql, [], { txStatus: 'committed' });
    const e = await migrate(c, [f1, f2], log).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(MigrationEndedTransaction);
    expect(c.calls).toContain('ROLLBACK');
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

describe('startedAs (node dist/migrate.js started directly)', () => {
  it('is true for the module file itself, without its .js extension, and through a symbolic link', () => {
    const f = path.join(dir, 'migrate.js');
    writeFileSync(f, '');
    symlinkSync(f, path.join(dir, 'link.js'));
    const url = pathToFileURL(f).href;
    expect(startedAs(f, url)).toBe(true);
    expect(startedAs(path.join(dir, 'migrate'), url)).toBe(true);
    expect(startedAs(path.join(dir, 'link.js'), url)).toBe(true);
  });

  it('is false for the entry file, another file, a missing file and no file', () => {
    const f = path.join(dir, 'migrate.js');
    writeFileSync(f, '');
    writeFileSync(path.join(dir, 'migrate-main.js'), '');
    const url = pathToFileURL(f).href;
    expect(startedAs(path.join(dir, 'migrate-main.js'), url)).toBe(false);
    expect(startedAs(path.join(dir, 'missing.js'), url)).toBe(false);
    expect(startedAs(undefined, url)).toBe(false);
    expect(startedAs(f, pathToFileURL(path.join(dir, 'gone.js')).href)).toBe(false);
  });

  it('importing the module (as the entry file and these tests do) sets no exit status', () => {
    expect(process.exitCode ?? 0).toBe(0);
  });
});
