import { barOf, rangeOf, scaleStep, toneOf } from './cellRules.js';

// Compute ranges once over the full answer. Every pivot segment of a
// measure and every page uses the same reference scale.
export function cellLooks({ options, columns, raw }) {
  const looks = new Map();
  for (const { member, key, type } of columns) {
    if (looks.has(key)) continue;
    const show = options.columns.find(c => c.member === member)?.show;
    const rules = options.rules.filter(r => r.member === member);
    const bar = type === 'number' && show === 'bar';
    const scale = type === 'number' && rules.some(r => r.kind === 'scale');
    const range = (bar || scale) ? rangeOf(raw, key) : null;
    const compare = rules.filter(r => r.kind === 'compare' &&
      (type === 'number' ? typeof r.value === 'number' : typeof r.value === 'string'));
    looks.set(key, { show, compare, scale, bar, range });
  }
  return looks;
}

export function appearance(look, value) {
  if (value == null) return {};
  const tone = look.compare.length ? toneOf(value, look.compare) : null;
  const step = !tone && look.scale && look.range ? scaleStep(value, look.range) : 0;
  const bar = look.bar && look.range ? barOf(value, look.range) : null;
  return { tone, step, bar };
}
