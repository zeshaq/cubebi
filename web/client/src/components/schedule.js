// The schedule form's pure parts (plan 4.4 package 1): the form's state to and from a schedule of
// platform/src/schedule.ts, and the words for a schedule. No imports and no clock: the next runs always
// come from the server. The form keeps every field at once (as typed, strings for numbers); only the
// fields of its `every` are sent, with exactly the schedule's keys.

const strings = {
  hour: (minute, zone) => `Every hour at minute ${minute}, ${zone}`,
  day: (time, zone) => `Every day at ${time}, ${zone}`,
  weekday: (time, zone) => `Every weekday at ${time}, ${zone}`,
  weekend: (time, zone) => `Every weekend at ${time}, ${zone}`,
  week: (days, time, zone) => `Every ${days} at ${time}, ${zone}`,
  month: (day, time, zone) => `On the ${day} of every month at ${time}, ${zone}`,
  monthShort: (day, time, zone) => `On the ${day} of every month (last day of shorter months) at ${time}, ${zone}`,
  days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  and: ' and ',
  list: ', ',
};

export const SCHEDULE_FORMS = ['hour', 'day', 'week', 'month'];
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [6, 7];
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

function number(value, field) {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  throw new TypeError(`Schedule field ${field} must be a whole number`);
}

function zoneOf(form) {
  if (typeof form.timeZone !== 'string' || !form.timeZone.trim()) throw new TypeError('Schedule field timeZone must be a name');
  return form.timeZone.trim();
}

/** The form's state as a schedule: only the fields of its `every`, numbers as numbers, days sorted without repeats. */
export function formToSchedule(form) {
  if (!form || !SCHEDULE_FORMS.includes(form.every)) throw new TypeError(`Unknown schedule form: ${form?.every}`);
  const timeZone = zoneOf(form);
  if (form.every === 'hour') return { every: 'hour', minute: number(form.minute, 'minute'), timeZone };
  if (form.every === 'week') {
    if (!Array.isArray(form.days) || !form.days.length) throw new TypeError('Schedule field days must be a non-empty list');
    return { every: 'week', days: [...new Set(form.days.map((d) => number(d, 'days')))].sort((a, b) => a - b), time: form.time, timeZone };
  }
  if (form.every === 'month') return { every: 'month', day: number(form.day, 'day'), time: form.time, timeZone };
  return { every: 'day', time: form.time, timeZone };
}

/** A schedule as form state: every field present, numbers as text, days copied. */
export function scheduleToForm(schedule) {
  if (!schedule || !SCHEDULE_FORMS.includes(schedule.every)) throw new TypeError(`Unknown schedule form: ${schedule?.every}`);
  return {
    every: schedule.every,
    minute: String(schedule.minute ?? 0),
    time: schedule.time ?? '09:00',
    days: [...(schedule.days ?? WEEKDAYS)],
    day: String(schedule.day ?? 1),
    timeZone: schedule.timeZone ?? 'UTC',
  };
}

/** The form's starting state: daily at 09:00 UTC. */
export function defaultScheduleForm() {
  return { every: 'day', minute: '0', time: '09:00', days: [...WEEKDAYS], day: '1', timeZone: 'UTC' };
}

const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][((n % 100) > 10 && (n % 100) < 14) ? 0 : Math.min(n % 10, 4)] ?? 'th'}`;
const sameDays = (a, b) => a.length === b.length && a.every((d, i) => d === b[i]);
const joinDays = (days) => {
  const names = days.map((d) => strings.days[d - 1]);
  return names.length === 1 ? names[0] : names.slice(0, -1).join(strings.list) + strings.and + names.at(-1);
};

/** The words for a schedule, as shown on the Jobs page and in the form. */
export function scheduleWords(schedule) {
  if (!schedule || !SCHEDULE_FORMS.includes(schedule.every) || typeof schedule.timeZone !== 'string' || !schedule.timeZone) {
    throw new TypeError(`Unknown schedule form: ${schedule?.every}`);
  }
  const zone = schedule.timeZone;
  if (schedule.every === 'hour') return strings.hour(schedule.minute, zone);
  if (schedule.every === 'day') return strings.day(schedule.time, zone);
  if (schedule.every === 'month') {
    const day = ordinal(schedule.day);
    return schedule.day > 28 ? strings.monthShort(day, schedule.time, zone) : strings.month(day, schedule.time, zone);
  }
  const days = [...schedule.days].sort((a, b) => a - b);
  if (sameDays(days, WEEKDAYS)) return strings.weekday(schedule.time, zone);
  if (sameDays(days, WEEKEND)) return strings.weekend(schedule.time, zone);
  if (sameDays(days, ALL_DAYS)) return strings.day(schedule.time, zone);
  return strings.week(joinDays(days), schedule.time, zone);
}
