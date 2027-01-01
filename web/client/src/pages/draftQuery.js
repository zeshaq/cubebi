export const previewLimit = 10;

export function previewChoices(view, members, cubes) {
  const queryable = item => item.public !== false && item.isVisible !== false &&
    item.visible !== false && item.queryable !== false;
  const cube = cubes.find(c => c.name === view && queryable(c));
  const inView = name => typeof name === 'string' && name.startsWith(view + '.') &&
    name.length > view.length + 1 && !name.slice(view.length + 1).includes('.');
  const pairs = members.filter(pair => inView(pair?.draft) && inView(pair.live));

  function available(fields = []) {
    const names = new Set(fields.filter(field =>
      queryable(field) && !field.synthetic && field.type !== 'time'
    ).map(field => field.name));
    return pairs.filter(pair => names.has(pair.live));
  }

  return {
    measures: available(cube?.measures),
    dimensions: available(cube?.dimensions),
  };
}

export function previewSelection({ measures, dimensions }, measure, group = '') {
  const metric = measures.find(pair => pair.draft === measure);
  const dimension = dimensions.find(pair => pair.draft === group);
  if (!metric || (group && !dimension)) return null;
  return {
    columns: dimension ? [dimension, metric] : [metric],
    query: {
      measures: [metric.live],
      dimensions: dimension ? [dimension.live] : [],
      ...(dimension && { order: { [dimension.live]: 'asc' } }),
      timezone: 'UTC',
      limit: previewLimit,
    },
  };
}
