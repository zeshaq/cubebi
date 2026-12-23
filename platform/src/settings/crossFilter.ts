// Cross-filtering between the widgets of a dashboard (plan 2.4).
export const key = 'crossFilter';

export function accepts(value: unknown): boolean {
  return typeof value === 'boolean';
}
