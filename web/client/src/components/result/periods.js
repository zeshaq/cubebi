const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00\.000)?$/;
const GRAINS = new Set(['day', 'week', 'month', 'quarter', 'year']);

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

function parseDate(value) {
  if (typeof value !== 'string') return null;
  const match = DATE.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const date = utcDate(year, month, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { year, month, day };
}

function addDays(date, amount) {
  const result = new Date(date.getTime());
  result.setUTCDate(result.getUTCDate() + amount);
  return result;
}

function addMonths(year, month, amount) {
  const index = year * 12 + (month - 1) + amount;
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}

function daysInMonth(year, month) {
  return utcDate(year, month + 1, 0).getUTCDate();
}

function periodStart(date, granularity) {
  if (granularity === 'day') return { year: date.year, month: date.month, day: date.day };
  if (granularity === 'week') {
    const offset = (utcDate(date.year, date.month, date.day).getUTCDay() + 6) % 7;
    const monday = addDays(utcDate(date.year, date.month, date.day), -offset);
    return { year: monday.getUTCFullYear(), month: monday.getUTCMonth() + 1, day: monday.getUTCDate() };
  }
  if (granularity === 'month') return { year: date.year, month: date.month, day: 1 };
  if (granularity === 'quarter') return { year: date.year, month: Math.floor((date.month - 1) / 3) * 3 + 1, day: 1 };
  return { year: date.year, month: 1, day: 1 };
}

export function todayIn(timeZone, now) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
  const zone = timeZone == null || timeZone === '' ? 'UTC' : timeZone;
  if (typeof zone !== 'string') return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
    const value = {};
    for (const part of parts) {
      if (part.type === 'year' || part.type === 'month' || part.type === 'day') value[part.type] = part.value;
    }
    if (!value.year || !value.month || !value.day) return null;
    return format(Number(value.year), Number(value.month), Number(value.day));
  } catch {
    return null;
  }
}

export function periodRange(start, granularity) {
  if (!GRAINS.has(granularity)) return null;
  const date = parseDate(start);
  if (!date) return null;
  const from = periodStart(date, granularity);
  let to;
  if (granularity === 'day') {
    to = from;
  } else if (granularity === 'week') {
    const end = addDays(utcDate(from.year, from.month, from.day), 6);
    to = { year: end.getUTCFullYear(), month: end.getUTCMonth() + 1, day: end.getUTCDate() };
  } else if (granularity === 'month') {
    to = { year: from.year, month: from.month, day: daysInMonth(from.year, from.month) };
  } else if (granularity === 'quarter') {
    const last = addMonths(from.year, from.month, 2);
    to = { year: last.year, month: last.month, day: daysInMonth(last.year, last.month) };
  } else {
    to = { year: from.year, month: 12, day: 31 };
  }
  return { from: format(from.year, from.month, from.day), to: format(to.year, to.month, to.day) };
}

export function periodBefore(start, granularity, compare) {
  if (!GRAINS.has(granularity) || (compare !== 'previous' && compare !== 'year')) return null;
  const date = parseDate(start);
  if (!date) return null;
  const from = periodStart(date, granularity);
  if (compare === 'previous') {
    if (granularity === 'day') {
      const previous = addDays(utcDate(date.year, date.month, date.day), -1);
      return format(previous.getUTCFullYear(), previous.getUTCMonth() + 1, previous.getUTCDate());
    }
    if (granularity === 'week') {
      const previous = addDays(utcDate(from.year, from.month, from.day), -7);
      return format(previous.getUTCFullYear(), previous.getUTCMonth() + 1, previous.getUTCDate());
    }
    if (granularity === 'month') {
      const previous = addMonths(from.year, from.month, -1);
      return format(previous.year, previous.month, 1);
    }
    if (granularity === 'quarter') {
      const previous = addMonths(from.year, from.month, -3);
      return format(previous.year, previous.month, 1);
    }
    return format(from.year - 1, 1, 1);
  }
  if (granularity === 'day') {
    if (date.month === 2 && date.day === 29) return null;
    return format(date.year - 1, date.month, date.day);
  }
  if (granularity === 'week') {
    const previous = addDays(utcDate(from.year, from.month, from.day), -364);
    return format(previous.getUTCFullYear(), previous.getUTCMonth() + 1, previous.getUTCDate());
  }
  return format(from.year - 1, from.month, 1);
}
