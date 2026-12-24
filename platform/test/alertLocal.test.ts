// The wall clock of a check's planned time in a report's time zone (src/alerts/local.ts).
// localNow gives the text alerts/target.ts works with: "2026-09-15T07:00:00.000", without an offset or "Z".
import { describe, expect, it } from 'vitest';
import { localNow } from '../src/alerts/local.js';

const at = (iso: string) => new Date(iso);

describe('localNow', () => {
  it.each([
    ['2026-09-15T07:00:00.000Z', '2026-09-15T07:00:00.000'],
    ['2026-09-15T07:08:09.123Z', '2026-09-15T07:08:09.123'],
    ['2026-09-15T00:00:00.000Z', '2026-09-15T00:00:00.000'],
    ['2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000'],
  ])('in UTC, %s is %s', (iso, expected) => {
    expect(localNow(at(iso), 'UTC')).toBe(expected);
  });

  it.each([
    ['Asia/Kathmandu', '2026-09-14T18:15:00.000Z', '2026-09-15T00:00:00.000'],
    ['Asia/Kathmandu', '2026-09-14T18:14:59.999Z', '2026-09-14T23:59:59.999'],
    ['Asia/Kathmandu', '2026-09-15T18:15:00.000Z', '2026-09-16T00:00:00.000'],
    ['Pacific/Auckland', '2026-09-14T12:00:00.000Z', '2026-09-15T00:00:00.000'],
  ])('crossing midnight in %s, %s is %s', (timeZone, iso, expected) => {
    expect(localNow(at(iso), timeZone)).toBe(expected);
  });

  it('on the clocks going back in Europe/Berlin, the hour that occurs twice is one wall clock', () => {
    // 2026-10-25, 03:00 CEST becomes 02:00 CET.
    expect(localNow(at('2026-10-25T00:30:00.000Z'), 'Europe/Berlin')).toBe('2026-10-25T02:30:00.000');
    expect(localNow(at('2026-10-25T01:30:00.000Z'), 'Europe/Berlin')).toBe('2026-10-25T02:30:00.000');
    expect(localNow(at('2026-10-25T00:59:59.999Z'), 'Europe/Berlin')).toBe('2026-10-25T02:59:59.999');
    expect(localNow(at('2026-10-25T01:00:00.000Z'), 'Europe/Berlin')).toBe('2026-10-25T02:00:00.000');
    expect(localNow(at('2026-10-25T02:00:00.000Z'), 'Europe/Berlin')).toBe('2026-10-25T03:00:00.000');
  });

  it.each([
    ['Europe/Berlin', '2026-03-29T00:30:00.000Z', '2026-03-29T01:30:00.000'],
    ['Europe/Berlin', '2026-03-29T01:30:00.000Z', '2026-03-29T03:30:00.000'],
    ['America/New_York', '2026-03-08T06:30:00.000Z', '2026-03-08T01:30:00.000'],
    ['America/New_York', '2026-03-08T07:30:00.000Z', '2026-03-08T03:30:00.000'],
  ])('on the clocks going forward in %s, %s is %s, with the skipped hour never shown', (timeZone, iso, expected) => {
    expect(localNow(at(iso), timeZone)).toBe(expected);
  });

  it.each(['', 'not-a-zone', 'Europe/Berlinn', 'America/New_Yorkk', 'Mars/Olympus_Mons'])(
    'refuses the time zone %j',
    (timeZone) => {
      expect(() => localNow(at('2026-09-15T07:00:00.000Z'), timeZone)).toThrow();
    },
  );
});
