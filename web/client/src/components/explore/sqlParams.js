const TYPES = new Set(['string', 'number', 'boolean', 'time']);
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))?$/;

function realDate(y, m, d) {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

function validTime(value) {
  let match = DATE.exec(value);
  if (match) return realDate(+match[1], +match[2], +match[3]);
  match = TIME.exec(value);
  if (!match) return false;
  if (!realDate(+match[1], +match[2], +match[3])) return false;
  if (+match[4] > 23 || +match[5] > 59 || +match[6] > 59) return false;
  return match[7] === undefined || (+match[7] <= 23 && +match[8] < 60);
}

function coerce(type, raw, name) {
  const bad = () => { throw new Error(`Invalid value for parameter "${name}"`); };
  if (type === 'string') {
    if (typeof raw === 'string') return raw;
    bad();
  }
  if (type === 'number') {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    if (typeof raw === 'string' && NUMBER.test(raw.trim()) && Number.isFinite(Number(raw.trim()))) return Number(raw.trim());
    bad();
  }
  if (type === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'string' && /^(?:true|false)$/i.test(raw.trim())) return raw.trim().toLowerCase() === 'true';
    bad();
  }
  if (raw instanceof Date) {
    if (!Number.isNaN(raw.getTime())) return raw.toISOString();
    bad();
  }
  if (typeof raw === 'string' && validTime(raw.trim())) return raw.trim();
  bad();
}

function lookup(values, name) {
  if (values instanceof Map) return values.has(name) ? { present: true, raw: values.get(name) } : { present: false };
  if (values && typeof values === 'object' && Object.hasOwn(values, name)) return { present: true, raw: values[name] };
  return { present: false };
}

// Print routes carry only a report id and cannot reproduce parameter choices.
export function sqlPrintReason(definitions) {
  return definitions?.length ? 'Print view is unavailable for SQL reports with parameters. PNG and PDF downloads also require a report without parameters.' : '';
}

export function bindParams(params, values) {
  try {
    if (!Array.isArray(params)) throw new Error('params must be an array');
    if (values !== undefined && values !== null && (typeof values !== 'object' || Array.isArray(values))) {
      throw new Error('values must be an object');
    }
    const seen = new Set();
    const bound = [];
    for (const descriptor of params) {
      if (!descriptor || typeof descriptor !== 'object' || Array.isArray(descriptor)
        || typeof descriptor.name !== 'string' || !descriptor.name.trim()) {
        throw new Error('Invalid parameter descriptor');
      }
      const { name, type } = descriptor;
      if (!TYPES.has(type)) throw new Error(`Unsupported type for parameter "${name}"`);
      if (seen.has(name)) throw new Error(`Duplicate parameter "${name}"`);
      seen.add(name);
      let { present, raw } = lookup(values, name);
      if (present && Array.isArray(raw)) {
        if (raw.length === 0) present = false;
        else if (raw.length === 1) raw = raw[0];
        else throw new Error(`Parameter "${name}" has multiple values`);
      }
      if (present && raw !== undefined) {
        bound.push({ name, type, value: coerce(type, raw, name) });
      } else if (Object.hasOwn(descriptor, 'default') && descriptor.default !== undefined) {
        bound.push({ name, type, value: coerce(type, descriptor.default, name) });
      } else {
        throw new Error(`Missing value for parameter "${name}"`);
      }
    }
    return { params: bound };
  } catch (error) {
    return { error: error.message };
  }
}
