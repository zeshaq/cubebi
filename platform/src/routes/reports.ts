// /api/reports: saved reports (plan 1.6 package 1, task 1.6.1, ADR 0039; until migration 0007 they were charts). The
// patterns are the permission table's (src/permissions.ts).
// A report's query is of one of two kinds: `json`, a Cube query stored as given, and `sql`, Semantic SQL stored as
// { "sql": "…" }. Saving an `sql` report, or saving over one, needs cube.semantic-sql beside the gate's content.write. The gate decides
// before the body is read, so this one permission is decided here, with the effective role (a view-as context's), before
// anything is written; the refusal is the gate's own (403, ROLE_REFUSAL) and its record names the same table entry. A role
// without it reads the report with a null query.
// What the person may do with a report is src/contentAccess.ts's to decide (ADR 0041): every handler asks it, a change after its
// locks and in its transaction. A body that names folder_id locks folders before the report's row, as every move does.
// A report is in at most one folder (folder_id, null at Home; plan 1.6 package 2, ADR 0040). A new one starts at Home. A full
// update changes the folder only when the body names it; a body with folder_id and optional access files the report and changes
// nothing else of it, so it needs content.write alone, also for an `sql` report.
// Every change is written in one transaction with its audit record (plan 1.7 package 1, rule 3; src/audit.ts): a failed
// audit insert rolls the change back and is answered 500 with errorAnswer's fixed body. A change that changes nothing
// (an update or delete of a report that does not exist) writes no record.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import {
  contentRoute,
  dashboardObject,
  ContentState,
  loadContent,
  maySeeSql,
  initialAccess,
  recordMove,
  reportObject,
  requireMove,
  RoleRefused,
  shownReport,
  type DashboardRow,
  type ReportRow,
} from '../contentAccess.js';
import { validateParams } from '../sqlParams.js';
import { LAYOUT_SQL, withoutTiles } from '../dashboardLayout.js';
import { inSnapshot, inTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { PATHS, roleHolds, type RefusalHook } from '../permissions.js';
import {
  everyoneField,
  useFolderAccess,
  isPlacementOnly,
  optionalJson,
  optionalText,
  parseId,
  referenceField,
  requireJson,
  requireString,
  type Body,
} from '../validate.js';
import { FOLDER_SQL } from './folders.js';

const DEFAULT_VIZ = { type: 'table' };

/** How a report's query is written (the table's CHECK reports_query_kind_check lists the same). */
export const QUERY_KINDS = ['json', 'sql'] as const;
export type QueryKind = (typeof QUERY_KINDS)[number];

/** The longest Semantic SQL text a report holds, in characters. */
export const MAX_SQL_LENGTH = 8192;

export interface ReportFields {
  name: string;
  description: string;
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

/** The query of an `sql` report: an object with a bounded sql text and optional typed parameter definitions. */
function requireSqlQuery(query: unknown): void {
  const isObject = typeof query === 'object' && query !== null && !Array.isArray(query);
  if (
    !isObject ||
    Object.keys(query).some((key) => key !== 'sql' && key !== 'params') ||
    !Object.hasOwn(query, 'sql')
  ) {
    throw new HttpError(400, 'query of an sql report must be an object with sql and optional params');
  }
  if ('params' in query) validateParams(query.params);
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
  return { name, description: optionalText(body, 'description'), query, queryKind, viz };
}

/** The statements (the unit tests answer them in a stand-in client). */
export const REPORT_SQL = {
  list: 'SELECT * FROM reports ORDER BY updated_at DESC',
  usage: `SELECT d.id, d.name, d.owner_sub, d.folder_id, array_agg(DISTINCT i.report_id) AS ids
          FROM dashboards d JOIN dashboard_items i ON i.dashboard_id=d.id
          WHERE d.published_version > 0 GROUP BY d.id ORDER BY d.name, d.id`,
  one: 'SELECT * FROM reports WHERE id = $1',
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
  // Every change locks the report's row and is checked against it. On a delete the lock also keeps a tile from being added
  // meanwhile; the tiles are then deleted by this transaction itself, which counts them exactly (the foreign key's cascade
  // then finds none left).
  lock: 'SELECT * FROM reports WHERE id = $1 FOR UPDATE',
  lockDashboards: `SELECT id,document FROM dashboards
    WHERE id IN (SELECT dashboard_id FROM dashboard_items WHERE report_id=$1) ORDER BY id FOR UPDATE`,
  deleteItems: 'DELETE FROM dashboard_items WHERE report_id = $1 RETURNING dashboard_id,id',
  delete: 'DELETE FROM reports WHERE id = $1',
} as const;

export function registerReports(app: Express, pool: pg.Pool, onRefused: RefusalHook): void {
  app.get(
    PATHS.reports,
    contentRoute('GET', PATHS.reports, onRefused, async (req, res, who) => {
      const usage = req.query.usage === '1';
      if (usage && !roleHolds(who.role, 'cube.sql')) throw new RoleRefused();
      const reports = await inSnapshot(pool, async (db) => {
        const { rows } = await db.query<ReportRow & { name: string }>(REPORT_SQL.list);
        if (usage) {
          // Same snapshot and permission checks on both ends of every published tile.
          const { rows: boards } = await db.query<DashboardRow & { name: string; ids: number[] }>(REPORT_SQL.usage);
          const state = await loadContent(db, [...rows.map(reportObject), ...boards.map(dashboardObject)]);
          const links = new Map<number, { id: number; name: string }[]>();
          for (const board of boards) {
            if (!state.mayView(who, dashboardObject(board))) continue;
            for (const id of board.ids) {
              const list = links.get(id) ?? [];
              list.push({ id: board.id, name: board.name });
              links.set(id, list);
            }
          }
          return rows
            .filter((r) => r.query_kind === 'json' && state.mayView(who, reportObject(r)))
            .map(({ id, name, query }) => ({ id, name, query, dashboards: links.get(id) ?? [] }));
        }
        const state = await loadContent(db, rows.map(reportObject));
        return rows.filter((r) => state.mayView(who, reportObject(r))).map((r) => shownReport(state, who, r));
      });
      if (usage) res.set('Cache-Control', 'no-store');
      res.json(reports);
    }),
  );

  app.get(
    PATHS.report,
    contentRoute('GET', PATHS.report, onRefused, async (req, res, who, needs) => {
      const id = parseId(req.params.id);
      const report = await inSnapshot(pool, async (db) => {
        const row = (await db.query<ReportRow>(REPORT_SQL.one, [id])).rows[0];
        if (!row) return undefined;
        const state = await loadContent(db, [reportObject(row)]);
        state.require(who, reportObject(row), needs);
        return shownReport(state, who, row);
      });
      if (report) res.json(report);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.post(
    PATHS.reports,
    contentRoute('POST', PATHS.reports, onRefused, async (req, res, who) => {
      const body = req.body as Body;
      const { name, description, query, queryKind, viz } = reportFields(body, { kindRequired: false });
      const everyone = everyoneField(body);
      if (queryKind === 'sql' && !maySeeSql(who)) throw new RoleRefused();
      const actor = actorOf(res);
      const report = await inTransaction(pool, async (db) => {
        const values = [name, description, query, queryKind, viz, actor.sub];
        const row = (await db.query<ReportRow>(REPORT_SQL.insert, values)).rows[0];
        if (!row) throw new Error('reports: the insert answered no row');
        await writeRecord(db, { actor, action: 'report.create', objectId: row.id });
        const state = new ContentState([], []);
        await initialAccess(db, actor, state, reportObject(row), who, everyone);
        return shownReport(state, who, row);
      });
      res.status(201).json(report);
    }),
  );

  app.put(
    PATHS.report,
    contentRoute('PUT', PATHS.report, onRefused, async (req, res, who, needs) => {
      const body = req.body as Body;
      const folderId = referenceField(body, 'folder_id');
      const adopt = useFolderAccess(body, folderId);
      const id = parseId(req.params.id);
      const placementOnly = isPlacementOnly(body);
      let change: { text: string; values: unknown[] };
      if (placementOnly) {
        change = { text: REPORT_SQL.place, values: [id, folderId] };
      } else {
        const { name, description, query, queryKind, viz } = reportFields(body, { kindRequired: true });
        if (queryKind === 'sql' && !maySeeSql(who)) throw new RoleRefused();
        const values = [id, name, description, query, queryKind, viz, folderId !== undefined, folderId ?? null];
        change = { text: REPORT_SQL.update, values };
      }
      const actor = actorOf(res);
      const report = await inTransaction(pool, async (db) => {
        if (folderId !== undefined) await db.query(FOLDER_SQL.lock);
        const stored = (await db.query<ReportRow>(REPORT_SQL.lock, [id])).rows[0];
        if (!stored) return undefined;
        const object = reportObject(stored);
        const state = await loadContent(db, [object]);
        state.require(who, object, needs);
        const moved = folderId !== undefined && folderId !== stored.folder_id;
        if (moved) {
          requireMove(state, who, object, folderId);
          // FOLDER_SQL.lock above serializes all placement changes, including this count.
          if (state.isWorkbook(folderId)) {
            const { rows } = await db.query('SELECT id FROM reports WHERE folder_id=$1 LIMIT 50', [folderId]);
            if (rows.length >= 50) throw new HttpError(409, 'A workbook can hold up to 50 reports');
          }
        } else if (adopt) state.require(who, object, 'full');
        if (!placementOnly && stored.query_kind === 'sql' && !maySeeSql(who)) throw new RoleRefused();
        const row = (await db.query<ReportRow>(change.text, change.values)).rows[0];
        if (!row) throw new Error('reports: the update of a locked row answered none');
        if (!placementOnly || !moved) await writeRecord(db, { actor, action: 'report.update', objectId: id });
        if (folderId !== undefined && (moved || adopt))
          await recordMove(db, actor, state, object, folderId, who, adopt);
        return shownReport(state, who, row);
      });
      if (report) res.json(report);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A report that does not exist is also answered 204: the result, no such report, is the same (and nothing is recorded).
  // Its grants go with it, by the foreign key.
  app.delete(
    PATHS.report,
    contentRoute('DELETE', PATHS.report, onRefused, async (req, res, who, needs) => {
      const id = parseId(req.params.id);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const stored = (await db.query<ReportRow>(REPORT_SQL.lock, [id])).rows[0];
        if (!stored) return;
        const state = await loadContent(db, [reportObject(stored)]);
        state.require(who, reportObject(stored), needs);
        const affected = await db.query<DashboardRow>(REPORT_SQL.lockDashboards, [id]);
        const items = await db.query<{ dashboard_id: number; id: number }>(REPORT_SQL.deleteItems, [id]);
        for (const dashboard of affected.rows) {
          const removed = items.rows.filter((i) => i.dashboard_id === dashboard.id).map((i) => i.id);
          if (dashboard.document && removed.length)
            await db.query(LAYOUT_SQL.save, [dashboard.id, withoutTiles(dashboard.document, removed)]);
        }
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
