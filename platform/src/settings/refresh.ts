// Seconds between dashboard reads. Omit or save null to disable automatic refresh.
export const key = 'refresh';

export function accepts(value: unknown): boolean {
  return value === null || (typeof value === 'number' && [60, 300, 900, 1800, 3600].includes(value));
}
