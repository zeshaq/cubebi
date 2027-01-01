import { certifiedShape } from '../api/certified.mjs';

export class DraftError extends Error {}
export function check(condition, message) {
  if (!condition) throw new DraftError(message);
}

export function verifyAliasRows(data, { key, countryKey, country, scope, excludeCountry = false }) {
  check(Array.isArray(data), 'Invalid alias result.');
  check(['own', 'all', 'none'].includes(scope), 'Unknown sample scope.');
  if (scope === 'none' || (scope === 'own' && excludeCountry)) {
    check(data.length === 0, 'Unexpected alias rows outside the sample scope.');
    return;
  }
  check(data.length > 0, 'No sample result for the alias.');
  for (const row of data) {
    check(
      row &&
        typeof row === 'object' &&
        !Array.isArray(row) &&
        Object.hasOwn(row, key) &&
        Object.hasOwn(row, countryKey),
      'Invalid alias result row.',
    );
    const value = row[countryKey];
    check(typeof value === 'string' && value.trim(), 'Missing sample country.');
    if (scope === 'own') check(value === country, 'Alias result outside the sample country.');
    if (excludeCountry) check(value !== country, 'Alias result includes the excluded country.');
  }
}

export function verifyGroups(data, expected, example, masked) {
  const { view, dimension, measure } = example;
  const key = view + '.' + dimension;
  const amount = view + '.' + measure;
  check(Array.isArray(data) && data.length === expected.length, 'Group count differs from the warehouse.');
  check(
    data.every((row) => row && typeof row === 'object' && !Array.isArray(row)),
    'Invalid result rows.',
  );
  const rows = data.map((row) => ({ [dimension]: row[key], [measure]: row[amount] }));
  if (!masked) check(!certifiedShape({ rows }, example).length, 'Invalid or duplicate result groups.');
  const groups = new Map(expected.map((row) => [row[dimension], row[measure]]));
  for (const row of data) {
    check(
      Object.keys(row).length === 2 && groups.has(row[key]) && Object.hasOwn(row, amount),
      'Unexpected result columns or group.',
    );
    const value = row[amount];
    const raw = groups.get(row[key]);
    const reference = Number(raw);
    check(raw != null && String(raw).trim() && Number.isFinite(reference), 'Missing reference amount.');
    if (masked) check(value === null, 'A protected measure was visible.');
    else
      check(
        value != null && Math.abs(reference - Number(value)) <= (measure === 'count' ? 0 : 0.05),
        'A result differs from the warehouse.',
      );
    groups.delete(row[key]);
  }
}
