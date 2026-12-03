// The platform service's entry point: reads the configuration, runs the start-up schema step, listens, and stops
// cleanly on SIGTERM.
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config.js';
import { createPool, migrate } from './db.js';

function main(): void {
  let config: Config;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    // A ConfigError names the variable and never holds its value. Anything else is reported without its text.
    console.error(e instanceof ConfigError ? `Configuration error: ${e.message}` : 'Configuration error');
    process.exit(1);
  }

  const pool = createPool(config.appDbUrl);
  const app = createApp(config, pool);
  let server: Server | undefined;

  migrate(pool)
    .then(() => {
      server = app.listen(config.port, () => console.log(`cubebi-platform listening on ${config.port}`));
    })
    .catch((e: unknown) => {
      console.error('Migration failed', e);
      process.exit(1);
    });

  // Node runs as PID 1 in the container and ignores SIGTERM unless handled; without this, `docker stop` waits ten
  // seconds and then kills the process mid-request.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      setTimeout(() => process.exit(0), 5000).unref();
      if (!server) process.exit(0);
      server.close(() => {
        void pool.end().finally(() => process.exit(0));
      });
    });
  }
}

main();
