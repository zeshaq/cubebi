// Made-up content behind the stand-in database client: it answers the statements of the content routes from folders, reports,
// dashboards, tiles and grants a test sets, and applies what they write. The statements themselves run on Postgres in
// scripts/test-migrations.sh and tests/api/.
import { AUDIT_SQL } from '../../src/audit.js';
import { ACCESS_SQL, type ContentKind, type GrantRow, type Level } from '../../src/contentAccess.js';
import { LINK_SQL } from '../../src/routes/dashboardLinks.js';
import { PRESET_SQL } from '../../src/routes/presets.js';
import { ALERT_SQL } from '../../src/routes/alerts.js';
import { DASHBOARD_SQL } from '../../src/routes/dashboards.js';
import { FOLDER_SQL, type FolderRow } from '../../src/routes/folders.js';
import { GRANT_SQL } from '../../src/routes/grants.js';
import { REPORT_SQL } from '../../src/routes/reports.js';

export interface WorldReport {
  id: number;
  name: string;
  folder_id: number | null;
  owner_sub: string | null;
  query_kind: 'json' | 'sql';
  query: unknown;
}
export interface WorldDashboard {
  document?: import('../../src/dashboardFormat.js').DashboardDocument;
  revision?: number;
  published_version?: number;
  id: number;
  name: string;
  folder_id: number | null;
  owner_sub: string | null;
}
export interface WorldTile {
  id: number;
  dashboard_id: number;
  report_id: number;
  position: number;
  width: number;
}
type Reply = { rows: unknown[]; rowCount: number };
const reply = (rows: unknown[], rowCount = rows.length): Reply => ({ rows, rowCount });

/** The id of everything a create makes, and of the one object of each kind in open(). */
export const ID = 41;

export class World {
  folders: FolderRow[] = [];
  reports: WorldReport[] = [];
  dashboards: WorldDashboard[] = [];
  tiles: WorldTile[] = [];
  grants: GrantRow[] = [];

  /** One folder, report, dashboard and tile, nobody's, each open to everyone with full. */
  static open(): World {
    const w = new World();
    w.folder(ID);
    w.report(ID);
    w.dashboard(ID);
    w.tiles = [{ id: ID, dashboard_id: ID, report_id: ID, position: 0, width: 1 }];
    for (const kind of ['folder', 'report', 'dashboard'] as const) w.grant(kind, ID, 'everyone', 'full');
    return w;
  }

  folder(id: number, parent: number | null = null, owner: string | null = 'made-up-nobody'): this {
    // The column is not null; a test gives null to prove that no owner is nobody.
    this.folders.push({
      id,
      name: `f${id}`,
      parent_id: parent,
      owner_sub: owner as string,
      created_at: 't1',
      updated_at: 't2',
    });
    return this;
  }
  report(id: number, folder: number | null = null, owner: string | null = null, kind: 'json' | 'sql' = 'json'): this {
    const query = kind === 'sql' ? { sql: 'SELECT made_up' } : { measures: ['made.up'] };
    this.reports.push({ id, name: `r${id}`, folder_id: folder, owner_sub: owner, query_kind: kind, query });
    return this;
  }
  dashboard(id: number, folder: number | null = null, owner: string | null = null): this {
    this.dashboards.push({ id, name: `d${id}`, folder_id: folder, owner_sub: owner });
    return this;
  }
  /** who: "everyone", "group:<name>" or "user:<subject>". */
  grant(kind: ContentKind, id: number, who: string, level: Level): this {
    const [type, ...rest] = who.split(':');
    const at = (k: ContentKind): number | null => (k === kind ? id : null);
    this.grants.push({
      folder_id: at('folder'),
      report_id: at('report'),
      dashboard_id: at('dashboard'),
      principal_type: type as GrantRow['principal_type'],
      principal: rest.join(':'),
      level,
    });
    return this;
  }
  /** The grants of an object in a short form, sorted: "everyone full". */
  grantsOf(kind: ContentKind, id: number): string[] {
    return this.grants
      .filter((g) => g[`${kind}_id`] === id)
      .map((g) => `${g.principal_type}${g.principal ? `:${g.principal}` : ''} ${g.level}`)
      .sort();
  }

  /** What Postgres would answer; undefined for a statement it does not know. An arrow, so that it can be passed on. */
  answer = (text: string, values: unknown[] = []): Reply | undefined => {
    const [a, b, c, d] = values;
    const one = <T extends { id: number }>(rows: T[], id: unknown): T[] => rows.filter((r) => r.id === id);
    const change = <T extends { id: number }>(rows: T[], id: unknown, fields: Partial<T>): Reply =>
      reply(one(rows, id).map((r) => Object.assign(r, fields)));
    if (text.startsWith('UPDATE dashboards SET draft='))
      return reply(one(this.dashboards, a).map((row) => ({ ...row, draft: b, revision: 2 })));
    if (text.startsWith('SELECT document FROM dashboard_versions'))
      return reply(one(this.dashboards, a).map((row) => ({ document: row.document })));
    switch (text) {
      case ACCESS_SQL.folders:
      case FOLDER_SQL.list:
        return reply(this.folders);
      case ACCESS_SQL.grants:
        return reply(
          this.grants.filter(
            (g) =>
              g.folder_id !== null ||
              (a as number[]).includes(g.report_id ?? 0) ||
              (b as number[]).includes(g.dashboard_id ?? 0),
          ),
        );
      case ACCESS_SQL.removeGrant:
      case ACCESS_SQL.setGrant: {
        const [folder_id, report_id, dashboard_id, principal_type, principal, level] = values as [
          number | null,
          number | null,
          number | null,
          GrantRow['principal_type'],
          string,
          Level,
        ];
        const same = (g: GrantRow): boolean =>
          g.folder_id === folder_id &&
          g.report_id === report_id &&
          g.dashboard_id === dashboard_id &&
          g.principal_type === principal_type &&
          g.principal === principal;
        this.grants = this.grants.filter((g) => !same(g));
        if (text === ACCESS_SQL.setGrant)
          this.grants.push({ folder_id, report_id, dashboard_id, principal_type, principal, level });
        return reply([], 1);
      }
      case FOLDER_SQL.lock:
        return reply([]);
      case FOLDER_SQL.check:
        return reply([{ own_branch: false, levels: 1 }]);
      case GRANT_SQL.reports:
        return reply(this.reports.filter((r) => this.tiles.some((t) => t.dashboard_id === a && t.report_id === r.id)));
      case GRANT_SQL.folder:
      case FOLDER_SQL.one:
        return reply(one(this.folders, a));
      case FOLDER_SQL.workbook: {
        const id = Math.max(0, ...this.folders.map((f) => f.id)) + 1;
        this.folder(id, b as number | null, c as string);
        return change(this.folders, id, { name: a as string, workbook_tabs: [] });
      }
      case FOLDER_SQL.reorder:
        return change(this.folders, a, { workbook_tabs: b as number[] });
      case FOLDER_SQL.insert:
        return reply([{ id: ID, name: a, parent_id: b, owner_sub: c, created_at: 't1', updated_at: 't2' }]);
      case FOLDER_SQL.update:
        return change(this.folders, a, {
          ...(b === null ? {} : { name: b as string }),
          ...(c ? { parent_id: d as number | null } : {}),
        });
      case REPORT_SQL.usage:
        return reply(
          this.dashboards
            .filter((d) => d.published_version !== 0)
            .map((d) => ({
              ...d,
              ids: [...new Set(this.tiles.filter((t) => t.dashboard_id === d.id).map((t) => t.report_id))],
            })),
        );
      case REPORT_SQL.list:
        return reply(this.reports);
      case REPORT_SQL.one:
      case REPORT_SQL.lock:
      case DASHBOARD_SQL.report:
        return reply(one(this.reports, a));
      case REPORT_SQL.insert:
        return reply([{ id: ID, name: a, folder_id: null, owner_sub: values[5], query_kind: d, query: c }]);
      case REPORT_SQL.update: {
        const placed = values[6] ? { folder_id: values[7] as number | null } : {};
        const fields = { name: b as string, query: d, query_kind: values[4] as 'json' | 'sql' };
        return change(this.reports, a, { ...fields, ...placed });
      }
      case REPORT_SQL.place:
        return change(this.reports, a, { folder_id: b as number | null });
      case LINK_SQL.one:
        return reply(this.dashboards.filter((d) => String(d.id) === a));
      case LINK_SQL.set:
        return reply([{ slug: b }]);
      case ALERT_SQL.check:
        return reply([
          {
            measure: 'made.up',
            rule: { kind: 'level', is: 'above', line: 0 },
            generation: 0,
            earlier: [],
            check_state: null,
            basis: null,
          },
        ]);
      case ALERT_SQL.save:
        return reply([{ id: ID }]);
      case ALERT_SQL.insert:
      case ALERT_SQL.delete:
        return reply([{ id: ID, measure: 'made.up', rule: { kind: 'unusual' } }]);
      case PRESET_SQL.count:
        return reply([{ count: 0 }]);
      case ALERT_SQL.watched:
        return reply([]);
      case PRESET_SQL.list:
      case PRESET_SQL.one:
      case PRESET_SQL.insert:
      case PRESET_SQL.update:
      case PRESET_SQL.delete:
        return reply([{ id: ID, name: 'filter', view: '', shared: false, owner_sub: 'made-up-sub-explorer' }]);
      case DASHBOARD_SQL.list:
        return reply(
          this.dashboards.map((x) => ({
            ...x,
            item_count: this.tiles.filter((t) => t.dashboard_id === x.id).length,
          })),
        );
      case DASHBOARD_SQL.one:
      case DASHBOARD_SQL.lock:
        return reply(one(this.dashboards, a));
      case DASHBOARD_SQL.items:
        return reply(
          this.tiles
            .filter((t) => t.dashboard_id === a)
            .map(({ id, position, width, report_id }) => ({
              id,
              position,
              width,
              report: one(this.reports, report_id)[0],
            })),
        );
      case DASHBOARD_SQL.insert:
        return reply([{ id: ID, name: a, folder_id: null, owner_sub: c }]);
      case DASHBOARD_SQL.update:
        return change(this.dashboards, a, {
          name: b as string,
          ...(values[4] ? { folder_id: values[5] as number | null } : {}),
        });
      case DASHBOARD_SQL.place:
        return change(this.dashboards, a, { folder_id: b as number | null });
      case DASHBOARD_SQL.addItem:
        return reply([{ id: ID, dashboard_id: a, report_id: b, position: 0, width: c }]);
      case DASHBOARD_SQL.updateItem:
        return change(
          this.tiles.filter((t) => t.dashboard_id === a),
          b,
          { width: c as number },
        );
      case DASHBOARD_SQL.removeItem:
        return reply(this.tiles.filter((t) => t.dashboard_id === a && t.id === b).map((t) => ({ id: t.id })));
      case REPORT_SQL.deleteItems:
      case DASHBOARD_SQL.deleteItems:
        return reply([], 2);
      case FOLDER_SQL.delete:
      case REPORT_SQL.delete:
      case DASHBOARD_SQL.delete:
      case DASHBOARD_SQL.touch:
      case DASHBOARD_SQL.position:
      case AUDIT_SQL.insert:
        return reply([], 1);
      default:
        return undefined;
    }
  };
}
