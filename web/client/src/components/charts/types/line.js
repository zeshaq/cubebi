import { needsCategory } from '../base.js';
import { sameForAll } from '../cartesian.js';

const strings = { label: 'Line', kind: 'Line chart' };

export default {
  id: 'line',
  label: strings.label,
  order: 30,
  uses: ['series', 'category', 'value', 'referenceLines', 'labels'],
  problem: needsCategory,
  build: (input) => sameForAll({ ...input, type: 'line', kind: strings.kind, as: 'line' }),
};
