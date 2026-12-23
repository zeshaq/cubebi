import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Bar', kind: 'Bar chart' };

export default {
  id: 'hbar',
  label: strings.label,
  order: 70,
  uses: ['series', 'category', 'value', 'referenceLines', 'labels', 'stack'],
  problem: needsCategory,
  build: (input) => sameForAll({ ...input, type: 'hbar', kind: strings.kind, as: 'bar', horizontal: true }),
};
