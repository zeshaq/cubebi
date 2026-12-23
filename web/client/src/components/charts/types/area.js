import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Area', kind: 'Area chart' };

export default {
  id: 'area',
  label: strings.label,
  order: 40,
  uses: [],
  problem: needsCategory,
  build: ({ resultSet, shape, pal }) => sameForAll({ resultSet, shape, pal, kind: strings.kind, as: 'line', area: true }),
};
