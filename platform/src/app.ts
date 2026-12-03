// The Express application: the API for charts, dashboards and the query log, the Cube proxy, and (until the proxy
// of task 1.1.5 takes them over) the built client's files. The order of the middleware and routes is part of the
// behaviour: the host guard first, the query-cancel route before the general Cube route, the /api 404 and the
// error handler before the static files.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import type pg from 'pg';
import type { Config } from './config.js';
import { CubeTokenCache, registerCubeProxy } from './cubeProxy.js';
import { finalErrorHandler, wrap } from './errors.js';
import { allowedHosts, hostGuard } from './hostGuard.js';
import { registerCharts } from './routes/charts.js';
import { registerDashboards } from './routes/dashboards.js';
import { registerQueryLog } from './routes/queryLog.js';

/** The built client: client/dist beside this service's dist/ folder (/app/client/dist in the image). */
const CLIENT_DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');

export function createApp(config: Config, pool: pg.Pool, clientDist: string = CLIENT_DIST): Express {
  const app = express();
  app.disable('x-powered-by');

  // The host guard comes first, so it covers every path, the client's files included.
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

  // The static client. index.html is never cached, so a new build is picked up at once; the hashed assets are.
  app.use(
    express.static(clientDist, {
      index: 'index.html',
      setHeaders: (res, file) =>
        res.setHeader(
          'Cache-Control',
          file.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
        ),
    }),
  );
  return app;
}
