import { stat, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { startMetrics } from './metrics.js';
import { workerMetrics } from './observability.js';
import pg from 'pg';
import { makeQueue, recover, tick, dispatch, type Handler, type Kind } from './jobs/runner.js';

import { alertHandler } from './jobs/alert.js';
import { deliveryHandler } from './jobs/delivery.js';
import { configureSpend, parseSpendLimits } from './spend.js';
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
  const pool = new pg.Pool({
    connectionString,
    max: 6,
    keepAlive: true,
    query_timeout: 15000,
    connectionTimeoutMillis: 10000,
  });
  pool.on('error', () => console.error('Idle worker connection failed'));
  const leader = await pool.connect();
  // Loss of this connection releases the single-worker lock. Stop immediately
  // so the replacement can recover unfinished, repeatable work.
  leader.on('error', () => {
    console.error('Worker lost database lock connection');
    process.exit(1);
  });
  let active = 0;
  let ticks = 0;
  let lastTick = 0;
  const metrics =
    process.env.CUBEBI_OBSERVABILITY === 'true'
      ? startMetrics('worker', () => ({
          ...workerMetrics(),
          leader: active,
          ticks_total: ticks,
          last_tick_timestamp_seconds: lastTick,
          db_waiters: pool.waitingCount,
        }))
      : undefined;
  let stopping = false;
  const stop = () => {
    stopping = true;
    metrics?.close();
    setTimeout(() => process.exit(1), 20000).unref();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  if (process.env.CUBEBI_DELIVERIES === 'true') {
    configureSpend(pool, parseSpendLimits(process.env));
    handlers.set('delivery', deliveryHandler(pool, process.env));
    if (process.env.CUBEBI_DAILY_ALERTS === 'true') handlers.set('alert', alertHandler(pool, process.env));
  }
  const boss = makeQueue(connectionString);
  while (!(await leader.query<{ active: boolean }>('SELECT pg_try_advisory_lock(417,1) AS active')).rows[0]?.active) {
    await writeFile(heartbeat, 'standby');
    await sleep(2000);
    if (stopping) {
      leader.release(true);
      await pool.end();
      return;
    }
  }
  await boss.start();
  await recover(pool, boss, handlers);
  active = 1;
  let running: Promise<void> | undefined;
  while (!stopping) {
    // Probe the session holding the lock, independently of the pool.
    await leader.query('SELECT 1');
    await tick(pool, boss, handlers);
    ticks++;
    lastTick = Date.now() / 1000;
    await writeFile(heartbeat, 'ok');
    if (!running && handlers.size) {
      running = dispatch(pool, boss, handlers).then(
        () => {
          running = undefined;
        },
        () => {
          console.error('Worker dispatch failed; restart required for recovery');
          process.exit(1);
        },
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
