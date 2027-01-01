import { GRANULARITIES } from '../format.js';

export const previewLimit = 10;
export const defaultInterval = 'month';

export function previewChoices(view, members, cubes) {
  const queryable = item => item.public !== false && item.isVisible !== false &&
    item.visible !== false && item.queryable !== false;
  const cube = cubes.find(c => c.name === view && queryable(c));
  const inView = name => typeof name === 'string' && name.startsWith(view + '.') &&
    name.length > view.length + 1 && !name.slice(view.length + 1).includes('.');
  const pairs = members.filter(pair => inView(pair?.draft) && inView(pair.live));

  function available(fields = [], allowTime = false) {
    const byName = new Map(fields.filter(field =>
      queryable(field) && !field.synthetic && (allowTime || field.type !== 'time')
    ).map(field => [field.name, field]));
    return pairs.filter(pair => byName.has(pair.live)).map(({ draft, live }) =>
      byName.get(live).type === 'time' ? { draft, live, time: true } : { draft, live });
  }

  return {
    measures: available(cube?.measures),
    dimensions: available(cube?.dimensions, true),
  };
}

export function previewSelection({ measures, dimensions }, measure, group = '', granularity = defaultInterval) {
  const metric = measures.find(pair => pair.draft === measure);
  const dimension = dimensions.find(pair => pair.draft === group);
  if (!metric || (group !== '' && !dimension) || !GRANULARITIES.includes(granularity)) return null;
  const time = dimension?.time;
  const column = time ? {
    draft: `${dimension.draft} (${granularity})`,
    live: `${dimension.live}.${granularity}`,
    granularity,
  } : dimension;
  return {
    columns: column ? [column, metric] : [metric],
    query: {
      measures: [metric.live],
      dimensions: dimension && !time ? [dimension.live] : [],
      ...(time && { timeDimensions: [{ dimension: dimension.live, granularity }] }),
      ...(dimension && { order: { [dimension.live]: time ? 'desc' : 'asc' } }),
      timezone: 'UTC',
      limit: previewLimit,
    },
  };
}
