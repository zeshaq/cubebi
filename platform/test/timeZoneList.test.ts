import { describe, expect, it } from 'vitest';
import { timeZoneList } from '../src/timeZoneList.js';

const SIXTEEN = [
  'UTC',
  'Europe/Berlin',
  'Europe/Paris',
  'Europe/London',
  'Asia/Tokyo',
  'Asia/Shanghai',
  'Asia/Kolkata',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
  'Pacific/Auckland',
  'Africa/Cairo',
  'America/Sao_Paulo',
  'Asia/Dubai',
];

describe('timeZoneList', () => {
  it('defaults to UTC when the value is missing', () => {
    expect(timeZoneList()).toEqual(['UTC']);
    expect(timeZoneList(undefined)).toEqual(['UTC']);
    expect(timeZoneList()).not.toBe(timeZoneList());
  });

  it('returns the list as given, in order', () => {
    expect(timeZoneList('UTC')).toEqual(['UTC']);
    expect(timeZoneList('Europe/Berlin,UTC,Asia/Tokyo')).toEqual(['Europe/Berlin', 'UTC', 'Asia/Tokyo']);
  });

  it('accepts sixteen zones', () => {
    expect(timeZoneList(SIXTEEN.join(','))).toEqual(SIXTEEN);
  });

  it.each([
    ['seventeen zones', [...SIXTEEN, 'Europe/Madrid'].join(',')],
    ['no UTC', 'Europe/Berlin,Asia/Tokyo'],
    ['only a non-UTC zone', 'Europe/Berlin'],
    ['a duplicate', 'UTC,UTC'],
    ['a duplicate later in the list', 'UTC,Europe/Berlin,Europe/Berlin'],
    ['empty', ''],
    ['only a comma', ','],
    ['a trailing comma', 'UTC,'],
    ['a leading comma', ',UTC'],
    ['an empty entry', 'UTC,,Europe/Berlin'],
    ['a space after a comma', 'UTC, Europe/Berlin'],
    ['a space before a comma', 'UTC ,Europe/Berlin'],
    ['a leading space', ' UTC'],
    ['a trailing space', 'UTC '],
    ['a tab', 'UTC,\tEurope/Berlin'],
    ['a newline', 'UTC\n,Europe/Berlin'],
    ['whitespace inside a name', 'Europe/Ber lin,UTC'],
    ['a positive offset', '+02:00,UTC'],
    ['a negative offset', '-05:00,UTC'],
    ['a bare offset', '02:00,UTC'],
    ['a GMT offset', 'GMT+02:00,UTC'],
    ['a UTC offset', 'UTC+01:00,UTC'],
    ['an unknown zone', 'Europe/Nowhere,UTC'],
    ['a made-up zone', 'Not/AZone,UTC'],
    ['lower-case UTC', 'utc,Europe/Berlin'],
    ['a non-canonical spelling', 'Europe/berlin,UTC'],
  ])('refuses %s with a generic error', (_label, value) => {
    let caught: unknown;
    try {
      timeZoneList(value);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(RangeError);
    expect((caught as Error).message).toBe('invalid CUBEBI_TIME_ZONES');
    if (value) expect((caught as Error).message).not.toContain(value);
  });
});
