import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Column', kind: 'Column chart' };

export default {
  id: 'bar',
  label: strings.label,
  order: 50,
  uses: [],
  problem: needsCategory,
  build: ({ resultSet, shape, pal }) => sameForAll({ resultSet, shape, pal, kind: strings.kind, as: 'bar' }),
};
