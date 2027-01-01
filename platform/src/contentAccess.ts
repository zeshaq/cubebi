// Content permissions (plan 1.6 packages 3 and 4, task 1.6.3; ADR 0041): who may view, edit or fully manage a report, a dashboard or
// a folder. This module holds the whole rule; the content routes (src/routes/reports.ts, dashboards.ts, folders.ts) ask it and hold
// none of their own.
//
// - The rule (decide): for each principal that matches the person (themselves, each of their groups, everyone) the first place
//   that holds a grant for it decides, looking at the object, then its folder, then each folder above. The person gets the
//   highest of these levels. The owner of the object or of a folder above it has full. An admin has full on everything,
//   a viewer at most view. No match is no access.
// - Whose access (contentIdentity): the role and groups the request is decided with, and the subject, which is null under
//   a view-as context: a context describes a kind of person, so the admin's ownership and personal grants do not count.
//   No owner is nobody: a missing subject never equals a missing owner.
// - What a request needs (CONTENT_CLASSES): one class per entry of the permission table, by its name. contentRoute() reads
//   it, so a content route cannot be registered without one, and a unit test walks the whole table.
// - The check comes after the role gate (src/permissions.ts). A refusal is 403 with CONTENT_REFUSAL, never cached, and
//   calls the same refusal hook, so its record cannot be told from a refusal by role.
// - Locks: folders (FOLDER_SQL.lock) when the body names a place, then the object's row, then the grants are read, in
//   the change's own transaction. A read loads everything from one snapshot (src/db.ts, inSnapshot).
// - A move (recordMove) writes the grants that keep everybody's access to the moved object (grantsForMove).
import type { Request, RequestHandler, Response } from 'express';
import {
  GRANT_LEVELS,
  PRINCIPAL_TYPES,
  writeRecord,
  type AuditInput,
  type AuditQueryable,
  type GrantLevel,
  type PrincipalType,
} from './audit.js';
import { CONTENT_REFUSAL, ContentRefused, HttpError, wrap } from './errors.js';
import {
  PATHS,
  refuseByRole,
  ROLE_REFUSAL,
  roleHolds,
  tableEntryName,
  type RefusalHook,
  type RouteEntry,
  type TableMethod,
} from './permissions.js';
import type { Role } from './roles.js';
import { sessionOf } from './session.js';
import type { SessionRow } from './sessionStore.js';
import { identityFor } from './viewAs.js';

export type Level = GrantLevel;
export type ContentKind = 'report' | 'dashboard' | 'folder';

const rank = (level: Level | null): number => (level === null ? -1 : GRANT_LEVELS.indexOf(level));
const higher = (a: Level | null, b: Level | null): Level | null => (rank(b) > rank(a) ? b : a);

// ---- Whose access -------------------------------------------------------------------------------------------------

/** What a content decision is made with. */
export interface ContentIdentity {
  governed?: boolean;
  role: Role;
  groups: readonly string[];
  /** The person's subject; null while a view-as context is applied. */
  sub: string | null;
}

/** The only source of a ContentIdentity: what identityFor (src/viewAs.ts) decides the request with. */
export function contentIdentity(
  session: Pick<SessionRow, 'claims' | 'viewAs' | 'userSub' | 'governed'>,
): ContentIdentity {
  const { role, groups, viewAs } = identityFor(session);
  return {
    ...(session.governed ? { governed: true } : {}),
    role,
    groups,
    sub: viewAs === null ? session.userSub : null,
  };
}

// ---- The rule ----------------------------------------------------------------------------------------------------

/** A principal as one key: "everyone", "group:<name>" or "user:<subject>". */
export type PrincipalKey = 'everyone' | `group:${string}` | `user:${string}`;
export const EVERYONE: PrincipalKey = 'everyone';
export function principalKey(type: PrincipalType, principal: string): PrincipalKey {
  return type === 'everyone' ? EVERYONE : `${type}:${principal}`;
}

/** The object or a folder above it: its owner, and the grants it holds itself. */
export interface Place {
  owner: string | null;
  grants: ReadonlyMap<PrincipalKey, Level>;
}

/** The level the first place that holds a grant for this principal gives it. */
export function levelOf(places: readonly Place[], key: PrincipalKey): Level | null {
  for (const place of places) {
    const level = place.grants.get(key);
    if (level !== undefined) return level;
  }
  return null;
}

const owns = (sub: string | null, place: Place): boolean => sub !== null && place.owner !== null && place.owner === sub;

/** The level a person has on an object; places are the object, its folder, and each folder above, in that order. */
export function decide(who: ContentIdentity, places: readonly Place[]): Level | null {
  if (who.role === 'admin') return 'full';
  let level: Level | null = places.some((place) => owns(who.sub, place)) ? 'full' : levelOf(places, EVERYONE);
  for (const group of who.groups) level = higher(level, levelOf(places, principalKey('group', group)));
  if (who.sub !== null) level = higher(level, levelOf(places, principalKey('user', who.sub)));
  return level !== null && who.role === 'viewer' ? 'view' : level;
}

/** One grant to write on an object: the new level, and the one the object itself held before. */
export interface GrantChange {
  key: PrincipalKey;
  level: Level;
  previous: Level | null;
}

/**
 * The grants a moved object gets so that nobody's access to it drops (ADR 0041): for each principal that inherited a level
 * above the old place, has no grant on the object, and would inherit less above the new one, the old level; and for each
 * owner of a folder above the old place who would lose full, full, in place of a lower grant the object holds for them.
 * oldAbove and newAbove are the folders above, closest first. In a fixed order: everyone, groups, people.
 */
export function grantsForMove(object: Place, oldAbove: readonly Place[], newAbove: readonly Place[]): GrantChange[] {
  const after = new Map(object.grants);
  for (const key of oldAbove.flatMap((place) => [...place.grants.keys()])) {
    if (after.has(key)) continue;
    const old = levelOf(oldAbove, key);
    if (old !== null && rank(levelOf(newAbove, key)) < rank(old)) after.set(key, old);
  }
  const afterMove = (key: PrincipalKey): Level | null => after.get(key) ?? levelOf(newAbove, key);
  for (const { owner } of oldAbove) {
    if (owner === null || afterMove(EVERYONE) === 'full') continue;
    if ([object, ...newAbove].some((place) => owns(owner, place))) continue;
    const key = principalKey('user', owner);
    if (afterMove(key) !== 'full') after.set(key, 'full');
  }
  return [...after]
    .map(([key, level]) => ({ key, level, previous: object.grants.get(key) ?? null }))
    .filter((change) => change.level !== change.previous)
    .sort((a, b) => (a.key < b.key ? -1 : 1));
}

// ---- What is stored ----------------------------------------------------------------------------------------------

/** An object with the folder it is in (a folder's parent), null at Home. */
export interface ContentObject {
  kind: ContentKind;
  id: number;
  folderId: number | null;
  owner: string | null;
}

export interface FolderPlaceRow {
  workbook?: boolean;
  name: string;
  id: number;
  parent_id: number | null;
  owner_sub: string | null;
}
export interface FolderPlace extends Place {
  id: number;
  name: string;
}
export interface GrantRow {
  folder_id: number | null;
  report_id: number | null;
  dashboard_id: number | null;
  principal_type: PrincipalType;
  principal: string;
  level: Level;
}

/** A row of reports, dashboards or folders as an object of this module. */
export function reportObject(row: Omit<ReportRow, 'query_kind' | 'query'>): ContentObject {
  return { kind: 'report', id: row.id, folderId: row.folder_id, owner: row.owner_sub };
}
export function dashboardObject(row: DashboardRow): ContentObject {
  return { kind: 'dashboard', id: row.id, folderId: row.folder_id, owner: row.owner_sub };
}
export function folderObject(row: FolderPlaceRow): ContentObject {
  return { kind: 'folder', id: row.id, folderId: row.parent_id, owner: row.owner_sub };
}

/** The statements (the unit tests answer them in a stand-in client; scripts/test-migrations.sh runs a move's on Postgres). */
export const ACCESS_SQL = {
  folders: 'SELECT id, name, parent_id, owner_sub, workbook_tabs IS NOT NULL AS workbook FROM folders',
  /** Every folder's grants, and those of the reports $1 and the dashboards $2: one statement for a list of any length. */
  grants:
    'SELECT folder_id, report_id, dashboard_id, principal_type, principal, level FROM content_grants ' +
    'WHERE folder_id IS NOT NULL OR report_id = ANY($1::int[]) OR dashboard_id = ANY($2::int[])',
  removeGrant:
    'DELETE FROM content_grants WHERE folder_id IS NOT DISTINCT FROM $1 AND report_id IS NOT DISTINCT FROM $2 ' +
    'AND dashboard_id IS NOT DISTINCT FROM $3 AND principal_type = $4 AND principal = $5',
  /** Sets one grant of one object. Who set it first stays. */
  setGrant:
    'INSERT INTO content_grants (folder_id, report_id, dashboard_id, principal_type, principal, level, created_by) ' +
    'VALUES ($1, $2, $3, $4, $5, $6, $7) ' +
    'ON CONFLICT ON CONSTRAINT content_grants_object_principal_key DO UPDATE SET level = EXCLUDED.level, updated_at = now()',
} as const;

const objectKey = (kind: ContentKind, id: number): string => `${kind} ${id}`;

/** The folders and grants a request is decided with. */
export class ContentState {
  readonly #folders = new Map<number, FolderPlaceRow>();
  readonly #grants = new Map<string, Map<PrincipalKey, Level>>();

  constructor(folders: readonly FolderPlaceRow[], grants: readonly GrantRow[]) {
    for (const f of folders) this.#folders.set(f.id, f);
    for (const g of grants) {
      const [kind, id] =
        g.folder_id !== null
          ? (['folder', g.folder_id] as const)
          : g.report_id !== null
            ? (['report', g.report_id] as const)
            : (['dashboard', g.dashboard_id ?? 0] as const);
      this.setGrant({ kind, id }, principalKey(g.principal_type, g.principal), g.level);
    }
  }

  setGrant(object: Pick<ContentObject, 'kind' | 'id'>, key: PrincipalKey, level: Level | null): void {
    const name = objectKey(object.kind, object.id);
    const held = this.#grants.get(name) ?? new Map<PrincipalKey, Level>();
    if (level === null) held.delete(key);
    else held.set(key, level);
    this.#grants.set(name, held);
  }

  hasFolder(id: number): boolean {
    return this.#folders.has(id);
  }

  /** A folder and each one above it, closest first; none for Home. Throws when the folders are not one whole tree. */
  above(folderId: number | null): FolderPlace[] {
    const places: FolderPlace[] = [];
    for (let id = folderId; id !== null;) {
      const folder = this.#folders.get(id);
      if (!folder || places.length > this.#folders.size)
        throw new Error('content access: the folders are not one tree');
      places.push({ id, name: folder.name, owner: folder.owner_sub, grants: this.#held('folder', id) });
      id = folder.parent_id;
    }
    return places;
  }

  #held(kind: ContentKind, id: number): ReadonlyMap<PrincipalKey, Level> {
    return this.#grants.get(objectKey(kind, id)) ?? new Map<PrincipalKey, Level>();
  }

  /** The object alone, as the first of its places. */
  place(object: ContentObject): Place {
    return { owner: object.owner, grants: this.#held(object.kind, object.id) };
  }

  #places(object: ContentObject): Place[] {
    return [this.place(object), ...this.above(object.folderId)];
  }

  level(who: ContentIdentity, object: ContentObject): Level | null {
    return decide(who, this.#places(object));
  }

  mayView(who: ContentIdentity, object: ContentObject): boolean {
    return this.level(who, object) !== null;
  }

  isWorkbook(id: number | null): boolean {
    return id !== null && this.#folders.get(id)?.workbook === true;
  }

  /** Throws ContentRefused unless the person has at least this level on the object. */
  require(who: ContentIdentity, object: ContentObject, level: Level): void {
    if (rank(this.level(who, object)) < rank(level)) throw new ContentRefused();
  }

  /** Throws unless the person may put something into this folder: 404 when it does not exist. Home needs nothing. */
  requireDestination(who: ContentIdentity, folderId: number | null): void {
    if (folderId === null) return;
    if (!this.hasFolder(folderId)) throw new HttpError(404, 'Referenced item not found');
    if (rank(decide(who, this.above(folderId))) < rank('edit')) throw new ContentRefused();
  }

  /** Use after changes inside their transaction. The effective identity must still be able to manage the object. */
  requireRetainedFull(who: ContentIdentity, object: ContentObject): void {
    if (this.level(who, object) !== 'full') throw new HttpError(409, 'This would remove your own full access');
  }

  /** A direct grant to the caller or a group counts even when they also have wider access. */
  fields(who: ContentIdentity, object: ContentObject) {
    const places = this.#places(object);
    const own = this.place(object);
    const shared =
      !owns(who.sub, own) &&
      ((who.sub !== null && own.grants.has(principalKey('user', who.sub))) ||
        who.groups.some((group) => own.grants.has(principalKey('group', group))));
    return { access: decide(who, places), everyone_access: levelOf(places, EVERYONE), shared_with_me: shared };
  }
}

/**
 * The folders, their grants, and the grants of these reports and dashboards. In a change it is called after the locks; in a read,
 * inside inSnapshot. folders are the rows already read, if any.
 */
export async function loadContent(
  db: AuditQueryable,
  objects: readonly ContentObject[],
  folders?: readonly FolderPlaceRow[],
): Promise<ContentState> {
  const ids = (kind: ContentKind): number[] => objects.filter((o) => o.kind === kind).map((o) => o.id);
  const places = folders ?? (await db.query<FolderPlaceRow>(ACCESS_SQL.folders)).rows;
  const { rows } = await db.query<GrantRow>(ACCESS_SQL.grants, [ids('report'), ids('dashboard')]);
  return new ContentState(places, rows);
}

// ---- What an answer shows -------------------------------------------------------------------------------------------

/** The columns of a report's row this module reads; the row holds the others too. */
export interface ReportRow {
  id: number;
  folder_id: number | null;
  owner_sub: string | null;
  query_kind: string;
  query: unknown;
}
export interface DashboardRow {
  draft?: import('./dashboardFormat.js').DashboardDocument | null;
  published_version?: number;
  revision?: number;
  document?: import('./dashboardFormat.js').DashboardDocument;
  id: number;
  folder_id: number | null;
  owner_sub: string | null;
}

export function mayEditDashboard(state: ContentState, who: ContentIdentity, row: DashboardRow) {
  const level = state.level(who, dashboardObject(row));
  return roleHolds(who.role, 'content.write') && (level === 'edit' || level === 'full');
}

export function visibleDashboard(state: ContentState, who: ContentIdentity, row: DashboardRow) {
  return row.published_version === 0 ? mayEditDashboard(state, who, row) : state.mayView(who, dashboardObject(row));
}

/** Whether the person's role may read and save Semantic SQL. */
export const maySeeSql = (who: ContentIdentity): boolean => !who.governed && roleHolds(who.role, 'cube.semantic-sql');

/** A report as every answer carries it: with its access fields, and without the text of Semantic SQL for a lower role. */
export function shownReport<T extends ReportRow>(state: ContentState, who: ContentIdentity, row: T) {
  const query = row.query_kind === 'sql' && !maySeeSql(who) ? null : row.query;
  return { ...row, query, ...state.fields(who, reportObject(row)) };
}
export function shownDashboard<T extends DashboardRow>(state: ContentState, who: ContentIdentity, row: T) {
  const { document: _private, draft: _draft, published_version: _version, revision: _revision, ...fields } = row;
  return { ...fields, ...state.fields(who, dashboardObject(row)) };
}
export function shownFolder<T extends FolderPlaceRow>(state: ContentState, who: ContentIdentity, row: T) {
  return { ...row, ...state.fields(who, folderObject(row)) };
}

// ---- Changes of grants --------------------------------------------------------------------------------------------

// Stable across PUT and GET, even when a row moves in the database after an update.
export function orderedGrants<T>(grants: ReadonlyMap<PrincipalKey, T>) {
  return [...grants].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export function principalOf(key: PrincipalKey) {
  const type = PRINCIPAL_TYPES.find((t) => key === t || key.startsWith(`${t}:`)) as PrincipalType;
  return { principal_type: type, principal: type === 'everyone' ? null : key.slice(type.length + 1) };
}

/** Writes one grant and its *.grant record, in the caller's transaction, and keeps the state in step. */
async function writeGrant(
  db: AuditQueryable,
  actor: AuditInput['actor'],
  state: ContentState,
  object: Pick<ContentObject, 'kind' | 'id'>,
  change: Omit<GrantChange, 'level'> & { level: Level | null },
): Promise<void> {
  const { kind, id } = object;
  const principal = principalOf(change.key);
  const at = (k: ContentKind): number | null => (kind === k ? id : null);
  const reference = [at('folder'), at('report'), at('dashboard'), principal.principal_type, principal.principal ?? ''];
  const result =
    change.level === null
      ? await db.query(ACCESS_SQL.removeGrant, reference)
      : await db.query(ACCESS_SQL.setGrant, [...reference, change.level, actor.sub]);
  if (result.rowCount !== 1) throw new Error('content access: expected one changed grant');
  await writeRecord(db, {
    actor,
    action: `${kind}.grant`,
    objectId: id,
    detail: {
      ...principal,
      level: change.level,
      previous_level: change.previous,
    },
  });
  state.setGrant(object, change.key, change.level);
}

/** Set one direct grant. The route has locked the object and checked full access and the principal. */
export async function changeGrant(
  db: AuditQueryable,
  actor: AuditInput['actor'],
  state: ContentState,
  object: ContentObject,
  who: ContentIdentity,
  { key, level, narrow }: { key: PrincipalKey; level: Level | null; narrow: boolean },
): Promise<void> {
  const held = state.place(object).grants;
  const previous = held.get(key) ?? null;
  if (previous === level) return;
  if (previous === null && held.size >= 100) throw new HttpError(409, 'This item already has 100 or more grants');
  if (level !== null && !narrow && rank(level) < rank(levelOf(state.above(object.folderId), key)))
    throw new HttpError(409, 'This would lower existing access');
  await writeGrant(db, actor, state, object, { key, level, previous });
  state.requireRetainedFull(who, object);
}

/** A new object inherits only, unless explicitly opened at Home. */
export async function initialAccess(
  db: AuditQueryable,
  actor: AuditInput['actor'],
  state: ContentState,
  object: ContentObject,
  who: ContentIdentity,
  level: Level | null | undefined,
): Promise<void> {
  if (level) await writeGrant(db, actor, state, object, { key: EVERYONE, level, previous: null });
  state.requireRetainedFull(who, object);
}

/**
 * Refuses a move the person may not make: it needs full on the object and edit on the destination. Called after the locks, before
 * the row changes. The state still holds the object at its old place.
 */
export function requireMove(state: ContentState, who: ContentIdentity, object: ContentObject, to: number | null): void {
  state.require(who, object, 'full');
  state.requireDestination(who, to);
  if (object.kind !== 'report' && state.isWorkbook(to)) throw new HttpError(409, 'Workbooks hold reports only');
}

/** Record a move once and either adopt the destination's grants or preserve existing access. */
export async function recordMove(
  db: AuditQueryable,
  actor: AuditInput['actor'],
  state: ContentState,
  object: ContentObject,
  to: number | null,
  who: ContentIdentity,
  adopt: boolean,
): Promise<void> {
  const detail = { from_folder_id: object.folderId, to_folder_id: to };
  if (to !== object.folderId)
    await writeRecord(db, { actor, action: `${object.kind}.move`, objectId: object.id, detail });
  if (adopt) {
    for (const [key, previous] of orderedGrants(state.place(object).grants))
      await writeGrant(db, actor, state, object, { key, previous, level: null });
    state.requireRetainedFull(who, { ...object, folderId: to });
    return;
  }
  for (const change of grantsForMove(state.place(object), state.above(object.folderId), state.above(to)))
    await writeGrant(db, actor, state, object, change);
}

// ---- What each route entry needs ----------------------------------------------------------------------------------

/**
 * The class of an entry of the permission table: the level it needs on the object of its path; list, an answer that holds only what
 * the person may view; create, which the role alone allows at the top level and which needs edit on a parent folder; or exempt, with the
 * reason. What depends on the body is asked beside it: a move (requireMove), and view on the report of a new tile.
 */
export type ContentClass = { needs: Level; on: ContentKind } | 'list' | 'create' | { exempt: string };

const NO_CONTENT = { exempt: 'the session only, no content' };
const CUBE = { exempt: "data, decided by Cube's policies (ADR 0030), not by content permissions" };
const both = (path: string, c: ContentClass): Array<[string, ContentClass]> => [
  [`GET ${path}`, c],
  [`HEAD ${path}`, c],
];

/** One class per entry of ROUTE_TABLE, by the entry's name. */
export const CONTENT_CLASSES: ReadonlyMap<string, ContentClass> = new Map<string, ContentClass>([
  ...both(PATHS.me, NO_CONTENT),
  [`POST ${PATHS.logout}`, NO_CONTENT],
  [`POST ${PATHS.logoutEverywhere}`, NO_CONTENT],
  ...both(PATHS.reports, 'list'),
  ...both(PATHS.report, { needs: 'view', on: 'report' }),
  ...both(PATHS.delivery, { needs: 'view', on: 'report' }),
  [`PUT ${PATHS.delivery}`, { needs: 'view', on: 'report' }],
  [`DELETE ${PATHS.delivery}`, { needs: 'view', on: 'report' }],
  [`POST ${PATHS.deliveryNow}`, { needs: 'view', on: 'report' }],
  ...both(PATHS.dashboardDelivery, { needs: 'view', on: 'dashboard' }),
  [`PUT ${PATHS.dashboardDelivery}`, { needs: 'view', on: 'dashboard' }],
  [`DELETE ${PATHS.dashboardDelivery}`, { needs: 'view', on: 'dashboard' }],
  [`POST ${PATHS.dashboardDeliveryNow}`, { needs: 'view', on: 'dashboard' }],
  ...both(PATHS.modelDraft, { exempt: 'Admin-only model source' }),
  [`PUT ${PATHS.modelDraft}`, { exempt: 'Admin-only model draft' }],
  [`POST ${PATHS.modelDraft}`, { exempt: 'Admin-only model validation' }],
  ...both(PATHS.reportAlerts, { needs: 'view', on: 'report' }),
  [`POST ${PATHS.reportAlerts}`, { needs: 'view', on: 'report' }],
  [`PUT ${PATHS.reportAlert}`, { needs: 'view', on: 'report' }],
  [`DELETE ${PATHS.reportAlert}`, { needs: 'view', on: 'report' }],
  [`POST ${PATHS.reportAlertCheck}`, { needs: 'view', on: 'report' }],
  [`POST ${PATHS.reports}`, 'create'],
  [`PUT ${PATHS.report}`, { needs: 'edit', on: 'report' }],
  [`DELETE ${PATHS.report}`, { needs: 'full', on: 'report' }],
  ...both(PATHS.folders, 'list'),
  [`POST ${PATHS.duplicateWorkbook}`, { needs: 'view', on: 'folder' }],
  [`POST ${PATHS.folders}`, 'create'],
  [`PUT ${PATHS.folder}`, { needs: 'edit', on: 'folder' }],
  [`DELETE ${PATHS.folder}`, { needs: 'full', on: 'folder' }],
  ...both(PATHS.dashboards, 'list'),
  ...both(PATHS.dashboard, { needs: 'view', on: 'dashboard' }),
  [`POST ${PATHS.dashboards}`, 'create'],
  [`PUT ${PATHS.dashboard}`, { needs: 'edit', on: 'dashboard' }],
  [`DELETE ${PATHS.dashboard}`, { needs: 'full', on: 'dashboard' }],
  [`POST ${PATHS.dashboardItems}`, { needs: 'edit', on: 'dashboard' }],
  [`PUT ${PATHS.dashboardItem}`, { needs: 'edit', on: 'dashboard' }],
  [`DELETE ${PATHS.dashboardItem}`, { needs: 'edit', on: 'dashboard' }],
  [`PUT ${PATHS.dashboardOrder}`, { needs: 'edit', on: 'dashboard' }],
  ...both(PATHS.dashboardDraft, { needs: 'edit', on: 'dashboard' }),
  [`PUT ${PATHS.dashboardDraft}`, { needs: 'edit', on: 'dashboard' }],
  ...both(PATHS.dashboardVersions, { needs: 'edit', on: 'dashboard' }),
  [`POST ${PATHS.dashboardPublish}`, { needs: 'edit', on: 'dashboard' }],
  [`POST ${PATHS.reportDownload}`, { needs: 'view', on: 'report' }],
  [`POST ${PATHS.dashboardDownload}`, { needs: 'view', on: 'dashboard' }],
  [`POST ${PATHS.dashboardRestore}`, { needs: 'edit', on: 'dashboard' }],
  ...both(PATHS.dashboardExport, { needs: 'view', on: 'dashboard' }),
  [`POST ${PATHS.schedulePreview}`, { exempt: 'Calendar preview without stored content' }],
  [`POST ${PATHS.contentApprove}`, { exempt: 'Approve a private import without reading any content' }],
  [`POST ${PATHS.contentApply}`, 'create'],
  ...both(PATHS.dashboardLink, { needs: 'view', on: 'dashboard' }),
  [`PUT ${PATHS.dashboardSlug}`, { needs: 'edit', on: 'dashboard' }],
  // A personal preset needs only view on this dashboard. Shared writes also check edit in the handler.
  ...both(PATHS.dashboardPresets, { needs: 'view', on: 'dashboard' }),
  [`POST ${PATHS.dashboardPresets}`, { needs: 'view', on: 'dashboard' }],
  [`PUT ${PATHS.dashboardPreset}`, { needs: 'view', on: 'dashboard' }],
  [`DELETE ${PATHS.dashboardPreset}`, { needs: 'view', on: 'dashboard' }],
  ...both(PATHS.inbox, { exempt: 'own notices, object names checked when read' }),
  ...both(PATHS.inboxUnread, { exempt: 'own notice count' }),
  ...both(PATHS.inboxAnswer, { exempt: 'own answer, current access checked when read' }),
  [`POST ${PATHS.inboxLeave}`, { exempt: 'own Inbox subscription, checked against the originating notice' }],
  [`POST ${PATHS.inboxRead}`, { exempt: 'own read state' }],
  ...both(PATHS.people, { exempt: 'exact sign-in name lookup by role, no content' }),
  ...both(PATHS.reportGrants, { needs: 'full', on: 'report' }),
  [`PUT ${PATHS.reportGrants}`, { needs: 'full', on: 'report' }],
  ...both(PATHS.dashboardGrants, { needs: 'full', on: 'dashboard' }),
  [`PUT ${PATHS.dashboardGrants}`, { needs: 'full', on: 'dashboard' }],
  ...both(PATHS.folderGrants, { needs: 'full', on: 'folder' }),
  [`PUT ${PATHS.folderGrants}`, { needs: 'full', on: 'folder' }],
  ...both(PATHS.queryPerformance, { exempt: 'Timings and slow query IDs without content or identities' }),
  ...both(PATHS.queryLog, { exempt: 'queries that were run, by the role alone; it names no saved content (ADR 0041)' }),
  ...both(PATHS.auditLog, { exempt: 'admins only, who have full access; it names content by id' }),
  ...both(PATHS.adminJobs, { exempt: 'Operational metadata only, no object names or content' }),
  ...both(PATHS.chatStatus, { exempt: 'AI availability only' }),
  ...both(PATHS.chatSchedule, { exempt: 'own recurring question only' }),
  [`PUT ${PATHS.chatSchedule}`, { exempt: 'own recurring question only' }],
  [`DELETE ${PATHS.chatSchedule}`, { exempt: 'own recurring question only' }],
  [`POST ${PATHS.chatScheduleNow}`, { exempt: 'own recurring question only' }],
  ...both(PATHS.chatMenu, { exempt: 'Skills and questions for the current Cube identity' }),
  [`DELETE ${PATHS.threads}`, { exempt: 'Only the session owner can clear personal history' }],
  [`POST ${PATHS.threadRun}`, { exempt: 'Personal thread and current Cube credentials only' }],
  ...both(PATHS.adminUsage, { exempt: 'Operational metadata only, no object names or content' }),
  ...both(PATHS.adminAiUsage, { exempt: 'Operational metadata only, no object names or content' }),
  ...both(PATHS.threads, { exempt: 'Private chat history scoped to the session owner' }),
  ...both(PATHS.thread, { exempt: 'Private chat scoped to the session owner' }),
  [`POST ${PATHS.threads}`, { exempt: 'Private chat created for the session owner' }],
  [`PUT ${PATHS.thread}`, { exempt: 'Private chat renamed by the session owner' }],
  [`DELETE ${PATHS.thread}`, { exempt: 'Private chat deleted by the session owner' }],
  [`POST ${PATHS.threadMessages}`, { exempt: 'Private chat messages scoped to the session owner' }],
  [`PUT ${PATHS.chatFeedback}`, { exempt: 'Feedback on personal assistant messages only' }],
  ...both(PATHS.adminAi, { exempt: 'Service configuration only' }),
  [`POST ${PATHS.adminAiCheck}`, { exempt: 'Model catalogue as the signed-in admin, no saved content' }],
  ...both(PATHS.adminPeople, { exempt: 'Keycloak directory, no saved content' }),
  ...both(PATHS.adminPerson, { exempt: 'Keycloak directory, no saved content' }),
  ...both(PATHS.adminGroups, { exempt: 'Keycloak directory, no saved content' }),
  ...both(PATHS.adminGroup, { exempt: 'Keycloak directory, no saved content' }),
  [`POST ${PATHS.viewAs}`, { exempt: "the session's context, no content" }],
  [`DELETE ${PATHS.viewAs}`, { exempt: "the session's context, no content" }],
  [`DELETE ${PATHS.cubeCancel}`, CUBE],
  [`ALL ${PATHS.cubeOne}`, CUBE],
  [`ALL ${PATHS.cubeTwo}`, CUBE],
]);

/** What a table and the classes do not agree on: entries without a class, and classes without an entry. */
export function classProblems(
  table: readonly RouteEntry[],
  classes: ReadonlyMap<string, ContentClass> = CONTENT_CLASSES,
): string[] {
  const names = table.map(tableEntryName);
  return [
    ...names.filter((name) => !classes.has(name)).map((name) => `no class for ${name}`),
    ...[...classes.keys()].filter((name) => !names.includes(name)).map((name) => `no entry for ${name}`),
  ];
}

// ---- The routes' wrapper ------------------------------------------------------------------------------------------

/** Refused by the role inside a transaction, once the stored row was read. contentRoute answers it as the gate would. */
export class RoleRefused extends HttpError {
  constructor() {
    super(403, ROLE_REFUSAL.error);
    this.name = 'RoleRefused';
  }
}

/** A route handler: the person, and the level its entry needs on the object (view for a list or a create, which check their own). */
export type ContentHandler = (req: Request, res: Response, who: ContentIdentity, needs: Level) => Promise<unknown>;

/**
 * Wraps the handler of a content entry: gives it the person and the entry's level, and turns a refusal it throws (its
 * transaction is rolled back by then) into the 403 and the refusal record. Throws at registration for an entry without a
 * class, or an exempt one.
 */
export function contentRoute(
  method: TableMethod,
  path: string,
  onRefused: RefusalHook,
  handler: ContentHandler,
): RequestHandler {
  const name = tableEntryName({ method, path });
  const entry = CONTENT_CLASSES.get(name);
  if (entry === undefined || (typeof entry === 'object' && 'exempt' in entry))
    throw new Error(`content access: ${name} has no class of a content route`);
  const needs = typeof entry === 'object' ? entry.needs : 'view';
  return wrap(async (req, res) => {
    const session = sessionOf(res);
    if (!session) throw new Error('content access: no session'); // default deny let nobody through without one
    const who = contentIdentity(session);
    try {
      await handler(req, res, who, needs);
    } catch (e) {
      if (e instanceof ContentRefused) {
        // Looking up a public name must never distinguish a hidden dashboard from a missing one.
        res.set('Cache-Control', 'no-store');
        if (path === PATHS.dashboardLink) res.status(404).json({ error: 'Not found' });
        else res.status(403).json({ error: CONTENT_REFUSAL });
      } else if (e instanceof RoleRefused) refuseByRole(res);
      else throw e;
      // HEAD runs the GET handler; its record names its own entry, as the gate's does.
      onRefused(session, who.role, req.method === 'HEAD' ? tableEntryName({ method: 'HEAD', path }) : name);
    }
  });
}
