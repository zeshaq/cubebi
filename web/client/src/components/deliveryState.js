import { jobReason } from './jobReasons.js';

const unfinished = new Set(['queued', 'running', 'waiting', 'held']);

export function deliveryState(saved) {
  const active = saved?.state === 'active';
  const busy = saved?.busy || unfinished.has(saved?.manual?.status);
  return {
    nextRunAt: active ? saved.nextRunAt : null,
    canRun: active && !busy && !saved.recent,
    reason: !saved ? '' : !active ? jobReason(saved.reason)
      : busy ? 'A run is already in progress. Refresh to check its status.'
      : saved.recent ? 'A run was requested recently. Refresh after a minute to check availability.'
      : '',
    missedSchedule: saved?.lastStatus === 'missed' && !!saved.manual && saved.manual.status !== 'missed',
  };
}

// A newer scheduled run can change lastStatus while the manual run is still pending.
export function manualState(saved, requestId) {
  const manual = saved?.manual;
  const status = requestId && manual?.requestId === requestId ? manual.status : null;
  return { status, pending: !status || unfinished.has(status) };
}

export function pollDelay(signal, milliseconds) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, milliseconds);
    signal.addEventListener('abort', done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}
