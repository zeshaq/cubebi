// Container-local operator commands. No HTTP listener, no acting as another user.
import pg from 'pg';
import { inTransaction } from './db.js';
import { controlSchedule } from './jobs/controls.js';
import { nextRuns, parseSchedule } from './schedule.js';

async function run() {
  const [action, arg, ...rest] = process.argv.slice(2);
  if (!arg || rest.length) throw Error();
  if (action === 'preview') {
    const schedule = parseSchedule(JSON.parse(arg), { forms: ['hour', 'day', 'week', 'month'] });
    console.log(JSON.stringify(nextRuns(schedule, new Date(), 5)));
    return;
  }
  if ((action !== 'pause' && action !== 'resume') || !/^[1-9]\d{0,9}$/.test(arg) || Number(arg) > 2147483647)
    throw Error();
  const connectionString = process.env.APP_DB_URL;
  if (!connectionString) throw Error();
  const pool = new pg.Pool({ connectionString, max: 1 });
  try {
    const changed = await inTransaction(pool, (db) => controlSchedule(db, Number(arg), action));
    if (!changed) throw Error();
    console.log('Schedule updated.');
  } finally {
    await pool.end();
  }
}
run().catch(() => {
  console.error('Schedule command refused. Check arguments and current schedule state.');
  process.exitCode = 1;
});
