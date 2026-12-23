// CSV text for a spreadsheet, not for a program that needs the values back.
//
// The formula guard deliberately changes the data: a text that a
// spreadsheet would run as a formula is given a leading apostrophe, so the
// value read from the file is not always the value that was written. That
// trade-off is accepted to keep downloaded rows inert when opened in a
// spreadsheet. Code that parses this CSV back and expects the original
// values must not rely on it being a faithful round-trip.

const PLAIN_NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;
const MIDNIGHT = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.000)?(?:Z)?$/;
const DAY_OR_LONGER = new Set(['day', 'week', 'month', 'quarter', 'year']);
const MARK = /\p{M}/u;
const LETTER_OR_DIGIT = /[\p{L}\p{Nd}]/u;
const SKIPPABLE = /[\s"'‘’“”«»‹›‚„\p{Cc}\p{Cf}]/u;

function isDangerous(ch) {
  const form = ch.normalize('NFKC');
  return form === '=' || form === '+' || form === '-' || form === '@';
}

// Insert "'" before a dangerous sign where a cell can start, keeping the
// original characters. Skippable characters between the start and the sign
// are kept, but do not stop the guard.
function guardText(text) {
  const parts = [];
  let atStart = true;
  for (const ch of text) {
    if (atStart) {
      if (ch === ';' || ch === '\t' || ch === '\r' || ch === '\n' || SKIPPABLE.test(ch)) {
        parts.push(ch);
        continue;
      }
      if (isDangerous(ch)) parts.push("'", ch);
      else parts.push(ch);
      atStart = false;
      continue;
    }
    parts.push(ch);
    if (ch === ';' || ch === '\t' || ch === '\r' || ch === '\n') atStart = true;
  }
  return parts.join('');
}

function quoteText(text) {
  return '"' + text.replaceAll('"', '""') + '"';
}

function headerField(title) {
  const text = title == null ? '' : String(title);
  return PLAIN_NUMBER.test(text) ? quoteText(text) : quoteText(guardText(text));
}

function cellField(value, column) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return String(value);
    return quoteText(guardText(String(value)));
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    let text = value;
    if (column && column.kind === 'time' && DAY_OR_LONGER.has(column.granularity)) {
      const match = MIDNIGHT.exec(text);
      if (match) text = match[1];
    }
    if (PLAIN_NUMBER.test(text)) return text;
    return quoteText(guardText(text));
  }
  if (typeof value === 'object') {
    let json;
    try {
      json = JSON.stringify(value);
    } catch {
      json = undefined;
    }
    if (typeof json !== 'string') json = String(value);
    return quoteText(guardText(json));
  }
  return quoteText(guardText(String(value)));
}

export function toCsv(table, valueOf) {
  const columns = Array.isArray(table?.columns) ? table.columns : [];
  const rows = Array.isArray(table?.rows) ? table.rows : [];
  const useValueOf = typeof valueOf === 'function';
  const lines = [];
  lines.push(columns.map((column) => headerField(column?.title)).join(','));
  for (const row of rows) {
    const fields = [];
    for (const column of columns) {
      let value;
      if (useValueOf) {
        value = valueOf(row, column);
      } else if (
        row !== null &&
        (typeof row === 'object' || typeof row === 'function') &&
        column &&
        column.key !== undefined &&
        Object.hasOwn(row, column.key)
      ) {
        value = row[column.key];
      } else {
        value = undefined;
      }
      fields.push(cellField(value, column));
    }
    lines.push(fields.join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function csvName(name, date) {
  const chars = [...String(name ?? '')];
  const out = [];
  let space = false;
  let canMark = false;
  for (const [i, ch] of chars.entries()) {
    if ((ch === '\u200C' || ch === '\u200D') && !space && out.length &&
        /[\p{L}\p{Nd}_-]/u.test(chars[i + 1] ?? '')) continue;
    const part = LETTER_OR_DIGIT.test(ch) || (canMark && MARK.test(ch));
    canMark = part;
    if (!part && ch !== '-' && ch !== '_') {
      space = true;
      continue;
    }
    if (!out.length && ch === '-') continue;
    if (space && out.length) out.push(' ');
    space = false;
    out.push(ch);
  }
  // Back up over the entire marked letter when it would be cut in two.
  let end = Math.min(out.length, 80);
  while (end && MARK.test(out[end] ?? '')) end--;
  while (end && (out[end - 1] === '-' || out[end - 1] === ' ')) end--;
  const base = out.slice(0, end).join('') || 'report';
  return base + ' ' + date + '.csv';
}
