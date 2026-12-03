// The migration runner of the bi_app database (task 1.1.2, ADR 0020). Run once per deploy by the one-shot
// cubebi-migrate container through its entry file (`node dist/migrate-main.js`, which always calls main()), before
// the platform service starts. This module only exports; importing it runs nothing. Started directly
// (`node dist/migrate.js`) it runs nothing either, but says to use the entry file and exits with status 2, so that a
// command naming the wrong file never ends with status 0 having done nothing.
//
// On one connection it takes a session-level advisory lock, creates schema_migrations if it is missing, checks
// what the database already holds against the files, and applies each pending file in its own transaction
// together with its schema_migrations row. It refuses, with exit status 1 and nothing changed, when an applied
// file's checksum no longer matches, when the database holds a version this code does not know, or when a file
// that was never applied is older than the newest applied version. It reads APP_DB_URL only, and never prints it.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { ConfigError, loadMigrateConfig } from './config.js';

/** The migration files: platform/migrations, which the image holds as /app/migrations (beside dist/). */
export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

/**
 * Key of the advisory lock that serialises runners: the ASCII bytes of "cubebi" read as one number
 * (0x637562656269). Session-level, so it is held across the per-file transactions and released when the
 * connection ends, also if the runner dies.
 */
export const LOCK_KEY = '109355813134953';

/** A file name: four digits, an underscore, lower-case letters, digits and underscores, `.sql`. */
const FILE_RE = /^(\d{4})_([a-z0-9][a-z0-9_]*)\.sql$/;

const CREATE_TABLE = `CREATE TABLE IF NOT EXISTS public.schema_migrations (
  version    text        PRIMARY KEY CHECK (version ~ '^[0-9]{4}$'),
  name       text        NOT NULL,
  checksum   text        NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

export interface MigrationFile {
  /** Four digits, for example 0001. */
  version: string;
  /** The rest of the file name without `.sql`, for example baseline. */
  name: string;
  /** The SQL text (the file's bytes, which must be valid UTF-8). */
  sql: string;
  /** SHA-256 of the file's bytes, in hex. */
  checksum: string;
}

export interface AppliedRow {
  version: string;
  name: string;
  checksum: string;
}

/** A reason not to run: the database or the files are not what this code expects. Nothing has been changed. */
export class MigrationRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationRefusal';
  }
}

/** A migration file that failed while it was applied. Its transaction was rolled back. */
export class MigrationFailure extends Error {
  constructor(
    readonly file: string,
    message: string,
  ) {
    super(message);
    this.name = 'MigrationFailure';
  }
}

/**
 * A migration file that ended the runner's transaction itself (it contains COMMIT or ROLLBACK). The runner could
 * not roll it back as a whole: what it ran up to a COMMIT is committed, and what it ran after a COMMIT or ROLLBACK
 * ran outside the runner's transaction and may be committed too. No schema_migrations row was written for it.
 */
export class MigrationEndedTransaction extends Error {
  constructor(
    readonly file: string,
    message: string,
  ) {
    super(message);
    this.name = 'MigrationEndedTransaction';
  }
}

/** SHA-256 over the file's bytes, so a change of line endings or encoding is a change of checksum. */
export function checksum(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** `<version>_<name>.sql`, the name a migration is known by in messages. */
export function fileName(m: { version: string; name: string }): string {
  return `${m.version}_${m.name}.sql`;
}

/**
 * Reads the migration files of a folder, ordered by version. Refuses anything in the folder that is not a regular
 * file named like 0001_baseline.sql, a version 0000, two files with the same version, a file that is not valid
 * UTF-8, and an empty folder.
 */
export function readMigrations(dir: string): MigrationFile[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    throw new MigrationRefusal(`the migrations folder ${dir} cannot be read`);
  }
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const files: MigrationFile[] = [];
  for (const entry of entries) {
    const m = FILE_RE.exec(entry.name);
    if (!m || !entry.isFile()) {
      throw new MigrationRefusal(
        `${entry.name} in the migrations folder is not a migration file (a regular file named like 0001_baseline.sql)`,
      );
    }
    const [, version = '', name = ''] = m;
    if (version === '0000') throw new MigrationRefusal(`${entry.name}: versions start at 0001`);
    const bytes = readFileSync(path.join(dir, entry.name));
    let sql: string;
    try {
      sql = decoder.decode(bytes);
    } catch {
      throw new MigrationRefusal(`${entry.name} is not valid UTF-8`);
    }
    files.push({ version, name, sql, checksum: checksum(bytes) });
  }
  files.sort((a, b) => a.version.localeCompare(b.version));
  for (let i = 1; i < files.length; i++) {
    const [a, b] = [files[i - 1], files[i]];
    if (a && b && a.version === b.version) {
      throw new MigrationRefusal(`two migration files have version ${a.version}: ${fileName(a)} and ${fileName(b)}`);
    }
  }
  if (files.length === 0) throw new MigrationRefusal(`the migrations folder ${dir} holds no migration file`);
  return files;
}

export interface Plan {
  /** The files to apply, in order. */
  pending: MigrationFile[];
  /** The newest version the database holds, or null if it holds none. */
  current: string | null;
}

/**
 * Compares what the database holds with the files. Refuses (MigrationRefusal) when an applied file was changed
 * or renamed, when the database holds a version no file has (it was migrated by newer code), or when a pending
 * file is older than the newest applied version.
 */
export function plan(files: MigrationFile[], applied: AppliedRow[]): Plan {
  const byVersion = new Map(files.map((f) => [f.version, f]));
  let current: string | null = null;
  for (const row of applied) {
    const file = byVersion.get(row.version);
    if (!file) {
      throw new MigrationRefusal(
        `the database holds migration ${fileName(row)}, which this version of CubeBI does not know: it was ` +
          'migrated by newer code. Run that version, or restore a backup taken before it (docs/runbooks/backup-restore.md)',
      );
    }
    if (file.name !== row.name || file.checksum !== row.checksum) {
      throw new MigrationRefusal(
        `migration ${fileName(row)} was changed after it was applied (recorded ${fileName(row)} with sha256 ` +
          `${row.checksum.slice(0, 12)}…, file ${fileName(file)} has ${file.checksum.slice(0, 12)}…). An applied ` +
          'file is never edited: restore it, and put the change in a new migration',
      );
    }
    if (current === null || row.version > current) current = row.version;
  }
  const done = new Set(applied.map((r) => r.version));
  const pending = files.filter((f) => !done.has(f.version));
  const late = pending.find((f) => current !== null && f.version < current);
  if (late) {
    throw new MigrationRefusal(
      `migration ${fileName(late)} was never applied, but the database is already at ${current ?? ''}: a new ` +
        'migration needs a number higher than every applied one',
    );
  }
  return { pending, current };
}

/** The part of a client the runner uses (pg.Client in the container, a fake in the unit tests). */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export type Log = (line: string) => void;

/**
 * Applies the pending files on one connection, under the advisory lock. Returns the version the database is at
 * afterwards. Throws MigrationRefusal before anything is applied, MigrationFailure after rolling back the file
 * that failed (files applied before it stay applied, each with its row), or MigrationEndedTransaction when the file
 * ended the transaction itself, so that it could not be rolled back as a whole.
 */
export async function migrate(client: Queryable, files: MigrationFile[], log: Log): Promise<string> {
  await client.query('SELECT pg_advisory_lock($1::bigint)', [LOCK_KEY]);
  try {
    await client.query(CREATE_TABLE);
    const { rows } = await client.query(
      'SELECT version, name, checksum FROM public.schema_migrations ORDER BY version',
    );
    const { pending, current } = plan(files, rows as AppliedRow[]);
    if (pending.length === 0) {
      log(`bi_app is at version ${current ?? '(none)'}; nothing to apply.`);
      return current ?? '';
    }
    log(`bi_app is at version ${current ?? '(none)'}; applying ${pending.map(fileName).join(', ')}.`);
    for (const m of pending) {
      await client.query('BEGIN');
      let txid = '';
      let inFile = false;
      try {
        const before = await client.query('SELECT txid_current()::text AS x');
        txid = firstText(before.rows, 'x');
        inFile = true;
        await client.query(m.sql);
        inFile = false;
        // A file that ends the transaction itself (COMMIT, ROLLBACK) leaves the runner outside its transaction.
        const after = await client.query('SELECT txid_current()::text AS x');
        if (JSON.stringify(before.rows) !== JSON.stringify(after.rows)) throw new EndedTransaction();
        await client.query('INSERT INTO public.schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [
          m.version,
          m.name,
          m.checksum,
        ]);
        await client.query('COMMIT');
      } catch (e) {
        let ended = e instanceof EndedTransaction;
        if (!ended && inFile) ended = await endedByFile(client, txid);
        else await client.query('ROLLBACK').catch(() => undefined);
        if (ended) {
          throw new MigrationEndedTransaction(
            fileName(m),
            e instanceof EndedTransaction
              ? 'the file ended the transaction itself (COMMIT or ROLLBACK)'
              : `the file ended the transaction itself (COMMIT or ROLLBACK) and then failed: ${errorText(e)}`,
          );
        }
        throw new MigrationFailure(fileName(m), errorText(e));
      }
      log(`applied ${fileName(m)} (sha256 ${m.checksum.slice(0, 12)}…).`);
    }
    const last = pending[pending.length - 1];
    log(`bi_app is at version ${last?.version ?? ''}.`);
    return last?.version ?? '';
  } finally {
    await client.query('SELECT pg_advisory_unlock($1::bigint)', [LOCK_KEY]).catch(() => undefined);
  }
}

/** The text in column <key> of the first row, or '' if there is none. */
function firstText(rows: unknown[], key: string): string {
  const v = (rows[0] as Record<string, unknown> | undefined)?.[key];
  return typeof v === 'string' ? v : '';
}

/** Thrown inside the loop when the transaction id changed across a file that did not fail. */
class EndedTransaction extends Error {}

/**
 * After a file failed: rolls back, and tells whether the file had ended the runner's transaction (txid) itself
 * before failing. If the runner's transaction is still open, it is in the failed state and refuses every statement;
 * if a probe succeeds, the session is outside any transaction, so the file ended it. A transaction the file
 * committed and then reopened is found by its status after the rollback.
 */
async function endedByFile(client: Queryable, txid: string): Promise<boolean> {
  const outside = await client.query('SELECT 1').then(
    () => true,
    () => false,
  );
  await client.query('ROLLBACK').catch(() => undefined);
  if (outside) return true;
  if (!/^[0-9]+$/.test(txid)) return false;
  const status = await client
    .query('SELECT txid_status($1::bigint) AS s', [txid])
    .then((r) => firstText(r.rows, 's'))
    .catch(() => '');
  return status === 'committed';
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Removes the connection URL, and its password in plain and decoded form, from a message. */
export function redact(message: string, url: string): string {
  const secrets = [url];
  try {
    const password = new URL(url).password;
    if (password) secrets.push(password, decodeURIComponent(password));
  } catch {
    // An unparsable URL is still removed whole.
  }
  let out = message;
  for (const s of secrets.filter((x) => x.length > 0).sort((a, b) => b.length - a.length)) {
    out = out.split(s).join('[hidden]');
  }
  return out;
}

/** The container's entry point. Returns the exit status. */
export async function main(env: NodeJS.ProcessEnv = process.env, dir = MIGRATIONS_DIR): Promise<number> {
  const log: Log = (line) => console.log(`migrate: ${line}`);
  let url: string;
  try {
    url = loadMigrateConfig(env).appDbUrl;
  } catch (e) {
    console.error(
      e instanceof ConfigError ? `migrate: Configuration error: ${e.message}` : 'migrate: Configuration error',
    );
    return 1;
  }
  let files: MigrationFile[];
  try {
    files = readMigrations(dir);
  } catch (e) {
    console.error(`migrate: refused: ${errorText(e)}. Nothing was changed.`);
    return 1;
  }
  log(`${files.length} migration file(s), newest ${files[files.length - 1]?.version ?? ''}.`);
  const client = new pg.Client({ connectionString: url });
  client.on('error', (e) => console.error(`migrate: connection error: ${redact(e.message, url)}`));
  try {
    await client.connect();
  } catch (e) {
    console.error(`migrate: could not connect to the database: ${redact(errorText(e), url)}. Nothing was changed.`);
    return 1;
  }
  try {
    await migrate(client, files, log);
    return 0;
  } catch (e) {
    if (e instanceof MigrationRefusal) {
      console.error(`migrate: refused: ${redact(e.message, url)}. Nothing was changed.`);
    } else if (e instanceof MigrationEndedTransaction) {
      console.error(
        `migrate: ${e.file} was NOT rolled back as a whole: ${redact(e.message, url)}. What it ran up to a COMMIT is ` +
          'committed, and what it ran after a COMMIT or ROLLBACK may be committed too, without a schema_migrations ' +
          'row for the file. Check bi_app by hand and repair it before the next run, which would apply the file ' +
          'again. A migration file must not contain COMMIT or ROLLBACK',
      );
    } else if (e instanceof MigrationFailure) {
      console.error(
        `migrate: ${e.file} failed and was rolled back, so none of it is applied: ${redact(e.message, url)}`,
      );
    } else {
      console.error(`migrate: failed: ${redact(errorText(e), url)}`);
    }
    return 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

/**
 * Whether `argv1` (process.argv[1], the file Node was started with) is the module at `moduleUrl`, with or without
 * its `.js` extension and through symbolic links. False when there is no such file.
 */
export function startedAs(argv1: string | undefined, moduleUrl: string): boolean {
  if (!argv1) return false;
  let self: string;
  try {
    self = realpathSync(fileURLToPath(moduleUrl));
  } catch {
    return false;
  }
  for (const candidate of [argv1, `${argv1}.js`]) {
    try {
      if (realpathSync(path.resolve(candidate)) === self) return true;
    } catch {
      // not a file: try the next spelling
    }
  }
  return false;
}

if (startedAs(process.argv[1], import.meta.url)) {
  console.error(
    'migrate: this file only exports the runner and runs nothing. Start it with its entry file: ' +
      'node dist/migrate-main.js. Nothing was done.',
  );
  process.exitCode = 2;
}
