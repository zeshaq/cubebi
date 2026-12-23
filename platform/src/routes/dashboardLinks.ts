// /api/dashboard-links/:slug and /api/dashboards/:id/slug: a dashboard's link name (task 2.5.2).
// The look-up answers only the id and name of a dashboard the person may view, from one snapshot; a missing slug and
// one the person may not view answer the same 404, so the answer says nothing about dashboards they cannot see. Setting
// a slug takes edit on the dashboard, checked after its row is locked, and is audited as dashboard.update with no slug
// in the record. A slug already held by another dashboard is 409, naming only that it is taken.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import { contentRoute, dashboardObject, loadContent, type DashboardRow } from '../contentAccess.js';
import { inSnapshot, inTransaction } from '../db.js';
import { ContentRefused, HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { parseDbId, type Body } from '../validate.js';
import { DASHBOARD_SQL } from './dashboards.js';

/** The longest slug, in characters. */
export const MAX_SLUG_LENGTH = 64;
/** Small letters and digits in groups joined by single hyphens. */
export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

interface DashboardLinkRow extends DashboardRow {
  name: string;
}

/** The statements (the unit tests answer them in a stand-in client). */
export const LINK_SQL = {
  one: 'SELECT id, name, folder_id, owner_sub FROM dashboards WHERE slug = $1 AND published_version>0',
  set: 'UPDATE dashboards SET slug=$2, updated_at=now() WHERE id=$1 RETURNING slug',
} as const;

function slugOf(body: Body): string | null {
  if (!body || Object.keys(body).length !== 1) throw new HttpError(400, 'Only slug can be given');
  const slug = body.slug;
  if (slug === undefined) throw new HttpError(400, 'slug is required');
  if (slug === null) return null;
  if (typeof slug !== 'string' || slug.length > MAX_SLUG_LENGTH || !SLUG_PATTERN.test(slug))
    throw new HttpError(400, 'slug must be at most 64 lower-case letters, digits and single hyphens');
  return slug;
}

function isDuplicate(e: unknown): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    'code' in e &&
    e.code === '23505' &&
    'constraint' in e &&
    e.constraint === 'dashboards_slug_key'
  );
}

export function registerDashboardLinks(app: Express, pool: pg.Pool, onRefused: RefusalHook): void {
  app.get(
    PATHS.dashboardLink,
    contentRoute('GET', PATHS.dashboardLink, onRefused, async (req, res, who) => {
      res.set('Cache-Control', 'no-store');
      const slug = req.params.slug;
      if (typeof slug !== 'string' || slug.length > MAX_SLUG_LENGTH || !SLUG_PATTERN.test(slug))
        throw new ContentRefused();
      const found = await inSnapshot(pool, async (db) => {
        const row = (await db.query<DashboardLinkRow>(LINK_SQL.one, [slug])).rows[0];
        if (!row) throw new ContentRefused();
        const object = dashboardObject(row);
        (await loadContent(db, [object])).require(who, object, 'view');
        return { id: row.id, name: row.name };
      });
      res.json(found);
    }),
  );

  app.put(
    PATHS.dashboardSlug,
    contentRoute('PUT', PATHS.dashboardSlug, onRefused, async (req, res, who) => {
      const slug = slugOf(req.body as Body);
      const actor = actorOf(res);
      let updated: { slug: string | null };
      try {
        updated = await inTransaction(pool, async (db) => {
          const did = parseDbId(req.params.id);
          const row = (await db.query<DashboardRow>(DASHBOARD_SQL.lock, [did])).rows[0];
          if (!row) throw new HttpError(404, 'Not found');
          const object = dashboardObject(row);
          (await loadContent(db, [object])).require(who, object, 'edit');
          const { rows } = await db.query<{ slug: string | null }>(LINK_SQL.set, [did, slug]);
          if (!rows[0]) throw new HttpError(404, 'Not found');
          await writeRecord(db, { actor, action: 'dashboard.update', objectId: did });
          return { slug: rows[0].slug };
        });
      } catch (e) {
        if (isDuplicate(e)) throw new HttpError(409, 'This slug is already in use');
        throw e;
      }
      res.json(updated);
    }),
  );
}
