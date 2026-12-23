import { compileFormula } from './formula.js';

// These keys are private to the displayed result. Never pass them to Cube.
export function calculations(fields, measures) {
  if (!Array.isArray(fields) || fields.length > 10) throw new Error('Use up to ten calculated fields.');
  const ids = new Set();
  return fields.map(field => {
    if (!field || typeof field.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(field.id) ||
        ids.has(field.id) || typeof field.title !== 'string' || !field.title.trim() || field.title.length > 160 ||
        !['number', 'percent'].includes(field.format) || typeof field.formula !== 'string') {
      throw new Error('Check the name, format and formula of each calculated field.');
    }
    ids.add(field.id);
    const key = '~calc_' + field.id;
    const { title, format } = field;
    return { key, meta: { title, shortTitle: title, format, type: 'number', adds: false },
      evaluate: compileFormula(field.formula, measures) };
  });
}

export function calculateRows(rows, fields, ...responses) {
  if (!fields.length) return rows;
  const masked = responses.flatMap(r => r?.query().maskedMembers || []).map(m => m?.member || m);
  return rows.map(row => {
    const result = { ...row };
    const inputs = masked.length ? { ...row } : row;
    for (const key of masked) delete inputs[key];
    for (const field of fields) result[field.key] = field.evaluate(inputs);
    return result;
  });
}

export function calculatedMetadata(fields, comparison) {
  const metadata = {};
  for (const { key, meta } of fields) {
    metadata[key] = meta;
    if (!comparison) continue;
    const previous = meta.title + ' (earlier)';
    metadata[key + '~previous'] = { ...meta, title: previous, shortTitle: previous };
    const pp = meta.format === 'percent';
    const change = meta.title + (pp ? ' (change, pp)' : ' (change)');
    metadata[key + '~change'] = { ...meta, title: change, shortTitle: change, format: pp ? 'number' : 'percent' };
  }
  return metadata;
}
