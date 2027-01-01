import { jobReason } from './jobReasons.js';

const unfinished = new Set(['queued', 'running', 'waiting', 'held']);

// A damaged schedule must remain removable, without silently running a replacement.
export function deliveryCalendar(form) {
  if (!form || !['day', 'week', 'month'].includes(form.every) ||
    typeof form.time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(form.time) ||
    typeof form.timeZone !== 'string' || !form.timeZone.trim()) return null;
  if (form.every === 'month' && !(Number.isInteger(form.day) && form.day >= 1 && form.day <= 31)) return null;
  if (form.every === 'week' && (!Array.isArray(form.days) || !form.days.length ||
    !form.days.every((day, i) => Number.isInteger(day) && day >= 1 && day <= 7 && (!i || day > form.days[i - 1])))) return null;
  const { every, time, timeZone } = form;
  return { every, time, timeZone, ...(every === 'week' ? { days: form.days } : every === 'month' ? { day: form.day } : {}) };
}

export function deliveryState(saved) {
  const active = saved?.state === 'active';
  const busy = saved?.busy || unfinished.has(saved?.manual?.status);
  return {
    nextRunAt: active ? saved.nextRunAt : null,
    canRun: active && !busy && !saved.recent,
    reason: !saved ? '' : !active ? jobReason(saved.reason)
      : busy ? 'A run is already in progress. Refresh to check its status.'
      : saved.recent && saved.readerId ? 'Shared schedules allow one manual run every five minutes. Refresh to check availability.'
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
