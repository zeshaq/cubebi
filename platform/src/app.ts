// The Express application: the sign-in routes, the API for charts, dashboards and the query log, and the Cube proxy.
// The client's files are served by cubebi-proxy (ADR 0021), which forwards only /api and /cubejs-api here;
// /internal/query-log is reached inside the network only. The order of the middleware and routes is part of the
// behaviour: the host guard first, then the session middleware, default deny and CSRF, then the permission gate (plan 1.5
// package 1: every request after the public pairs is matched against one permission table and refused by role or
// unmatched before any route), before the sign-in routes and body parser (plan 1.3 package 4), the query-cancel route
// before the general Cube route, then the 404s and error handler.
import express, { type Express } from 'express';
import type pg from 'pg';
import { consoleSink } from './authLog.js';
import type { Config } from './config.js';
import { registerCubeProxy } from './cubeProxy.js';
import { requirePermission } from './permissions.js';
import { finalErrorHandler, wrap } from './errors.js';
import { allowedHosts, hostGuard } from './hostGuard.js';
import { Oidc } from './oidc.js';
import { registerAuth, type AuthDeps } from './routes/auth.js';
import { registerCharts } from './routes/charts.js';
import { registerDashboards } from './routes/dashboards.js';
import { registerQueryLog } from './routes/queryLog.js';
import { Sealer } from './seal.js';
import { csrfGuard } from './csrf.js';
import { defaultDeny, poolStore, realClock, requireSession, SessionChecker, sessionOf } from './session.js';

/** The parts of the sign-in that the unit tests replace (a stand-in Keycloak, store, clock or log). */
export type AuthOverrides = Partial<Omit<AuthDeps, 'checker' | 'publicUrl'>> & { oidc?: Oidc };

export function createApp(config: Config, pool: pg.Pool, overrides: AuthOverrides = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('case sensitive routing', true);
  app.set('strict routing', true);

  // The host guard comes first, so it covers every path. The proxy checks the Host header too and passes it on
  // unchanged; this guard stays for requests from inside the network.
  app.use(hostGuard(allowedHosts(config.extraAllowedHosts)));

  // Sign-in, sign-out and GET /api/me (plan 1.3 package 2). Nothing is asked of Keycloak at start.
  const log = overrides.log ?? consoleSink;
  const oidc =
    overrides.oidc ??
    new Oidc(
      { keycloakPublicUrl: config.keycloakPublicUrl, keycloakUrl: config.keycloakUrl, publicUrl: config.publicUrl },
      config.platformClientSecret,
      { log },
    );
  const store = overrides.store ?? poolStore(pool, log);
  const sealer = overrides.sealer ?? new Sealer(config.sessionKey);
  const clock = overrides.clock ?? realClock;
  const checker = new SessionChecker({ store, sealer, oidc, clock, log });

  // Default deny before the body parser: an unauthenticated malformed or oversized body is still 401. Logout is the
  // one route whose session load deliberately skips the Keycloak check; the gate and CSRF check still apply to it.
  app.use(requireSession(checker));
  app.use(defaultDeny);
  const csrf = csrfGuard(new URL(config.publicUrl).origin, (_req, res) => sessionOf(res)?.csrfToken);
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/internal/query-log') {
      next();
      return;
    }
    csrf(req, res, next);
  });
  // The permission gate (src/permissions.ts, ADR 0031): after the session, default deny and CSRF, before every route.
  app.use(requirePermission());

  registerAuth(app, { publicUrl: config.publicUrl, store, sealer, oidc, checker, clock, log });

  app.use(express.json({ limit: '1mb' }));
  // Express 5 leaves req.body undefined when there is no JSON body; handlers expect an object.
  app.use((req, _res, next) => {
    if (req.body === undefined || req.body === null) req.body = {};
    next();
  });

  // Every forwarded Cube request carries a token for the person of the session, signed for that request (plan 1.4
  // package 1, ADR 0028).
  registerCubeProxy(app, { cubeUrl: config.cubeUrl, cubeApiSecret: config.cubeApiSecret });
  registerCharts(app, pool);
  registerDashboards(app, pool);

  app.get(
    '/api/health',
    wrap(async (_req, res) => {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    }),
  );

  registerQueryLog(app, pool, config.internalToken);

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
