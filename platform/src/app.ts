// The Express application: the sign-in routes, the API for reports, folders, dashboards, the query log and the audit search, and the Cube proxy.
// The client's files are served by cubebi-proxy (ADR 0021), which forwards only /api and /cubejs-api here;
// /internal/query-log is reached inside the network only. The order of the middleware and routes is part of the
// behaviour: the host guard first, then the session middleware, default deny and CSRF, then the permission gate (plan 1.5
// package 1: every request after the public pairs is matched against one permission table and refused by role or
// unmatched before any route), before the sign-in routes and body parser (plan 1.3 package 4), the query-cancel route
// before the general Cube route, then the 404s and error handler. The audit log (plan 1.7 package 1, src/audit.ts) is
// wired here: the store writes a sign-in's record in its transaction, the session checker, the sign-in routes and the
// refusal hook of the gate, the Cube proxy and the content routes write theirs after the fact, and the content routes in their transactions.
// The view-as routes (plan 1.4 package 8, src/routes/viewAs.ts) write theirs in their transactions too, and the ends of a
// context the platform makes or sees are recorded by the store, the session checker and the sign-out routes.
import { observeRequest } from './observability.js';
import express, { type Express } from 'express';
import type pg from 'pg';
import { auditLog, refusalRecorder, type AuditLog } from './audit.js';
import { consoleSink } from './authLog.js';
import type { Config } from './config.js';
import { contentApproval } from './contentApproval.js';
import { cookieNames } from './cookies.js';
import { GovernedRoutes } from './governedRoutes.js';
import { registerCubeProxy } from './cubeProxy.js';
import { PATHS, requirePermission, ROUTE_TABLE } from './permissions.js';
import { finalErrorHandler, wrap } from './errors.js';
import { allowedHosts, hostGuard } from './hostGuard.js';
import { requestLimits } from './requestLimits.js';
import { Oidc } from './oidc.js';
import { registerAuditLog } from './routes/auditLog.js';
import { registerAuth, type AuthDeps } from './routes/auth.js';
import { checkFieldSwitchers } from './switchers.js';
import { registerDashboards } from './routes/dashboards.js';
import { parseSchedule, nextRuns } from './schedule.js';
import { registerContent } from './routes/content.js';
import { registerDashboardLinks } from './routes/dashboardLinks.js';
import { registerPresets } from './routes/presets.js';
import { knownClaims } from './directory.js';
import { registerDirectory } from './routes/directory.js';
import { registerFolders } from './routes/folders.js';
import { registerChatSchedule } from './routes/chatSchedule.js';
import { registerDeliveries } from './routes/deliveries.js';
import { registerModelDrafts } from './routes/modelDrafts.js';
import { registerJobs } from './routes/jobs.js';
import { registerThreads } from './routes/threads.js';
import { registerAi } from './routes/ai.js';
import { registerInbox } from './routes/inbox.js';
import { registerGrants } from './routes/grants.js';
import { registerPeople } from './routes/people.js';
import { registerUsage } from './routes/usage.js';
import { registerPerformance } from './routes/performance.js';
import { registerQueryLog } from './routes/queryLog.js';
import { registerDownloads, checkRender } from './routes/downloads.js';
import { registerReports } from './routes/reports.js';
import { registerAlerts } from './routes/alerts.js';
import { alertLoader } from './alerts/load.js';
import type { AlertLoad } from './alerts/check.js';
import { registerViewAs } from './routes/viewAs.js';
import { Sealer } from './seal.js';
import { csrfGuard } from './csrf.js';
import { defaultDeny, poolStore, realClock, requireSession, SessionChecker, sessionOf } from './session.js';

/**
 * The parts of the sign-in that the unit tests replace (a stand-in Keycloak, store, clock or log), and the audit log's
 * after-the-fact writer (the records of sign-outs, ended sessions, failed sign-ins and refusals). The store's sign-in
 * record and the content routes' records are always written on the pool, in their transactions.
 */
export type AuthOverrides = Partial<Omit<AuthDeps, 'checker' | 'publicUrl' | 'audit' | 'cookies'>> & {
  measuresFetch?: (url: string, init: RequestInit) => Promise<Response>;
  directoryFetch?: typeof fetch;
  alertLoad?: AlertLoad;
  oidc?: Oidc;
  audit?: Pick<AuditLog, 'after'>;
};

export function createApp(config: Config, pool: pg.Pool, overrides: AuthOverrides = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('case sensitive routing', true);
  app.set('strict routing', true);

  // The host guard comes first, so it covers every path. The proxy checks the Host header too and passes it on
  // unchanged; this guard stays for requests from inside the network.
  app.use(hostGuard(allowedHosts(config.extraAllowedHosts), config.publicUrl, config.port));
  if (process.env.CUBEBI_OBSERVABILITY === 'true') app.use(observeRequest);
  if (config.publicUrl.startsWith('https:')) app.use(requestLimits(undefined, !config.governed));

  // Sign-in, sign-out and GET /api/me (plan 1.3 package 2). Nothing is asked of the identity provider at start. Its
  // settings, the client secret and the cookies' prefix come from the configuration (plan 1.4 package 4, ADR 0035).
  const log = overrides.log ?? consoleSink;
  const oidc =
    overrides.oidc ?? new Oidc(config.provider, config.oidcClientSecret, { log, retainAccess: !!config.governed });
  const cookies = cookieNames(config.cookiePrefix, config.publicUrl.startsWith('https:'));
  const audit = auditLog(pool, log);
  const after = overrides.audit ?? audit;
  // The store is bound to the configured issuer: sessions of another issuer are never loaded, checked or revoked here.
  const store = overrides.store ?? poolStore(pool, log, audit, config.provider.issuer);
  const sealer = overrides.sealer ?? new Sealer(config.sessionKey);
  const clock = overrides.clock ?? realClock;
  const checker = new SessionChecker({ store, sealer, oidc, clock, log, audit: after });
  // One refusal hook for the gate, the Cube proxy and the content routes, so that the bound of rule 4 (once per session and entry within 60
  // seconds, at most 10,000 pairs) is one in this process.
  const onRefused = refusalRecorder(after);
  const governed = config.governed ? new GovernedRoutes(config, checker, sealer, overrides.measuresFetch) : undefined;
  if (governed) {
    app.disable('etag');
    app.use('/cubejs-api', (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    });
  }

  // Default deny before the body parser: an unauthenticated malformed or oversized body is still 401. Logout is the
  // one route whose session load deliberately skips the Keycloak check; the gate and CSRF check still apply to it.
  const approval = contentApproval(checker, () => clock.now());
  app.use(approval.authenticate(requireSession(checker, cookies)));
  app.use(defaultDeny);
  if (governed)
    app.use((_req, res, next) => {
      const row = sessionOf(res);
      if (row) res.locals.session = { ...row, governed: true };
      next();
    });
  app.use(checkRender);
  // These answers name people. Cover failures before the route, including parser errors.
  app.use(
    [
      PATHS.adminJobs,
      PATHS.chatStatus,
      PATHS.chatMenu,
      PATHS.threads,
      PATHS.adminAi,
      PATHS.inbox,
      PATHS.adminPeople,
      PATHS.adminGroups,
      PATHS.people,
      PATHS.reportGrants,
      PATHS.dashboardGrants,
      PATHS.folderGrants,
    ],
    (_req, res, next) => {
      res.set('Cache-Control', 'no-store');
      next();
    },
  );
  const csrf = csrfGuard(new URL(config.publicUrl).origin, (_req, res) => sessionOf(res)?.csrfToken);
  app.use((req, res, next) => {
    if (approval.isCli(req) || (req.method === 'POST' && req.path === '/internal/query-log')) {
      next();
      return;
    }
    csrf(req, res, next);
  });
  // The permission gate (src/permissions.ts, ADR 0031): after the session, default deny and CSRF, before every route.
  app.use(requirePermission(ROUTE_TABLE, onRefused));

  registerAuth(app, {
    governed: !!governed,
    linkHosts: config.linkHosts,
    timeZones: config.timeZones,
    publicUrl: config.publicUrl,
    cookies,
    store,
    sealer,
    oidc,
    checker,
    clock,
    log,
    audit: after,
  });

  registerContent(
    app,
    pool,
    onRefused,
    (doc, res) => checkFieldSwitchers(doc, sessionOf(res), governed ?? config),
    config.timeZones,
    approval.matches,
  );
  registerAi(app, pool, config);
  // Keep the original JSON for duplicate-key checks on governed loads.
  if (governed) app.use('/cubejs-api', express.text({ type: 'application/json', limit: '1mb' }));
  app.use(express.json({ limit: '1mb' }));
  // Express 5 leaves req.body undefined when there is no JSON body; handlers expect an object.
  app.use((req, _res, next) => {
    if (governed && req.path.startsWith('/cubejs-api/')) return next();
    if (req.body === undefined || req.body === null) req.body = {};
    next();
  });

  // Every forwarded Cube request carries a token for the person of the session, signed for that request (plan 1.4
  // package 1, ADR 0028).
  registerCubeProxy(app, { cubeUrl: config.cubeUrl, cubeApiSecret: config.cubeApiSecret, onRefused, governed });
  // The content routes check the person's access to the object (src/contentAccess.ts, ADR 0041), and the reports route also a
  // permission that depends on the kind of query, so they are given the same refusal hook.
  app.post(PATHS.contentApprove, approval.issue);
  registerDeliveries(app, pool, config, onRefused);
  registerChatSchedule(app, pool, config);
  registerModelDrafts(app, pool, config);
  registerJobs(app, pool);
  registerThreads(app, pool, config);
  const alertIssuer =
    !governed && !config.provider.external && knownClaims(config.provider) ? config.provider.issuer : undefined;
  registerInbox(app, pool, alertIssuer, !!config.aiAgentSecret);
  registerGrants(app, pool, onRefused);
  registerPeople(app, pool);
  registerDirectory(app, config, log, overrides.directoryFetch);
  registerReports(app, pool, onRefused);
  if (!governed) registerAlerts(app, pool, onRefused, overrides.alertLoad ?? alertLoader(config), alertIssuer);
  registerDownloads(app, pool, onRefused, alertIssuer);
  registerFolders(app, pool, onRefused);
  registerDashboards(
    app,
    pool,
    onRefused,
    (doc, res) => checkFieldSwitchers(doc, sessionOf(res), governed ?? config),
    config.timeZones,
  );
  registerDashboardLinks(app, pool, onRefused);
  registerPresets(app, pool, onRefused);
  // Start and stop a view-as context (plan 1.4 package 8), on this issuer's sessions only.
  registerViewAs(app, pool, config.provider.issuer);

  app.get(
    '/api/health',
    wrap(async (_req, res) => {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    }),
  );

  app.post(PATHS.schedulePreview, (req, res) => {
    const schedule = parseSchedule(req.body, { forms: ['hour', 'day', 'week', 'month'] });
    res.set('Cache-Control', 'no-store').json(nextRuns(schedule, new Date(), 5));
  });

  const retentionDays = config.queryLogRetentionDays ?? 30;
  registerUsage(app, pool, retentionDays);
  if (!governed) registerPerformance(app, pool, retentionDays);
  if (!governed) registerQueryLog(app, pool, config.internalToken, retentionDays);
  registerAuditLog(app, pool);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  app.use(finalErrorHandler);

  // Every other path: this service serves no files.
  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });
  return app;
}
