// /api/folders: the folders reports and dashboards are filed in (plan 1.6 package 2, task 1.6.2, ADR 0040). The patterns
// are the permission table's (src/permissions.ts).
// - The tree: each folder points to its parent, null for one at the root (Home). GET answers the whole tree, by name; the lists of
//   reports and dashboards carry folder_id.
// - What a person may do with a folder, and with everything in it, is src/contentAccess.ts's to decide (ADR 0041). GET checks the
//   whole tree and then leaves out what the person may not view; a visible folder under a hidden one comes to the top level.
// - Every change takes a table lock first, so that they happen one after the other: moves of reports and dashboards too, before
//   they read their row (src/contentAccess.ts, "Locks"). The check of a move
//   (not into its own branch, at most MAX_FOLDER_LEVELS levels) is a statement after the lock: at READ COMMITTED it sees
//   every move committed before it, also one it had to wait for. Reads do not wait.
// - The foreign keys (ON DELETE RESTRICT) refuse to delete a folder while anything is in it, also what the person cannot see
//   and what is filed there at the same moment. That refusal, and only it, is answered 409 here; every other foreign-key
//   violation is a missing destination, 404 (errorAnswer).
// Every change is written in one transaction with its audit record (src/audit.ts): a failed audit insert rolls the change
// back and is answered 500. A change that changes nothing (a missing folder, a conflict) writes no record.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import {
  contentRoute,
  ContentState,
  folderObject,
  loadContent,
  initialAccess,
  recordMove,
  requireMove,
  shownFolder,
  maySeeSql,
  RoleRefused,
} from '../contentAccess.js';
import { inSnapshot, inTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import {
  everyoneField,
  useFolderAccess,
  onlyKeys,
  parseDbId,
  referenceField,
  requireLabel,
  type Body,
} from '../validate.js';

/** The deepest tree: a folder at the root is level 1. */
export const MAX_FOLDER_LEVELS = 10;
/** The longest name, in characters (code points), as the table's check counts them. */
export const MAX_FOLDER_NAME = 200;

export const TOO_DEEP = `Folders can be at most ${MAX_FOLDER_LEVELS} levels deep`;
export const OWN_BRANCH = 'A folder cannot be moved into itself or a folder inside it';
export const NOT_EMPTY = 'Folder is not empty (it may hold items you cannot see)';

export interface FolderRow {
  workbook_tabs?: number[] | null;
  tabs?: number[] | null;
  id: number;
  name: string;
  parent_id: number | null;
  owner_sub: string;
  created_at: unknown;
  updated_at: unknown;
}
export type FolderNode<T extends FolderRow = FolderRow> = T & { children: FolderNode<T>[] };

/** The statements (the unit tests answer them in a stand-in client; scripts/test-migrations.sh runs a move's on Postgres). */
export const FOLDER_SQL = {
  // Never return historical IDs. Newly moved reports follow the ordered tabs.
  list: `SELECT f.*, CASE WHEN workbook_tabs IS NOT NULL THEN ARRAY(
     SELECT r.id FROM reports r WHERE r.folder_id=f.id
     ORDER BY array_position(f.workbook_tabs,r.id), r.id
   ) END AS tabs FROM folders f ORDER BY lower(name), name, id`,
  workbook:
    'INSERT INTO folders (name, parent_id, owner_sub, workbook_tabs) VALUES ($1,$2,$3,ARRAY[]::int[]) RETURNING *',
  sourceTabs: `WITH locked AS MATERIALIZED (
      SELECT id,query_kind FROM reports WHERE folder_id=$1 ORDER BY id FOR SHARE
    ) SELECT id,query_kind FROM locked ORDER BY array_position($2::int[],id),id`,
  copyTab: `INSERT INTO reports(name,description,query,query_kind,viz,folder_id,owner_sub)
    SELECT name,description,query,query_kind,viz,$3,$4 FROM reports WHERE id=$1 AND folder_id=$2 RETURNING id`,
  members: 'SELECT id FROM reports WHERE folder_id=$1 ORDER BY id FOR UPDATE',
  reorder: 'UPDATE folders SET workbook_tabs=$2, updated_at=now() WHERE id=$1 RETURNING *',
  /**
   * First in every transaction that changes a folder, or whose body names the folder of a report or dashboard. It conflicts with
   * itself, not with reads.
   */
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
  one: 'SELECT * FROM folders WHERE id = $1 FOR UPDATE',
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
 * The rows as nested nodes, each with its children in the order of the rows. A row whose parent is not among them is a root:
 * after the folders a person may not view were left out, what they may view below one comes to the top level.
 */
export function folderForest<T extends FolderRow>(rows: readonly T[]): FolderNode<T>[] {
  const nodes = new Map<number, FolderNode<T>>(rows.map((r) => [r.id, { ...r, children: [] }]));
  const roots: FolderNode<T>[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent_id === null ? undefined : nodes.get(node.parent_id);
    (parent?.children ?? roots).push(node);
  }
  return roots;
}

/**
 * The tree of all the rows. Throws when a row cannot be reached from the root, its parent is missing, or an id comes twice: a tree
 * with a part missing must not be shown as the whole one.
 */
export function folderTree(rows: readonly FolderRow[]): FolderNode[] {
  const ids = new Set(rows.map((r) => r.id));
  const roots = folderForest(rows.filter((r) => r.parent_id === null || ids.has(r.parent_id)));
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
const CREATE_FIELDS = [...FIELDS, 'everyone', 'workbook'] as const;

// Every principal granting view on the workbook grants at least view on
// its reports. There is no deny grant (decide in contentAccess.ts).
function present(row: FolderRow) {
  const { workbook_tabs, tabs, ...folder } = row;
  return workbook_tabs == null ? folder : { ...folder, workbook: true, ...(tabs && { tabs }) };
}

async function changed(db: pg.PoolClient, row: FolderRow) {
  if (row.workbook_tabs == null) return present(row);
  const { rows } = await db.query<{ id: number }>(
    'SELECT id FROM reports WHERE folder_id=$1 ORDER BY array_position($2::int[],id), id',
    [row.id, row.workbook_tabs],
  );
  return present({ ...row, tabs: rows.map((r) => r.id) });
}

export function registerFolders(app: Express, pool: pg.Pool, onRefused: RefusalHook): void {
  app.get(
    PATHS.folders,
    contentRoute('GET', PATHS.folders, onRefused, async (_req, res, who) => {
      const tree = await inSnapshot(pool, async (db) => {
        const { rows } = await db.query<FolderRow>(FOLDER_SQL.list);
        folderTree(rows);
        const state = await loadContent(db, [], rows);
        const visible = rows.filter((f) => state.mayView(who, folderObject(f)));
        return folderForest(visible.map((f) => shownFolder(state, who, present(f))));
      });
      res.json(tree);
    }),
  );

  // A top-level folder is private by default; one inside another inherits, and "everyone" beside a parent_id is refused, so
  // that a folder made inside a private one is never opened by accident.
  app.post(
    PATHS.folders,
    contentRoute('POST', PATHS.folders, onRefused, async (req, res, who) => {
      const body = req.body as Body;
      onlyKeys(body, CREATE_FIELDS);
      if (body.workbook !== undefined && typeof body.workbook !== 'boolean')
        throw new HttpError(400, 'Expected workbook flag');
      const name = requireLabel(body, 'name', MAX_FOLDER_NAME);
      const parentId = referenceField(body, 'parent_id') ?? null;
      const everyone = everyoneField(body);
      if (everyone !== undefined && parentId !== null)
        throw new HttpError(400, 'everyone cannot be given for a folder inside another');
      const actor = actorOf(res);
      const folder = await inTransaction(pool, async (db) => {
        await db.query(FOLDER_SQL.lock);
        const state = parentId === null ? new ContentState([], []) : await loadContent(db, []);
        state.requireDestination(who, parentId);
        if (state.isWorkbook(parentId)) throw new HttpError(409, 'Workbooks hold reports only');
        await checkPlace(db, null, parentId);
        const row = (
          await db.query<FolderRow>(body.workbook ? FOLDER_SQL.workbook : FOLDER_SQL.insert, [
            name,
            parentId,
            actor.sub,
          ])
        ).rows[0];
        if (!row) throw new Error('folders: the insert answered no row');
        await writeRecord(db, { actor, action: 'folder.create', objectId: row.id });
        await initialAccess(db, actor, state, folderObject(row), who, everyone);
        return shownFolder(state, who, await changed(db, row));
      });
      res.status(201).json(folder);
    }),
  );

  app.post(
    PATHS.duplicateWorkbook,
    contentRoute('POST', PATHS.duplicateWorkbook, onRefused, async (req, res, who, needs) => {
      if (who.sub === null) throw new HttpError(409, 'End view as before copying a workbook');
      const id = parseDbId(req.params.id);
      const body = req.body as Body;
      onlyKeys(body, FIELDS);
      const name = requireLabel(body, 'name', MAX_FOLDER_NAME);
      const parentId = referenceField(body, 'parent_id') ?? null;
      const actor = actorOf(res);
      const result = await inTransaction(pool, async (db) => {
        // Serialize grants, moves and tab ordering. Also lock each report
        // against edits and deletes until both copies and audit records commit.
        await db.query(FOLDER_SQL.lock);
        const source = (await db.query<FolderRow>(FOLDER_SQL.one, [id])).rows[0];
        if (!source) throw new HttpError(404, 'Not found');
        const state = await loadContent(db, []);
        state.require(who, folderObject(source), needs);
        if (source.workbook_tabs == null) throw new HttpError(404, 'Not found');
        state.requireDestination(who, parentId);
        if (state.isWorkbook(parentId)) throw new HttpError(409, 'Workbooks hold reports only');
        await checkPlace(db, null, parentId);

        // Folder view grants at least view on every child. SQL text also
        // needs the role permission, even when the caller owns the workbook.
        const { rows } = await db.query<{ id: number; query_kind: string }>(FOLDER_SQL.sourceTabs, [
          id,
          source.workbook_tabs,
        ]);
        if (rows.length > 50) throw new HttpError(409, 'A workbook can hold up to 50 reports');
        if (!maySeeSql(who) && rows.some((r) => r.query_kind === 'sql')) throw new RoleRefused();

        const copy = (await db.query<FolderRow>(FOLDER_SQL.workbook, [name, parentId, actor.sub])).rows[0];
        if (!copy) throw new Error('Missing workbook copy');
        await writeRecord(db, { actor, action: 'folder.create', objectId: copy.id });
        const tabs: number[] = [];
        for (const report of rows) {
          const inserted = (await db.query<{ id: number }>(FOLDER_SQL.copyTab, [report.id, id, copy.id, actor.sub]))
            .rows[0];
          if (!inserted) throw new Error('Missing report copy');
          tabs.push(inserted.id);
          await writeRecord(db, { actor, action: 'report.create', objectId: inserted.id });
        }
        const ordered = (await db.query<FolderRow>(FOLDER_SQL.reorder, [copy.id, tabs])).rows[0];
        if (!ordered) throw new Error('Missing workbook order');
        return shownFolder(state, who, present({ ...ordered, tabs }));
      });
      res.status(201).set('Cache-Control', 'no-store').json(result);
    }),
  );

  app.put(
    PATHS.folder,
    contentRoute('PUT', PATHS.folder, onRefused, async (req, res, who, needs) => {
      const body = req.body as Body;
      const tabs = body.tabs;
      onlyKeys(body, tabs === undefined ? [...FIELDS, 'access'] : ['tabs']);
      if (
        tabs !== undefined &&
        (!Array.isArray(tabs) ||
          tabs.length > 50 ||
          new Set(tabs).size !== tabs.length ||
          !tabs.every((id: unknown) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0))
      )
        throw new HttpError(400, 'Expected unique report IDs');
      const name = body.name === undefined ? null : requireLabel(body, 'name', MAX_FOLDER_NAME);
      const parentId = referenceField(body, 'parent_id');
      const adopt = useFolderAccess(body, parentId);
      if (tabs === undefined && name === null && parentId === undefined)
        throw new HttpError(400, 'name or parent_id is required');
      const id = parseDbId(req.params.id);
      const actor = actorOf(res);
      const folder = await inTransaction(pool, async (db) => {
        await db.query(FOLDER_SQL.lock);
        const stored = (await db.query<FolderRow>(FOLDER_SQL.one, [id])).rows[0];
        if (!stored) return undefined;
        const object = folderObject(stored);
        const state = await loadContent(db, []);
        state.require(who, object, needs);
        if (Array.isArray(tabs)) {
          if (stored.workbook_tabs == null) throw new HttpError(409, 'This folder is not a workbook');
          const { rows } = await db.query<{ id: number }>(FOLDER_SQL.members, [id]);
          if (rows.length !== tabs.length || rows.some((r) => !tabs.includes(r.id)))
            throw new HttpError(409, 'Workbook reports changed. Reload before ordering tabs.');
          const row = (await db.query<FolderRow>(FOLDER_SQL.reorder, [id, tabs])).rows[0];
          if (!row) throw new Error('Workbook disappeared');
          await writeRecord(db, { actor, action: 'folder.update', objectId: id });
          return shownFolder(state, who, await changed(db, row));
        }
        const moved = parentId !== undefined && parentId !== stored.parent_id;
        if (moved) {
          requireMove(state, who, object, parentId);
          await checkPlace(db, id, parentId);
        } else if (adopt) state.require(who, object, 'full');
        const values = [id, name, parentId !== undefined, parentId ?? null];
        const row = (await db.query<FolderRow>(FOLDER_SQL.update, values)).rows[0];
        if (!row) throw new Error('folders: the update of a locked row answered none');
        if (name !== null || !moved) await writeRecord(db, { actor, action: 'folder.update', objectId: id });
        if (parentId !== undefined && (moved || adopt))
          await recordMove(db, actor, state, object, parentId, who, adopt);
        return shownFolder(state, who, await changed(db, row));
      });
      if (folder) res.json(folder);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A folder that does not exist is also answered 204, as for the content: the result, no such folder, is the same.
  app.delete(
    PATHS.folder,
    contentRoute('DELETE', PATHS.folder, onRefused, async (req, res, who, needs) => {
      const id = parseDbId(req.params.id);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        await db.query(FOLDER_SQL.lock);
        const stored = (await db.query<FolderRow>(FOLDER_SQL.one, [id])).rows[0];
        if (!stored) return;
        (await loadContent(db, [])).require(who, folderObject(stored), needs);
        try {
          await db.query(FOLDER_SQL.delete, [id]);
        } catch (e) {
          if (isNotEmpty(e)) throw new HttpError(409, NOT_EMPTY);
          throw e;
        }
        await writeRecord(db, { actor, action: 'folder.delete', objectId: id });
      });
      res.status(204).end();
    }),
  );
}
