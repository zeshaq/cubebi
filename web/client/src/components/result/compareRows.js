const NUMERIC = /^-?(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
const DATE = /^(\d{4}-\d{2}-\d{2})/;

function stringList(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    if (typeof item === 'string' && !out.includes(item)) out.push(item);
  }
  return out;
}

function canonicalNumber(text) {
  const match = NUMERIC.exec(text);
  if (!match) return null;
  if (match[3] !== undefined) {
    const number = Number(text);
    return Number.isFinite(number) ? String(number) : null;
  }
  const integer = match[0].startsWith('-') ? '-' : '';
  const body = match[0].replace(/^[+-]/, '');
  const [whole, fraction = ''] = body.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const value = trimmed ? `${whole}.${trimmed}` : whole;
  return integer === '-' && value === '0' ? '0' : `${integer}${value}`;
}

function normalizeValue(value, present) {
  if (!present) return 'missing';
  if (value === null) return 'null';
  if (typeof value === 'number') return `n:${String(value)}`;
  if (typeof value === 'bigint') return `n:${value.toString()}`;
  if (typeof value === 'boolean') return `b:${value}`;
  if (typeof value === 'string') {
    if (value === 'true' || value === 'false') return `b:${value}`;
    const number = canonicalNumber(value);
    return number === null ? `s:${value}` : `n:${number}`;
  }
  if (value === undefined) return 'undefined';
  return `v:${typeof value}:${String(value)}`;
}

function dimensionKey(row, dimensions, members) {
  const parts = [];
  for (const dimension of dimensions) {
    const present = row !== null && typeof row === 'object' && Object.hasOwn(row, dimension);
    const value = present ? row[dimension] : undefined;
    parts.push(members?.get(dimension)?.type === 'string' && typeof value === 'string'
      ? 's:' + value : normalizeValue(value, present));
  }
  return JSON.stringify(parts);
}

function dateOf(value) {
  if (typeof value !== 'string') return null;
  const match = DATE.exec(value);
  return match ? match[1] : null;
}

function timeDate(row, time) {
  const grouped = `${time.dimension}.${time.granularity}`;
  if (row !== null && typeof row === 'object' && Object.hasOwn(row, grouped)) {
    const date = dateOf(row[grouped]);
    if (date !== null) return date;
  }
  if (row !== null && typeof row === 'object' && Object.hasOwn(row, time.dimension)) {
    return dateOf(row[time.dimension]);
  }
  return null;
}

export function compareRows(input) {
  const { rows, earlier, query, pairs, members } = input ?? {};
  const current = Array.isArray(rows) ? rows : [];
  const previous = Array.isArray(earlier) ? earlier : [];
  const measures = stringList(query?.measures);
  const dimensions = stringList(query?.dimensions);
  const groupedTimes = [];
  if (Array.isArray(query?.timeDimensions)) {
    for (const time of query.timeDimensions) {
      if (time !== null && typeof time === 'object' && typeof time.dimension === 'string' && typeof time.granularity === 'string' && time.granularity !== '') {
        groupedTimes.push(time);
      }
    }
  }

  const pairMap = new Map();
  if (Array.isArray(pairs)) {
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length < 2 || typeof pair[0] !== 'string') continue;
      if (!pairMap.has(pair[0])) {
        pairMap.set(pair[0], pair[1] === null || typeof pair[1] === 'string' ? pair[1] : null);
      }
    }
  }

  const earlierByKey = new Map();
  for (const row of previous) {
    if (row === null || typeof row !== 'object') continue;
    const dates = [];
    let usable = true;
    for (const time of groupedTimes) {
      const date = timeDate(row, time);
      if (date === null) {
        usable = false;
        break;
      }
      dates.push(date);
    }
    if (!usable) continue;
    const key = `${dimensionKey(row, dimensions, members)}\u0001${dates.join('\u0000')}`;
    if (!earlierByKey.has(key)) earlierByKey.set(key, row);
  }

  return current.map((row) => {
    const out = row !== null && typeof row === 'object' ? { ...row } : row;
    if (out === null || typeof out !== 'object') return out;
    let matched = null;
    if (row !== null && typeof row === 'object') {
      const expected = [];
      let usable = true;
      for (const time of groupedTimes) {
        const start = timeDate(row, time);
        if (start === null || !pairMap.has(start)) {
          usable = false;
          break;
        }
        const earlierStart = pairMap.get(start);
        if (typeof earlierStart !== 'string') {
          usable = false;
          break;
        }
        expected.push(earlierStart);
      }
      if (usable) {
        matched = earlierByKey.get(`${dimensionKey(row, dimensions, members)}\u0001${expected.join('\u0000')}`) ?? null;
      }
    }
    for (const measure of measures) {
      const value = matched !== null && Object.hasOwn(matched, measure) ? matched[measure] : null;
      out[`${measure}~previous`] = value === undefined ? null : value;
    }
    return out;
  });
}
