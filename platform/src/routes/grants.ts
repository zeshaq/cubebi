// Read the sharing settings or change one principal. The content check precedes any people lookup.
// PUT takes the same locks as a move, so another grant or move cannot invalidate the check.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, principalFits, PRINCIPAL_TYPES } from '../audit.js';
import {
  changeGrant,
  contentRoute,
  dashboardObject,
  decide,
  folderObject,
  loadContent,
  orderedGrants,
  principalKey,
  principalOf,
  reportObject,
  type ContentIdentity,
  type ContentKind,
  type ContentObject,
  type ContentState,
  type DashboardRow,
  type FolderPlaceRow,
  type Level,
  type PrincipalKey,
} from '../contentAccess.js';
import { inSnapshot, inTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { shareNotice } from '../notices.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { grantLevel, onlyKeys, parseDbId, type Body } from '../validate.js';
import { isViewAsName } from '../viewAs.js';
import { DASHBOARD_SQL } from './dashboards.js';
import { FOLDER_SQL } from './folders.js';
import { PEOPLE_SQL, type Person } from './people.js';
import { REPORT_SQL } from './reports.js';

export const GRANT_SQL = {
  folder: 'SELECT * FROM folders WHERE id = $1',
  reports: `SELECT DISTINCT r.id, r.folder_id, r.owner_sub FROM dashboard_items i JOIN reports r ON r.id=i.report_id
    WHERE i.dashboard_id=$1 ORDER BY r.id`,
};

async function target(db: pg.PoolClient, kind: ContentKind, id: number, write: boolean) {
  if (write) await db.query(FOLDER_SQL.lock);
  if (kind === 'folder') {
    const row = (await db.query<FolderPlaceRow>(write ? FOLDER_SQL.one : GRANT_SQL.folder, [id])).rows[0];
    return row && folderObject(row);
  }
  const sql = kind === 'dashboard' ? DASHBOARD_SQL : REPORT_SQL;
  const row = (await db.query<DashboardRow>(write ? sql.lock : sql.one, [id])).rows[0];
  return row && (kind === 'dashboard' ? dashboardObject(row) : reportObject(row));
}

function grantFields(body: Body) {
  onlyKeys(body, ['principal_type', 'principal', 'level', 'narrow']);
  const type = PRINCIPAL_TYPES.find((t) => t === body.principal_type);
  const { principal, narrow = false } = body;
  if (!type || !principalFits(type, principal) || (typeof principal === 'string' && /\p{Cs}/u.test(principal)))
    throw new HttpError(400, 'Invalid grant principal');
  if (typeof narrow !== 'boolean') throw new HttpError(400, 'narrow must be a boolean');
  return {
    key: principalKey(type, typeof principal === 'string' ? principal : ''),
    level: grantLevel(body.level),
    narrow,
  };
}

// Check a principal with everyone, without guessing a person's groups or role. Duplicate tiles count once.
function missingReports(state: ContentState, who: ContentIdentity, key: PrincipalKey, reports: ContentObject[]) {
  const { principal_type, principal } = principalOf(key);
  const subject: ContentIdentity = {
    role: 'viewer',
    sub: principal_type === 'user' ? principal : null,
    groups: principal_type === 'group' && principal !== null ? [principal] : [],
  };
  const ids: number[] = [];
  let hidden = 0;
  for (const report of reports) {
    if (state.mayView(subject, report)) continue;
    if (state.mayView(who, report)) ids.push(report.id);
    else hidden++;
  }
  return { ids, hidden };
}

type Source = { folder_id: number | null; folder_name: string | null };

function settings(
  state: ContentState,
  who: ContentIdentity,
  object: ContentObject,
  reports: ContentObject[],
  names: Map<string, string>,
) {
  const above = state.above(object.folderId);
  const owners: Array<Source & { sub: string; username: string | null }> = [];
  const inherited = new Map<PrincipalKey, Source & { level: Level }>();
  const owner = (sub: string | null, source: Source) => {
    if (sub !== null) owners.push({ sub, username: names.get(sub) ?? null, ...source });
  };
  owner(object.owner, { folder_id: null, folder_name: null });
  above.forEach((folder, i) => {
    const source = { folder_id: folder.id, folder_name: decide(who, above.slice(i)) === null ? null : folder.name };
    owner(folder.owner, source);
    for (const [key, level] of folder.grants) if (!inherited.has(key)) inherited.set(key, { ...source, level });
  });
  const grant = (key: PrincipalKey, level: Level) => {
    const principal = principalOf(key);
    const username =
      principal.principal_type === 'user' && principal.principal !== null
        ? (names.get(principal.principal) ?? null)
        : null;
    return {
      ...principal,
      username,
      level,
      ...(object.kind === 'dashboard' ? { reports_not_shared: missingReports(state, who, key, reports) } : {}),
    };
  };
  return {
    owners,
    admins_have_access: true,
    grants: orderedGrants(state.place(object).grants).map(([key, level]) => grant(key, level)),
    inherited: orderedGrants(inherited).map(([key, source]) => ({ ...grant(key, source.level), ...source })),
    groups: who.groups.filter(isViewAsName),
  };
}

export function registerGrants(app: Express, pool: pg.Pool, onRefused: RefusalHook): void {
  for (const [kind, path] of [
    ['report', PATHS.reportGrants],
    ['dashboard', PATHS.dashboardGrants],
    ['folder', PATHS.folderGrants],
  ] as const) {
    for (const method of ['GET', 'PUT'] as const) {
      const write = method === 'PUT';
      const handler = contentRoute(method, path, onRefused, async (req, res, who, needs) => {
        const id = parseDbId(req.params.id);
        const change = write ? grantFields(req.body as Body) : null;
        const run = write ? inTransaction : inSnapshot;
        const result = await run(pool, async (db) => {
          const object = await target(db, kind, id, write);
          if (!object) throw new HttpError(404, 'Not found');
          const reports =
            kind === 'dashboard' ? (await db.query<DashboardRow>(GRANT_SQL.reports, [id])).rows.map(reportObject) : [];
          const state = await loadContent(db, [object, ...reports]);
          state.require(who, object, needs);
          const own = state.place(object);
          const subjects = new Set<string>();
          for (const place of [own, ...state.above(object.folderId)]) {
            if (place.owner !== null) subjects.add(place.owner);
            for (const key of place.grants.keys()) if (key.startsWith('user:')) subjects.add(key.slice(5));
          }
          const user = change?.key.startsWith('user:') ? change.key.slice(5) : null;
          if (user !== null) subjects.add(user);
          const people = subjects.size ? (await db.query<Person>(PEOPLE_SQL.names, [[...subjects]])).rows : [];
          const names = new Map(people.map((p) => [p.sub, p.username]));
          if (change) {
            if (user !== null && change.level !== null && !own.grants.has(change.key) && !names.has(user))
              throw new HttpError(400, 'This person has not signed in');
            const actor = actorOf(res);
            // Only a new direct grant to somebody else. A level change, move or inherited grant
            // must not create another notice. Capture the old grant before changeGrant mutates it.
            const notify = user !== null && actor.sub !== user && change.level !== null && !own.grants.has(change.key);
            await changeGrant(db, actor, state, object, who, change);
            if (notify) await shareNotice(db, user, kind, id);
          }
          return settings(state, who, object, reports, names);
        });
        res.json(result);
      });
      if (write) app.put(path, handler);
      else app.get(path, handler);
    }
  }
}
