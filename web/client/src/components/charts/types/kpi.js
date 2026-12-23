import { needsMeasure } from '../base.js';

const strings = { label: 'Number' };

export default {
  id: 'kpi',
  label: strings.label,
  order: 20,
  uses: [],
  problem: needsMeasure,
  view: 'Number',
};
