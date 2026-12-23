import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Column', kind: 'Column chart' };

export default {
  id: 'bar',
  label: strings.label,
  order: 50,
  uses: ['series', 'category', 'value', 'referenceLines', 'labels', 'stack'],
  problem: needsCategory,
  build: (input) => sameForAll({ ...input, type: 'bar', kind: strings.kind, as: 'bar' }),
};
