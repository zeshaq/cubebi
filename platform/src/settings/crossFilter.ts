// Cross-filtering between the widgets of a dashboard (plan 2.4). Not in this release: only "off" can be saved.
export const key = 'crossFilter';

export function accepts(value: unknown): boolean {
  return value === false;
}
