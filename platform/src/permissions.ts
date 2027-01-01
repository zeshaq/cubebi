// The permission matrix and its gate (plan 1.5 package 1, task 1.5.1; ADR 0031; owner decisions D-1.5-a, D-1.5-b and
// D-1.5-f: Semantic SQL is a Developer's, since cubesql's EXPLAIN shows the generated SQL of a pushed-down statement).
//
// - Named permissions, each with the lowest role that holds it. Roles stack: a role holds every permission of the roles
//   below it (src/roles.ts, ROLE_ORDER).
// - The platform's routes: one entry per method and route pattern (ROUTE_TABLE). The patterns are the PATHS below, which
//   the route registrations use too, so the table and the routes cannot name different patterns. HEAD is listed beside
//   GET on purpose, with the same permission (Express routes HEAD to GET handlers). Any other method is unmatched.
// - The Cube proxy's paths: one entry per member of CUBE_PATHS (src/cubeProxy.ts), keyed by the decoded path the proxy
//   forwards (rule 2), never by the raw URL. Each covers every method, as the proxy forwards every method. meta needs
//   cube.meta only without any query string (an empty "?" counts as one) and cube.meta-extended with any: the decision
//   rests on whether a query string is present at all, never on the keys a parser finds in it, since Cube parses the
//   query string differently from the platform (Express 4's qs reads extended[]=1 as extended).
//
// The gate (requirePermission) is mounted in src/app.ts after the session middleware, default deny and the CSRF check,
// before every route. It passes the four public pairs of PUBLIC_ROUTES before looking, and then fails closed (rule 1):
//   - a request whose method and path match no entry gets the gate's own 404 with today's body (it names nothing);
//   - a matched entry above the person's role gets 403, no-store, with the fixed body ROLE_REFUSAL (rule 5: it never
//     names the role needed or the person's); after the answer is sent, the refusal hook writes its audit record (plan
//     1.7 package 1, src/audit.ts: bounded, never changing the answer), naming the entry "<METHOD> <pattern>";
//   - the generic Cube route's entries are "decided in the proxy": the gate passes them to that handler only, which
//     decides the Cube permission on the decoded path (cubePermission) before anything is forwarded, and forwardToCube
//     refuses to forward without a decided permission the person's role holds.
// - "View as" (plan 1.4 package 8, task 1.4.6, ADR 0036): the role every entry is compared with is the one identityFor
//   (src/viewAs.ts) gives, the context's while the session holds one and its real role is admin; the two entries that
//   start and stop a context are marked realRole and compared with the session's real role, so an admin in a viewer
//   context can always stop it and is answered 409, not 403, on a second start. A refusal names the role it was decided
//   with (under a context, the context's).
// - One permission is decided in a route, from the body: saving a report whose query is Semantic SQL needs
//   cube.semantic-sql beside the entry's content.write (src/routes/reports.ts, plan 1.6 package 1, ADR 0039); a body that
//   only files a report in a folder does not (ADR 0040). Its refusal
//   is this gate's (refuseByRole, and the refusal hook with the entry's name).
// The pattern matching is the router's own (an Express router, case-sensitive and strict, as the app's), with its own
// decoding of the path. Every route of the gate's router is registered for every method and looks the method up in the
// table itself, so the router never builds its automatic answer to OPTIONS from the gate's patterns.
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { ROLE_ORDER, type Role } from './roles.js';
import { isPublicRoute, NOT_SIGNED_IN, sessionOf } from './session.js';
import type { SessionRow } from './sessionStore.js';
import { identityFor } from './viewAs.js';

/** Every named permission and the lowest role that holds it (D-1.5-b; cube.semantic-sql by D-1.5-f). */
export const PERMISSIONS = {
  'signed-in': 'viewer',
  'content.read': 'viewer',
  'cube.query': 'viewer',
  'cube.meta': 'viewer',
  'cube.cancel': 'viewer',
  'content.download': 'explorer',
  'content.write': 'explorer',
  'cube.semantic-sql': 'developer',
  'cube.sql': 'developer',
  'cube.meta-extended': 'developer',
  'query-log.read': 'developer',
  admin: 'admin',
} as const satisfies Record<string, Role>;

export type Permission = keyof typeof PERMISSIONS;

const PERMISSION_NAMES: ReadonlySet<string> = new Set(Object.keys(PERMISSIONS));

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && PERMISSION_NAMES.has(value);
}

/** Whether a role holds a permission: the role is at or above the permission's lowest role. */
export function roleHolds(role: Role, permission: Permission): boolean {
  return ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(PERMISSIONS[permission]);
}

/** The sorted names of the permissions a role holds (GET /api/me). */
export function permissionsOf(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => roleHolds(role, p)).sort();
}

/** The answer to a request refused by role (rule 5): the same for every route and role. */
export const ROLE_REFUSAL = { error: 'Not allowed for your role' } as const;
/** The gate's answer to a request that matches no entry: today's 404 body. */
export const NOT_FOUND = { error: 'Not found' } as const;

export function refuseByRole(res: Response): void {
  res.set('Cache-Control', 'no-store').status(403).json(ROLE_REFUSAL);
}

/**
 * Called after a refusal by role has been answered, with the session, its effective role and the name of the table entry
 * ("POST /api/reports", or "cube sql" for a Cube entry): the audit log's refusal record (src/audit.ts, refusalRecorder).
 * It must not throw and never changes the answer, which is already sent.
 */
export type RefusalHook = (session: SessionRow, role: Role, entry: string) => void;

/** The name of a table entry in a refusal record: its method and pattern, "POST /api/reports". */
export const tableEntryName = (e: Pick<RouteEntry, 'method' | 'path'>): string => `${e.method} ${e.path}`;
/** The name of a Cube entry in a refusal record: "cube " and its key in CUBE_PERMISSIONS, "cube sql". */
export const cubeEntryName = (path: string): string => `cube ${path}`;

/** The route patterns: the table below and the route registrations (src/routes/*.ts, src/cubeProxy.ts) use these. */
export const PATHS = {
  me: '/api/me',
  logout: '/api/auth/logout',
  logoutEverywhere: '/api/auth/logout-everywhere',
  inbox: '/api/inbox',
  inboxUnread: '/api/inbox/unread',
  inboxRead: '/api/inbox/read',
  inboxLeave: '/api/inbox/:id/leave',
  inboxAnswer: '/api/inbox/:id/answer',
  people: '/api/people',
  reportGrants: '/api/reports/:id/grants',
  dashboardGrants: '/api/dashboards/:id/grants',
  folderGrants: '/api/folders/:id/grants',
  reports: '/api/reports',
  report: '/api/reports/:id',
  delivery: '/api/reports/:id/delivery',
  deliveryNow: '/api/reports/:id/delivery/now',
  dashboardDelivery: '/api/dashboards/:id/delivery',
  dashboardDeliveryNow: '/api/dashboards/:id/delivery/now',
  modelDraft: '/api/admin/model-drafts/:name',
  reportAlerts: '/api/reports/:id/alerts',
  reportAlert: '/api/reports/:id/alerts/:alertId',
  duplicateWorkbook: '/api/workbooks/:id/duplicate',
  reportAlertCheck: '/api/reports/:id/alerts/:alertId/check',
  folders: '/api/folders',
  folder: '/api/folders/:id',
  dashboards: '/api/dashboards',
  dashboard: '/api/dashboards/:id',
  dashboardItems: '/api/dashboards/:id/items',
  dashboardItem: '/api/dashboards/:id/items/:itemId',
  dashboardPresets: '/api/dashboards/:id/presets',
  dashboardPreset: '/api/dashboards/:id/presets/:presetId',
  dashboardOrder: '/api/dashboards/:id/order',
  dashboardSlug: '/api/dashboards/:id/slug',
  dashboardDraft: '/api/dashboards/:id/draft',
  dashboardVersions: '/api/dashboards/:id/versions',
  dashboardPublish: '/api/dashboards/:id/publish',
  reportDownload: '/api/reports/:id/download',
  dashboardDownload: '/api/dashboards/:id/download',
  dashboardRestore: '/api/dashboards/:id/restore',
  dashboardExport: '/api/dashboards/:id/export',
  schedulePreview: '/api/schedules/preview',
  contentApprove: '/api/content/approve',
  contentApply: '/api/content/apply',
  dashboardLink: '/api/dashboard-links/:slug',
  queryPerformance: '/api/query-performance',
  queryLog: '/api/query-log',
  auditLog: '/api/audit-log',
  adminJobs: '/api/admin/jobs',
  chatStatus: '/api/chat/status',
  chatSchedule: '/api/chat/schedule',
  chatScheduleNow: '/api/chat/schedule/now',
  chatMenu: '/api/chat/menu',
  threadRun: '/api/threads/:id/run',
  adminUsage: '/api/admin/usage',
  adminAiUsage: '/api/admin/ai/usage',
  threads: '/api/threads',
  thread: '/api/threads/:id',
  threadMessages: '/api/threads/:id/messages',
  chatFeedback: '/api/threads/:id/messages/:messageId/feedback',
  adminAi: '/api/admin/ai',
  adminAiCheck: '/api/admin/ai/check',
  adminPeople: '/api/admin/people',
  adminPerson: '/api/admin/people/:id',
  adminGroups: '/api/admin/groups',
  adminGroup: '/api/admin/groups/:id',
  viewAs: '/api/admin/view-as',
  cubeCancel: '/cubejs-api/v1/running-query/:id',
  cubeOne: '/cubejs-api/v1/:a',
  cubeTwo: '/cubejs-api/v1/:a/:b',
} as const;

/** The generic Cube route's entries: the gate passes them to the proxy's handler, which decides (cubePermission). */
export const DECIDED_IN_PROXY = 'decided in the proxy' as const;

/** A method of the table: the ones the routes register, HEAD, and ALL for the generic Cube route. */
export type TableMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE' | 'ALL';

export interface RouteEntry {
  method: TableMethod;
  path: string;
  permission: Permission | typeof DECIDED_IN_PROXY;
  /** Decided with the session's real role, never a view-as context's (only the start and stop of a context). */
  realRole?: true;
}

const read = (path: string, permission: Permission): RouteEntry[] => [
  { method: 'GET', path, permission },
  { method: 'HEAD', path, permission },
];

/**
 * One entry per method and route pattern that reaches a handler (rule 1). The cancel route comes before the generic
 * Cube route, whose second pattern also matches its path, as in the app (src/cubeProxy.ts).
 */
export const ROUTE_TABLE: readonly RouteEntry[] = [
  ...read(PATHS.me, 'signed-in'),
  { method: 'POST', path: PATHS.logout, permission: 'signed-in' },
  { method: 'POST', path: PATHS.logoutEverywhere, permission: 'signed-in' },
  ...read(PATHS.reports, 'content.read'),
  ...read(PATHS.report, 'content.read'),
  ...read(PATHS.delivery, 'content.read'),
  { method: 'PUT', path: PATHS.delivery, permission: 'content.read' },
  { method: 'DELETE', path: PATHS.delivery, permission: 'content.read' },
  { method: 'POST', path: PATHS.deliveryNow, permission: 'content.read' },
  ...read(PATHS.dashboardDelivery, 'content.read'),
  { method: 'PUT', path: PATHS.dashboardDelivery, permission: 'content.read' },
  { method: 'DELETE', path: PATHS.dashboardDelivery, permission: 'content.read' },
  { method: 'POST', path: PATHS.dashboardDeliveryNow, permission: 'content.read' },
  ...read(PATHS.reportAlerts, 'content.read'),
  { method: 'POST', path: PATHS.reportAlerts, permission: 'content.read' },
  { method: 'PUT', path: PATHS.reportAlert, permission: 'content.read' },
  { method: 'DELETE', path: PATHS.reportAlert, permission: 'content.read' },
  { method: 'POST', path: PATHS.reportAlertCheck, permission: 'content.read' },
  ...read(PATHS.folders, 'content.read'),
  ...read(PATHS.dashboards, 'content.read'),
  ...read(PATHS.dashboard, 'content.read'),
  ...read(PATHS.dashboardLink, 'content.read'),
  ...read(PATHS.dashboardPresets, 'content.read'),
  ...read(PATHS.dashboardDraft, 'content.write'),
  ...read(PATHS.dashboardVersions, 'content.write'),
  { method: 'POST', path: PATHS.reports, permission: 'content.write' },
  { method: 'PUT', path: PATHS.report, permission: 'content.write' },
  { method: 'DELETE', path: PATHS.report, permission: 'content.write' },
  { method: 'POST', path: PATHS.duplicateWorkbook, permission: 'content.write' },
  { method: 'POST', path: PATHS.folders, permission: 'content.write' },
  { method: 'PUT', path: PATHS.folder, permission: 'content.write' },
  { method: 'DELETE', path: PATHS.folder, permission: 'content.write' },
  { method: 'POST', path: PATHS.dashboards, permission: 'content.write' },
  { method: 'PUT', path: PATHS.dashboard, permission: 'content.write' },
  { method: 'DELETE', path: PATHS.dashboard, permission: 'content.write' },
  { method: 'POST', path: PATHS.dashboardItems, permission: 'content.write' },
  { method: 'PUT', path: PATHS.dashboardItem, permission: 'content.write' },
  { method: 'DELETE', path: PATHS.dashboardItem, permission: 'content.write' },
  { method: 'POST', path: PATHS.dashboardPresets, permission: 'content.write' },
  { method: 'PUT', path: PATHS.dashboardPreset, permission: 'content.write' },
  { method: 'DELETE', path: PATHS.dashboardPreset, permission: 'content.write' },
  { method: 'PUT', path: PATHS.dashboardOrder, permission: 'content.write' },
  { method: 'PUT', path: PATHS.dashboardSlug, permission: 'content.write' },
  { method: 'PUT', path: PATHS.dashboardDraft, permission: 'content.write' },
  { method: 'POST', path: PATHS.dashboardPublish, permission: 'content.write' },
  { method: 'POST', path: PATHS.reportDownload, permission: 'content.download' },
  { method: 'POST', path: PATHS.dashboardDownload, permission: 'content.download' },
  { method: 'POST', path: PATHS.dashboardRestore, permission: 'content.write' },
  ...read(PATHS.dashboardExport, 'content.read'),
  { method: 'POST', path: PATHS.schedulePreview, permission: 'content.write' },
  { method: 'POST', path: PATHS.contentApprove, permission: 'content.write' },
  { method: 'POST', path: PATHS.contentApply, permission: 'content.write' },
  ...read(PATHS.inbox, 'signed-in'),
  ...read(PATHS.inboxUnread, 'signed-in'),
  ...read(PATHS.inboxAnswer, 'signed-in'),
  { method: 'POST', path: PATHS.inboxLeave, permission: 'signed-in' },
  { method: 'POST', path: PATHS.inboxRead, permission: 'signed-in' },
  ...read(PATHS.people, 'content.write'),
  ...read(PATHS.reportGrants, 'content.write'),
  { method: 'PUT', path: PATHS.reportGrants, permission: 'content.write' },
  ...read(PATHS.dashboardGrants, 'content.write'),
  { method: 'PUT', path: PATHS.dashboardGrants, permission: 'content.write' },
  ...read(PATHS.folderGrants, 'content.write'),
  { method: 'PUT', path: PATHS.folderGrants, permission: 'content.write' },
  ...read(PATHS.queryPerformance, 'query-log.read'),
  ...read(PATHS.queryLog, 'query-log.read'),
  // The audit search (plan 1.7 package 2): an admin's, with the effective role, so refused under a lower role's context.
  ...read(PATHS.auditLog, 'admin'),
  ...read(PATHS.adminJobs, 'admin'),
  ...read(PATHS.chatStatus, 'content.read'),
  ...read(PATHS.chatSchedule, 'content.read'),
  { method: 'PUT', path: PATHS.chatSchedule, permission: 'content.read' },
  { method: 'DELETE', path: PATHS.chatSchedule, permission: 'content.read' },
  { method: 'POST', path: PATHS.chatScheduleNow, permission: 'content.read' },
  ...read(PATHS.chatMenu, 'content.read'),
  { method: 'DELETE', path: PATHS.threads, permission: 'content.read' },
  { method: 'POST', path: PATHS.threadRun, permission: 'content.read' },
  ...read(PATHS.modelDraft, 'admin'),
  { method: 'POST', path: PATHS.modelDraft, permission: 'admin' },
  { method: 'PUT', path: PATHS.modelDraft, permission: 'admin' },
  ...read(PATHS.adminUsage, 'admin'),
  ...read(PATHS.adminAiUsage, 'admin'),
  ...read(PATHS.threads, 'content.read'),
  ...read(PATHS.thread, 'content.read'),
  { method: 'POST', path: PATHS.threads, permission: 'content.read' },
  { method: 'PUT', path: PATHS.thread, permission: 'content.read' },
  { method: 'DELETE', path: PATHS.thread, permission: 'content.read' },
  { method: 'POST', path: PATHS.threadMessages, permission: 'content.read' },
  { method: 'PUT', path: PATHS.chatFeedback, permission: 'content.read' },
  ...read(PATHS.adminAi, 'admin'),
  { method: 'POST', path: PATHS.adminAiCheck, permission: 'admin' },
  ...read(PATHS.adminPeople, 'admin'),
  ...read(PATHS.adminPerson, 'admin'),
  ...read(PATHS.adminGroups, 'admin'),
  ...read(PATHS.adminGroup, 'admin'),
  // Start and stop a view-as context (plan 1.4 package 8): an admin's, decided with the real role.
  { method: 'POST', path: PATHS.viewAs, permission: 'admin', realRole: true },
  { method: 'DELETE', path: PATHS.viewAs, permission: 'admin', realRole: true },
  { method: 'DELETE', path: PATHS.cubeCancel, permission: 'cube.cancel' },
  { method: 'ALL', path: PATHS.cubeOne, permission: DECIDED_IN_PROXY },
  { method: 'ALL', path: PATHS.cubeTwo, permission: DECIDED_IN_PROXY },
];

/** A Cube path's permission: one, or one without a query string and another with any (meta). */
export type CubeRule = Permission | { withoutQuery: Permission; withQuery: Permission };

/** The Cube entries, keyed by the decoded path (rule 2). Their keys must equal CUBE_PATHS (a unit test). */
export const CUBE_PERMISSIONS: ReadonlyMap<string, CubeRule> = new Map<string, CubeRule>([
  ['load', 'cube.query'],
  ['meta', { withoutQuery: 'cube.meta', withQuery: 'cube.meta-extended' }],
  ['cubesql', 'cube.semantic-sql'],
  ['cubesql/params', 'cube.semantic-sql'],
  ['convert-query', 'cube.semantic-sql'],
  ['sql-filters', 'cube.semantic-sql'],
  ['sql', 'cube.sql'],
  ['dry-run', 'cube.sql'],
]);

/** The permission a Cube request needs, from its decoded path; null for a path with no entry (unmatched). */
export function cubePermission(path: string, withQueryString: boolean): Permission | null {
  const rule = CUBE_PERMISSIONS.get(path);
  if (rule === undefined) return null;
  if (typeof rule === 'string') return rule;
  return withQueryString ? rule.withQuery : rule.withoutQuery;
}

/**
 * Whether the request carries a query string at all, as sent: any "?" in the request target, an empty one included. The
 * keys in it are never read for a decision (rule 2).
 */
export function hasQueryString(req: Request): boolean {
  return req.originalUrl.includes('?');
}

/** The role the request's session is decided with (identityFor, src/viewAs.ts), or null without a session. */
export function roleOf(res: Response): Role | null {
  const session = sessionOf(res);
  return session ? identityFor(session).role : null;
}

/**
 * The gate. Public pairs pass first; then every request is matched against ROUTE_TABLE with the router's own matcher.
 * An entry the role holds passes to the app's route; the generic Cube entries pass to the proxy, which decides.
 */
export function requirePermission(table: readonly RouteEntry[], onRefused: RefusalHook): RequestHandler {
  const router = express.Router({ caseSensitive: true, strict: true });
  const byPath = new Map<string, RouteEntry[]>();
  for (const entry of table) {
    const list = byPath.get(entry.path);
    if (list) list.push(entry);
    else byPath.set(entry.path, [entry]);
  }
  for (const [path, entries] of byPath) {
    router.all(path, (req: Request, res: Response, next: NextFunction) => {
      const entry = entries.find((e) => e.method === req.method) ?? entries.find((e) => e.method === 'ALL');
      if (!entry) {
        next(); // another pattern may still match; else the 404 below
        return;
      }
      const session = sessionOf(res);
      if (!session) {
        res.set('Cache-Control', 'no-store').status(401).json(NOT_SIGNED_IN);
        return;
      }
      const identity = identityFor(session);
      const role = entry.realRole ? identity.realRole : identity.role;
      if (entry.permission === DECIDED_IN_PROXY || roleHolds(role, entry.permission)) {
        next('router');
        return;
      }
      refuseByRole(res);
      onRefused(session, role, tableEntryName(entry));
    });
  }
  router.use((_req: Request, res: Response) => {
    res.status(404).json(NOT_FOUND);
  });
  return (req: Request, res: Response, next: NextFunction) => {
    if (isPublicRoute(req)) {
      next();
      return;
    }
    router(req, res, next);
  };
}
