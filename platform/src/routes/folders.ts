// /api/folders: the folders reports and dashboards are filed in (plan 1.6 package 2, task 1.6.2, ADR 0040). The patterns
// are the permission table's (src/permissions.ts).
// - The tree: each folder points to its parent, null for one at the root (Home). GET answers the whole tree, by name; the lists of
//   reports and dashboards carry folder_id. Everyone with content.read sees every folder, and everyone with content.write
//   may change every one: folders organise, they protect nothing (until task 1.6.3).
// - Creating, renaming and moving take a table lock first, so that they happen one after the other. The check of a move
//   (not into its own branch, at most MAX_FOLDER_LEVELS levels) is a statement after the lock: at READ COMMITTED it sees
//   every move committed before it, also one it had to wait for. Reads do not wait.
// - Deleting is one statement; the foreign keys (ON DELETE RESTRICT) refuse it while anything is in the folder, also when
//   something is filed there at the same moment. That refusal, and only it, is answered 409 here; every other foreign-key
//   violation is a missing destination, 404 (errorAnswer).
// Every change is written in one transaction with its audit record (src/audit.ts): a failed audit insert rolls the change
// back and is answered 500. A change that changes nothing (a missing folder, a conflict) writes no record.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import { inTransaction } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { onlyKeys, parseDbId, referenceField, requireLabel, type Body } from '../validate.js';

/** The deepest tree: a folder at the root is level 1. */
export const MAX_FOLDER_LEVELS = 10;
/** The longest name, in characters (code points), as the table's check counts them. */
export const MAX_FOLDER_NAME = 200;

export const TOO_DEEP = `Folders can be at most ${MAX_FOLDER_LEVELS} levels deep`;
export const OWN_BRANCH = 'A folder cannot be moved into itself or a folder inside it';
export const NOT_EMPTY = 'Folder is not empty';

export interface FolderRow {
  id: number;
  name: string;
  parent_id: number | null;
  owner_sub: string;
  created_at: unknown;
  updated_at: unknown;
}
export type FolderNode = FolderRow & { children: FolderNode[] };

/** The statements (the unit tests answer them in a stand-in client; scripts/test-migrations.sh runs a move's on Postgres). */
export const FOLDER_SQL = {
  list: 'SELECT * FROM folders ORDER BY lower(name), name, id',
  /** First in every transaction that creates or changes a folder. It conflicts with itself and with a delete, not with reads. */
  lock: 'LOCK TABLE public.folders IN SHARE ROW EXCLUSIVE MODE',
  /**
   * Whether folder $1 (null for a new one) may go into folder $2: own_branch when $2 is $1 or inside it, and levels, the depth
   * of $2 plus the height of $1's branch (1 for a new folder). UNION drops repeats, and the height stops one past the limit,
   * so both walks end even in a tree with a cycle. A missing $1 or $2 counts 0 and is refused by the statement after this one.
   */
  check: `WITH RECURSIVE up(id) AS (
      SELECT id FROM folders WHERE id = $2::int
      UNION SELECT f.parent_id FROM up JOIN folders f ON f.id = up.id WHERE f.parent_id IS NOT NULL
    ), down(id, level) AS (
      SELECT id, 1 FROM folders WHERE id = $1::int
      UNION SELECT f.id, down.level + 1 FROM down JOIN folders f ON f.parent_id = down.id
        WHERE down.level <= ${MAX_FOLDER_LEVELS}
    )
    SELECT EXISTS (SELECT 1 FROM up WHERE id = $1::int) AS own_branch,
      ((SELECT count(*) FROM up) + CASE WHEN $1::int IS NULL THEN 1 ELSE coalesce((SELECT max(level) FROM down), 0) END)::int
        AS levels`,
  insert: 'INSERT INTO folders (name, parent_id, owner_sub) VALUES ($1, $2, $3) RETURNING *',
  /** An absent name ($2 null) and an absent place ($3 false) are kept as stored; the creator always is. */
  update:
    'UPDATE folders SET name = coalesce($2::text, name), ' +
    'parent_id = CASE WHEN $3::boolean THEN $4::int ELSE parent_id END, updated_at = now() WHERE id = $1 RETURNING *',
  delete: 'DELETE FROM folders WHERE id = $1 RETURNING id',
} as const;

/** The references that keep a folder from being deleted while something is in it (migration 0008). */
const CONTENT_KEYS: ReadonlySet<unknown> = new Set([
  'folders_parent_id_fkey',
  'reports_folder_id_fkey',
  'dashboards_folder_id_fkey',
]);

/** Whether a failed delete failed because something is in the folder. */
export function isNotEmpty(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const { code, constraint } = e as { code?: unknown; constraint?: unknown };
  return code === '23503' && CONTENT_KEYS.has(constraint);
}

/**
 * The tree of the rows, each folder with its children in the order of the rows. Throws when a row cannot be reached from the
 * root or an id comes twice: a tree with a part missing must not be shown as the whole one.
 */
export function folderTree(rows: readonly FolderRow[]): FolderNode[] {
  const nodes = new Map<number, FolderNode>(rows.map((r) => [r.id, { ...r, children: [] }]));
  const roots: FolderNode[] = [];
  for (const node of nodes.values()) {
    if (node.parent_id === null) roots.push(node);
    else nodes.get(node.parent_id)?.children.push(node);
  }
  const size = (list: FolderNode[]): number => list.reduce((n, node) => n + 1 + size(node.children), 0);
  if (size(roots) !== rows.length) throw new Error('folders: the rows are not one whole tree');
  return roots;
}

/** Refuses (409) a folder ($1, null for a new one) that would be in its own branch or too deep under this parent. */
async function checkPlace(db: pg.PoolClient, id: number | null, parentId: number | null): Promise<void> {
  if (parentId === null) return; // at the root nothing is above it, and no branch is higher than the limit
  const { rows } = await db.query<{ own_branch: boolean; levels: number }>(FOLDER_SQL.check, [id, parentId]);
  const place = rows[0];
  if (!place) throw new Error('folders: the check answered no row');
  if (place.own_branch) throw new HttpError(409, OWN_BRANCH);
  if (place.levels > MAX_FOLDER_LEVELS) throw new HttpError(409, TOO_DEEP);
}

const FIELDS = ['name', 'parent_id'] as const;

export function registerFolders(app: Express, pool: pg.Pool): void {
  app.get(
    PATHS.folders,
    wrap(async (_req, res) => {
      const { rows } = await pool.query<FolderRow>(FOLDER_SQL.list);
      res.json(folderTree(rows));
    }),
  );

  app.post(
    PATHS.folders,
    wrap(async (req, res) => {
      const body = req.body as Body;
      onlyKeys(body, FIELDS);
      const name = requireLabel(body, 'name', MAX_FOLDER_NAME);
      const parentId = referenceField(body, 'parent_id') ?? null;
      const actor = actorOf(res);
      const folder = await inTransaction(pool, async (db) => {
        await db.query(FOLDER_SQL.lock);
        await checkPlace(db, null, parentId);
        const { rows } = await db.query<FolderRow>(FOLDER_SQL.insert, [name, parentId, actor.sub]);
        await writeRecord(db, { actor, action: 'folder.create', objectId: rows[0]?.id });
        return rows[0];
      });
      res.status(201).json(folder);
    }),
  );

  app.put(
    PATHS.folder,
    wrap(async (req, res) => {
      const body = req.body as Body;
      onlyKeys(body, FIELDS);
      const name = body.name === undefined ? null : requireLabel(body, 'name', MAX_FOLDER_NAME);
      const parentId = referenceField(body, 'parent_id');
      if (name === null && parentId === undefined) throw new HttpError(400, 'name or parent_id is required');
      const id = parseDbId(req.params.id);
      const actor = actorOf(res);
      const folder = await inTransaction(pool, async (db) => {
        await db.query(FOLDER_SQL.lock);
        if (parentId !== undefined) await checkPlace(db, id, parentId);
        const values = [id, name, parentId !== undefined, parentId ?? null];
        const { rows } = await db.query<FolderRow>(FOLDER_SQL.update, values);
        if (rows[0]) await writeRecord(db, { actor, action: 'folder.update', objectId: rows[0].id });
        return rows[0];
      });
      if (folder) res.json(folder);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A folder that does not exist is also answered 204, as for the content: the result, no such folder, is the same.
  app.delete(
    PATHS.folder,
    wrap(async (req, res) => {
      const id = parseDbId(req.params.id);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        let deleted: FolderRow | undefined;
        try {
          deleted = (await db.query<FolderRow>(FOLDER_SQL.delete, [id])).rows[0];
        } catch (e) {
          if (isNotEmpty(e)) throw new HttpError(409, NOT_EMPTY);
          throw e;
        }
        if (deleted) await writeRecord(db, { actor, action: 'folder.delete', objectId: deleted.id });
      });
      res.status(204).end();
    }),
  );
}
