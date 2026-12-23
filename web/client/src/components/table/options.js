import { readRules } from './readRules.js';

const MEMBER = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;

// Tolerate legacy and malformed reports. Only recognized scalar fields cross
// into table layout, never CSS, markup or a query member from saved settings.
function read(value, key) {
  try {
    return value && Object.hasOwn(value, key) ? value[key] : undefined;
  } catch {
    return undefined;
  }
}

function members(entries, columns) {
  if (!Array.isArray(entries)) return [];
  const valid = new Map();
  for (const entry of entries) {
    const member = columns ? read(entry, 'member') : entry;
    if (typeof member !== 'string' || member.length > 255 || !MEMBER.test(member) || valid.has(member)) continue;
    const width = read(entry, 'width');
    const show = read(entry, 'show');
    valid.set(member, columns
      ? { member, ...(['value', 'text', 'bar'].includes(show) ? { show } : {}), ...(Number.isInteger(width) && width >= 48 && width <= 800 ? { width } : {}) }
      : member);
    if (valid.size >= (columns ? 200 : 2)) break;
  }
  return [...valid.values()];
}

export function tableOptions(value) {
  const input = read(value, 'v') === 1 ? value : {};
  const freeze = read(input, 'freeze');
  const pageSize = read(input, 'pageSize');
  const totals = read(input, 'totals');
  const subtotals = read(totals, 'subtotals');
  return {
    v: 1,
    rules: readRules(read(input, 'rules')),
    columns: members(read(input, 'columns'), true),
    freeze: Number.isInteger(freeze) && freeze >= 0 && freeze <= 10 ? freeze : undefined,
    pageSize: [25, 50, 100, 200].includes(pageSize) ? pageSize : 100,
    pivot: members(read(input, 'pivot'), false),
    totals: { row: read(totals, 'row') === true, column: read(totals, 'column') === true,
      subtotals: [1, 2].includes(subtotals) ? subtotals : 0 },
  };
}
