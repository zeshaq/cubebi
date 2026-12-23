import { describe, expect, it } from 'vitest';
import { HttpError } from '../src/errors.js';
import { StoredScheduleError, catchUp, nextRun, nextRuns, parseSchedule, readSchedule } from '../src/schedule.js';
import type { Schedule } from '../src/schedule.js';

const ALL_FORMS = ['hour', 'day', 'week', 'month'] as const;
const d = (iso: string): Date => new Date(iso);
const parse = (value: unknown, forms: readonly string[] = ALL_FORMS): Schedule =>
  parseSchedule(value, { forms: forms as never });

const hour = (minute: number, timeZone = 'UTC'): Schedule => ({ every: 'hour', minute, timeZone });
const day = (time: string, timeZone = 'UTC'): Schedule => ({ every: 'day', time, timeZone });
const week = (days: number[], time: string, timeZone = 'UTC'): Schedule => ({ every: 'week', days, time, timeZone });
const month = (dayOfMonth: number, time: string, timeZone = 'UTC'): Schedule => ({
  every: 'month',
  day: dayOfMonth,
  time,
  timeZone,
});

function bad400(fn: () => unknown, field?: string, secret?: string): HttpError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(HttpError);
    const error = e as HttpError;
    expect(error.status).toBe(400);
    if (field !== undefined) expect(error.message).toContain(field);
    if (secret) expect(error.message).not.toContain(secret);
    return error;
  }
  throw new Error('the value was accepted');
}

function storedBad(fn: () => unknown, field?: string, secret?: string): StoredScheduleError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(StoredScheduleError);
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(HttpError);
    const error = e as StoredScheduleError;
    if (field !== undefined) {
      expect(error.field).toBe(field);
      expect(error.message).toContain(field);
    }
    if (secret) expect(error.message).not.toContain(secret);
    return error;
  }
  throw new Error('the value was accepted');
}

describe('parseSchedule accepts the four forms', () => {
  it('hour, with boundary minutes', () => {
    expect(parse({ every: 'hour', minute: 0, timeZone: 'UTC' })).toEqual({ every: 'hour', minute: 0, timeZone: 'UTC' });
    expect(parse({ every: 'hour', minute: 59, timeZone: 'Europe/Berlin' })).toEqual({
      every: 'hour',
      minute: 59,
      timeZone: 'Europe/Berlin',
    });
  });

  it('day, with boundary times', () => {
    expect(parse({ every: 'day', time: '00:00', timeZone: 'UTC' })).toEqual({
      every: 'day',
      time: '00:00',
      timeZone: 'UTC',
    });
    expect(parse({ every: 'day', time: '23:59', timeZone: 'Asia/Tokyo' })).toEqual({
      every: 'day',
      time: '23:59',
      timeZone: 'Asia/Tokyo',
    });
  });

  it('week, Monday to Sunday', () => {
    expect(parse({ every: 'week', days: [1, 3, 5], time: '09:00', timeZone: 'UTC' })).toEqual({
      every: 'week',
      days: [1, 3, 5],
      time: '09:00',
      timeZone: 'UTC',
    });
    expect(parse({ every: 'week', days: [7], time: '09:00', timeZone: 'UTC' }).every).toBe('week');
  });

  it('month, with boundary days', () => {
    expect(parse({ every: 'month', day: 1, time: '09:00', timeZone: 'UTC' })).toHaveProperty('day', 1);
    expect(parse({ every: 'month', day: 31, time: '09:00', timeZone: 'UTC' })).toHaveProperty('day', 31);
  });

  it('keeps exactly the keys of the form', () => {
    expect(Object.keys(parse({ every: 'hour', minute: 15, timeZone: 'UTC' })).sort()).toEqual([
      'every',
      'minute',
      'timeZone',
    ]);
    expect(Object.keys(parse({ every: 'week', days: [1], time: '09:00', timeZone: 'UTC' })).sort()).toEqual([
      'days',
      'every',
      'time',
      'timeZone',
    ]);
  });

  it('respects the forms the caller allows', () => {
    expect(parse({ every: 'day', time: '09:00', timeZone: 'UTC' }, ['day', 'week', 'month']).every).toBe('day');
    expect(parse({ every: 'hour', minute: 0, timeZone: 'UTC' }, ['hour']).every).toBe('hour');
    bad400(() => parse({ every: 'hour', minute: 0, timeZone: 'UTC' }, ['day', 'week', 'month']), 'every');
    bad400(() => parse({ every: 'month', day: 15, time: '09:00', timeZone: 'UTC' }, ['day', 'week']), 'every');
  });
});

describe('parseSchedule time zones', () => {
  it.each([
    ['UTC', 'UTC'],
    ['Europe/Berlin', 'Europe/Berlin'],
    ['europe/berlin', 'Europe/Berlin'],
    ['AMERICA/NEW_YORK', 'America/New_York'],
    ['Asia/Kolkata', 'Asia/Kolkata'],
    ['asia/KOLKATA', 'asia/KOLKATA'],
  ])('stores %s as %s', (given, stored) => {
    expect(parse({ every: 'day', time: '09:00', timeZone: given }).timeZone).toBe(stored);
  });

  it.each([
    ['lower-case UTC', 'utc'],
    ['missing', undefined],
    ['empty', ''],
    ['no slash', 'Berlin'],
    ['trailing space', 'Europe/Berlin '],
    ['leading space', ' Europe/Berlin'],
    ['unknown zone', 'Secret/ZoneXYZ'],
    ['positive offset', '+02:00'],
    ['negative offset', '-05:00'],
    ['short name', 'EST'],
    ['GMT offset', 'GMT+02:00'],
    ['UTC offset', 'UTC+01:00'],
    ['Etc/', 'Etc/GMT+5'],
    ['Etc/ in lower case', 'etc/GMT+5'],
    ['Etc/ in upper case', 'ETC/GMT-3'],
    ['Etc/UTC', 'Etc/UTC'],
    ['over 64 characters', `Europe/${'x'.repeat(58)}`],
    ['a number', 42],
    ['null', null],
  ])('refuses %s with 400 naming timeZone, never the value', (_label, timeZone) => {
    bad400(
      () => parse({ every: 'day', time: '09:00', timeZone }),
      'timeZone',
      typeof timeZone === 'string' ? timeZone : undefined,
    );
  });
});

describe('parseSchedule refuses bad forms', () => {
  it.each([
    ['not an object: null', null, undefined],
    ['not an object: a string', 'day', undefined],
    ['not an object: a list', [], undefined],
    ['not an object: a number', 42, undefined],
    ['missing every', { timeZone: 'UTC' }, 'every'],
    ['unknown every', { every: 'cron', minute: 0, timeZone: 'UTC' }, 'every'],
    ['every not a string', { every: 1, minute: 0, timeZone: 'UTC' }, 'every'],
    ['missing timeZone', { every: 'hour', minute: 0 }, 'timeZone'],
    ['hour: minute -1', { every: 'hour', minute: -1, timeZone: 'UTC' }, 'minute'],
    ['hour: minute 60', { every: 'hour', minute: 60, timeZone: 'UTC' }, 'minute'],
    ['hour: minute fractional', { every: 'hour', minute: 1.5, timeZone: 'UTC' }, 'minute'],
    ['hour: minute as text', { every: 'hour', minute: '30', timeZone: 'UTC' }, 'minute'],
    ['hour: minute missing', { every: 'hour', timeZone: 'UTC' }, 'minute'],
    ['hour: extra time', { every: 'hour', minute: 0, time: '09:00', timeZone: 'UTC' }, 'time'],
    ['hour: extra key', { every: 'hour', minute: 0, timeZone: 'UTC', extra: 1 }, 'extra'],
    ['day: time missing', { every: 'day', timeZone: 'UTC' }, 'time'],
    ['day: time not zero-padded', { every: 'day', time: '9:00', timeZone: 'UTC' }, 'time'],
    ['day: hour 24', { every: 'day', time: '24:00', timeZone: 'UTC' }, 'time'],
    ['day: minute 60', { every: 'day', time: '12:60', timeZone: 'UTC' }, 'time'],
    ['day: with seconds', { every: 'day', time: '12:00:00', timeZone: 'UTC' }, 'time'],
    ['day: not a time', { every: 'day', time: 'SecretTimeXYZ', timeZone: 'UTC' }, 'time'],
    ['day: time not a string', { every: 'day', time: 900, timeZone: 'UTC' }, 'time'],
    ['day: extra minute', { every: 'day', time: '09:00', minute: 0, timeZone: 'UTC' }, 'minute'],
    ['week: days empty', { every: 'week', days: [], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: day 0', { every: 'week', days: [0], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: day 8', { every: 'week', days: [8], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: repeated day', { every: 'week', days: [1, 1], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: unsorted days', { every: 'week', days: [3, 1], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: fractional day', { every: 'week', days: [1.5], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: day as text', { every: 'week', days: ['1'], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: days missing', { every: 'week', time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: days not a list', { every: 'week', days: 1, time: '09:00', timeZone: 'UTC' }, 'days'],
    ['week: extra day', { every: 'week', days: [1], day: 1, time: '09:00', timeZone: 'UTC' }, 'day'],
    ['month: day 0', { every: 'month', day: 0, time: '09:00', timeZone: 'UTC' }, 'day'],
    ['month: day 32', { every: 'month', day: 32, time: '09:00', timeZone: 'UTC' }, 'day'],
    ['month: day fractional', { every: 'month', day: 1.5, time: '09:00', timeZone: 'UTC' }, 'day'],
    ['month: day as text', { every: 'month', day: '15', time: '09:00', timeZone: 'UTC' }, 'day'],
    ['month: day missing', { every: 'month', time: '09:00', timeZone: 'UTC' }, 'day'],
    ['month: extra days', { every: 'month', day: 15, days: [1], time: '09:00', timeZone: 'UTC' }, 'days'],
  ])('%s with 400 naming the field', (_label, value, field) => {
    bad400(() => parse(value), field);
  });

  it('never echoes a bad value in the 400', () => {
    bad400(() => parse({ every: 'day', time: '99:99', timeZone: 'UTC' }), 'time', '99:99');
    bad400(() => parse({ every: 'day', time: '09:00', timeZone: 'Secret/ZoneXYZ' }), 'timeZone', 'Secret/ZoneXYZ');
  });

  it.each([
    ['no options', undefined],
    ['empty options', {}],
    ['forms empty', { forms: [] }],
    ['forms not a list', { forms: 'day' }],
    ['forms with an unknown form', { forms: ['cron'] }],
    ['forms with a non-string', { forms: [42] }],
    ['forms null', { forms: null }],
  ])('refuses %s with 400', (_label, options) => {
    bad400(() => parseSchedule({ every: 'day', time: '09:00', timeZone: 'UTC' }, options as never));
  });
});

describe('readSchedule', () => {
  it('reads every form, including hour', () => {
    expect(readSchedule({ every: 'hour', minute: 15, timeZone: 'UTC' })).toEqual({
      every: 'hour',
      minute: 15,
      timeZone: 'UTC',
    });
    expect(readSchedule({ every: 'week', days: [2, 4], time: '09:00', timeZone: 'Europe/Berlin' }).every).toBe('week');
  });

  it('round-trips what parseSchedule returned through JSON', () => {
    for (const value of [
      { every: 'hour', minute: 15, timeZone: 'Europe/Berlin' },
      { every: 'day', time: '09:00', timeZone: 'UTC' },
      { every: 'week', days: [1, 3, 5], time: '09:00', timeZone: 'America/New_York' },
      { every: 'month', day: 31, time: '09:00', timeZone: 'Asia/Kolkata' },
    ]) {
      const parsed = parse(value);
      expect(readSchedule(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    }
  });

  it('reads a row whose zone arrives merged in as { ...form, timeZone }', () => {
    const form = { every: 'day', time: '09:00' };
    expect(readSchedule({ ...form, timeZone: 'europe/berlin' })).toEqual({
      every: 'day',
      time: '09:00',
      timeZone: 'Europe/Berlin',
    });
  });

  it.each([
    ['null', null, undefined],
    ['a string', 'day', undefined],
    ['a list', [{ every: 'day', time: '09:00', timeZone: 'UTC' }], undefined],
    ['a number', 42, undefined],
    ['minute 60', { every: 'hour', minute: 60, timeZone: 'UTC' }, 'minute'],
    ['time 24:00', { every: 'day', time: '24:00', timeZone: 'UTC' }, 'time'],
    ['unsorted days', { every: 'week', days: [3, 1], time: '09:00', timeZone: 'UTC' }, 'days'],
    ['day 32', { every: 'month', day: 32, time: '09:00', timeZone: 'UTC' }, 'day'],
    ['no timeZone', { every: 'day', time: '09:00' }, 'timeZone'],
    ['Etc/ zone', { every: 'day', time: '09:00', timeZone: 'Etc/GMT+5' }, 'timeZone'],
    ['extra key', { every: 'day', time: '09:00', timeZone: 'UTC', extra: 1 }, 'extra'],
    ['unknown every', { every: 'cron', timeZone: 'UTC' }, 'every'],
  ])('refuses %s with StoredScheduleError, never an HttpError', (_label, value, field) => {
    storedBad(() => readSchedule(value), field);
  });

  it('never echoes a bad stored value', () => {
    storedBad(
      () => readSchedule({ every: 'day', time: '09:00', timeZone: 'Secret/ZoneXYZ' }),
      'timeZone',
      'Secret/ZoneXYZ',
    );
  });
});

describe('nextRun', () => {
  it('hour: first run strictly after, as a Date, leaving after untouched', () => {
    const after = d('2026-01-01T10:14:00Z');
    const result = nextRun(hour(15), after);
    expect(result).toBeInstanceOf(Date);
    expect(result.toISOString()).toBe('2026-01-01T10:15:00.000Z');
    expect(after.toISOString()).toBe('2026-01-01T10:14:00.000Z');
    expect(nextRun(hour(15), d('2026-01-01T10:15:00Z')).toISOString()).toBe('2026-01-01T11:15:00.000Z');
    expect(nextRun(hour(15), d('2026-01-01T10:15:30Z')).toISOString()).toBe('2026-01-01T11:15:00.000Z');
    expect(nextRun(hour(0), d('2026-01-01T23:00:00Z')).toISOString()).toBe('2026-01-02T00:00:00.000Z');
  });

  it('day: same day before the time, next day at or after it', () => {
    expect(nextRun(day('09:00'), d('2026-01-01T08:59:00Z')).toISOString()).toBe('2026-01-01T09:00:00.000Z');
    expect(nextRun(day('09:00'), d('2026-01-01T09:00:00Z')).toISOString()).toBe('2026-01-02T09:00:00.000Z');
    expect(nextRun(day('09:00'), d('2026-01-01T09:00:01Z')).toISOString()).toBe('2026-01-02T09:00:00.000Z');
  });

  it('day: follows the zone offset across a clock change', () => {
    expect(nextRun(day('09:00', 'Europe/Berlin'), d('2026-03-28T08:00:00Z')).toISOString()).toBe(
      '2026-03-29T07:00:00.000Z',
    );
    expect(nextRun(day('09:00', 'Europe/Berlin'), d('2026-10-24T07:00:00Z')).toISOString()).toBe(
      '2026-10-25T08:00:00.000Z',
    );
  });

  it('week: 1 is Monday, only the listed days', () => {
    expect(nextRun(week([1, 3, 5], '09:00'), d('2026-01-05T09:00:00Z')).toISOString()).toBe('2026-01-07T09:00:00.000Z');
    expect(nextRun(week([1, 3, 5], '09:00'), d('2026-01-09T10:00:00Z')).toISOString()).toBe('2026-01-12T09:00:00.000Z');
    expect(nextRun(week([7], '09:00'), d('2026-01-11T08:00:00Z')).toISOString()).toBe('2026-01-11T09:00:00.000Z');
  });

  it('month: day 31 falls on the last day of a shorter month', () => {
    expect(nextRun(month(31, '09:00'), d('2026-01-30T12:00:00Z')).toISOString()).toBe('2026-01-31T09:00:00.000Z');
    expect(nextRun(month(31, '09:00'), d('2026-01-31T09:00:00Z')).toISOString()).toBe('2026-02-28T09:00:00.000Z');
    expect(nextRun(month(31, '09:00'), d('2026-02-28T09:00:00Z')).toISOString()).toBe('2026-03-31T09:00:00.000Z');
    expect(nextRun(month(31, '09:00'), d('2026-03-31T09:00:00Z')).toISOString()).toBe('2026-04-30T09:00:00.000Z');
    expect(nextRun(month(31, '09:00'), d('2028-02-27T12:00:00Z')).toISOString()).toBe('2028-02-29T09:00:00.000Z');
    expect(nextRun(month(30, '09:00'), d('2026-01-31T09:00:00Z')).toISOString()).toBe('2026-02-28T09:00:00.000Z');
  });

  it('day: a time in the spring gap moves by the gap, with the pre-gap offset', () => {
    expect(nextRun(day('02:30', 'Europe/Berlin'), d('2026-03-28T12:00:00Z')).toISOString()).toBe(
      '2026-03-29T01:30:00.000Z',
    );
    expect(nextRun(day('02:30', 'America/New_York'), d('2026-03-07T12:00:00Z')).toISOString()).toBe(
      '2026-03-08T07:30:00.000Z',
    );
    expect(nextRun(week([7], '02:30', 'Europe/Berlin'), d('2026-03-28T12:00:00Z')).toISOString()).toBe(
      '2026-03-29T01:30:00.000Z',
    );
  });

  it('day: a time in the autumn fold takes the earlier occurrence only', () => {
    expect(nextRun(day('02:30', 'Europe/Berlin'), d('2026-10-24T12:00:00Z')).toISOString()).toBe(
      '2026-10-25T00:30:00.000Z',
    );
    expect(nextRun(day('02:30', 'Europe/Berlin'), d('2026-10-25T00:30:00Z')).toISOString()).toBe(
      '2026-10-26T01:30:00.000Z',
    );
    expect(nextRun(day('02:30', 'Europe/Berlin'), d('2026-10-25T01:30:00Z')).toISOString()).toBe(
      '2026-10-26T01:30:00.000Z',
    );
  });

  it('hour: takes each real hour, including both fold occurrences and skipping the gap', () => {
    expect(nextRun(hour(30, 'Europe/Berlin'), d('2026-10-25T00:00:00Z')).toISOString()).toBe(
      '2026-10-25T00:30:00.000Z',
    );
    expect(nextRun(hour(30, 'Europe/Berlin'), d('2026-10-25T00:30:00Z')).toISOString()).toBe(
      '2026-10-25T01:30:00.000Z',
    );
    expect(nextRun(hour(30, 'Europe/Berlin'), d('2026-03-29T00:30:00Z')).toISOString()).toBe(
      '2026-03-29T01:30:00.000Z',
    );
  });

  it('refuses invalid and out-of-range moments with RangeError', () => {
    expect(() => nextRun(day('09:00'), new Date('not a date'))).toThrow(RangeError);
    expect(() => nextRun(day('09:00'), d('1969-12-31T23:59:59Z'))).toThrow(RangeError);
    expect(() => nextRun(day('09:00'), d('2101-01-01T00:00:00Z'))).toThrow(RangeError);
    expect(nextRun(hour(0), d('1970-01-01T00:00:00Z')).toISOString()).toBe('1970-01-01T01:00:00.000Z');
  });
});

describe('nextRuns', () => {
  it('gives ISO at in UTC and local with offset, strictly increasing', () => {
    const entries = nextRuns(day('09:00', 'Europe/Berlin'), d('2026-01-01T12:00:00Z'), 2);
    expect(entries).toEqual([
      { at: '2026-01-02T08:00:00.000Z', local: '2026-01-02T09:00:00+01:00', note: null },
      { at: '2026-01-03T08:00:00.000Z', local: '2026-01-03T09:00:00+01:00', note: null },
    ]);
    expect(nextRuns(day('09:00'), d('2026-01-01T12:00:00Z'), 1)).toEqual([
      { at: '2026-01-02T09:00:00.000Z', local: '2026-01-02T09:00:00+00:00', note: null },
    ]);
    expect(nextRuns(day('09:00', 'Europe/Berlin'), d('2026-07-01T12:00:00Z'), 1)[0]).toEqual({
      at: '2026-07-02T07:00:00.000Z',
      local: '2026-07-02T09:00:00+02:00',
      note: null,
    });
    const many = nextRuns(hour(15), d('2026-01-01T00:00:00Z'), 10);
    expect(many).toHaveLength(10);
    expect(many.map((e) => e.at)).toEqual([
      '2026-01-01T00:15:00.000Z',
      '2026-01-01T01:15:00.000Z',
      '2026-01-01T02:15:00.000Z',
      '2026-01-01T03:15:00.000Z',
      '2026-01-01T04:15:00.000Z',
      '2026-01-01T05:15:00.000Z',
      '2026-01-01T06:15:00.000Z',
      '2026-01-01T07:15:00.000Z',
      '2026-01-01T08:15:00.000Z',
      '2026-01-01T09:15:00.000Z',
    ]);
  });

  it('marks a gap run moved, with the wall clock it actually runs at', () => {
    const entries = nextRuns(day('02:30', 'Europe/Berlin'), d('2026-03-28T12:00:00Z'), 2);
    expect(entries[0]).toEqual({ at: '2026-03-29T01:30:00.000Z', local: '2026-03-29T03:30:00+02:00', note: 'moved' });
    expect(entries[1]).toEqual({ at: '2026-03-30T00:30:00.000Z', local: '2026-03-30T02:30:00+02:00', note: null });
  });

  it('marks a repeated time, repeating only the hourly form', () => {
    const entries = nextRuns(day('02:30', 'Europe/Berlin'), d('2026-10-24T12:00:00Z'), 3);
    expect(entries).toEqual([
      { at: '2026-10-25T00:30:00.000Z', local: '2026-10-25T02:30:00+02:00', note: 'first-of-two' },
      { at: '2026-10-26T01:30:00.000Z', local: '2026-10-26T02:30:00+01:00', note: null },
      { at: '2026-10-27T01:30:00.000Z', local: '2026-10-27T02:30:00+01:00', note: null },
    ]);
    const hourly = nextRuns(hour(30, 'Europe/Berlin'), d('2026-10-24T22:30:00Z'), 3);
    expect(hourly.map((e) => e.note)).toEqual([null, 'first-of-two', null]);
    expect(hourly.map((e) => e.at)).toEqual([
      '2026-10-24T23:30:00.000Z',
      '2026-10-25T00:30:00.000Z',
      '2026-10-25T01:30:00.000Z',
    ]);
  });

  it('marks a clamped month run short-month, not the full months', () => {
    const entries = nextRuns(month(31, '09:00'), d('2026-01-30T12:00:00Z'), 3);
    expect(entries).toEqual([
      { at: '2026-01-31T09:00:00.000Z', local: '2026-01-31T09:00:00+00:00', note: null },
      { at: '2026-02-28T09:00:00.000Z', local: '2026-02-28T09:00:00+00:00', note: 'short-month' },
      { at: '2026-03-31T09:00:00.000Z', local: '2026-03-31T09:00:00+00:00', note: null },
    ]);
    expect(nextRuns(month(31, '09:00'), d('2028-02-27T12:00:00Z'), 2)[0]).toEqual({
      at: '2028-02-29T09:00:00.000Z',
      local: '2028-02-29T09:00:00+00:00',
      note: 'short-month',
    });
  });

  it('refuses n outside 1 to 10 and bad moments with RangeError', () => {
    for (const n of [0, 11, -1, 1.5, Number.NaN]) {
      expect(() => nextRuns(day('09:00'), d('2026-01-01T00:00:00Z'), n)).toThrow(RangeError);
    }
    expect(() => nextRuns(day('09:00'), new Date('not a date'), 1)).toThrow(RangeError);
    expect(() => nextRuns(day('09:00'), d('1969-06-01T00:00:00Z'), 1)).toThrow(RangeError);
  });
});

describe('catchUp', () => {
  const HOUR = 3_600_000;
  const DAY = 86_400_000;

  it('planned still to come: no run, nothing missed, next is planned', () => {
    const planned = d('2026-01-02T09:00:00Z');
    const result = catchUp(day('09:00'), planned, d('2026-01-02T08:00:00Z'), { maxAgeMs: 6 * HOUR });
    expect(result.run).toBeNull();
    expect(result.missed).toBe(0);
    expect(result.next).toBeInstanceOf(Date);
    expect(result.next.getTime()).toBe(planned.getTime());
  });

  it('planned at now: run it, next after now', () => {
    const planned = d('2026-01-02T09:00:00Z');
    const result = catchUp(day('09:00'), planned, d('2026-01-02T09:00:00Z'), { maxAgeMs: 6 * HOUR });
    expect(result.run?.toISOString()).toBe('2026-01-02T09:00:00.000Z');
    expect(result.missed).toBe(0);
    expect(result.next.toISOString()).toBe('2026-01-03T09:00:00.000Z');
  });

  it('newest planned moment within maxAgeMs runs; the others are missed', () => {
    const result = catchUp(hour(0), d('2026-01-01T10:00:00Z'), d('2026-01-01T13:30:00Z'), { maxAgeMs: 6 * HOUR });
    expect(result.run?.toISOString()).toBe('2026-01-01T13:00:00.000Z');
    expect(result.missed).toBe(3);
    expect(result.next.toISOString()).toBe('2026-01-01T14:00:00.000Z');
  });

  it('maxAgeMs is inclusive, and a newest moment older than it runs nothing', () => {
    expect(
      catchUp(hour(0), d('2026-01-01T10:00:00Z'), d('2026-01-01T13:30:00Z'), {
        maxAgeMs: 30 * 60_000,
      }).run?.toISOString(),
    ).toBe('2026-01-01T13:00:00.000Z');
    const stale = catchUp(hour(0), d('2026-01-01T10:00:00Z'), d('2026-01-01T13:30:00Z'), { maxAgeMs: 29 * 60_000 });
    expect(stale.run).toBeNull();
    expect(stale.missed).toBe(4);
    expect(stale.next.toISOString()).toBe('2026-01-01T14:00:00.000Z');
  });

  it('counts every missed daily run when the newest is too old', () => {
    const result = catchUp(day('09:00'), d('2026-01-01T09:00:00Z'), d('2026-01-02T16:00:00Z'), { maxAgeMs: 6 * HOUR });
    expect(result.run).toBeNull();
    expect(result.missed).toBe(2);
    expect(result.next.toISOString()).toBe('2026-01-03T09:00:00.000Z');
  });

  it('never counts runs before planned', () => {
    const result = catchUp(hour(0), d('2026-01-01T10:00:00Z'), d('2026-01-01T11:30:00Z'), { maxAgeMs: 7 * DAY });
    expect(result.run?.toISOString()).toBe('2026-01-01T11:00:00.000Z');
    expect(result.missed).toBe(1);
    expect(result.next.toISOString()).toBe('2026-01-01T12:00:00.000Z');
  });

  it('accepts exactly seven days of maxAgeMs', () => {
    const result = catchUp(day('09:00'), d('2026-01-01T09:00:00Z'), d('2026-01-08T09:00:00Z'), { maxAgeMs: 7 * DAY });
    expect(result.run?.toISOString()).toBe('2026-01-08T09:00:00.000Z');
    expect(result.missed).toBe(7);
  });

  it('caps missed at 1,000 after long downtime, still finding the newest run', () => {
    const planned = d('2026-01-01T00:00:00Z');
    const now = new Date(planned.getTime() + 2000 * HOUR + 30 * 60_000);
    const result = catchUp(hour(0), planned, now, { maxAgeMs: HOUR });
    expect(result.run?.getTime()).toBe(planned.getTime() + 2000 * HOUR);
    expect(result.missed).toBe(1000);
    expect(result.next.getTime()).toBeGreaterThan(now.getTime());
  });

  it('follows the zone across a clock change', () => {
    const result = catchUp(day('09:00', 'Europe/Berlin'), d('2026-03-28T08:00:00Z'), d('2026-03-29T12:00:00Z'), {
      maxAgeMs: 6 * HOUR,
    });
    expect(result.run?.toISOString()).toBe('2026-03-29T07:00:00.000Z');
    expect(result.missed).toBe(1);
    expect(result.next.toISOString()).toBe('2026-03-30T07:00:00.000Z');
  });

  it('refuses bad maxAgeMs and bad moments with RangeError', () => {
    const planned = d('2026-01-01T09:00:00Z');
    const now = d('2026-01-01T10:00:00Z');
    for (const maxAgeMs of [0, -1, 7 * DAY + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => catchUp(day('09:00'), planned, now, { maxAgeMs })).toThrow(RangeError);
    }
    expect(() => catchUp(day('09:00'), planned, now, {} as never)).toThrow(RangeError);
    expect(() => catchUp(day('09:00'), new Date('not a date'), now, { maxAgeMs: HOUR })).toThrow(RangeError);
    expect(() => catchUp(day('09:00'), planned, new Date('not a date'), { maxAgeMs: HOUR })).toThrow(RangeError);
    expect(() => catchUp(day('09:00'), d('1969-01-01T09:00:00Z'), now, { maxAgeMs: HOUR })).toThrow(RangeError);
  });
});
