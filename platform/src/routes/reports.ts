// /api/reports: saved reports (plan 1.6 package 1, task 1.6.1, ADR 0039; until migration 0007 they were charts). The
// patterns are the permission table's (src/permissions.ts).
// A report's query is of one of two kinds: `json`, a Cube query stored as given, and `sql`, Semantic SQL stored as
// { "sql": "…" }. Saving an `sql` report needs cube.semantic-sql beside the gate's content.write. The gate decides before the
// body is read, so this one permission is decided here, with the effective role (roleOf: a view-as context's), before
// anything is written; the refusal is the gate's own (403, ROLE_REFUSAL) and its record names the same table entry.
// A report is in at most one folder (folder_id, null at Home; plan 1.6 package 2, ADR 0040). A new one starts at Home. A full
// update changes the folder only when the body names it; a body with the one key folder_id files the report and changes
// nothing else of it, so it needs content.write alone, also for an `sql` report.
// Every change is written in one transaction with its audit record (plan 1.7 package 1, rule 3; src/audit.ts): a failed
// audit insert rolls the change back and is answered 500 with errorAnswer's fixed body. A change that changes nothing
// (an update or delete of a report that does not exist) writes no record.
import type { Express, Response } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import { inTransaction } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS, refuseByRole, roleHolds, roleOf, tableEntryName, type RefusalHook } from '../permissions.js';
import { sessionOf } from '../session.js';
import {
  isPlacementOnly,
  optionalJson,
  parseId,
  referenceField,
  requireJson,
  requireString,
  type Body,
} from '../validate.js';

const DEFAULT_VIZ = { type: 'table' };

/** How a report's query is written (the table's CHECK reports_query_kind_check lists the same). */
export const QUERY_KINDS = ['json', 'sql'] as const;
export type QueryKind = (typeof QUERY_KINDS)[number];

/** The longest Semantic SQL text a report holds, in characters. */
export const MAX_SQL_LENGTH = 8192;

export interface ReportFields {
  name: string;
  description: unknown;
  query: unknown;
  queryKind: QueryKind;
  viz: unknown;
}

/** The kind a body names: absent is `json` on a create; an update must name it, or it could turn one kind into the other. */
function queryKindOf(body: Body, required: boolean): QueryKind {
  const v = body.query_kind;
  if (v === undefined) {
    if (required) throw new HttpError(400, 'query_kind is required');
    return 'json';
  }
  const kind = QUERY_KINDS.find((k) => k === v);
  if (!kind) throw new HttpError(400, 'query_kind must be json or sql');
  return kind;
}

/** The query of an `sql` report: an object with exactly the key sql, a non-empty text of at most MAX_SQL_LENGTH. */
function requireSqlQuery(query: unknown): void {
  const isObject = typeof query === 'object' && query !== null && !Array.isArray(query);
  if (!isObject || Object.keys(query).length !== 1 || !Object.hasOwn(query, 'sql')) {
    throw new HttpError(400, 'query of an sql report must be an object with the one key sql');
  }
  const { sql } = query as { sql: unknown };
  if (typeof sql !== 'string' || sql.trim() === '') throw new HttpError(400, 'query.sql must be a non-empty string');
  if (sql.length > MAX_SQL_LENGTH) {
    throw new HttpError(400, `query.sql must be at most ${MAX_SQL_LENGTH} characters`);
  }
}

/** The fields of a report from a request body; refuses (400) whatever is missing, null or wrongly typed. */
export function reportFields(body: Body, { kindRequired }: { kindRequired: boolean }): ReportFields {
  const name = requireString(body, 'name');
  const query = requireJson(body, 'query');
  const queryKind = queryKindOf(body, kindRequired);
  if (queryKind === 'sql') requireSqlQuery(query);
  const viz = optionalJson(body, 'viz', DEFAULT_VIZ);
  const description = body.description === undefined ? '' : body.description;
  return { name, description, query, queryKind, viz };
}

/** The statements of the changes (the unit tests answer them in a stand-in client). */
export const REPORT_SQL = {
  insert:
    'INSERT INTO reports (name, description, query, query_kind, viz, owner_sub, version) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,1) RETURNING *',
  // The owner stays the person who created the report. The version only counts; nothing compares it yet. The folder is
  // kept in the statement itself unless the body named one ($7), so that a move made meanwhile is not undone.
  update:
    'UPDATE reports SET name=$2, description=$3, query=$4, query_kind=$5, viz=$6, ' +
    'folder_id=CASE WHEN $7::boolean THEN $8::int ELSE folder_id END, version=version+1, updated_at=now() ' +
    'WHERE id=$1 RETURNING *',
  place: 'UPDATE reports SET folder_id=$2, version=version+1, updated_at=now() WHERE id=$1 RETURNING *',
  // The report is locked first, so that no tile can be added to it before the delete; its tiles are then deleted by this
  // transaction itself, which counts them exactly (the foreign key's cascade then finds none left).
  lock: 'SELECT id FROM reports WHERE id = $1 FOR UPDATE',
  deleteItems: 'DELETE FROM dashboard_items WHERE report_id = $1',
  delete: 'DELETE FROM reports WHERE id = $1',
} as const;

/**
 * Whether the request may save a report of this kind; if not, it has been answered as the gate answers a refusal by role,
 * and the refusal recorded under the name of the request's table entry. Fails closed without a session.
 */
function maySave(res: Response, kind: QueryKind, entry: string, onRefused: RefusalHook): boolean {
  if (kind === 'json') return true;
  const session = sessionOf(res);
  const role = roleOf(res);
  if (session && role && roleHolds(role, 'cube.semantic-sql')) return true;
  refuseByRole(res);
  if (session && role) onRefused(session, role, entry);
  return false;
}

export function registerReports(app: Express, pool: pg.Pool, onRefused: RefusalHook): void {
  app.get(
    PATHS.reports,
    wrap(async (_req, res) => {
      const { rows } = await pool.query('SELECT * FROM reports ORDER BY updated_at DESC');
      res.json(rows);
    }),
  );

  app.get(
    PATHS.report,
    wrap(async (req, res) => {
      const { rows } = await pool.query('SELECT * FROM reports WHERE id = $1', [parseId(req.params.id)]);
      if (rows[0]) res.json(rows[0]);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.post(
    PATHS.reports,
    wrap(async (req, res) => {
      const { name, description, query, queryKind, viz } = reportFields(req.body as Body, { kindRequired: false });
      if (!maySave(res, queryKind, tableEntryName({ method: 'POST', path: PATHS.reports }), onRefused)) return;
      const actor = actorOf(res);
      const report = await inTransaction(pool, async (db) => {
        const values = [name, description, query, queryKind, viz, actor.sub];
        const { rows } = await db.query<{ id: number }>(REPORT_SQL.insert, values);
        await writeRecord(db, { actor, action: 'report.create', objectId: rows[0]?.id });
        return rows[0];
      });
      res.status(201).json(report);
    }),
  );

  app.put(
    PATHS.report,
    wrap(async (req, res) => {
      const body = req.body as Body;
      const folderId = referenceField(body, 'folder_id');
      const id = parseId(req.params.id);
      let change: { text: string; values: unknown[] };
      if (isPlacementOnly(body)) {
        change = { text: REPORT_SQL.place, values: [id, folderId] };
      } else {
        const { name, description, query, queryKind, viz } = reportFields(body, { kindRequired: true });
        if (!maySave(res, queryKind, tableEntryName({ method: 'PUT', path: PATHS.report }), onRefused)) return;
        const values = [id, name, description, query, queryKind, viz, folderId !== undefined, folderId ?? null];
        change = { text: REPORT_SQL.update, values };
      }
      const actor = actorOf(res);
      const report = await inTransaction(pool, async (db) => {
        // A folder that does not exist is a foreign-key violation, answered 404 by errorAnswer (and rolled back).
        const { rows } = await db.query<{ id: number }>(change.text, change.values);
        if (rows[0]) await writeRecord(db, { actor, action: 'report.update', objectId: rows[0].id });
        return rows[0];
      });
      if (report) res.json(report);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A report that does not exist is also answered 204: the result, no such report, is the same (and nothing is recorded).
  app.delete(
    PATHS.report,
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const found = await db.query(REPORT_SQL.lock, [id]);
        if ((found.rowCount ?? 0) === 0) return;
        const items = await db.query(REPORT_SQL.deleteItems, [id]);
        await db.query(REPORT_SQL.delete, [id]);
        await writeRecord(db, {
          actor,
          action: 'report.delete',
          objectId: id,
          detail: { cascaded_items: items.rowCount ?? 0 },
        });
      });
      res.status(204).end();
    }),
  );
}
