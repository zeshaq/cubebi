import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Stacked', kind: 'Stacked column chart' };

export default {
  id: 'stacked',
  label: strings.label,
  order: 60,
  uses: ['series', 'category', 'value', 'referenceLines', 'labels', 'stack'],
  problem: needsCategory,
  build: (input) => sameForAll({ ...input, type: 'stacked', kind: strings.kind, as: 'bar', stacked: true }),
};
