import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Line', kind: 'Line chart' };

export default {
  id: 'line',
  label: strings.label,
  order: 30,
  uses: [],
  problem: needsCategory,
  build: ({ resultSet, shape, pal }) => sameForAll({ resultSet, shape, pal, kind: strings.kind, as: 'line' }),
};
