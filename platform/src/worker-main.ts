import { stat, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { makeQueue, recover, tick, dispatch, type Handler, type Kind } from './jobs/runner.js';

// No jobs may access governed data until the named-person check is implemented.
const handlers = new Map<Kind, Handler>();
const heartbeat = '/tmp/cubebi-heartbeat';

async function run() {
  if (process.argv[2] === '--health') {
    const age = Date.now() - (await stat(heartbeat)).mtimeMs;
    process.exitCode = age >= 0 && age < 60000 ? 0 : 1;
    return;
  }
  const connectionString = process.env.APP_DB_URL;
  if (!connectionString) throw Error();
  const pool = new pg.Pool({ connectionString, max: 6, connectionTimeoutMillis: 10000 });
  pool.on('error', () => console.error('Idle worker connection failed'));
  const leader = await pool.connect();
  // Loss of this connection releases the single-worker lock. Stop immediately
  // so the replacement can recover unfinished, repeatable work.
  leader.on('error', () => process.exit(1));
  let stopping = false;
  const stop = () => {
    stopping = true;
    setTimeout(() => process.exit(1), 20000).unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  const boss = makeQueue(connectionString);
  await leader.query('SELECT pg_advisory_lock(417,1)');
  await boss.start();
  await recover(pool, boss, handlers);
  let running: Promise<void> | undefined;
  while (!stopping) {
    await tick(pool, boss, handlers);
    await writeFile(heartbeat, 'ok');
    if (!running && handlers.size) {
      running = dispatch(pool, boss, handlers).then(
        () => {
          running = undefined;
        },
        () => process.exit(1),
      );
    }
    for (let i = 0; i < 20 && !stopping; i++) await sleep(1000);
  }
  await running;
  await boss.stop();
  leader.release(true);
  await pool.end();
}
run().catch(() => {
  console.error('Worker or heartbeat check failed');
  process.exit(1);
});
