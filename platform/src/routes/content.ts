// Portable published dashboards. File UUIDs identify links within a file, never
// permission to overwrite a local object. Import always creates private copies.
import { createHash } from 'node:crypto';
import express, { type Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import {
  contentRoute,
  dashboardObject,
  loadContent,
  mayEditDashboard,
  maySeeSql,
  reportObject,
  RoleRefused,
  type ContentIdentity,
  type DashboardRow,
  type ReportRow,
} from '../contentAccess.js';
import { parseContent, type ContentFile } from '../contentFile.js';
import { canonicalContent } from '../contentString.js';
import { acceptDashboard, allWidgets, reportUids, type DashboardDocument } from '../dashboardFormat.js';
import { inSnapshot, inTransaction } from '../db.js';
import { ContentRefused, HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { parseDbId } from '../validate.js';
import { DASHBOARD_SQL } from './dashboards.js';
import type { LayoutCheck } from './dashboardVersions.js';
import { REPORT_SQL, reportFields } from './reports.js';

type Report = ReportRow & { name: string; description: string; uid: string; viz: unknown };
type Dashboard = DashboardRow & { document: DashboardDocument; created_at: Date };

// Dashboard rows predate UUIDs. A stable opaque file label avoids serialising
// installation-local keys and carries no right to update the original.
function fileLabel(row: Dashboard) {
  const hex = createHash('sha256')
    .update(JSON.stringify([row.id, row.created_at]))
    .digest('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), '8' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20, 32)].join(
    '-',
  );
}

// The editable API and publication projection reserve tile-<serial>. Neither
// those ids nor the counters from another database may reach a new dashboard.
function rewrite(document: DashboardDocument, next: (index: number) => string, reports?: Map<string, string>) {
  const copy = structuredClone(document);
  const ids = new Map<string, string>();
  for (const { widget } of allWidgets(copy)) {
    if (widget.type !== 'chart') continue;
    const id = next(ids.size);
    ids.set(widget.id, id);
    widget.id = id;
    if (reports) widget.report = reports.get(widget.report)!;
  }
  for (const { widget } of allWidgets(copy)) {
    if ('exclude' in widget && widget.exclude) widget.exclude = widget.exclude.map((id) => ids.get(id) ?? id);
  }
  return copy;
}

async function published(db: pg.PoolClient, id: number, who: ContentIdentity) {
  const row = (await db.query<Dashboard>(DASHBOARD_SQL.one, [id])).rows[0];
  if (!row) throw new HttpError(404, 'Not found');
  const dashboard = dashboardObject(row);
  const access = await loadContent(db, [dashboard]);
  access.require(who, dashboard, 'view');
  if (row.published_version === 0) {
    if (!mayEditDashboard(access, who, row)) throw new HttpError(404, 'Not found');
    throw new HttpError(409, 'Publish the dashboard before exporting it.');
  }
  const wanted = reportUids(row.document);
  const rows = wanted.length
    ? (await db.query<Report>('SELECT * FROM reports WHERE uid=ANY($1::uuid[])', [wanted])).rows
    : [];
  const state = await loadContent(db, rows.map(reportObject));
  if (rows.length !== wanted.length || rows.some((report) => !state.mayView(who, reportObject(report))))
    throw new ContentRefused();
  if (rows.some((r) => r.query_kind === 'sql') && !maySeeSql(who)) throw new RoleRefused();
  const taken = new Set([...allWidgets(row.document)].map(({ widget }) => widget.id));
  for (const { widget } of allWidgets(row.document))
    if (widget.type === 'tabs') for (const tab of widget.tabs) taken.add(tab.id);
  let serial = 0;
  const document = rewrite(row.document, () => {
    do {
      serial++;
    } while (taken.has('chart-' + serial));
    return 'chart-' + serial;
  });
  const value = {
    format: 'cubebi-dashboard',
    formatVersion: 1,
    dashboard: { uid: fileLabel(row), document },
    reports: rows.map(({ uid, name, description, query_kind: queryKind, query, viz }) => ({
      uid,
      name,
      description,
      queryKind,
      query,
      viz,
    })),
  };
  try {
    // Do not offer a download that the importer cannot read.
    const file = parseContent(Buffer.from(JSON.stringify(value)));
    const text = canonicalContent(file);
    if (Buffer.byteLength(text) > 1000000) throw new HttpError(400, 'File too large');
    return text;
  } catch (err) {
    if (err instanceof HttpError) throw new HttpError(409, 'This dashboard cannot be represented in a portable file.');
    throw err;
  }
}

async function copyContent(
  db: pg.PoolClient,
  file: ContentFile,
  actor: ReturnType<typeof actorOf>,
  timeZones: readonly string[],
) {
  const reports = new Map<string, string>();
  for (const source of file.reports) {
    const { name, description, query, queryKind, viz } = reportFields(
      { ...source, query_kind: source.queryKind },
      { kindRequired: true },
    );
    const report = (await db.query<Report>(REPORT_SQL.insert, [name, description, query, queryKind, viz, actor.sub]))
      .rows[0]!;
    reports.set(source.uid, report.uid);
    await writeRecord(db, { actor, action: 'report.create', objectId: report.id });
  }
  const original = file.dashboard.document;
  const count = [...allWidgets(original)].filter(({ widget }) => widget.type === 'chart').length;
  const allocated = await db.query<{ id: number }>(
    "SELECT nextval('public.dashboard_items_id_seq')::int AS id FROM generate_series(1,$1::int)",
    [count],
  );
  const document = acceptDashboard(
    rewrite(original, (i) => 'tile-' + allocated.rows[i]!.id, reports),
    { timeZones },
  );
  const { id } = (
    await db.query<DashboardRow>(DASHBOARD_SQL.insertDraft, [document.title, document.description, actor.sub])
  ).rows[0]!;
  await db.query('UPDATE dashboards SET draft=$2 WHERE id=$1', [id, document]);
  await writeRecord(db, { actor, action: 'dashboard.create', objectId: id });
  return { id };
}

// Mounted after CSRF and the permission gate, before the generic JSON parser.
export function registerContent(
  app: Express,
  pool: pg.Pool,
  onRefused: RefusalHook,
  validate: LayoutCheck,
  timeZones: readonly string[],
  matches: (request: express.Request, bytes: Buffer) => boolean,
) {
  app.get(
    PATHS.dashboardExport,
    contentRoute('GET', PATHS.dashboardExport, onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      const id = parseDbId(req.params.id);
      const text = await inSnapshot(pool, (db) => published(db, id, who));
      res.type('application/json').attachment('dashboard.json').send(text);
    }),
  );
  app.post(
    PATHS.contentApply,
    express.raw({ type: ['application/json', 'application/vnd.cubebi.dashboard+json'], limit: '1mb', inflate: false }),
    contentRoute('POST', PATHS.contentApply, onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      if (req.query.mode !== 'copy' || Object.keys(req.query).length !== 1)
        throw new HttpError(400, 'Specify mode=copy only');
      if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'Expected a JSON dashboard file');
      if (!matches(req, req.body)) throw new HttpError(401, 'File differs from approved import');
      const file = parseContent(req.body);
      if (!maySeeSql(who) && file.reports.some((r) => r.queryKind === 'sql')) throw new RoleRefused();
      const doc = acceptDashboard(file.dashboard.document, { timeZones });
      if (
        [...allWidgets(doc)].some(
          ({ widget }) =>
            (widget.type === 'tabs' && widget.tabs.some((t) => /^tile-[0-9]+$/.test(t.id))) ||
            (widget.type !== 'chart' && /^tile-\d+$/.test(widget.id)),
        )
      )
        throw new HttpError(400, 'Reserved tile id');
      await validate(doc, res);
      const result = await inTransaction(pool, (db) => copyContent(db, file, actorOf(res), timeZones));
      res.status(201).json(result);
    }),
  );
}
