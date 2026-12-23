// Cube annotations use plain names or a custom-numeric d3 specifier. English matches the rest of the client.
export const DEFAULT_CURRENCY = 'USD';
const formatters = new Map();
const currencies = new Map();

function formatter(currency, compact, digits) {
  const key = [currency, compact, digits].join(':');
  if (!formatters.has(key)) {
    formatters.set(key, new Intl.NumberFormat('en-US', {
      ...(currency && { style: 'currency', currency }),
      ...(compact && { notation: 'compact' }),
      minimumFractionDigits: digits,
      maximumFractionDigits: digits ?? (compact ? 1 : 2),
    }));
  }
  return formatters.get(key);
}

function currencyInfo(code) {
  if (typeof code !== 'string' || !/^[a-z]{3}$/i.test(code)) return null;
  const currency = code.toUpperCase();
  if (!currencies.has(currency)) {
    const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency });
    currencies.set(currency, {
      currency, digits: fmt.resolvedOptions().maximumFractionDigits,
      symbol: fmt.formatToParts(0).find(part => part.type === 'currency').value,
    });
  }
  return currencies.get(currency);
}

// SI prefixes use significant digits. Decide the group after rounding, e.g. 999.9 at precision 2 becomes 1.0k.
function si(n, precision) {
  const [mantissa, exponent] = n.toExponential(precision - 1).split('e');
  const group = Math.max(-8, Math.min(8, Math.floor(exponent / 3)));
  const point = Number(exponent) - 3 * group + 1;
  // Below one yocto there is no smaller prefix. d3 counts the leading decimal
  // places against the precision and uses the full coefficient if it runs out.
  const places = precision + point - 2;
  const coefficient = point > 0 ? mantissa : n.toExponential(places < 0 ? undefined : places).split('e')[0];
  const digits = coefficient.replace('.', '');
  const text = point <= 0 ? '0.' + '0'.repeat(-point) + digits
    : point >= digits.length ? digits.padEnd(point, '0')
    : digits.slice(0, point) + '.' + digits.slice(point);
  return [text, 'yzafpnµm kMGTPEZY'[group + 8].trim()];
}

const SPEC = /^([+ (\-]?)(\$?)(,?)(?:\.(\d{1,2}))?(~?)([f%sde])$/;

function custom(n, match, money, compact, decimals) {
  const [, sign, , comma, places, trim, type] = match;
  const precision = decimals ?? Math.min(20, Number(places ?? 6));
  const value = Math.abs(n);
  let text, suffix = '';
  if (type === 's') [text, suffix] = si(value, Math.max(1, precision));
  else if (type === 'e') text = value.toExponential(precision);
  else if (type === 'd') text = Math.round(value).toLocaleString('en-US', { useGrouping: false });
  else if (type === '%') {
    text = (value * 100).toFixed(precision);
    suffix = '%';
  } else if (compact) {
    const parts = formatter(null, true, decimals).formatToParts(value);
    text = parts.filter(p => ['integer', 'decimal', 'fraction'].includes(p.type)).map(p => p.value).join('');
    suffix = parts.find(p => p.type === 'compact')?.value ?? '';
  } else text = value.toFixed(precision);
  if (trim) text = text.replace(/(\.\d*?[1-9])0+(?=e|$)|\.0+(?=e|$)/, '$1');
  const negative = (n < 0 || Object.is(n, -0)) && (Number(text) !== 0 || sign === '+');
  const prefix = negative ? sign === '(' ? '(' : '-' : sign === '+' || sign === ' ' ? sign : '';
  if (comma) text = text.replace(/^\d+/, digits => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  return prefix + (money?.symbol ?? '') + text + suffix + (negative && sign === '(' ? ')' : '');
}

export function formatNumber(value, meta, { compact = false, decimals } = {}) {
  if (value === undefined || value === null || value === '') return '–';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  const digits = Number.isInteger(decimals) && decimals >= 0 && decimals <= 4 ? decimals : undefined;
  const short = compact && Math.abs(n) >= 10000;
  const format = meta?.format;
  // The sample model stores bare percentages as 0–100. A d3 % formatter takes fractions.
  if (format === 'percent') return n.toFixed(digits ?? 1) + '%';
  const match = format?.type === 'custom-numeric' && typeof format.value === 'string' && SPEC.exec(format.value);
  let money;
  if (format === 'currency' || match?.[2]) {
    const code = meta.currency || DEFAULT_CURRENCY;
    money = currencyInfo(code);
    if (!money) return formatter(null, short, digits).format(n) + (typeof code === 'string' ? ' ' + code : '');
  }
  if (match) return custom(n, match, money, short, digits);
  if (money) {
    const places = digits !== undefined ? Math.min(digits, money.digits)
      : short ? undefined : Math.abs(n) < 100 ? money.digits : 0;
    return formatter(money.currency, short, places).format(n);
  }
  return formatter(null, short, digits).format(n);
}
