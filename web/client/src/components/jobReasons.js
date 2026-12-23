// Readable sentences for the codes of platform/migrations/0016_job_runs.sql: the reasons of both tables, the statuses
// of job_runs and the states of schedules, and the kinds both tables share. No imports, so Node's test runner reads
// this file as it is (tests/web/job-reasons.test.mjs compares it with the migration).

const REASONS = {
  not_signed_in: 'The person was not signed in.',
  role: "The person's role does not allow this.",
  no_access: 'The person does not have access to this.',
  target_gone: 'The target no longer exists.',
  not_watchable: 'The target can no longer be watched.',
  too_large: 'The result was too large.',
  parts_held: 'Some parts were held.',
  parts_refused: 'Some parts were refused.',
  still_running: 'A previous run was still running.',
  downtime: 'The run was missed during downtime.',
  interrupted: 'The run was interrupted.',
  provider: 'The provider failed.',
  platform: 'The platform failed.',
  database: 'The database failed.',
  cube: 'Cube failed.',
  render: 'Rendering failed.',
  sender: 'Sending failed.',
  time: 'The run timed out.',
  error: 'An error occurred.',
  failures: 'The schedule stopped after repeated failures.',
  bad_schedule: 'The stored schedule was invalid.',
  admin: 'An admin paused the schedule.',
};

const STATUSES = {
  queued: 'The run is queued and has not started yet.',
  running: 'The run is running.',
  waiting: 'Waiting for child runs.',
  ok: 'The run finished successfully.',
  failed: 'The run failed.',
  refused: 'The run was refused.',
  held: 'The run is held.',
  missed: 'The run was missed.',
  active: 'The schedule is active.',
  paused: 'The schedule is paused.',
  stopped: 'The schedule is stopped.',
};

const KINDS = {
  'report.run': 'Report',
  alert: 'Alert',
  delivery: 'Delivery',
};

function sentence(table, noun, code) {
  if (typeof code === 'string' && Object.hasOwn(table, code)) return table[code];
  return `Unknown ${noun}.`;
}

/** The readable sentence for a reason of schedules or job_runs; null, undefined and '' mean no reason was recorded. */
export function jobReason(code) {
  if (code === null || code === undefined || code === '') return 'No reason was recorded.';
  return sentence(REASONS, 'reason', code);
}

/** The readable sentence for a job_runs status or a schedules state. */
export function jobStatus(code) {
  return sentence(STATUSES, 'status', code);
}

/** The readable sentence for a job kind. */
export function jobKind(code) {
  return sentence(KINDS, 'kind', code);
}
