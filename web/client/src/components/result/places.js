import { periodRange, periodBefore } from './periods.js';

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00\.000)?$/;
const CAP = 5000;

const pad = (value, width) => String(value).padStart(width, '0');

function format(year, month, day) {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function utcDate(year, month, day) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date;
}

function parseDay(value) {
  if (typeof value !== 'string') return null;
  const match = DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = utcDate(year, month, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day, text: format(year, month, day) };
}

function dayAfter(text) {
  const parsed = parseDay(text);
  if (!parsed) return null;
  const date = utcDate(parsed.year, parsed.month, parsed.day);
  date.setUTCDate(date.getUTCDate() + 1);
  return format(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function daysBetween(first, last) {
  const a = parseDay(first);
  const b = parseDay(last);
  if (!a || !b) return null;
  return Math.round((utcDate(b.year, b.month, b.day) - utcDate(a.year, a.month, a.day)) / 86400000);
}

function countBetween(first, last, granularity) {
  const a = parseDay(first);
  const b = parseDay(last);
  if (!a || !b) return 0;
  if (granularity === 'day') {
    const diff = daysBetween(first, last);
    return diff === null ? 0 : diff + 1;
  }
  if (granularity === 'week') {
    const diff = daysBetween(first, last);
    return diff === null ? 0 : Math.floor(diff / 7) + 1;
  }
  if (granularity === 'month') return (b.year - a.year) * 12 + (b.month - a.month) + 1;
  if (granularity === 'quarter') {
    return (b.year - a.year) * 4 + (Math.floor((b.month - 1) / 3) - Math.floor((a.month - 1) / 3)) + 1;
  }
  if (granularity === 'year') return b.year - a.year + 1;
  return 0;
}

function enumerate(range, granularity) {
  if (range === null || typeof range !== 'object') return { starts: [], total: 0 };
  const from = parseDay(range.from);
  const to = parseDay(range.to);
  if (!from || !to || from.text > to.text) return { starts: [], total: 0 };
  const firstRange = periodRange(from.text, granularity);
  const lastRange = periodRange(to.text, granularity);
  if (!firstRange || !lastRange) return { starts: [], total: 0 };
  const first = firstRange.from;
  const lastStart = lastRange.from;
  const total = countBetween(first, lastStart, granularity);
  if (!Number.isInteger(total) || total <= 0) return { starts: [], total: 0 };
  const starts = [];
  let current = first;
  while (current <= lastStart && starts.length < CAP) {
    starts.push(current);
    const currentRange = periodRange(current, granularity);
    if (!currentRange) break;
    const next = dayAfter(currentRange.to);
    if (!next || next <= current) break;
    current = next;
  }
  return { starts, total };
}

export function places(input) {
  if (input === null || typeof input !== 'object') return { pairs: [], left: 0 };
  const { range, earlier, granularity, compare } = input;
  if (compare !== 'previous' && compare !== 'year') return { pairs: [], left: 0 };
  const main = enumerate(range, granularity);
  if (main.total <= 0) return { pairs: [], left: 0 };
  const earlierEnum = enumerate(earlier, granularity);
  if (compare === 'previous') {
    const pairs = main.starts.map((start, index) => [start, earlierEnum.starts[index] ?? null]);
    return { pairs, left: Math.max(0, earlierEnum.total - main.starts.length) };
  }
  const available = new Set(earlierEnum.starts);
  const used = new Set();
  const pairs = main.starts.map((start) => {
    const target = periodBefore(start, granularity, 'year');
    if (target !== null && available.has(target)) {
      used.add(target);
      return [start, target];
    }
    return [start, null];
  });
  return { pairs, left: Math.max(0, earlierEnum.total - used.size) };
}
