// Build an internal address solely from Cube's link. The destination chooses
// controls after checking access and loading its own dashboard.
import { defaults, formatView, viewModel } from '../dashboard/viewState.js';
import { paramsToConditions } from './links.js';

export function dashboardHref(target, params, meta) {
  const id = target?.id;
  if (!(typeof id === 'string' || Number.isSafeInteger(id)) || !/^[1-9]\d{0,19}$/.test(String(id))) return null;
  if (!Array.isArray(params) || params.length > 10 || !Array.isArray(meta) ||
      params.some(pair => !Array.isArray(pair) || pair.length !== 2 || pair.some(v => typeof v !== 'string'))) return null;
  const { conditions, skipped } = paramsToConditions(params, meta);
  const passed = new Map(conditions.map(c => [c.member, c.values[0]]));
  if (skipped.length || passed.size !== params.length) return null;
  const search = formatView({ ...defaults(), passed }, viewModel(null, meta));
  return search === null ? null : '#/dashboards/' + id + (search ? '?' + search : '');
}
