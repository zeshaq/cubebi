// Pure cell rules: tones for compare rules, and the range, scale and bar
// geometry for a column. Numbers arrive as text from Cube and are compared
// as numbers. No imports: nothing here touches the DOM, the network or state.

const TONES = new Set(['good', 'warn', 'bad', 'note']);
const NUMERIC = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Finite number for a number or a plain decimal string, else null. */
function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!NUMERIC.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validRange(range) {
  if (!isRecord(range)) return null;
  const min = toNumber(range.min);
  const max = toNumber(range.max);
  if (min === null || max === null || min > max) return null;
  return { min, max };
}

/** Fraction of `value` between `lo` and `hi`, clamped to 0..1, without overflow. */
function fraction(value, lo, hi) {
  let v = value;
  let low = lo;
  let high = hi;
  while (!Number.isFinite(high - low)) {
    v /= 2;
    low /= 2;
    high /= 2;
  }
  const share = (v - low) / (high - low);
  if (share <= 0) return 0;
  if (share >= 1) return 1;
  return share;
}

export function toneOf(value, rules) {
  if (!Array.isArray(rules)) return null;
  for (const rule of rules) {
    if (!isRecord(rule) || rule.kind !== 'compare' || !TONES.has(rule.tone)) continue;
    const { operator } = rule;
    if (operator === 'between') {
      const low = toNumber(rule.value);
      const high = toNumber(rule.value2);
      const number = toNumber(value);
      if (low === null || high === null || number === null) continue;
      if (number >= low && number <= high) return rule.tone;
      continue;
    }
    if (!['eq', 'ne', 'gt', 'gte', 'lt', 'lte'].includes(operator)) continue;
    const target = typeof rule.value === 'number' ? toNumber(rule.value) : null;
    if (target !== null) {
      const number = toNumber(value);
      if (number === null) continue;
      const matched = operator === 'eq' ? number === target
        : operator === 'ne' ? number !== target
        : operator === 'gt' ? number > target
        : operator === 'gte' ? number >= target
        : operator === 'lt' ? number < target
        : number <= target;
      if (matched) return rule.tone;
      continue;
    }
    if (typeof rule.value !== 'string' || rule.value === '' || typeof value !== 'string') continue;
    if (operator === 'eq' && value === rule.value) return rule.tone;
    if (operator === 'ne' && value !== rule.value) return rule.tone;
  }
  return null;
}

export function rangeOf(rows, key) {
  if (!Array.isArray(rows) || typeof key !== 'string' || key === '') return null;
  let min = null;
  let max = null;
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const number = toNumber(row[key]);
    if (number === null) continue;
    if (min === null || number < min) min = number;
    if (max === null || number > max) max = number;
  }
  return min === null ? null : { min, max };
}

export function scaleStep(value, range) {
  const number = toNumber(value);
  const bounds = validRange(range);
  if (number === null || bounds === null) return 0;
  if (bounds.min === bounds.max) {
    if (number < bounds.min) return 1;
    if (number > bounds.max) return 5;
    return 3;
  }
  return Math.min(5, 1 + Math.floor(fraction(number, bounds.min, bounds.max) * 5));
}

export function barOf(value, range) {
  const number = toNumber(value);
  const bounds = validRange(range);
  if (number === null || bounds === null) return null;
  const lo = Math.min(bounds.min, 0);
  const hi = Math.max(bounds.max, 0);
  if (lo === hi) return { start: 50, width: 0, zero: 50 };
  const zero = fraction(0, lo, hi) * 100;
  const position = fraction(number, lo, hi) * 100;
  if (number >= 0) return { start: zero, width: position - zero, zero };
  return { start: position, width: zero - position, zero };
}
