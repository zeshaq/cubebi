// The Express application: the API for charts, dashboards and the query log, and the Cube proxy. The client's files
// are served by cubebi-proxy (ADR 0021), which forwards only /api and /cubejs-api here; /internal/query-log is reached
// inside the network only. The order of the middleware and routes is part of the behaviour: the host guard first,
// the query-cancel route before the general Cube route, then the 404s and the error handler.
import express, { type Express } from 'express';
import type pg from 'pg';
import type { Config } from './config.js';
import { CubeTokenCache, registerCubeProxy } from './cubeProxy.js';
import { finalErrorHandler, wrap } from './errors.js';
import { allowedHosts, hostGuard } from './hostGuard.js';
import { registerCharts } from './routes/charts.js';
import { registerDashboards } from './routes/dashboards.js';
import { registerQueryLog } from './routes/queryLog.js';

export function createApp(config: Config, pool: pg.Pool): Express {
  const app = express();
  app.disable('x-powered-by');

  // The host guard comes first, so it covers every path. The proxy checks the Host header too and passes it on
  // unchanged; this guard stays for requests from inside the network.
  app.use(hostGuard(allowedHosts(config.extraAllowedHosts)));

  app.use(express.json({ limit: '1mb' }));
  // Express 5 leaves req.body undefined when there is no JSON body; handlers expect an object.
  app.use((req, _res, next) => {
    if (req.body === undefined || req.body === null) req.body = {};
    next();
  });

  registerCubeProxy(app, { cubeUrl: config.cubeUrl, tokens: new CubeTokenCache(config.cubeApiSecret) });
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
