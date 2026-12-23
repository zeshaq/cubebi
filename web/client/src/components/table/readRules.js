const MEMBER = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;
const OPERATORS = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between']);
const TONES = new Set(['good', 'warn', 'bad', 'note']);

function read(value, key) {
  try {
    return value && Object.hasOwn(value, key) ? value[key] : undefined;
  } catch {
    return undefined;
  }
}

function isMember(value) {
  return typeof value === 'string' && value.length <= 255 && MEMBER.test(value);
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function readRules(value) {
  if (!Array.isArray(value)) return [];
  const rules = [];
  try {
    for (const entry of value) {
      const member = read(entry, 'member');
      if (!isMember(member)) continue;
      const kind = read(entry, 'kind');
      if (kind === 'scale') {
        rules.push({ member, kind: 'scale' });
      } else if (kind === 'compare') {
        const operator = read(entry, 'operator');
        const tone = read(entry, 'tone');
        const bound = read(entry, 'value');
        if (!OPERATORS.has(operator) || !TONES.has(tone)) continue;
        if (operator === 'between') {
          const bound2 = read(entry, 'value2');
          if (!isFiniteNumber(bound) || !isFiniteNumber(bound2) || bound > bound2) continue;
          rules.push({ member, kind: 'compare', operator, value: bound, value2: bound2, tone });
        } else if (isFiniteNumber(bound)) {
          rules.push({ member, kind: 'compare', operator, value: bound, tone });
        } else if ((operator === 'eq' || operator === 'ne') && typeof bound === 'string' && bound.length <= 200) {
          rules.push({ member, kind: 'compare', operator, value: bound, tone });
        } else {
          continue;
        }
      } else {
        continue;
      }
      if (rules.length >= 50) break;
    }
  } catch {
    return rules;
  }
  return rules;
}
