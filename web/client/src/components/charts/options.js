const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isText = (v, min, max) => typeof v === 'string' && v.length >= min && v.length <= max;

export function seriesId(yValues) {
  if (!Array.isArray(yValues)) return [];
  return yValues.map((v) => (v === null || v === undefined ? null : String(v)));
}

function cleanSeries(raw) {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    if (out.length >= 100) break;
    if (!isObject(entry)) continue;
    const { id, name, slot } = entry;
    if (!Array.isArray(id) || id.length < 1 || id.length > 6) continue;
    if (!id.every((v) => v === null || isText(v, 0, 500))) continue;
    if (!isText(name, 1, 100)) continue;
    if (slot !== undefined && (!Number.isInteger(slot) || slot < 1 || slot > 8)) continue;
    const key = JSON.stringify(id);
    if (seen.has(key)) continue;
    seen.add(key);
    const clean = { id: [...id], name };
    if (slot !== undefined) clean.slot = slot;
    out.push(clean);
  }
  return out.length ? out : undefined;
}

function cleanTitleObject(raw) {
  if (!isObject(raw) || !isText(raw.title, 1, 100)) return undefined;
  return { title: raw.title };
}

function cleanValue(raw) {
  if (!isObject(raw)) return undefined;
  const out = {};
  if (isText(raw.title, 1, 100)) out.title = raw.title;
  const hasMin = raw.min !== undefined;
  const hasMax = raw.max !== undefined;
  if (hasMin && hasMax) {
    if (isFiniteNumber(raw.min) && isFiniteNumber(raw.max) && raw.min < raw.max) {
      out.min = raw.min;
      out.max = raw.max;
    }
  } else if (hasMin && isFiniteNumber(raw.min)) {
    out.min = raw.min;
  } else if (hasMax && isFiniteNumber(raw.max)) {
    out.max = raw.max;
  }
  if (Number.isInteger(raw.decimals) && raw.decimals >= 0 && raw.decimals <= 4) out.decimals = raw.decimals;
  if (typeof raw.short === 'boolean') out.short = raw.short;
  return Object.keys(out).length ? out : undefined;
}

function cleanReferenceLines(raw) {
  if (!Array.isArray(raw)) return undefined;
  const out = [];
  for (const entry of raw) {
    if (out.length >= 5) break;
    if (!isObject(entry) || !isFiniteNumber(entry.value)) continue;
    if (entry.label !== undefined && !isText(entry.label, 0, 60)) continue;
    const clean = { value: entry.value };
    if (entry.label !== undefined) clean.label = entry.label;
    out.push(clean);
  }
  return out.length ? out : undefined;
}

function cleanSeriesOrder(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) return undefined;
  if (!raw.every((v) => Number.isInteger(v) && v >= 0 && v <= 7)) return undefined;
  if (new Set(raw).size !== raw.length) return undefined;
  if (Math.max(...raw) !== raw.length - 1) return undefined;
  return [...raw];
}

export function cleanStyle(raw) {
  let input = raw;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      return {};
    }
  }
  if (isObject(input) && typeof input.type === 'string' && 'options' in input) input = input.options;
  if (!isObject(input)) return {};
  const out = {};
  const series = cleanSeries(input.series);
  if (series) out.series = series;
  const category = cleanTitleObject(input.category);
  if (category) out.category = category;
  const value = cleanValue(input.value);
  if (value) out.value = value;
  if (input.labels === 'auto' || input.labels === 'all' || input.labels === 'none') out.labels = input.labels;
  const referenceLines = cleanReferenceLines(input.referenceLines);
  if (referenceLines) out.referenceLines = referenceLines;
  if (input.stack === 'none' || input.stack === 'normal' || input.stack === 'percent') out.stack = input.stack;
  const seriesOrder = cleanSeriesOrder(input.seriesOrder);
  if (seriesOrder) out.seriesOrder = seriesOrder;
  return out;
}
