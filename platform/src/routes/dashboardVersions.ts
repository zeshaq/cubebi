// Drafts contain the checked v1 document. Published rows and dashboard_items stay in
// place for legacy readers. A version references live reports by UUID, never by SQL.
import type { Express, Response } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import {
  contentRoute,
  dashboardObject,
  loadContent,
  reportObject,
  shownDashboard,
  shownReport,
  type ContentIdentity,
  type DashboardRow,
  type ReportRow,
} from '../contentAccess.js';
import { acceptDashboard, allWidgets, type DashboardDocument } from '../dashboardFormat.js';
import { withStoredZone, shownLayout, tileProjection } from '../dashboardLayout.js';
import { draftChange } from '../dashboardDraft.js';
import { inSnapshot, inTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { onlyKeys, parseDbId, parseId, type Body } from '../validate.js';
import { DASHBOARD_SQL, tileWidth } from './dashboards.js';

export type LayoutCheck = (doc: DashboardDocument, res: Response) => Promise<void>;

type Report = ReportRow & { uid: string };
type Row = DashboardRow & { document: DashboardDocument; revision: number; published_version: number };

function tiles(document: DashboardDocument) {
  const { ids, widths } = tileProjection(document);
  const uids: string[] = [];
  for (const { widget } of allWidgets(document)) if (widget.type === 'chart') uids.push(widget.report);
  return ids.map((id, i) => ({ id, uid: uids[i]!, width: widths[i]!, position: i }));
}

async function reports(db: pg.PoolClient, document: DashboardDocument, lock = false) {
  const wanted = tiles(document).map((t) => t.uid);
  const rows = await db.query<Report>(
    'SELECT * FROM reports WHERE uid=ANY($1::uuid[]) ORDER BY id' + (lock ? ' FOR SHARE NOWAIT' : ''),
    [wanted],
  );
  return new Map(rows.rows.map((row) => [row.uid, row]));
}

export function revisionFields(row: DashboardRow) {
  return row.revision === undefined
    ? {}
    : {
        revision: row.revision,
        published_version: row.published_version,
        unpublished: !!row.draft || row.published_version === 0,
      };
}

export async function draftDetail(db: pg.PoolClient, row: DashboardRow, who: ContentIdentity) {
  const doc = row.draft ?? row.document;
  if (!doc) throw new Error('Missing dashboard document');
  const found = await reports(db, doc);
  const state = await loadContent(db, [dashboardObject(row), ...[...found.values()].map(reportObject)]);
  state.require(who, dashboardObject(row), 'edit');
  const items = tiles(doc).map(({ id, uid, width, position }) => {
    const report = found.get(uid);
    return {
      id,
      width,
      position,
      report: report && state.mayView(who, reportObject(report)) ? shownReport(state, who, report) : null,
    };
  });
  return {
    ...shownDashboard(state, who, row),
    name: doc.title,
    description: doc.description,
    date_range: doc.settings.dateRange,
    layout: shownLayout(doc),
    items,
    ...revisionFields(row),
  };
}

function bodyOf(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Expected an object');
  return value as Body;
}

async function edit(db: pg.PoolClient, row: Row, who: ContentIdentity, value: unknown, timeZones: readonly string[]) {
  const doc = row.draft ?? row.document;
  const change = bodyOf(value);
  if (change.method !== 'POST') return draftChange(row.id, doc, change, timeZones);
  onlyKeys(change, ['path', 'method', 'body']);
  if (change.path !== '/api/dashboards/' + row.id + '/items') throw new HttpError(400, 'Unknown draft change');
  const body = bodyOf(change.body);
  onlyKeys(body, ['report_id', 'width']);
  if (typeof body.report_id !== 'number') throw new HttpError(400, 'Expected a report id');
  const report = (
    await db.query<Report>('SELECT * FROM reports WHERE id=$1 FOR SHARE NOWAIT', [parseId(body.report_id)])
  ).rows[0];
  if (!report) throw new HttpError(404, 'Referenced report unavailable');
  (await loadContent(db, [reportObject(report)])).require(who, reportObject(report), 'view');
  // Allocate a real tile id without exposing the tile in the published dashboard.
  const result = await db.query<{ widgets: unknown }>(
    `SELECT public.append_dashboard_tile($1::jsonb,
    nextval('public.dashboard_items_id_seq')::int,$2::uuid,$3) AS widgets`,
    [JSON.stringify(doc.widgets), report.uid, tileWidth(body.width)],
  );
  return acceptDashboard({ ...doc, widgets: result.rows[0]!.widgets }, withStoredZone(doc));
}

async function publish(db: pg.PoolClient, row: Row, document: DashboardDocument, who: ContentIdentity, name: string) {
  const found = await reports(db, document, true);
  const state = await loadContent(db, [dashboardObject(row), ...[...found.values()].map(reportObject)]);
  state.require(who, dashboardObject(row), 'edit');
  const items = tiles(document);
  const reportIds = items.map(({ uid }) => {
    const report = found.get(uid);
    if (!report || !state.mayView(who, reportObject(report)))
      throw new HttpError(409, 'A referenced report is missing or unavailable');
    return report.id;
  });
  // The published projections and snapshot are one transaction. Do not let the
  // compatibility triggers record intermediate versions during the replacement.
  await db.query("SET LOCAL cubebi.publishing = 'yes'");
  await db.query(DASHBOARD_SQL.deleteItems, [row.id]);
  await db.query(
    `INSERT INTO dashboard_items(id,dashboard_id,report_id,width,position)
   SELECT id,$1,report_id,width,ord-1 FROM unnest($2::int[],$3::int[],$4::int[])
   WITH ORDINALITY p(id,report_id,width,ord)`,
    [row.id, items.map((t) => t.id), reportIds, items.map((t) => t.width)],
  );
  const saved = (
    await db.query<Row>(
      `UPDATE dashboards SET name=$2,description=$3,date_range=$4,document=$5,
   draft=NULL,revision=revision+1,published_version=published_version+1,updated_at=now() WHERE id=$1 RETURNING *`,
      [row.id, document.title, document.description, document.settings.dateRange, document],
    )
  ).rows[0]!;
  await db.query('INSERT INTO dashboard_versions(dashboard_id,number,document,published_by_name) VALUES($1,$2,$3,$4)', [
    row.id,
    saved.published_version,
    saved.document,
    name,
  ]);
  return saved;
}

export function registerVersions(
  app: Express,
  pool: pg.Pool,
  onRefused: RefusalHook,
  validate?: LayoutCheck,
  timeZones: readonly string[] = ['UTC'],
) {
  for (const path of [PATHS.dashboardDraft, PATHS.dashboardVersions]) {
    app.get(
      path,
      contentRoute('GET', path, onRefused, async (req, res, who) => {
        res.set('Cache-Control', 'no-store');
        const did = parseDbId(req.params.id);
        const result = await inSnapshot(pool, async (db) => {
          const row = (await db.query<Row>(DASHBOARD_SQL.one, [did])).rows[0];
          if (!row) throw new HttpError(404, 'Not found');
          const state = await loadContent(db, [dashboardObject(row)]);
          state.require(who, dashboardObject(row), 'edit');
          if (path === PATHS.dashboardDraft) return draftDetail(db, row, who);
          return (
            await db.query<{
              number: number;
              published_at: Date;
              published_by_name: string | null;
              name: string;
              item_count: number;
            }>(
              `SELECT number,published_at, CASE WHEN $2 THEN published_by_name END AS published_by_name,
      document->>'title' AS name, jsonb_array_length(jsonb_path_query_array(document,'strict $.** ? (@.type == "chart")'::jsonpath, '{}', true)) AS item_count
      FROM dashboard_versions WHERE dashboard_id=$1 ORDER BY number DESC LIMIT 200`,
              [did, state.level(who, dashboardObject(row)) === 'full'],
            )
          ).rows;
        });
        res.json(result);
      }),
    );
  }
  for (const [method, path] of [
    ['PUT', PATHS.dashboardDraft],
    ['POST', PATHS.dashboardPublish],
    ['POST', PATHS.dashboardRestore],
  ] as const) {
    const handler = contentRoute(method, path, onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      const did = parseDbId(req.params.id);
      const body = bodyOf(req.body);
      const actor = actorOf(res);
      const result = await inTransaction(pool, async (db) => {
        const row = (await db.query<Row>(DASHBOARD_SQL.lock, [did])).rows[0];
        if (!row) throw new HttpError(404, 'Not found');
        (await loadContent(db, [dashboardObject(row)])).require(who, dashboardObject(row), 'edit');
        if (!Number.isInteger(body.revision)) throw new HttpError(400, 'A revision is required');
        if (body.revision !== row.revision) throw new HttpError(409, 'Changed by somebody else');
        let changed: Row;
        if (path === PATHS.dashboardPublish) {
          onlyKeys(body, ['revision']);
          if (!row.draft && row.published_version > 0) return draftDetail(db, row, who);
          const saved = row.draft ?? row.document;
          const doc = acceptDashboard(saved, withStoredZone(saved));
          await validate?.(doc, res);
          changed = await publish(db, row, doc, who, String(actor.name));
          await writeRecord(db, { actor, action: 'dashboard.publish', objectId: did });
        } else {
          let doc: DashboardDocument;
          if (path === PATHS.dashboardRestore) {
            onlyKeys(body, ['revision', 'number']);
            if (typeof body.number !== 'number') throw new HttpError(400, 'Expected a version number');
            const past = (
              await db.query<{ document: DashboardDocument }>(
                'SELECT document FROM dashboard_versions WHERE dashboard_id=$1 AND number=$2',
                [did, parseId(body.number)],
              )
            ).rows[0];
            if (!past) throw new HttpError(404, 'Version not found');
            // Discard must always allow returning to the published document.
            doc = acceptDashboard(past.document, withStoredZone(row.document, timeZones));
          } else {
            onlyKeys(body, ['revision', 'change']);
            doc = await edit(db, row, who, body.change, timeZones);
          }
          await validate?.(doc, res);
          changed = (
            await db.query<Row>(
              `UPDATE dashboards SET draft=CASE WHEN document=$2::jsonb THEN NULL ELSE $2::jsonb END,
       revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *`,
              [did, doc],
            )
          ).rows[0]!;
          await writeRecord(db, {
            actor,
            action: path === PATHS.dashboardRestore ? 'dashboard.restore' : 'dashboard.update',
            objectId: did,
          });
        }
        return draftDetail(db, changed, who);
      }).catch((error: unknown) => {
        if (error && typeof error === 'object' && 'code' in error && error.code === '55P03')
          throw new HttpError(409, 'Report changed. Retry the operation.');
        throw error;
      });
      res.json(result);
    });
    if (method === 'PUT') app.put(path, handler);
    else app.post(path, handler);
  }
}
