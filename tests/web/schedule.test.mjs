// The schedule form's pure parts (plan 4.4 package 1): form state to and from a schedule, and its words.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCHEDULE_FORMS, defaultScheduleForm, formToSchedule, scheduleToForm, scheduleWords } from '../../web/client/src/components/schedule.js';

test('the four forms, in order', () => {
  assert.deepEqual(SCHEDULE_FORMS, ['hour', 'day', 'week', 'month']);
});

test('form to schedule: only the fields of its every, numbers as numbers', () => {
  assert.deepEqual(formToSchedule({ every: 'hour', minute: '15', time: '09:00', days: [1], day: '1', timeZone: 'UTC' }),
    { every: 'hour', minute: 15, timeZone: 'UTC' });
  assert.deepEqual(formToSchedule({ every: 'day', minute: '15', time: '09:00', days: [1], day: '1', timeZone: 'Europe/Berlin' }),
    { every: 'day', time: '09:00', timeZone: 'Europe/Berlin' });
  assert.deepEqual(formToSchedule({ every: 'week', time: '09:00', days: [5, 1, 3, 1], timeZone: 'UTC' }),
    { every: 'week', days: [1, 3, 5], time: '09:00', timeZone: 'UTC' });
  assert.deepEqual(formToSchedule({ every: 'month', day: '31', time: '09:00', timeZone: 'UTC' }),
    { every: 'month', day: 31, time: '09:00', timeZone: 'UTC' });
});

test('form to schedule: refuses an unknown form, a non-number and an empty zone', () => {
  assert.throws(() => formToSchedule({ every: 'year', timeZone: 'UTC' }), TypeError);
  assert.throws(() => formToSchedule({ every: 'hour', minute: '15x', timeZone: 'UTC' }), TypeError);
  assert.throws(() => formToSchedule({ every: 'hour', minute: 1.5, timeZone: 'UTC' }), TypeError);
  assert.throws(() => formToSchedule({ every: 'day', time: '09:00', timeZone: ' ' }), TypeError);
  assert.throws(() => formToSchedule({ every: 'week', days: [], time: '09:00', timeZone: 'UTC' }), TypeError);
});

test('schedule to form: every field present, numbers as text, days copied', () => {
  assert.deepEqual(scheduleToForm({ every: 'hour', minute: 15, timeZone: 'UTC' }),
    { every: 'hour', minute: '15', time: '09:00', days: [1, 2, 3, 4, 5], day: '1', timeZone: 'UTC' });
  const week = { every: 'week', days: [1, 2, 3, 4, 5], time: '09:00', timeZone: 'Europe/Berlin' };
  assert.deepEqual(scheduleToForm(week).days, [1, 2, 3, 4, 5]);
  assert.notEqual(scheduleToForm(week).days, week.days);
});

test('round trips: schedule to form to schedule, and form to schedule to form', () => {
  const schedules = [
    { every: 'hour', minute: 0, timeZone: 'UTC' },
    { every: 'day', time: '09:00', timeZone: 'Europe/Berlin' },
    { every: 'week', days: [6, 7], time: '18:30', timeZone: 'America/New_York' },
    { every: 'month', day: 31, time: '00:00', timeZone: 'Asia/Kathmandu' },
  ];
  for (const schedule of schedules) assert.deepEqual(formToSchedule(scheduleToForm(schedule)), schedule, JSON.stringify(schedule));
  assert.deepEqual(scheduleToForm(formToSchedule(defaultScheduleForm())), defaultScheduleForm());
});

test('the default form: daily at 09:00 UTC', () => {
  assert.deepEqual(defaultScheduleForm(), { every: 'day', minute: '0', time: '09:00', days: [1, 2, 3, 4, 5], day: '1', timeZone: 'UTC' });
  assert.deepEqual(formToSchedule(defaultScheduleForm()), { every: 'day', time: '09:00', timeZone: 'UTC' });
});

test('the words: each form', () => {
  assert.equal(scheduleWords({ every: 'hour', minute: 15, timeZone: 'UTC' }), 'Every hour at minute 15, UTC');
  assert.equal(scheduleWords({ every: 'day', time: '09:00', timeZone: 'Europe/Berlin' }), 'Every day at 09:00, Europe/Berlin');
  assert.equal(scheduleWords({ every: 'week', days: [1, 2, 3, 4, 5], time: '09:00', timeZone: 'Europe/Berlin' }), 'Every weekday at 09:00, Europe/Berlin');
  assert.equal(scheduleWords({ every: 'week', days: [6, 7], time: '09:00', timeZone: 'UTC' }), 'Every weekend at 09:00, UTC');
  assert.equal(scheduleWords({ every: 'week', days: [1, 2, 3, 4, 5, 6, 7], time: '09:00', timeZone: 'UTC' }), 'Every day at 09:00, UTC');
  assert.equal(scheduleWords({ every: 'week', days: [1], time: '09:00', timeZone: 'UTC' }), 'Every Monday at 09:00, UTC');
  assert.equal(scheduleWords({ every: 'week', days: [1, 3, 5], time: '09:00', timeZone: 'UTC' }), 'Every Monday, Wednesday and Friday at 09:00, UTC');
  assert.equal(scheduleWords({ every: 'week', days: [2, 4], time: '09:00', timeZone: 'UTC' }), 'Every Tuesday and Thursday at 09:00, UTC');
  assert.equal(scheduleWords({ every: 'month', day: 1, time: '09:00', timeZone: 'UTC' }), 'On the 1st of every month at 09:00, UTC');
  assert.equal(scheduleWords({ every: 'month', day: 22, time: '09:00', timeZone: 'UTC' }), 'On the 22nd of every month at 09:00, UTC');
  assert.equal(scheduleWords({ every: 'month', day: 31, time: '09:00', timeZone: 'UTC' }), 'On the 31st of every month (last day of shorter months) at 09:00, UTC');
});

test('the words: unsorted days are named in week order; an unknown form throws', () => {
  assert.equal(scheduleWords({ every: 'week', days: [5, 1], time: '09:00', timeZone: 'UTC' }), 'Every Monday and Friday at 09:00, UTC');
  assert.throws(() => scheduleWords({ every: 'year', timeZone: 'UTC' }), TypeError);
  assert.throws(() => scheduleWords(null), TypeError);
});
