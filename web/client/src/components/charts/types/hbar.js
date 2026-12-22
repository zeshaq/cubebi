import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Bar', kind: 'Bar chart' };

export default {
  id: 'hbar',
  label: strings.label,
  order: 70,
  uses: [],
  problem: needsCategory,
  build: ({ resultSet, shape, pal }) => sameForAll({ resultSet, shape, pal, kind: strings.kind, as: 'bar', horizontal: true }),
};
