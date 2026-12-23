// The dashboard's refresh interval (plan 2.3). Not in this release: only "none" can be saved.
export const key = 'refresh';

export function accepts(value: unknown): boolean {
  return value === null;
}
