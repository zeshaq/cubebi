import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Area', kind: 'Area chart' };

export default {
  id: 'area',
  label: strings.label,
  order: 40,
  uses: ['series', 'category', 'value', 'referenceLines', 'labels', 'stack'],
  problem: needsCategory,
  build: (input) => sameForAll({ ...input, type: 'area', kind: strings.kind, as: 'line', area: true }),
};
