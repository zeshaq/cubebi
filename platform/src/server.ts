// The platform service's entry point: reads the configuration, listens, starts the housekeeping of the sessions table
// (src/sessionStore.ts: expired rows are purged now and every 10 minutes; a purged row that held a view-as context gets
// its view-as.stop record, reason expired, after the fact, plan 1.4 package 8), and stops cleanly on SIGTERM. The schema of
// bi_app is not touched here: the one-shot cubebi-migrate container (src/migrate.ts) applies the migrations before
// this service starts.
import type { Server } from 'node:http';
import { startRenderBridge } from './routes/downloads.js';
import { startMetrics, httpMetrics } from './metrics.js';
import { createApp } from './app.js';
import { auditLog, viewAsEndRecorder } from './audit.js';
import { consoleSink } from './authLog.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import { createPool } from './db.js';
import { startQueryPurge } from './queryRetention.js';
import { purgeThreads } from './chatRetention.js';
import { purgeNotices } from './notices.js';
import { startSessionPurge } from './sessionStore.js';

function main(): void {
  let config: Config;
  try {
    config = loadConfig(process.env);
    if (process.env.AI_ENABLED === 'true' && !config.aiAgentSecret) {
      console.warn('AI disabled because AI_AGENT_SECRET is missing or invalid');
    }
  } catch (e) {
    // A ConfigError names the variable and never holds its value. Anything else is reported without its text.
    console.error(e instanceof ConfigError ? `Configuration error: ${e.message}` : 'Configuration error');
    process.exit(1);
  }

  const pool = createPool(config.appDbUrl);
  const app = createApp(config, pool);
  if (process.env.CUBEBI_RENDERER === '1') startRenderBridge(config.port, config.publicUrl);
  const server: Server = app.listen(config.port, () => console.log(`cubebi-platform listening on ${config.port}`));
  const http = process.env.CUBEBI_OBSERVABILITY === 'true' ? httpMetrics(server) : undefined;
  const metrics =
    http &&
    startMetrics('platform', () => ({ ...http(), db_connections: pool.totalCount, db_waiters: pool.waitingCount }));
  // The audit writer of the purge's records: the same writer as createApp's, on the same pool (it keeps no state).
  const audit = auditLog(pool, consoleSink);
  const stopQueryPurge = startQueryPurge(pool, config.queryLogRetentionDays ?? 30);
  const stopPurge = startSessionPurge(pool, undefined, viewAsEndRecorder(audit, 'expired'));

  const clearNotices = () => {
    void purgeNotices(pool).then(
      (count) => {
        if (count > 0) console.log('Inbox notices removed:', count);
      },
      () => console.error('Inbox cleanup failed'),
    );
  };
  clearNotices();
  const clearThreads = () => {
    if (config.chatRetentionDays)
      void purgeThreads(pool, config.chatRetentionDays).catch(() => console.error('Chat cleanup failed'));
  };
  clearThreads();
  const chatTimer = setInterval(clearThreads, 86400000).unref();
  const noticeTimer = setInterval(clearNotices, 600_000).unref();

  // Node runs as PID 1 in the container and ignores SIGTERM unless handled; without this, `docker stop` waits ten
  // seconds and then kills the process mid-request.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      setTimeout(() => process.exit(0), 5000).unref();
      clearInterval(noticeTimer);
      clearInterval(chatTimer);
      stopQueryPurge();
      stopPurge();
      metrics?.close();
      server.close(() => {
        void pool.end().finally(() => process.exit(0));
      });
    });
  }
}

main();
