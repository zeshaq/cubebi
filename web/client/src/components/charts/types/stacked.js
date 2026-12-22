import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Stacked', kind: 'Stacked column chart' };

export default {
  id: 'stacked',
  label: strings.label,
  order: 60,
  uses: [],
  problem: needsCategory,
  build: ({ resultSet, shape, pal }) => sameForAll({ resultSet, shape, pal, kind: strings.kind, as: 'bar', stacked: true }),
};
