import { expect, it } from 'vitest';
import * as flag from '../../src/settings/timeZone.js';

it("is none, or a zone of the install's list as it is spelled there", () => {
  expect(flag.key).toBe('timeZone');
  expect(flag.accepts(null, { timeZones: [] })).toBe(true);
  expect(flag.accepts('UTC', { timeZones: [] })).toBe(false);
  expect(flag.accepts('UTC', { timeZones: ['Europe/Berlin', 'UTC'] })).toBe(true);
  expect(flag.accepts('utc', { timeZones: ['UTC'] })).toBe(false);
  expect(flag.accepts('Asia/Tokyo', { timeZones: ['UTC'] })).toBe(false);
});
