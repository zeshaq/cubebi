const day = 86_400_000;
const months = new Map([['last month', 1], ['last 12 months', 12], ['last 24 months', 24]]);

function midnight(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return NaN;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value) ? time : NaN;
}

function expected(range, capturedAt, receivedAt) {
  if (![capturedAt, receivedAt].every(t => Number.isSafeInteger(t) && Number.isFinite(new Date(t).getTime()))
      || receivedAt < capturedAt) return;
  if (Array.isArray(range) && range.length === 2) {
    return [midnight(range[0]), midnight(range[1]) + day];
  }
  const count = months.get(range);
  if (!count) return;
  const start = new Date(capturedAt);
  const end = new Date(receivedAt);
  if (start.getUTCFullYear() !== end.getUTCFullYear() || start.getUTCMonth() !== end.getUTCMonth()) return;
  start.setUTCDate(1);
  const upper = start.setUTCHours(0, 0, 0, 0);
  return [start.setUTCMonth(start.getUTCMonth() - count), upper];
}

// Consume the entire statement. Keep quoted strings opaque, including doubled quotes.
function readWindow(sql, dimension) {
  if (typeof sql !== 'string' || sql.length > 8192 || /[\0\\]/.test(sql)) return;
  const token = /[ \t\r\n]+|'(?:''|[^'])*'|"[a-z_][a-z_0-9]*"|[a-zA-Z_][a-zA-Z_0-9]*|\d+\b|>=|[<=(.),;*]/y;
  const tokens = [];
  while (token.lastIndex < sql.length) {
    const part = token.exec(sql)?.[0];
    if (!part) return;
    if (!/^\s/.test(part)) tokens.push(part.startsWith("'") ? part : part.toLowerCase());
  }

  let i = 0;
  function take(word) {
    if (tokens[i] !== word) return false;
    i++;
    return true;
  }
  function identifier() {
    const name = tokens[i];
    if (!name || !/^[a-z_"]/.test(name) ||
        /^(select|from|where|and|or|not|in|as|group|by|order|limit|union|except|intersect|join|having|into|offset|asc|desc)$/.test(name)) return;
    i++;
    return name.replaceAll('"', '');
  }
  function list(item) {
    do {
      if (!item()) return false;
    } while (take(','));
    return true;
  }
  const [view, field] = dimension.split('.');
  function column() {
    const name = identifier();
    if (!name || !take('.')) return name;
    return name === view && identifier();
  }
  function bucketOrColumn() {
    if (!take('date_trunc')) return column();
    return take('(') && /^'(day|week|month|quarter|year)'$/i.test(tokens[i++])
      && take(',') && column() === field && take(')');
  }
  function projectionExpression() {
    return take('measure') ? take('(') && column() && take(')') : bucketOrColumn();
  }
  let columns = 0;
  function projection() {
    columns++;
    if (!projectionExpression()) return false;
    if (take('as')) return identifier();
    identifier(); // Optional bare alias.
    return true;
  }
  function string() {
    if (tokens[i]?.startsWith("'")) return tokens[i++].slice(1, -1);
  }
  const bounds = {};
  function predicate() {
    const name = column();
    if (!name) return false;
    if (name !== field) {
      if (name === 'ordered_at' || name === 'created_at') return false;
      if (take('=')) return string() !== undefined;
      take('not');
      return take('in') && take('(') && list(() => string() !== undefined) && take(')');
    }
    const op = tokens[i];
    if (!(take('>=') || take('<')) || Object.hasOwn(bounds, op)) return false;
    // Cube accepts typed SQL literals. DATE must be a calendar date,
    // TIMESTAMP may also spell out midnight in the evaluation's UTC zone.
    const dateOnly = take('date');
    if (!dateOnly) take('timestamp');
    const literal = string();
    if (dateOnly && literal?.length !== 10) return false;
    const value = literal?.replace(/[T ]00:00:00(?:[.]0+)?(?:Z| UTC|[+]00(?::?00)?)?$/, '');
    bounds[op] = midnight(value);
    return Number.isFinite(bounds[op]);
  }
  // GROUP BY 1 and ORDER BY 2 refer to positions in the SELECT list.
  function ordinal() {
    if (!/^[1-9]\d*$/.test(tokens[i]) || Number(tokens[i]) > columns) return false;
    i++;
    return true;
  }
  function order() {
    if (!ordinal() && !projectionExpression()) return false;
    take('asc') || take('desc');
    return true;
  }
  if (!take('select') || !(take('*') || list(projection))
      || !take('from') || identifier() !== view || !take('where')) return;
  do {
    if (!predicate()) return;
  } while (take('and'));
  if (take('group') && !(take('by') && list(() => ordinal() || bucketOrColumn()))) return;
  if (take('order') && !(take('by') && list(order))) return;
  if (take('limit') && !/^[1-9]\d*$/.test(tokens[i++])) return;
  take(';');
  if (i === tokens.length) return [bounds['>='], bounds['<']];
}

export function checkWindow(sql, timeDimensions, capturedAt, receivedAt) {
  if (!Array.isArray(timeDimensions) || timeDimensions.length !== 1) return 'unsupported';
  const { dimension, dateRange } = timeDimensions[0] ?? {};
  if (dimension !== 'sales.ordered_at' && dimension !== 'orders_overview.created_at') return 'unsupported';
  const reference = expected(dateRange, capturedAt, receivedAt);
  const actual = readWindow(sql, dimension);
  if (!reference || !(reference[0] < reference[1]) || !actual || !(actual[0] < actual[1])) return 'unsupported';
  return actual[0] === reference[0] && actual[1] === reference[1] ? 'match' : 'different';
}
