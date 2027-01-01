// /api/dashboards/:id/presets: named views of a dashboard, private or shared (plan 2.3 package 8, task 2.3.6).
// Reading needs view on the dashboard; writing a private preset needs view and being the owner, writing a shared
// one also needs edit. Another person's private preset answers as a missing one, for an Admin too. Only shared
// presets are audited (dashboard.preset.save / dashboard.preset.delete, with the preset's id and the dashboard's).
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import {
  contentRoute,
  visibleDashboard,
  dashboardObject,
  loadContent,
  type ContentIdentity,
  type DashboardRow,
} from '../contentAccess.js';
import { inSnapshot, inTransaction } from '../db.js';
import { ContentRefused, HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { onlyKeys, parseDbId, requireLabel, type Body } from '../validate.js';
import { DASHBOARD_SQL } from './dashboards.js';

/** At most this many private presets per person and dashboard, and shared ones per dashboard. */
export const MAX_PRESETS = 50;

const VIEW_PATTERN = /^[A-Za-z0-9._~!*'()%=&-]*$/;

interface PresetRow {
  id: number;
  dashboard_id: number;
  owner_sub: string;
  shared: boolean;
  name: string;
  view: string;
}

/** The statements (the unit tests answer them in a stand-in client). */
export const PRESET_SQL = {
  list: 'SELECT id, name, shared, view FROM dashboard_presets WHERE dashboard_id = $1 AND (shared OR owner_sub = $2) ORDER BY id',
  one: 'SELECT shared, owner_sub FROM dashboard_presets WHERE dashboard_id = $1 AND id = $2',
  insert:
    'INSERT INTO dashboard_presets (dashboard_id, owner_sub, shared, name, view) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, shared, view',
  update:
    'UPDATE dashboard_presets SET name=$3, view=$4, updated_at=now() WHERE dashboard_id=$1 AND id=$2 RETURNING id, name, shared, view',
  delete: 'DELETE FROM dashboard_presets WHERE dashboard_id=$1 AND id=$2 RETURNING id',
  count:
    'SELECT count(*)::int AS count FROM dashboard_presets WHERE dashboard_id=$1 AND shared=$2 AND ($2 OR owner_sub=$3)',
} as const;

const shownPreset = (row: Pick<PresetRow, 'id' | 'name' | 'shared' | 'view'>) => ({
  id: row.id,
  name: row.name,
  shared: row.shared,
  view: row.view,
});

export function presetView(body: Body): string {
  const view = body.view;
  if (typeof view !== 'string' || view.length > 8000 || !VIEW_PATTERN.test(view))
    throw new HttpError(400, 'view must contain at most 8000 valid URL query characters');
  return view;
}

function presetShared(body: Body): boolean {
  if (typeof body.shared !== 'boolean') throw new HttpError(400, 'shared must be a boolean');
  return body.shared;
}

/** Serialize all writers on the dashboard, including the count before an insert. */
async function heldDashboard(db: pg.PoolClient, id: number, who: ContentIdentity) {
  const row = (await db.query<DashboardRow>(DASHBOARD_SQL.lock, [id])).rows[0];
  if (!row) throw new HttpError(404, 'Not found');
  const dashboard = dashboardObject(row);
  const state = await loadContent(db, [dashboard]);
  if (!visibleDashboard(state, who, row)) throw new ContentRefused();
  return { requireEdit: () => state.require(who, dashboard, 'edit') };
}

async function writablePreset(db: pg.PoolClient, did: number, pid: number, who: ContentIdentity) {
  const dashboard = await heldDashboard(db, did, who);
  const row = (await db.query<PresetRow>(PRESET_SQL.one, [did, pid])).rows[0];
  if (!row || (!row.shared && (who.sub === null || row.owner_sub !== who.sub))) throw new HttpError(404, 'Not found');
  if (row.shared) dashboard.requireEdit();
  return row;
}

function isDuplicate(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { code?: unknown }).code === '23505';
}

export function registerPresets(app: Express, pool: pg.Pool, onRefused: RefusalHook): void {
  app.get(
    PATHS.dashboardPresets,
    contentRoute('GET', PATHS.dashboardPresets, onRefused, async (req, res, who) => {
      const did = parseDbId(req.params.id);
      const presets = await inSnapshot(pool, async (db) => {
        const row = (await db.query<DashboardRow>(DASHBOARD_SQL.one, [did])).rows[0];
        if (!row) return undefined;
        if (!visibleDashboard(await loadContent(db, [dashboardObject(row)]), who, row)) throw new ContentRefused();
        const { rows } = await db.query<PresetRow>(PRESET_SQL.list, [did, who.sub]);
        return rows.map(shownPreset);
      });
      if (presets) res.json(presets);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.post(
    PATHS.dashboardPresets,
    contentRoute('POST', PATHS.dashboardPresets, onRefused, async (req, res, who) => {
      const body = req.body as Body;
      onlyKeys(body, ['name', 'view', 'shared']);
      const name = requireLabel(body, 'name', 100);
      const view = presetView(body);
      const shared = presetShared(body);
      if (!shared && who.sub === null) throw new ContentRefused();
      const actor = actorOf(res);
      let preset: ReturnType<typeof shownPreset>;
      try {
        preset = await inTransaction(pool, async (db) => {
          const did = parseDbId(req.params.id);
          const dashboard = await heldDashboard(db, did, who);
          if (shared) dashboard.requireEdit();
          if (
            (await db.query<{ count: number }>(PRESET_SQL.count, [did, shared, who.sub])).rows[0]!.count >= MAX_PRESETS
          )
            throw new HttpError(409, 'Too many presets');
          const row = (await db.query<PresetRow>(PRESET_SQL.insert, [did, actor.sub, shared, name, view])).rows[0];
          if (!row) throw new Error('presets: the insert answered no row');
          if (shared)
            await writeRecord(db, {
              actor,
              action: 'dashboard.preset.save',
              objectId: row.id,
              detail: { dashboard_id: did },
            });
          return shownPreset(row);
        });
      } catch (e) {
        if (isDuplicate(e)) throw new HttpError(409, 'A preset with this name already exists');
        throw e;
      }
      res.status(201).json(preset);
    }),
  );

  app.put(
    PATHS.dashboardPreset,
    contentRoute('PUT', PATHS.dashboardPreset, onRefused, async (req, res, who) => {
      const body = req.body as Body;
      onlyKeys(body, ['name', 'view']);
      const name = requireLabel(body, 'name', 100);
      const view = presetView(body);
      const actor = actorOf(res);
      let preset: ReturnType<typeof shownPreset>;
      try {
        preset = await inTransaction(pool, async (db) => {
          const did = parseDbId(req.params.id);
          const pid = parseDbId(req.params.presetId);
          const stored = await writablePreset(db, did, pid, who);
          const row = (await db.query<PresetRow>(PRESET_SQL.update, [did, pid, name, view])).rows[0];
          if (!row) throw new HttpError(404, 'Not found');
          if (stored.shared)
            await writeRecord(db, {
              actor,
              action: 'dashboard.preset.save',
              objectId: row.id,
              detail: { dashboard_id: did },
            });
          return shownPreset(row);
        });
      } catch (e) {
        if (isDuplicate(e)) throw new HttpError(409, 'A preset with this name already exists');
        throw e;
      }
      res.json(preset);
    }),
  );

  app.delete(
    PATHS.dashboardPreset,
    contentRoute('DELETE', PATHS.dashboardPreset, onRefused, async (req, res, who) => {
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const did = parseDbId(req.params.id);
        const pid = parseDbId(req.params.presetId);
        const stored = await writablePreset(db, did, pid, who);
        const { rows } = await db.query(PRESET_SQL.delete, [did, pid]);
        if (!rows[0]) throw new HttpError(404, 'Not found');
        if (stored.shared)
          await writeRecord(db, {
            actor,
            action: 'dashboard.preset.delete',
            objectId: pid,
            detail: { dashboard_id: did },
          });
      });
      res.status(204).end();
    }),
  );
}
