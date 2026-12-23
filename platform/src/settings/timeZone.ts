// The dashboard's time zone: none, or one the install offers, spelled as in its list.
import type { Install } from './index.js';

export const key = 'timeZone';

export function accepts(value: unknown, install: Install): boolean {
  return value === null || (typeof value === 'string' && install.timeZones.includes(value));
}
