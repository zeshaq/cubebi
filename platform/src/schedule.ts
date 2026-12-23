import { HttpError } from './errors.js';
export type Schedule = { timeZone: string } & (
  | { every: 'hour'; minute: number }
  | { every: 'day'; time: string }
  | { every: 'week'; days: number[]; time: string }
  | { every: 'month'; day: number; time: string }
);
const forms = ['hour', 'day', 'week', 'month'] as const;
export class StoredScheduleError extends Error {
  readonly field: string;
  constructor(field: string) {
    super('Invalid schedule field: ' + field);
    this.field = field;
  }
}
const zones = new Map<string, Intl.DateTimeFormat>();
function format(zone: string) {
  let f = zones.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    if (zones.size < 500) zones.set(zone, f);
  }
  return f;
}
function invalid(key: string): never {
  throw new StoredScheduleError(key);
}
function integer(value: unknown, min: number, max: number, key: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) invalid(key);
  return value;
}
export function readSchedule(value: unknown): Schedule {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('schedule');
  const s = value as Record<string, unknown>;
  const { every, time } = s;
  if (typeof s.timeZone !== 'string') invalid('timeZone');
  let timeZone = s.timeZone;
  if (timeZone.length > 64 || (timeZone !== 'UTC' && !timeZone.includes('/')) || /^Etc\//i.test(timeZone))
    invalid('timeZone');
  try {
    const canonical = format(timeZone).resolvedOptions().timeZone;
    if (/^Etc\//i.test(canonical)) invalid('timeZone');
    if (timeZone.toLowerCase() === canonical.toLowerCase()) timeZone = canonical;
  } catch {
    invalid('timeZone');
  }
  if (every !== 'hour' && every !== 'day' && every !== 'week' && every !== 'month') invalid('every');
  const allowed = [
    'every',
    'timeZone',
    every === 'hour' ? 'minute' : 'time',
    ...(every === 'week' ? ['days'] : every === 'month' ? ['day'] : []),
  ];
  for (const key of Object.keys(s)) {
    if (!allowed.includes(key)) invalid(['minute', 'time', 'day', 'days'].includes(key) ? key : 'extra');
  }
  if (every === 'hour') return { every, timeZone, minute: integer(s.minute, 0, 59, 'minute') };
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) invalid('time');
  if (every === 'day') return { every, timeZone, time };
  if (every === 'month') return { every, timeZone, time, day: integer(s.day, 1, 31, 'day') };
  if (!Array.isArray(s.days) || !s.days.length || s.days.length > 7) invalid('days');
  const days = s.days.map((d) => integer(d, 1, 7, 'days'));
  if (days.some((d, i) => i && d <= days[i - 1]!)) invalid('days');
  return { every, timeZone, time, days };
}
export function parseSchedule(value: unknown, options: { forms: readonly Schedule['every'][] }): Schedule {
  try {
    const s = readSchedule(value);
    if (
      !Array.isArray(options?.forms) ||
      options.forms.some((f: Schedule['every']) => !forms.includes(f)) ||
      !options.forms.includes(s.every)
    )
      invalid('every');
    return s;
  } catch (e) {
    if (e instanceof StoredScheduleError) throw new HttpError(400, e.message);
    throw e;
  }
}
const minute = 60000,
  day = 86400000;
function valid(date: Date) {
  if (
    !(date instanceof Date) ||
    !Number.isFinite(+date) ||
    date.getUTCFullYear() < 1970 ||
    date.getUTCFullYear() > 2100
  )
    throw RangeError('Date out of range');
}
function local(zone: string, ms: number) {
  return Date.parse(format(zone).format(ms).replace(' ', 'T') + 'Z');
}
type Note = 'first-of-two' | 'moved' | 'short-month' | null;
function following(s: Schedule, after: Date): { at: Date; note: Note } {
  valid(after);
  const zone = s.timeZone;
  if (s.every === 'hour') {
    const start = Math.floor(+after / minute) * minute;
    for (let i = 1; i <= 25 * 60; i++) {
      const ms = start + i * minute;
      const wall = local(zone, ms);
      if (new Date(wall).getUTCMinutes() === s.minute) {
        const other = wall - (local(zone, ms + day) - (ms + day));
        return { at: new Date(ms), note: other > ms && local(zone, other) === wall ? 'first-of-two' : null };
      }
    }
  } else {
    const start = Math.floor(local(zone, +after) / day) * day;
    const limit = { day: 2, week: 8, month: 32 }[s.every];
    for (let i = -1; i <= limit; i++) {
      const date = new Date(start + i * day);
      if (s.every === 'week' && !s.days.includes(date.getUTCDay() || 7)) continue;
      let note: Note = null;
      if (s.every === 'month' && s.day !== date.getUTCDate()) {
        if (s.day < date.getUTCDate() || new Date(+date + day).getUTCDate() !== 1) continue;
        note = 'short-month';
      }
      const wall = +date + (Number(s.time.slice(0, 2)) * 60 + Number(s.time.slice(3))) * minute;
      const earlier = wall - (local(zone, wall - day) - (wall - day));
      const later = wall - (local(zone, wall + day) - (wall + day));
      const matches = [...new Set([earlier, later])].filter((ms) => local(zone, ms) === wall);
      const ms = matches.length ? Math.min(...matches) : earlier;
      if (ms > +after)
        return { at: new Date(ms), note: matches.length === 2 ? 'first-of-two' : matches.length ? note : 'moved' };
    }
  }
  throw RangeError('No next run');
}
export function nextRun(schedule: Schedule, after: Date) {
  return following(schedule, after).at;
}
export function nextRuns(schedule: Schedule, after: Date, n: number) {
  if (!Number.isInteger(n) || n < 1 || n > 10) throw RangeError('Invalid count');
  let cursor = after;
  return Array.from({ length: n }, () => {
    const { at, note } = following(schedule, cursor);
    cursor = at;
    const wall = local(schedule.timeZone, +at);
    const offset = Math.round((wall - +at) / minute);
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      at: at.toISOString(),
      local:
        new Date(wall).toISOString().slice(0, 19) +
        (offset < 0 ? '-' : '+') +
        pad(Math.floor(Math.abs(offset) / 60)) +
        ':' +
        pad(Math.abs(offset) % 60),
      note,
    };
  });
}
export function catchUp(schedule: Schedule, planned: Date, now: Date, { maxAgeMs }: { maxAgeMs: number }) {
  valid(planned);
  valid(now);
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0 || maxAgeMs > day * 7) throw RangeError('Invalid maximum age');
  let next = planned;
  let missed = 0;
  let run: Date | null = null;
  if (planned > now) return { run, missed, next };
  const oldest = +now - maxAgeMs;
  while (+next < oldest && missed < 1000) {
    missed++;
    next = nextRun(schedule, next);
  }
  if (+next < oldest) next = nextRun(schedule, new Date(oldest - 1));
  while (next <= now) {
    if (run) missed = Math.min(1000, missed + 1);
    run = next;
    next = nextRun(schedule, next);
  }
  return { run, missed, next };
}
